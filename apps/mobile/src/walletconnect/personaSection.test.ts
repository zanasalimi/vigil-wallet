import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { decodeDocument, encodeDocument } from '../store/document';
import { defaultSettings } from '../wallet/settings';
import { createPersonaSection } from './personaSection';

describe('WalletConnect persona section', () => {
  it('starts empty for a persona that never connected an app', () => {
    const persona = createStore<PersonaData>(emptyPersona);
    expect(createPersonaSection(persona, () => Promise.resolve()).read()).toEqual({});
  });

  it('reads what the persona document holds', () => {
    const persona = createStore<PersonaData>({ ...emptyPersona, walletConnect: { a: '1' } });
    expect(createPersonaSection(persona, () => Promise.resolve()).read()).toEqual({ a: '1' });
  });

  it('puts the map in the persona and resolves only after the seal finished', async () => {
    const persona = createStore<PersonaData>(emptyPersona);
    const order: string[] = [];
    const section = createPersonaSection(persona, () => {
      order.push(`seal:${JSON.stringify(persona.get().walletConnect)}`);
      return Promise.resolve();
    });
    await section.write({ k: 'v' });
    expect(order).toEqual(['seal:{"k":"v"}']);
  });

  it('rejects when the seal fails so the storage keeps the write pending', async () => {
    const persona = createStore<PersonaData>(emptyPersona);
    const section = createPersonaSection(persona, () => Promise.reject(new Error('sealed')));
    await expect(section.write({ k: 'v' })).rejects.toThrow('sealed');
  });

  it('survives the document round trip, and an older document reads as empty', () => {
    const persona = { ...emptyPersona, walletConnect: { k: 'v' } };
    const back = decodeDocument(encodeDocument({ persona, settings: defaultSettings }));
    expect(back.persona.walletConnect).toEqual({ k: 'v' });
    const legacy: Partial<PersonaData> = { ...persona };
    delete legacy.walletConnect;
    const older = decodeDocument(
      encodeDocument({ persona: legacy as PersonaData, settings: defaultSettings }),
    );
    expect(older.persona.walletConnect).toEqual({});
  });
});
