import type { ImageSourcePropType } from 'react-native';

import ethLogo from '../../assets/logos/eth.png';
import wethLogo from '../../assets/logos/weth.png';
import usdcLogo from '../../assets/logos/usdc.png';
import usdtLogo from '../../assets/logos/usdt.png';
import daiLogo from '../../assets/logos/dai.png';
import linkLogo from '../../assets/logos/link.png';
import arbLogo from '../../assets/logos/arb.png';
import opLogo from '../../assets/logos/op.png';
import polygonLogo from '../../assets/logos/polygon.png';
import baseLogo from '../../assets/logos/base.png';
import arbitrumLogo from '../../assets/logos/arbitrum.png';
import optimismLogo from '../../assets/logos/optimism.png';
import { findListedToken } from './lists';

const tokenLogos: Readonly<Record<string, ImageSourcePropType>> = {
  ETH: ethLogo,
  WETH: wethLogo,
  USDC: usdcLogo,
  USDT: usdtLogo,
  DAI: daiLogo,
  LINK: linkLogo,
  ARB: arbLogo,
  OP: opLogo,
  POL: polygonLogo,
};

// Ethereum and its test network carry no badge: the coin's own logo already says where it lives.
const networkLogos: Readonly<Record<number, ImageSourcePropType>> = {
  8453: baseLogo,
  84532: baseLogo,
  42161: arbitrumLogo,
  421614: arbitrumLogo,
  10: optimismLogo,
  11155420: optimismLogo,
  137: polygonLogo,
  80002: polygonLogo,
};

export interface AvatarLogos {
  logo?: ImageSourcePropType;
  networkLogo?: ImageSourcePropType;
}

/**
 * The pictures for a token's avatar. A token gets its logo only when the bundled list names it
 * at this address: a look-alike with the same symbol must not borrow the real one's face.
 */
/** The picture of a network itself: its own logo, or the coin that stands for it (Ethereum and its test network). */
/** The logo of a coin by its symbol, for a place that knows the coin but not a chain. */
export function coinLogo(symbol: string): ImageSourcePropType | undefined {
  return tokenLogos[symbol.toUpperCase()];
}

export function networkLogoOf(chainId: number): ImageSourcePropType | undefined {
  return networkLogos[chainId] ?? tokenLogos['ETH'];
}

export function avatarLogos(chainId: number, token: string | null, symbol: string): AvatarLogos {
  const networkLogo = networkLogos[chainId];
  const known = token === null || findListedToken(chainId, token) !== undefined;
  const logo = known ? tokenLogos[symbol.toUpperCase()] : undefined;
  // A coin whose own picture is the network's (Polygon's) has nothing to add in a corner badge.
  const badge = networkLogo === logo ? undefined : networkLogo;
  return {
    ...(logo === undefined ? {} : { logo }),
    ...(badge === undefined ? {} : { networkLogo: badge }),
  };
}
