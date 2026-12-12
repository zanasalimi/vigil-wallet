import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { copy } from '../copy/copy';
import { HandoverView, type HandoverViewProps } from './HandoverView';

function props(
  parts: HandoverViewProps['parts'],
  overrides: Partial<HandoverViewProps> = {},
): HandoverViewProps {
  return {
    parts,
    onRetry: jest.fn(),
    onShare: jest.fn(),
    onConfirm: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('showing the vault code to a replaced guardian', () => {
  it('says it is making the code while it loads', async () => {
    await render(<HandoverView {...props(undefined)} />);
    expect(screen.getByTestId('handover-loading')).toBeOnTheScreen();
    expect(screen.queryByTestId('handover-confirm')).toBeNull();
  });

  it('shows the code and lets the user confirm only once the guardian shows the vault', async () => {
    const view = props(['vgp1:1/1:MOVE']);
    await render(<HandoverView {...view} />);
    expect(screen.getByTestId('frame-qr')).toBeOnTheScreen();
    expect(screen.getByText(copy.replaceGuardian.handoverConfirmNote)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('handover-confirm'));
    expect(view.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('says so and offers to try again when the code could not be made, without a confirm', async () => {
    const view = props(null);
    await render(<HandoverView {...view} />);
    expect(screen.getByText(copy.replaceGuardian.handoverUnavailable)).toBeOnTheScreen();
    expect(screen.queryByTestId('handover-confirm')).toBeNull();
    await fireEvent.press(screen.getByTestId('handover-retry'));
    expect(view.onRetry).toHaveBeenCalledTimes(1);
  });
});
