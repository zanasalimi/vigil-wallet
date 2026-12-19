import { decodeFunctionResult, encodeFunctionData, parseAbi, type Address } from 'viem';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { multicall3 } from '../approvals/confirm';
import { chainById } from '../chains/chains';
import { testServices } from '../../test/fakes/services';
import { kitScenarioOn } from './scenarioState';
import { holdings, kitGrants, kitPrices, mainnetIds, usdcBase } from './kitScenario';
import { alertsController } from '../alerts/useAlerts';
import { scenarioReader } from './scenarioReader';
import { isScenarioServices, withKitScenario } from './scenarioServices';

const account: Address = '0x8F3a91C2d1e07Bb4c2a9F0e11D3c7A5e90b14e2B'.toLowerCase() as Address;

describe('kit scenario', () => {
  it('is off until something turns it on', () => {
    expect(kitScenarioOn.get()).toBe(false);
  });

  it('swaps the read adapters and leaves the real ones as they were', () => {
    const real = testServices();
    const scenario = withKitScenario(real, account);
    expect(isScenarioServices(scenario)).toBe(true);
    expect(isScenarioServices(real)).toBe(false);
    expect(scenario.persona).not.toBe(real.persona);
    expect(scenario.prices).not.toBe(real.prices);
    expect(scenario.access).not.toBe(real.access);
    expect(withKitScenario(real, account)).toBe(scenario);
    expect(scenario.persona.get().contacts.map((contact) => contact.name)).toEqual([
      'Sara',
      'ali.eth',
      'Coinbase deposit',
      'Mom',
      'Cold storage',
    ]);
  });

  it('keeps the real alert feed, cache and push registration out of the scenario', async () => {
    const real = testServices();
    const fetched = jest.fn(real.backend.flags);
    const realSave = jest.fn(() => Promise.resolve());
    const wired = {
      ...real,
      backend: { ...real.backend, flags: fetched },
      alerts: {
        ...real.alerts,
        storage: { load: () => Promise.resolve(null), save: realSave },
      },
    };
    const scenario = withKitScenario(wired, account);
    expect(scenario.alerts.install).not.toBe(real.alerts.install);
    expect(scenario.alerts.storage).toBeNull();
    expect(scenario.alerts.notifications).toBeNull();
    expect(
      scenario.alerts.vaultsOf(scenario.persona.get(), scenario.book.store.get().book),
    ).toEqual([]);
    const before = scenario.persona
      .get()
      .alerts.items.map((alert) => alert.kind)
      .sort();
    expect(before).toEqual(['contract_hacked', 'unlimited_approval']);
    await alertsController(scenario).refresh('start');
    expect(fetched).not.toHaveBeenCalled();
    expect(realSave).not.toHaveBeenCalled();
    expect(
      scenario.persona
        .get()
        .alerts.items.filter((alert) => alert.state === 'open')
        .map((alert) => alert.kind)
        .sort(),
    ).toEqual(['contract_hacked', 'unlimited_approval']);
  });

  it('refuses every way to sign', async () => {
    const scenario = withKitScenario(testServices(), account);
    const chain = chainById(mainnetIds.ethereum);
    expect(scenario.access.signingPair(chain)).toBeNull();
    expect(scenario.access.ensPair('mainnet')).toBeNull();
    const outcome = await scenario.signer.requestSignature({
      walletId: 'kit-main' as never,
      chainId: 1,
      unsignedTransaction: '0x',
      assets: [],
      head: null,
      l1FeeEstimate: null,
      cautions: [],
    });
    expect(outcome.kind).toBe('blocked');
    expect((await scenario.vaultSigner.createVault({} as never)).kind).toBe('blocked');
  });

  it('adds up to the kit hero to the cent', () => {
    const entries = kitPrices(0).entries;
    const price = (chainId: number, token: Address | null) =>
      entries.find(
        (entry) =>
          entry.chainId === chainId &&
          (entry.token?.toLowerCase() ?? null) === (token?.toLowerCase() ?? null),
      )?.usdE18 ?? 0n;
    const cents = (value: bigint, decimals: number, usdE18: bigint) =>
      (value * usdE18) / 10n ** BigInt(decimals) / 10n ** 16n;
    const eth = cents(holdings.eth, 18, price(1, null));
    expect(eth).toBe(891240n);
    expect(cents(holdings.usdc, 6, price(8453, usdcBase))).toBe(295000n);
  });

  it('answers allowances from the grants and nothing else', async () => {
    const abi = parseAbi([
      'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])',
      'function allowance(address owner, address spender) view returns (uint256)',
    ]);
    const grant = kitGrants[0];
    if (grant === undefined) throw new Error('fixture is empty');
    const reader = scenarioReader(grant.chainId, () => 0);
    const returned = await reader.call(
      multicall3,
      encodeFunctionData({
        abi,
        functionName: 'aggregate3',
        args: [
          [
            {
              target: grant.token,
              allowFailure: true,
              callData: encodeFunctionData({
                abi,
                functionName: 'allowance',
                args: [account, grant.spender],
              }),
            },
          ],
        ],
      }),
    );
    const [results] = decodeFunctionResult({ abi, functionName: 'aggregate3', data: returned }).map(
      (entry) => entry.returnData,
    );
    expect(BigInt(results ?? '0x0')).toBe(grant.amount);
    await expect(reader.broadcast('0x00')).rejects.toThrow();
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !name.includes('.test.') ? [path] : [];
  });
}

describe('release builds', () => {
  it('reach the scenario modules only through a debug-guarded require', () => {
    const files = [...sourceFiles('src'), ...sourceFiles('app')].filter(
      (path) => !path.replaceAll('\\', '/').startsWith('src/dev/'),
    );
    const offenders = files.flatMap((path) => {
      const lines = readFileSync(path, 'utf8').split('\n');
      return lines.flatMap((line, at) => {
        if (!/['"][./]*\/dev\/[A-Za-z]/.test(line)) return [];
        if (/^\s*import type\b/.test(line) || line.includes('typeof import(')) return [];
        const guarded =
          line.includes('require(') &&
          lines.slice(Math.max(0, at - 3), at + 1).some((near) => near.includes('__DEV__'));
        return guarded ? [] : [`${path}:${String(at + 1)}`];
      });
    });
    expect(offenders).toEqual([]);
  });
});
