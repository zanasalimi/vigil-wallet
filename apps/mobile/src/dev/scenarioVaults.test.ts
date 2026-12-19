import type { VaultsService } from '../vaultbook/service';
import { withKitVaults } from './scenarioServices';

const reached = (name: string) => () => {
  throw new Error(`${name} reached the real service`);
};

describe('the kit vaults', () => {
  const real = new Proxy({} as VaultsService, {
    get: (_target, name) => reached(String(name)),
  });
  const scenario = withKitVaults(real);

  it('refuse an early release, which would sign for a vault that is not there', async () => {
    const to = '0x00000000000000000000000000000000000000f1';
    await expect(scenario.startEarlyRelease('a', 1n, to)).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
    });
    await expect(scenario.finishEarlyRelease(['vgp1:1/1:AAAA'])).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });
});
