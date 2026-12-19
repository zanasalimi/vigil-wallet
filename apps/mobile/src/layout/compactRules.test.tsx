import { render, screen } from '@testing-library/react-native';

import { AmountPad } from '../components/AmountPad';
import { NumberedSteps } from '../components/NumberedSteps';
import { QrCode } from '../components/QrCode';
import { onboardingCopy } from '../copy/onboarding';
import { WelcomeStep } from '../onboarding/WelcomeStep';
import { theme } from '../theme';
import { sheetFooterInset } from './metrics';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 640, scale: 3, fontScale: 1 }),
}));

let mockCompact = true;
jest.mock('./useLayout', () => ({
  useLayout: () => ({
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
    side: 16,
    width: 390,
    height: mockCompact ? 640 : 844,
    windowClass: 'standard',
    compactHeight: mockCompact,
    top: 0,
    column: 390,
  }),
}));

afterEach(() => {
  mockCompact = true;
});

// The kit's `@container phone (max-height: 700px)` block, one rule per test.
describe('the kit rules for a screen under 700 tall', () => {
  it('sets the typed amount at 50 instead of 64', async () => {
    await render(<AmountPad value="1" onChange={jest.fn()} decimals={2} symbol="USD" />);
    expect(screen.getByTestId('amount-value')).toHaveStyle({
      fontSize: theme.typography['amount-entry-sm'].fontSize,
      minHeight: 54,
    });
    expect(theme.typography['amount-entry-sm'].fontSize).toBe(50);
  });

  it('keeps the 64 amount on a tall screen', async () => {
    mockCompact = false;
    await render(<AmountPad value="1" onChange={jest.fn()} decimals={2} symbol="USD" />);
    expect(screen.getByTestId('amount-value')).toHaveStyle({
      fontSize: theme.typography['amount-entry'].fontSize,
      minHeight: 68,
    });
  });

  it('makes the pad keys 50 tall', async () => {
    await render(<AmountPad value="1" onChange={jest.fn()} decimals={2} symbol="USD" />);
    expect(screen.getByRole('button', { name: '7' })).toHaveStyle({ height: 50 });
  });

  it('sets the welcome headline at 34 instead of 40', async () => {
    await render(<WelcomeStep offline={false} onCreate={jest.fn()} onImport={jest.fn()} />);
    expect(screen.getByText(onboardingCopy.welcomeTitle)).toHaveStyle({
      fontSize: theme.typography['display-sm'].fontSize,
    });
    expect(theme.typography['display-sm'].fontSize).toBe(34);
  });

  it('draws the QR plate at 196 with a 30 radius', async () => {
    await render(<QrCode value="0xabc" label="Address" />);
    expect(screen.getByTestId('qr-code')).toHaveStyle({
      width: 196,
      height: 196,
      borderRadius: 30,
    });
  });

  it('tightens the numbered steps from 12 to 8', async () => {
    await render(<NumberedSteps steps={[{ title: 'One', hint: 'First' }]} testID="steps" />);
    expect(screen.getByLabelText('1. One. First')).toHaveStyle({
      paddingVertical: theme.space['2'],
    });
  });

  it('leaves 24 under the actions of an onboarding page instead of 40', async () => {
    await render(<WelcomeStep offline={false} onCreate={jest.fn()} onImport={jest.fn()} />);
    expect(screen.getByTestId('step-welcome-actions')).toHaveStyle({
      paddingBottom: theme.space['6'],
    });
  });

  it('leaves 28 under a sheet instead of 40', () => {
    expect(sheetFooterInset(0, true)).toBe(28);
    expect(sheetFooterInset(0, false)).toBe(40);
    expect(sheetFooterInset(34, true)).toBe(42);
    expect(sheetFooterInset(34, false)).toBe(42);
    expect(sheetFooterInset(24, false)).toBe(40);
  });
});
