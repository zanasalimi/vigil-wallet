import { isAddressEqual, type Address } from 'viem';

import { registrySpenderNames, type SpenderNames } from '../approvals/spenderName';
import { spenders } from './kitScenario';

const names: readonly (readonly [Address, string])[] = [
  [spenders.fastBridge, 'FastBridge'],
  [spenders.pendle, 'Pendle'],
  [spenders.uniswap, 'Uniswap'],
  [spenders.oneInch, '1inch Router'],
  [spenders.gmx, 'GMX'],
];

/** The names the kit shows for its fake spenders. They live here, never in the real registry. */
export const kitSpenderNames: SpenderNames = {
  nameOf(spender, chainId) {
    const hit = names.find(([address]) => isAddressEqual(address, spender));
    return hit === undefined ? registrySpenderNames.nameOf(spender, chainId) : hit[1];
  },
};
