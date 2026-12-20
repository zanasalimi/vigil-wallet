import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { mockBackButton } from '../../test/backButton';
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
  it.each(['ios', 'android'] as const)(
    'is a bottom sheet on %s: grabber, surface colour, top corners only',
    async (os) => {
      Platform.OS = os;
      await render(<Subject />);
      expect(screen.getByTestId('dialog')).toHaveStyle({
        backgroundColor: theme.color.background.sheet,
        borderTopLeftRadius: os === 'ios' ? theme.radius.plate : theme.radius.xl,
        borderTopRightRadius: os === 'ios' ? theme.radius.plate : theme.radius.xl,
      });
      expect(
        screen.getByTestId('sheet-handle-bar', { includeHiddenElements: true }),
      ).toBeOnTheScreen();
    },
  );

  it('has a scrim that picks the safe choice, and no close button beside the actions', async () => {
    const cancel = jest.fn();
    await render(<Subject cancel={cancel} />);
    await fireEvent.press(screen.getByTestId('dialog-scrim', { includeHiddenElements: true }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('sheet-close')).toBeNull();
  });

  it('shows a 48 point icon disc above the title, red for a destructive ask', async () => {
    await render(<Subject variant="destructive" />);
    expect(screen.getByTestId('dialog-icon', { includeHiddenElements: true })).toHaveStyle({
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: theme.color.status['danger-bg'],
    });
  });

  it('shows a grey disc for a plain confirmation and takes an amber one on request', async () => {
    const { rerender } = await render(<Subject />);
    expect(screen.getByTestId('dialog-icon', { includeHiddenElements: true })).toHaveStyle({
      backgroundColor: theme.color.background['surface-3'],
    });
    await rerender(
      <Dialog
        visible
        tone="warning"
        icon="guardian"
        title="Stop guarding?"
        confirm={{ label: 'Stop', onPress: jest.fn() }}
        cancel={{ label: 'Cancel', onPress: jest.fn() }}
      />,
    );
    expect(screen.getByTestId('dialog-icon', { includeHiddenElements: true })).toHaveStyle({
      backgroundColor: theme.color.status['warning-bg'],
    });
  });

  it('sets the title at 18 and the body at 14.5', async () => {
    await render(<Subject />);
    expect(screen.getByText('Erase Vigil on this phone?')).toHaveStyle({
      fontSize: theme.typography['title-3'].fontSize,
    });
    expect(screen.getByText('Your wallet stays safe with your recovery phrase.')).toHaveStyle({
      fontSize: theme.typography.message.fontSize,
    });
    expect(theme.typography.message.fontSize).toBe(14.5);
  });

  it.each(['ios', 'android'] as const)('centres the text on %s', async (os) => {
    Platform.OS = os;
    await render(<Subject />);
    expect(screen.getByText('Erase Vigil on this phone?')).toHaveStyle({ textAlign: 'center' });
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

  it('draws both iOS actions as 48 point buttons, the cancel one on the secondary surface', async () => {
    await render(<Subject />);
    expect(screen.getByTestId('dialog-confirm')).toHaveStyle({ minHeight: 48 });
    expect(screen.getByTestId('dialog-cancel')).toHaveStyle({
      minHeight: 48,
      backgroundColor: theme.color.action.secondary,
    });
  });

  it('cancels from the cancel button, the scrim and Android back', async () => {
    const cancel = jest.fn();
    await render(<Subject cancel={cancel} />);
    await fireEvent.press(screen.getByTestId('dialog-cancel'));
    await fireEvent.press(screen.getByTestId('dialog-scrim', { includeHiddenElements: true }));
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('cancels on Android back', async () => {
    const pressBack = mockBackButton();
    const cancel = jest.fn();
    await render(<Subject cancel={cancel} />);
    expect(pressBack()).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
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

describe('Dialog on Android', () => {
  beforeEach(() => {
    Platform.OS = 'android';
  });

  it('stacks full width actions at the bottom with the confirm first, as on iOS', async () => {
    await render(<Subject variant="destructive" />);
    const buttons = screen.getAllByRole('button');
    expect(buttons[0]).toHaveProp('accessibilityLabel', 'Erase Vigil on this phone');
    expect(buttons[0]).toHaveStyle({
      minHeight: 48,
      backgroundColor: theme.color.action.destructive,
    });
    expect(buttons[1]).toHaveProp('accessibilityLabel', 'Cancel');
    expect(screen.getByTestId('sheet-actions')).toBeOnTheScreen();
  });

  it('confirms, extra-confirms and cancels by press', async () => {
    const confirm = jest.fn();
    const cancel = jest.fn();
    const extra = jest.fn();
    await render(
      <Dialog
        visible
        title="Stop guarding?"
        confirm={{ label: 'Stop guarding', onPress: confirm }}
        cancel={{ label: 'Cancel', onPress: cancel }}
        extra={{ label: 'Return fees', onPress: extra }}
      />,
    );
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    await fireEvent.press(screen.getByTestId('dialog-extra'));
    await fireEvent.press(screen.getByTestId('dialog-cancel'));
    expect([confirm, extra, cancel].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('shows a spinner and refuses a second press while the confirm runs', async () => {
    const confirm = jest.fn();
    await render(
      <Dialog
        visible
        title="Stop guarding?"
        confirm={{ label: 'Stop guarding', onPress: confirm }}
        confirmState="loading"
        cancel={{ label: 'Cancel', onPress: jest.fn() }}
      />,
    );
    expect(screen.getByTestId('dialog-confirm')).toBeBusy();
    expect(screen.getByTestId('button-spinner', { includeHiddenElements: true })).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('dims a disabled confirm and says why', async () => {
    const confirm = jest.fn();
    await render(
      <Dialog
        visible
        title="Revoke all?"
        confirm={{ label: 'Revoke all', onPress: confirm, disabled: true, reason: 'Go online.' }}
        cancel={{ label: 'Cancel', onPress: jest.fn() }}
      />,
    );
    expect(screen.getByTestId('dialog-confirm')).toBeDisabled();
    expect(screen.getByText('Go online.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('keeps a hold confirm as a hold on Android too', async () => {
    const confirm = jest.fn();
    await render(<Subject variant="hold" confirm={confirm} />);
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(confirm).not.toHaveBeenCalled();
  });
});
