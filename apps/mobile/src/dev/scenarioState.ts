import { createStore, useStore } from '../store/store';

// Off at every launch on purpose: nothing about the scenario is saved, so a stray flag can never
// carry it into a later session. The dev route turns it on, and it only exists in debug builds.
export const kitScenarioOn = createStore(false);

export function useKitScenario(): boolean {
  return useStore(kitScenarioOn, (value) => value);
}

/** What the dev route calls; the default export keeps the route free of named hooks into this module. */
export default function setKitScenario(on: boolean): void {
  kitScenarioOn.set(on);
}
