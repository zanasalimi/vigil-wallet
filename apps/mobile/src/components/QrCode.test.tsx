import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { QrCode, qrModules } from './QrCode';

const address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

describe('qrModules', () => {
  it('is deterministic and square', () => {
    const first = qrModules(address);
    expect(qrModules(address)).toEqual(first);
    expect(first.dark).toHaveLength(first.size * first.size);
    expect(first.dark.some(Boolean)).toBe(true);
  });

  it('has the finder pattern in the top left corner', () => {
    const { size, dark } = qrModules(address);
    for (let i = 0; i < 7; i += 1) {
      expect(dark[i]).toBe(true);
      expect(dark[i * size]).toBe(true);
    }
  });
});

describe('QrCode', () => {
  it('is a high-contrast white card with an accessible description', async () => {
    await render(<QrCode value={address} label="QR code of your address" />);
    const card = screen.getByLabelText('QR code of your address');
    expect(card).toHaveStyle({
      backgroundColor: theme.color.text.primary,
      width: theme.size['qr-code'],
    });
    expect(card).toHaveProp('accessibilityRole', 'image');
  });
});
