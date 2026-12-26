import { useEffect } from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';

type ScenarioState = typeof import('../src/dev/scenarioState');

// Debug builds only: release bundles define __DEV__ as false, so Metro drops this require and
// the route only redirects. Open `vigil://dev-scenario?on=1` to turn the scenario on, `on=0` off.
const state = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../src/dev/scenarioState') as ScenarioState).default
  : null;

export default function DevScenarioRoute() {
  const { on } = useLocalSearchParams<{ on?: string }>();
  useEffect(() => {
    state?.(on === '1');
  }, [on]);
  return <Redirect href="/" />;
}
