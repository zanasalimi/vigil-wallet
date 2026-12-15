import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { setReduceMotion } from '../motion/reduceMotion';
import { theme } from '../theme';
import { Dialog, dialogVariants, type DialogVariant } from './Dialog';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.mocked(haptic).mockClear();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
});

afterEach(async () => {
  jest.restoreAllMocks();
  Platform.OS = 'ios';
  await act(() => {
    setReduceMotion(false);
  });
});

function Subject({
  variant = 'neutral',
  confirm = jest.fn(),
  cancel = jest.fn(),
  visible = true,
}: {
  variant?: DialogVariant;
  confirm?: () => void;
  cancel?: () => void;
  visible?: boolean;
}) {
  return (
    <Dialog
      visible={visible}
      variant={variant}
      title="Erase Vigil on this phone?"
      body="Your wallet stays safe with your recovery phrase."
      confirm={{ label: 'Erase Vigil on this phone', onPress: confirm }}
      cancel={{ label: 'Cancel', onPress: cancel }}
      verb="erase"
    />
  );
}

describe('Dialog layout', () => {
  it('is centred, rounded xl and no wider than 480', async () => {
    await render(<Subject />);
    expect(screen.getByTestId('dialog')).toHaveStyle({
      width: 480,
      borderRadius: theme.radius.xl,
      padding: theme.space['6'],
      backgroundColor: theme.color.background.sheet,
    });
  });

  it('shows the title as a header, the body and two stacked actions with the primary first', async () => {
    await render(<Subject />);
    expect(screen.getByRole('header')).toBeOnTheScreen();
    expect(screen.getByText('Your wallet stays safe with your recovery phrase.')).toBeOnTheScreen();
    const buttons = screen.getAllByRole('button');
    expect(buttons[0]).toHaveProp('accessibilityLabel', 'Erase Vigil on this phone');
    expect(buttons[1]).toHaveProp('accessibilityLabel', 'Cancel');
  });

  it('renders nothing while closed', async () => {
    await render(<Subject visible={false} />);
    expect(screen.queryByTestId('dialog')).toBeNull();
  });
});

describe('Dialog variants', () => {
  it.each(dialogVariants)('%s renders its confirm control', async (variant) => {
    await render(<Subject variant={variant} />);
    expect(screen.getByTestId('dialog-confirm')).toBeOnTheScreen();
  });

  it('neutral uses a primary button and stays quiet', async () => {
    await render(<Subject variant="neutral" />);
    expect(screen.getByTestId('dialog-confirm')).toHaveStyle({
      backgroundColor: theme.color.action.primary,
    });
    expect(haptic).not.toHaveBeenCalledWith('warning');
  });

  it('destructive uses the destructive button and warns on appear', async () => {
    await render(<Subject variant="destructive" />);
    expect(screen.getByTestId('dialog-confirm')).toHaveStyle({
      backgroundColor: theme.color.action.destructive,
    });
    expect(haptic).toHaveBeenCalledWith('warning');
  });

  it('hold asks for a hold instead of a tap', async () => {
    const confirm = jest.fn();
    await render(<Subject variant="hold" confirm={confirm} />);
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(confirm).not.toHaveBeenCalled();
    expect(haptic).toHaveBeenCalledWith('warning');
  });
});

describe('Dialog choices', () => {
  it('confirms from the primary button', async () => {
    const confirm = jest.fn();
    await render(<Subject confirm={confirm} />);
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('cancels from the ghost button, the scrim and Android back', async () => {
    const cancel = jest.fn();
    await render(<Subject cancel={cancel} />);
    await fireEvent.press(screen.getByTestId('dialog-cancel'));
    await fireEvent.press(screen.getByTestId('dialog-scrim', { includeHiddenElements: true }));
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('dialog-modal')).toHaveProp('onRequestClose', cancel);
  });

  it('traps screen reader focus inside the dialog', async () => {
    await render(<Subject />);
    expect(screen.getByTestId('dialog')).toHaveProp('accessibilityViewIsModal', true);
  });
});

describe('Dialog motion', () => {
  it.each(['ios', 'android'] as const)('opens on %s', async (os) => {
    Platform.OS = os;
    await render(<Subject />);
    expect(screen.getByTestId('dialog')).toBeOnTheScreen();
  });

  it('cross-fades under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    await render(<Subject />);
    expect(screen.getByTestId('dialog')).toBeOnTheScreen();
  });
});

describe('Dialog extra action and busy confirm', () => {
  it('offers a third, secondary action between confirm and cancel', async () => {
    const extra = jest.fn();
    await render(
      <Dialog
        visible
        title="Stop guarding Ana's vault?"
        confirm={{ label: 'Stop guarding', onPress: jest.fn() }}
        cancel={{ label: 'Cancel', onPress: jest.fn() }}
        extra={{ label: 'Return leftover fees', onPress: extra }}
      />,
    );
    await fireEvent.press(screen.getByTestId('dialog-extra'));
    expect(extra).toHaveBeenCalledTimes(1);
  });

  it('shows no extra action unless one is given', async () => {
    await render(<Subject />);
    expect(screen.queryByTestId('dialog-extra')).toBeNull();
  });

  it('keeps the confirm button from firing while it is busy', async () => {
    const confirm = jest.fn();
    await render(
      <Dialog
        visible
        title="Stop guarding Ana's vault?"
        confirm={{ label: 'Stop guarding', onPress: confirm }}
        confirmState="loading"
        cancel={{ label: 'Cancel', onPress: jest.fn() }}
      />,
    );
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('Dialog disabled confirm', () => {
  it('disables the confirm action and says why in text', async () => {
    const confirm = jest.fn();
    await render(
      <Dialog
        visible
        variant="destructive"
        title="Revoke all approvals?"
        confirm={{
          label: 'Revoke all',
          onPress: confirm,
          disabled: true,
          reason: 'Connect to the internet to revoke.',
        }}
        cancel={{ label: 'Cancel', onPress: jest.fn() }}
      />,
    );
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByText('Connect to the internet to revoke.')).toBeOnTheScreen();
  });
});
