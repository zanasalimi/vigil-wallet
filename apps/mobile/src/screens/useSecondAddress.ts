import { useCallback, useEffect, useState } from 'react';
import { getAddress, type Address } from 'viem';

import { useWallet } from '../wallet/context';

export type SecondAddress =
  { status: 'loading' } | { status: 'failed' } | { status: 'ready'; address: Address };

/** The address the second password opens, derived on this phone, and a way to try again. */
export function useSecondAddress(): { lookup: SecondAddress; reload: () => void } {
  const { native } = useWallet();
  const [lookup, setLookup] = useState<SecondAddress>({ status: 'loading' });

  const reload = useCallback(() => {
    setLookup({ status: 'loading' });
    if (native.decoyAddress === null) {
      setLookup({ status: 'failed' });
      return;
    }
    native
      .decoyAddress(0)
      .then((address) => {
        setLookup({ status: 'ready', address: getAddress(address) });
      })
      .catch(() => {
        setLookup({ status: 'failed' });
      });
  }, [native]);

  useEffect(reload, [reload]);
  return { lookup, reload };
}
