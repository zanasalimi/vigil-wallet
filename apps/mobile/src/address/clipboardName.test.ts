import { createClipboardGuard } from './clipboard';

// Clipboard malware swaps whatever the user copied. When Vigil copied an address and the user
// pastes a name instead, the name resolving to some other address is the same swap in a
// different shape, and the send must be warned about in the same way.

const copied = '0x52908400098527886E0F7030069857D2E4169EE7';
const resolved = '0x8617E340B3D01FA5F11F306F4090FD50E238070D';

describe('a pasted name in place of the address Vigil copied', () => {
  it('flags the address the name resolved to', () => {
    const guard = createClipboardGuard(() => 0);
    guard.remember(copied);
    guard.notePaste('vault-refund.eth');
    expect(guard.mismatchFor(resolved)).toBe(copied);
  });
});
