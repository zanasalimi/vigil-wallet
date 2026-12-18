import { verifySignedResponse } from '@vigil/core-ffi';
import { Redirect } from 'expo-router';
import { useMemo } from 'react';

import { devFixtures } from '../modules/signer';
import { useNav } from '../src/nav/useNav';
import { runChecks } from '../src/verification/checks';
import { VerificationScreen, type VerificationState } from '../src/verification/VerificationScreen';

function DevChecks() {
  const nav = useNav();
  const state = useMemo<VerificationState>(() => {
    const fixtures = devFixtures();
    return fixtures === null
      ? { kind: 'unavailable' }
      : { kind: 'ready', checks: runChecks(fixtures, verifySignedResponse) };
  }, []);
  return (
    <VerificationScreen
      state={state}
      onBack={() => {
        nav.back();
      }}
    />
  );
}

// Release bundles define __DEV__ as false: the screen has nothing to show there, so a deep link to
// it goes home instead of opening a page about a key the build does not carry.
export default function Index() {
  return __DEV__ ? <DevChecks /> : <Redirect href="/" />;
}
