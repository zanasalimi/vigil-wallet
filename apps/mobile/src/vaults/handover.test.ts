import { createStore } from '../store/store';
import { emptyPersona, saveVault, type PersonaData } from '../store/persona';
import { confirmHandover, loadHandover } from './handover';
import type { VaultRecord } from './types';

const safe = '0x1111111111111111111111111111111111111111';
const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe,
    delay: '0x2222222222222222222222222222222222222222',
    canceller: '0x3333333333333333333333333333333333333333',
    owner: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    guardian: '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
    cooldownSecs: 172_800,
    expirationSecs: 604_800,
  },
  guardianLabel: 'Pixel 9',
  createdBlock: 10n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: true,
  handoverPending: true,
};

describe('the vault code for a replaced guardian', () => {
  it('asks the signer again for the vault it is shown for, as often as needed', async () => {
    const pairMove = jest.fn(() =>
      Promise.resolve({ status: 'ok' as const, parts: ['vgp1:1/1:M'] }),
    );
    expect(await loadHandover({ pairMove }, 84532, safe)).toEqual(['vgp1:1/1:M']);
    expect(await loadHandover({ pairMove }, 84532, safe)).toEqual(['vgp1:1/1:M']);
    expect(pairMove).toHaveBeenCalledWith('84532', safe);
  });

  it('is null when the signer cannot make the code', async () => {
    const pairMove = () =>
      Promise.resolve({ status: 'failed' as const, reason: 'not_available' as const });
    expect(await loadHandover({ pairMove }, 84532, safe)).toBeNull();
  });

  it('stops asking for the code once the user confirms the guardian shows the vault', () => {
    const persona = createStore<PersonaData>(saveVault(emptyPersona, record));
    confirmHandover(persona, safe);
    expect(persona.get().vaults[0]?.handoverPending).toBe(false);
  });
});
