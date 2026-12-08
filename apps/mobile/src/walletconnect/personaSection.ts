import type { PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import type { PersonaSection } from './personaStorage';

/**
 * The client's storage lives inside the persona's own sealed document, so it is written with
 * the same native session token as everything else and is gone with the persona.
 */
export function createPersonaSection(
  persona: Store<PersonaData>,
  flush: () => Promise<void>,
): PersonaSection {
  return {
    read: () => persona.get().walletConnect,
    async write(entries) {
      persona.set((data) => ({ ...data, walletConnect: entries }));
      await flush();
    },
  };
}
