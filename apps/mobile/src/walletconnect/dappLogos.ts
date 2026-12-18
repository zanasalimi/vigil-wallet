import type { ImageSourcePropType } from 'react-native';

import aaveLogo from '../../assets/dapps/aave.com.png';
import curveLogo from '../../assets/dapps/curve.fi.png';
import oneInchLogo from '../../assets/dapps/app.1inch.io.png';
import openSeaLogo from '../../assets/dapps/opensea.io.png';
import uniswapLogo from '../../assets/dapps/app.uniswap.org.png';

const logos: readonly (readonly [string, ImageSourcePropType])[] = [
  ['uniswap.org', uniswapLogo],
  ['aave.com', aaveLogo],
  ['opensea.io', openSeaLogo],
  ['1inch.io', oneInchLogo],
  ['curve.fi', curveLogo],
];

/**
 * A bundled logo for a site Vigil knows, picked by the address that was actually checked and never
 * by the name the app gives itself, so a look-alike cannot borrow the real face.
 */
export function dappLogo(host: string): ImageSourcePropType | undefined {
  const lower = host.trim().toLowerCase();
  return logos.find(([domain]) => lower === domain || lower.endsWith(`.${domain}`))?.[1];
}
