import { verifySignedResponse } from '@vigil/core-ffi';
import { useMemo } from 'react';

import { devFixtures } from '../modules/signer';
import { runChecks } from '../src/verification/checks';
import { VerificationScreen, type VerificationState } from '../src/verification/VerificationScreen';

export default function Index() {
  const state = useMemo<VerificationState>(() => {
    const fixtures = devFixtures();
    return fixtures === null
      ? { kind: 'unavailable' }
      : { kind: 'ready', checks: runChecks(fixtures, verifySignedResponse) };
  }, []);
  return <VerificationScreen state={state} />;
}
