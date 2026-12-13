// The test dapp the WalletConnect flows talk to through `scripts/dapp.js`. Maestro cannot speak
// the relay protocol, so this small HTTP server holds a real WalletConnect client and turns
// `POST /pair`, `POST /request` and `GET /last-response` into relay traffic. Development and
// CI only: it listens on the loopback interface and never holds a key.
//
//   EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID=... node apps/mobile/e2e/scripts/test-dapp.mjs [port]
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import process from 'node:process';
import { setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { SignClient } = require('@walletconnect/sign-client');
const { engineEvent, getSdkError } = require('@walletconnect/utils');

const projectId = process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID;
if (!projectId) throw new Error('Set EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID.');
const port = Number(process.argv[2] ?? process.env.DAPP_PORT ?? 8790);
const casesDir = fileURLToPath(new URL('../../../../fixtures/attacks/cases/', import.meta.url));

const defaultChain = 'eip155:11155111';
const chains = [defaultChain, 'eip155:84532'];
// The client sends only methods the session approved, so the methods the wallet refuses are
// asked for too: a real dapp can ask for them, and the flows check what the wallet then does.
const methods = [
  'eth_sendTransaction',
  'eth_signTypedData_v4',
  'eth_signTypedData',
  'personal_sign',
  'eth_sign',
  'wallet_sendCalls',
  'wallet_watchAsset',
  'wallet_addEthereumChain',
  'wallet_switchEthereumChain',
];
// Fixtures name this placeholder wherever the connected account belongs.
const fixtureSender = /0x00000000000000000000000000000000000A11cE/gi;
const requestTtlSeconds = 300;

let client = null;
let session = null;
let last = {};
// Counts requests, so an answer that arrives late for an earlier one cannot stand in for the
// answer to the latest.
let generation = 0;

async function clientFor(proposal) {
  // Each pairing gets a fresh client so the proposal carries that pairing's metadata.
  if (client !== null) await client.core.relayer.transportClose().catch(() => {});
  client = await SignClient.init({
    projectId,
    // A prefix of its own per pairing, so the clients do not share one global Core or its store.
    customStoragePrefix: `e2e-dapp-${Date.now()}`,
    metadata: {
      name: proposal.name ?? 'Example App',
      description: 'End-to-end test dapp',
      url: proposal.url ?? 'https://app.example.org',
      icons: [],
    },
  });
  return client;
}

async function pair(body) {
  const signer = await clientFor(body);
  session = null;
  last = {};
  generation += 1;
  const sentIn = generation;
  const { uri, approval } = await signer.connect({
    optionalNamespaces: {
      eip155: { chains, methods, events: ['chainChanged', 'accountsChanged'] },
    },
  });
  approval().then(
    (approved) => {
      session = approved;
    },
    () => {
      if (sentIn === generation) last = { proposalRejected: true };
    },
  );
  return { uri };
}

const sessionWaitMs = 60_000;

/** The wallet approves a moment after the flow taps Connect; a request waits for that. */
async function connected() {
  const deadline = Date.now() + sessionWaitMs;
  while (session === null && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function account() {
  const first = session?.namespaces.eip155?.accounts[0];
  if (first === undefined) throw new Error('No session: pair and connect first.');
  return first.split(':')[2];
}

/** Fills in the connected account where the method needs one, unless the body says not to. */
function shaped(body, from) {
  const params = body.params ?? [];
  switch (body.method) {
    case 'personal_sign':
      return [params[0], from];
    case 'eth_sign':
    case 'eth_signTypedData_v4':
      return params.length >= 2 ? params : [from, params[0]];
    case 'eth_sendTransaction': {
      const tx = { from, ...params[0] };
      if (body.omitTo === true) delete tx.to;
      if (body.omitChainId === true) delete tx.chainId;
      delete tx.omitTo;
      delete tx.omitChainId;
      return [tx];
    }
    default:
      return params;
  }
}

async function fromFixture(name, from) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error('Bad fixture name.');
  const text = await readFile(`${casesDir}${name}.json`, 'utf8');
  const { request, chainId } = JSON.parse(text.replace(fixtureSender, from)).input.params;
  return { method: request.method, params: request.params, chainId };
}

async function send(request, chainId, expiryTimestamp) {
  const topic = session.topic;
  if (expiryTimestamp === undefined) {
    return client.request({ topic, chainId, request, expiry: requestTtlSeconds });
  }
  // The client always stamps its own expiry, so a request that is already out of date is
  // written by hand, the way a misbehaving dapp would send it.
  const id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  const answer = new Promise((resolve, reject) => {
    client.engine.events.once(engineEvent('session_request', id), ({ error, result }) =>
      error ? reject(error) : resolve(result),
    );
  });
  await client.engine.sendRequest({
    clientRpcId: id,
    topic,
    method: 'wc_sessionRequest',
    params: { request: { ...request, expiryTimestamp }, chainId },
    expiry: requestTtlSeconds,
    throwOnFailedPublish: true,
  });
  return answer;
}

function remember(outcome, sentIn) {
  return outcome.then(
    (result) => {
      if (sentIn === generation) last = { result };
    },
    (error) => {
      if (sentIn === generation) {
        last = { error: { code: error?.code ?? getSdkError('USER_REJECTED').code } };
      }
    },
  );
}

async function request(body) {
  await connected();
  const from = account();
  const fixture = body.fixture === undefined ? null : await fromFixture(body.fixture, from);
  const method = fixture?.method ?? body.method;
  const params = fixture?.params ?? shaped(body, from);
  const chainId = body.chainId ?? fixture?.chainId ?? defaultChain;
  const wcChain = chainId.startsWith('eip155:') ? chainId : `eip155:${Number(chainId)}`;
  last = {};
  generation += 1;
  // The answer arrives later; the flow reads it through /last-response.
  void remember(send({ method, params }, wcChain, body.expiryTimestamp), generation);
  return {};
}

const answerWaitMs = 20_000;

/** The answer travels through the relay, so this waits for it a little before saying "none". */
async function lastResponse() {
  const deadline = Date.now() + answerWaitMs;
  while (Object.keys(last).length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return last;
}

const routes = {
  'POST /pair': pair,
  'POST /request': request,
  'GET /last-response': lastResponse,
};

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 64 * 1024) throw new Error('Body too large.');
  }
  return text === '' ? {} : JSON.parse(text);
}

createServer(async (req, res) => {
  const route = routes[`${req.method} ${new URL(req.url, 'http://localhost').pathname}`];
  try {
    if (route === undefined) {
      res.writeHead(404).end();
      return;
    }
    const answer = await route(await readBody(req));
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
  } catch (error) {
    res
      .writeHead(400, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ message: String(error?.message ?? error) }));
  }
}).listen(port, '127.0.0.1', () => {
  process.stdout.write(`test dapp on http://127.0.0.1:${port}\n`);
});
