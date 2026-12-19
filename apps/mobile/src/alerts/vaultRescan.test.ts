import type { ChainAccess } from '../rpc/access';
import { chainById } from '../chains/chains';
const vaultChainId = 11155111;
import { rescanVaults } from './vaultRescan';

describe('rescanVaults', () => {
  it('reads on the background lane so a sweep never waits in front of a person', async () => {
    const lanes: (string | undefined)[] = [];
    const access = {
      signingPair: (_chain: unknown, lane?: string) => {
        lanes.push(lane);
        return null;
      },
    } as unknown as ChainAccess;
    const safe = '0x00000000000000000000000000000000000000a1';
    await rescanVaults({
      slots: [
        { real: true, vault: { chainId: vaultChainId, safe, delay: safe } },
        { real: false, vault: { chainId: vaultChainId, safe, delay: safe } },
      ],
      chains: [chainById(vaultChainId)],
      access,
    });
    expect(lanes).toEqual(['background', 'background']);
  });
});
