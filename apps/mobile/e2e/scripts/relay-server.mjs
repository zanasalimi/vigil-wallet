// A mailbox for flows that run on two phones at once. Each flow posts the text its phone shows
// and the other flow reads it, because Maestro drives one device per run and has no channel
// between runs. Start it on the host before both runs: `node scripts/relay-server.mjs`.
//
//   POST /<slot>   stores the request body under the slot, replacing what was there
//   GET  /<slot>   waits for the slot to be filled, answers with the body and empties it
//   POST /clipboard  puts the body on the host clipboard, which emulators and simulators share
//
// The clipboard carries a frame into a phone faster than typing it: Maestro types about five
// characters a second and a guardian replacement's request runs to thousands, longer than the
// five minutes a request stays valid. Only frame text is accepted there.
//
// A read that finds nothing waits up to `waitMs` and then answers 408, so the reader asks again
// without a sleep of its own and without holding one request open longer than a client allows.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

const port = Number(process.env.RELAY_PORT ?? 8787);
const waitMs = Number(process.env.RELAY_WAIT_MS ?? 10_000);
const maxBody = 64 * 1024;

const slots = new Map();
const waiting = new Map();

function slotOf(request) {
  const name = decodeURIComponent((request.url ?? '/').slice(1));
  return /^[a-z0-9._-]{1,64}$/i.test(name) ? name : null;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBody) {
        reject(new Error('too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
}

const framePattern = /^[a-z0-9:/_-]+( [a-z0-9:/_-]+)*$/i;

const clipboardCommands = {
  win32: ['clip', []],
  darwin: ['pbcopy', []],
  linux: ['xclip', ['-selection', 'clipboard']],
};

function copyToClipboard(text) {
  const command = clipboardCommands[process.platform];
  if (command === undefined)
    return Promise.reject(new Error('no clipboard on ' + process.platform));
  return new Promise((resolve, reject) => {
    const child = spawn(command[0], command[1], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error('clipboard exited with ' + String(code)));
    });
    child.stdin.end(text);
  });
}

function deliver(slot, body, response) {
  slots.delete(slot);
  response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(body);
}

const server = createServer(async (request, response) => {
  const slot = slotOf(request);
  if (slot === null) {
    response.writeHead(400).end();
    return;
  }
  if (slot === 'clipboard' && request.method === 'POST') {
    let body;
    try {
      body = await readBody(request);
    } catch {
      response.writeHead(413).end();
      return;
    }
    if (!framePattern.test(body)) {
      response.writeHead(400).end();
      return;
    }
    try {
      await copyToClipboard(body);
      response.writeHead(204).end();
    } catch {
      response.writeHead(502).end();
    }
    return;
  }
  if (request.method === 'POST') {
    let body;
    try {
      body = await readBody(request);
    } catch {
      response.writeHead(413).end();
      return;
    }
    const reader = waiting.get(slot);
    if (reader !== undefined) {
      waiting.delete(slot);
      clearTimeout(reader.timer);
      deliver(slot, body, reader.response);
    } else {
      slots.set(slot, body);
    }
    response.writeHead(204).end();
    return;
  }
  if (request.method === 'GET') {
    if (slots.has(slot)) {
      deliver(slot, slots.get(slot), response);
      return;
    }
    const timer = setTimeout(() => {
      waiting.delete(slot);
      response.writeHead(408).end();
    }, waitMs);
    waiting.set(slot, { response, timer });
    return;
  }
  response.writeHead(405).end();
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`relay listening on http://127.0.0.1:${String(port)}\n`);
});
