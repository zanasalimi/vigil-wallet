import { verifySignedResponse } from '@vigil/core-ffi';
import { useMemo } from 'react';

import { devFixtures } from '../modules/signer';
import { runChecks } from '../src/verification/checks';
import { VerificationScreen, type VerificationState } from '../src/verification/VerificationScreen';

export default function Index() {
  const state = useMemo<VerificationState>(() => {
    // Release builds carry no development key; a deep link must not open a screen for it.
    const fixtures = __DEV__ ? devFixtures() : null;
    return fixtures === null
      ? { kind: 'unavailable' }
      : { kind: 'ready', checks: runChecks(fixtures, verifySignedResponse) };
  }, []);
  return <VerificationScreen state={state} />;
}
