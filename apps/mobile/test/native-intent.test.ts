import { redirectSystemPath } from '../app/+native-intent';
import { linkInbox } from '../src/walletconnect/links';

const attacker = '0x00000000000000000000000000000000DeaDBeef';

describe('links other apps open', () => {
  afterEach(() => {
    linkInbox.take();
  });

  it('keeps a pairing code for the unlocked wallet and goes nowhere', () => {
    expect(redirectSystemPath({ path: 'vigil://wc?uri=wc%3Aabc%402', initial: true })).toBeNull();
    expect(linkInbox.take()?.uri).toBe('wc:abc@2');
  });

  // A page that opens this link would otherwise land the user on the wallet's own send screen
  // with its recipient and amount filled in, where the request carries no sign of its origin.
  it('never opens the send screen with a recipient or amount a link chose', () => {
    for (const initial of [true, false]) {
      const target = redirectSystemPath({
        path: `vigil://send?recipient=${attacker}&amount=5&token=${attacker}`,
        initial,
      });
      expect(target ?? '').not.toMatch(/recipient=|amount=|token=/);
    }
  });

  it('opens no screen other than home for a link it does not know', () => {
    for (const path of ['vigil://reset', 'vigil://networks', 'vigil://backup']) {
      const target = redirectSystemPath({ path, initial: false });
      expect([null, '/']).toContain(target);
    }
  });

  it('sends every non-pairing link to home, including a bare scheme and a web link', () => {
    for (const path of ['vigil://', '/', 'https://example.com/send?amount=1', 'vigil://wc']) {
      expect(redirectSystemPath({ path, initial: true })).toBe('/');
    }
  });
});
