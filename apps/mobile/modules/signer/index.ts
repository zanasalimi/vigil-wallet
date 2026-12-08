import { requireOptionalNativeModule } from 'expo';

/** A response signed natively with the development key, and how to verify it. */
export interface DevFixture {
  name: string;
  envelope: string;
  requestHash: string;
  chainId: string | null;
  minBlock: string | null;
}

interface SignerModule {
  devFixtures(): DevFixture[];
}

const native = requireOptionalNativeModule<SignerModule>('VigilSigner');

/** Development fixtures, or null when this build has no signer module. */
export function devFixtures(): DevFixture[] | null {
  return native === null ? null : native.devFixtures();
}
