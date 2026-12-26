import { fireEvent, render, screen } from '@testing-library/react-native';
import { rowSettingLines } from './metrics';
import { PixelRatio, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from 'react-native';

import { theme } from '../theme';
import { fontFamilyFor } from '../theme/fonts';
import { haptic } from './haptics';
import { Row, rowStates, rowVariants, swipeArmed, type RowVariant } from './Row';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.mocked(haptic).mockClear();
});

const leading = <Text>L</Text>;

describe('Row content by variant', () => {
  it.each(['token', 'transaction'] as const)(
    '%s shows title, subtitle, value and sub-value',
    async (variant: RowVariant) => {
      await render(
        <Row
          variant={variant}
          leading={leading}
          title="Ether"
          subtitle="Ethereum"
          value="1.25 ETH"
          subValue="$4,250.00"
        />,
      );
      expect(screen.getByText('Ether')).toBeOnTheScreen();
      expect(screen.getByText('Ethereum')).toBeOnTheScreen();
      expect(screen.getByText('1.25 ETH')).toBeOnTheScreen();
      expect(screen.getByText('$4,250.00')).toBeOnTheScreen();
      expect(screen.getByText('L', { includeHiddenElements: true })).toBeOnTheScreen();
    },
  );

  it('transaction tints a sent amount with text as well as colour', async () => {
    await render(<Row variant="transaction" title="Sent" value="-0.5 ETH" valueTone="negative" />);
    expect(screen.getByText('-0.5 ETH')).toHaveStyle({ color: theme.color.text.primary });
  });

  it('transaction tints a received amount green with its plus sign', async () => {
    await render(
      <Row variant="transaction" title="Received" value="+0.5 ETH" valueTone="positive" />,
    );
    expect(screen.getByText('+0.5 ETH')).toHaveStyle({ color: theme.color.status.safe });
  });

  it('approval shows an unlimited amount in danger colour with the word', async () => {
    await render(
      <Row
        variant="approval"
        title="USDC"
        subtitle="Uniswap Router"
        value="Unlimited"
        valueTone="danger"
        onRevoke={jest.fn()}
      />,
    );
    expect(screen.getByText('Unlimited')).toHaveStyle({ color: theme.color.status.danger });
  });

  it('contact shows a name and an address and no value column', async () => {
    await render(<Row variant="contact" leading={leading} title="Mum" subtitle="0x1234…abcd" />);
    expect(screen.getByText('Mum')).toBeOnTheScreen();
    expect(screen.getByText('0x1234…abcd')).toBeOnTheScreen();
  });

  it('sets a settings row tighter than a list row', async () => {
    await render(<Row variant="setting" surface="card" title="Backup" subtitle="Words and file" />);
    expect(screen.getByText('Backup')).toHaveStyle({ lineHeight: rowSettingLines.title });
    expect(screen.getByText('Words and file')).toHaveStyle({
      lineHeight: rowSettingLines.subtitle,
    });
  });

  it('sets a contact row name in semibold, as the account card does', async () => {
    await render(<Row variant="contact" surface="card" title="Main" subtitle="0x8F3a…4e2B" />);
    expect(screen.getByText('Main')).toHaveStyle({
      fontFamily: fontFamilyFor(theme.typography.body.fontFamily, '600'),
    });
  });

  it('contact shows a chevron only when it can be pressed', async () => {
    const { rerender } = await render(<Row variant="contact" title="Mum" subtitle="0x1234…abcd" />);
    expect(screen.queryByTestId('row-chevron', { includeHiddenElements: true })).toBeNull();
    await rerender(
      <Row variant="contact" title="Mum" subtitle="0x1234…abcd" onPress={jest.fn()} />,
    );
    expect(screen.getByTestId('row-chevron', { includeHiddenElements: true })).toBeTruthy();
  });

  it('contact swaps the chevron for a pencil while it can be edited', async () => {
    await render(
      <Row variant="contact" title="Mum" subtitle="0x1234…abcd" onPress={jest.fn()} editable />,
    );
    expect(screen.getByTestId('row-pencil', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('row-chevron', { includeHiddenElements: true })).toBeNull();
  });

  it('navigation shows a chevron and is pressable', async () => {
    const onPress = jest.fn();
    await render(<Row variant="navigation" title="Security" onPress={onPress} />);
    expect(screen.getByTestId('row-chevron', { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Security' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('offers press and hold with a tick and as a screen reader action', async () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    await render(
      <Row
        variant="navigation"
        title="Token"
        onPress={onPress}
        onLongPress={onLongPress}
        longPressLabel="Hide this token"
        testID="held"
      />,
    );
    await fireEvent(screen.getByTestId('held'), 'longPress');
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    expect(haptic).toHaveBeenCalledWith('selection');
    expect(screen.getByTestId('held').props['accessibilityActions']).toEqual([
      { name: 'longpress', label: 'Hide this token' },
    ]);
  });

  it('setting with a chevron navigates', async () => {
    const onPress = jest.fn();
    await render(<Row variant="setting" title="Currency" control="chevron" onPress={onPress} />);
    expect(screen.getByTestId('row-chevron', { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Currency' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('setting with a switch exposes it as one switch and toggles from the whole row', async () => {
    const onChange = jest.fn();
    await render(
      <Row
        variant="setting"
        title="Alerts"
        control="switch"
        checked={false}
        onCheckedChange={onChange}
      />,
    );
    const row = screen.getByRole('switch', { name: 'Alerts' });
    expect(row).not.toBeChecked();
    await fireEvent.press(row);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(haptic).toHaveBeenCalledWith('toggle');
  });

  it('draws the off switch track at 3:1 against the canvas', async () => {
    await render(
      <Row variant="setting" title="Alerts" control="switch" onCheckedChange={jest.fn()} />,
    );
    expect(screen.getByTestId('row-switch', { includeHiddenElements: true })).toHaveStyle({
      borderColor: theme.color.border.control,
    });
  });

  it('reads out whether the rows it controls are shown', async () => {
    const { rerender } = await render(
      <Row variant="navigation" title="Hidden" onPress={jest.fn()} expanded={false} />,
    );
    expect(screen.getByRole('button')).toBeCollapsed();
    await rerender(<Row variant="navigation" title="Hidden" onPress={jest.fn()} expanded />);
    expect(screen.getByRole('button')).toBeExpanded();
  });

  it('reports a switch that is on', async () => {
    await render(
      <Row variant="setting" title="Alerts" control="switch" checked onCheckedChange={jest.fn()} />,
    );
    expect(screen.getByRole('switch')).toBeChecked();
  });

  it.each(rowVariants)('%s is at least 68 high on the canvas', async (variant) => {
    await render(<Row variant={variant} title="Title" control="chevron" onRevoke={jest.fn()} />);
    expect(screen.getByTestId('row')).toHaveStyle({ minHeight: 68 });
  });

  it.each(rowVariants)('%s centres its content when taller than it', async (variant) => {
    // With wrapping on, lines pack at the top of a tall row unless the cross axis is centred.
    await render(<Row variant={variant} title="Title" control="chevron" surface="card" />);
    expect(screen.getByTestId('row')).toHaveStyle({ alignContent: 'center' });
  });

  it('sits on its own card, 76 high with no bleed, when plated', async () => {
    await render(<Row variant="approval" title="Title" plate onRevoke={jest.fn()} />);
    expect(screen.getByTestId('row')).toHaveStyle({
      minHeight: 76,
      backgroundColor: theme.color.background['surface-1'],
      marginHorizontal: 0,
    });
  });

  it('lets a short value sit beside the title inside a group card', async () => {
    await render(<Row variant="setting" surface="card" title="Withdraw" value="Waits 48 hours" />);
    expect(screen.getByTestId('row-main')).toHaveStyle({ minWidth: '45%' });
  });

  it('is 60 high when dense, as the rows of the review card are', async () => {
    await render(<Row variant="transaction" title="Title" dense />);
    expect(screen.getByTestId('row')).toHaveStyle({ minHeight: 60 });
  });

  it.each(rowVariants)(
    '%s is at least 58 high inside a group card, 68 for a contact',
    async (variant) => {
      await render(<Row variant={variant} title="Title" control="chevron" surface="card" />);
      expect(screen.getByTestId('row')).toHaveStyle({ minHeight: variant === 'contact' ? 68 : 58 });
    },
  );

  it.each(rowVariants)('%s is not pressable without a handler', async (variant) => {
    await render(<Row variant={variant} title="Title" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Row on one line', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps a long value beside the title instead of dropping it under', async () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
    await render(<Row variant="transaction" oneLine title="Network fee" value="Test ETH" />);
    expect(screen.getByTestId('row')).toHaveStyle({ flexWrap: 'nowrap' });
    expect(screen.getByTestId('row-main')).toHaveStyle({ minWidth: 0 });
  });

  it('wraps again at large text sizes, where one line would not fit', async () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    await render(<Row variant="transaction" oneLine title="Network fee" value="Test ETH" />);
    expect(screen.getByTestId('row')).toHaveStyle({ flexWrap: 'wrap' });
  });
});

describe('Row value that changes', () => {
  it('keeps room for the longest value it may show, so the label column does not move', async () => {
    await render(
      <Row
        variant="setting"
        surface="card"
        title="Vigil server"
        subtitle="Simulations and risk checks"
        value="Offline"
        valueReserve={['Working', 'Not answering', 'Offline']}
      />,
    );
    expect(screen.getByText('Offline')).toBeOnTheScreen();
    const reserved = screen.getByText('Not answering', { includeHiddenElements: true });
    expect(reserved).toBeOnTheScreen();
    expect(screen.queryByText('Not answering')).toBeNull();
    expect(screen.queryByText('Working')).toBeNull();
  });

  it('keeps the note on one line beside a long value when asked to', async () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
    await render(
      <Row
        variant="setting"
        surface="card"
        fitSubtitle
        title="Vigil server"
        subtitle="Simulations and risk checks"
        value="Not answering"
      />,
    );
    const note = screen.getByText('Simulations and risk checks');
    expect(note.props['numberOfLines']).toBe(1);
    expect(note.props['adjustsFontSizeToFit']).toBe(true);
  });

  it('lets the note wrap when it is not asked to fit', async () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
    await render(<Row variant="setting" surface="card" title="A" subtitle="Long note" value="B" />);
    expect(screen.getByText('Long note').props['numberOfLines']).toBeUndefined();
  });

  it('reads out only the value that is showing', async () => {
    await render(
      <Row
        variant="setting"
        surface="card"
        title="Vigil server"
        value="Offline"
        valueReserve={['Not answering']}
      />,
    );
    expect(screen.getByLabelText('Vigil server, Offline')).toBeOnTheScreen();
  });
});

describe('Row states', () => {
  it.each(rowVariants)('%s default is transparent', async (variant) => {
    await render(<Row variant={variant} title="Title" onPress={jest.fn()} />);
    expect(screen.getByTestId('row')).toHaveStyle({ backgroundColor: 'transparent' });
  });

  it('inside a card, a press lifts to surface-2 so it still shows against the card', async () => {
    await render(
      <Row variant="setting" title="Title" state="pressed" surface="card" onPress={jest.fn()} />,
    );
    expect(screen.getByRole('button')).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
    });
  });

  it.each(rowVariants)('%s pressed steps to a lighter surface', async (variant) => {
    await render(<Row variant={variant} title="Title" state="pressed" onPress={jest.fn()} />);
    expect(screen.getByTestId('row')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
  });

  it('follows a live press', async () => {
    await render(<Row variant="navigation" title="Title" onPress={jest.fn()} />);
    const row = screen.getByRole('button');
    await fireEvent(row, 'pressIn');
    expect(screen.getByTestId('row')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
    await fireEvent(row, 'pressOut');
    expect(screen.getByTestId('row')).toHaveStyle({ backgroundColor: 'transparent' });
  });

  it.each(rowVariants)('%s disabled is dimmed, announced and inert', async (variant) => {
    const onPress = jest.fn();
    await render(
      <Row variant={variant} title="Title" state="disabled" onPress={onPress} control="chevron" />,
    );
    const row = screen.getByTestId('row');
    expect(row).toHaveStyle({ opacity: theme.opacity.disabled });
    expect(row).toBeDisabled();
    await fireEvent.press(row);
    expect(onPress).not.toHaveBeenCalled();
  });

  it.each(rowVariants)('%s loading shows skeletons at the same minimum height', async (variant) => {
    await render(<Row variant={variant} title="Title" subtitle="Sub" value="V" state="loading" />);
    expect(
      screen.getAllByTestId('skeleton', { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0);
    expect(screen.getByTestId('row')).toHaveStyle({ minHeight: 68 });
    expect(screen.queryByText('Title')).toBeNull();
    expect(screen.getByTestId('row')).toBeBusy();
  });

  it('loading rows ignore presses', async () => {
    const onPress = jest.fn();
    await render(<Row variant="navigation" title="T" state="loading" onPress={onPress} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(onPress).not.toHaveBeenCalled();
  });

  it.each(rowStates)('%s state renders', async (state) => {
    await render(<Row variant="token" title="Ether" state={state} />);
    expect(screen.getByTestId('row')).toBeOnTheScreen();
  });
});

describe('Row accessibility', () => {
  it('reads title, subtitle, value and sub-value as one label', async () => {
    await render(
      <Row
        variant="token"
        title="Ether"
        subtitle="Ethereum"
        value="1.25 ETH"
        subValue="$4,250.00"
        onPress={jest.fn()}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Ether, Ethereum, 1.25 ETH, $4,250.00' }),
    ).toBeOnTheScreen();
  });

  it('hides decorative leading content from screen readers', async () => {
    await render(<Row variant="token" title="Ether" leading={leading} onPress={jest.fn()} />);
    expect(screen.getByTestId('row-leading', { includeHiddenElements: true })).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
  });
});

describe('approval swipe to revoke', () => {
  it('arms past 40 percent of the row width, leftwards only', () => {
    expect(swipeArmed(-160, 400)).toBe(true);
    expect(swipeArmed(-159, 400)).toBe(false);
    expect(swipeArmed(0, 400)).toBe(false);
    expect(swipeArmed(300, 400)).toBe(false);
  });

  it('offers revoke as an accessibility action instead of a swipe', async () => {
    const onRevoke = jest.fn();
    await render(
      <Row
        variant="approval"
        title="USDC"
        subtitle="Uniswap"
        onRevoke={onRevoke}
        onPress={jest.fn()}
      />,
    );
    const row = screen.getByRole('button');
    expect(row).toHaveProp('accessibilityActions', [{ name: 'revoke', label: 'Revoke approval' }]);
    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'revoke' } });
    expect(onRevoke).toHaveBeenCalledTimes(1);
  });

  it('shows a revoke layer behind the row', async () => {
    await render(<Row variant="approval" title="USDC" onRevoke={jest.fn()} />);
    expect(screen.getByTestId('row-revoke-layer', { includeHiddenElements: true })).toBeTruthy();
  });

  it('other variants have no revoke layer', async () => {
    await render(<Row variant="token" title="ETH" />);
    expect(screen.queryByTestId('row-revoke-layer', { includeHiddenElements: true })).toBeNull();
  });
});

describe('Row badge', () => {
  it('shows the status word and reads it out with the row', async () => {
    await render(
      <Row
        variant="approval"
        title="0x7a9F…02cE"
        subtitle="500 DAI"
        badge={{ label: 'Not a contract', variant: 'danger' }}
        onPress={jest.fn()}
        testID="r"
      />,
    );
    expect(screen.getByText('Not a contract')).toBeOnTheScreen();
    expect(screen.getByTestId('r')).toHaveProp(
      'accessibilityLabel',
      expect.stringContaining('Not a contract'),
    );
  });
});

describe('Row kit parity', () => {
  it('has a minimum height and padding, never a fixed height', async () => {
    await render(<Row variant="token" title="ETH" value="$12.00" />);
    const style = StyleSheet.flatten(
      screen.getByTestId('row').props['style'] as StyleProp<ViewStyle>,
    );
    expect(style?.minHeight).toBe(68);
    expect(style?.height).toBeUndefined();
    expect(style?.padding).toBe(10);
  });

  it('is a 20 point shape whose touch area bleeds 10 points past the content', async () => {
    await render(<Row variant="token" title="ETH" value="$12.00" />);
    expect(screen.getByTestId('row')).toHaveStyle({ borderRadius: 20, marginHorizontal: -10 });
  });

  it('sits edge to edge inside a group card, which does the clipping', async () => {
    await render(<Row variant="setting" title="Currency" control="chevron" surface="card" />);
    expect(screen.getByTestId('row')).toHaveStyle({
      paddingHorizontal: 16,
      paddingVertical: 12,
    });
    expect(screen.getByTestId('row')).not.toHaveStyle({ marginHorizontal: -10 });
  });

  it('puts the bleed on the swipe wrapper, so it is not clipped', async () => {
    await render(<Row variant="approval" title="USDC" onRevoke={jest.fn()} />);
    expect(screen.getByTestId('row')).toHaveStyle({ marginHorizontal: 0 });
  });

  it('sets a list row title at 16.5 and 600, and its subtitle in the secondary 14', async () => {
    await render(<Row variant="token" title="Ether" subtitle="Ethereum" />);
    expect(screen.getByText('Ether')).toHaveStyle({
      fontSize: theme.typography['row-title'].fontSize,
      fontFamily: fontFamilyFor(theme.typography['row-title'].fontFamily, '600'),
    });
    expect(theme.typography['row-title'].fontSize).toBe(16.5);
    expect(screen.getByText('Ethereum')).toHaveStyle({
      fontSize: theme.typography.subhead.fontSize,
      color: theme.color.text.secondary,
    });
  });

  it('sets a grouped row subtitle in the smaller tertiary line', async () => {
    await render(<Row variant="setting" title="Alerts" subtitle="Push" surface="card" />);
    expect(screen.getByText('Push')).toHaveStyle({
      fontSize: theme.typography.footnote.fontSize,
      color: theme.color.text.tertiary,
    });
  });

  it('shows a drawn chevron, not a letter', async () => {
    await render(<Row variant="navigation" title="Networks" onPress={jest.fn()} />);
    expect(screen.queryByText('\u203a')).toBeNull();
    expect(screen.getByTestId('row-chevron', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('presses with the soft squash the kit gives rows', async () => {
    await render(<Row variant="token" title="ETH" onPress={jest.fn()} />);
    const row = screen.getByTestId('row');
    await fireEvent(row, 'layout', { nativeEvent: { layout: { height: 68, width: 300 } } });
    await fireEvent(row, 'pressIn');
    await fireEvent(row, 'pressOut');
    expect(row).toBeOnTheScreen();
  });

  it('centres the trailing value against the title block', async () => {
    await render(<Row variant="token" title="ETH" value="$12.00" subValue="0.0042 ETH" />);
    expect(screen.getByTestId('row')).toHaveStyle({ alignItems: 'center' });
  });

  it('sets money in tabular figures and never shrinks it', async () => {
    await render(<Row variant="token" title="ETH" value="$12,480.52" />);
    expect(screen.getByText('$12,480.52')).toHaveStyle({
      fontVariant: ['tabular-nums'],
      flexShrink: 0,
    });
  });

  it('lets the value drop under the title when it would take too much of the row', async () => {
    await render(<Row variant="token" title="Ether" value="$12,480.52" />);
    expect(screen.getByTestId('row')).toHaveStyle({ flexWrap: 'wrap' });
  });

  it('labels the swipe layer before it arms', async () => {
    await render(<Row variant="approval" title="USDC" onRevoke={jest.fn()} />);
    expect(screen.getByText('Swipe to revoke', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('draws the setting switch with the kit switch, not the platform one', async () => {
    await render(
      <Row variant="setting" title="Alerts" control="switch" onCheckedChange={jest.fn()} />,
    );
    expect(screen.getByTestId('row-switch-knob', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('Row sub-value tone and spoken context', () => {
  it('tints the sub-value green or red and leaves the default alone', async () => {
    const { rerender } = await render(
      <Row
        variant="token"
        leading={leading}
        title="Ether"
        value="$1"
        subValue="+2.10%"
        subValueTone="positive"
      />,
    );
    expect(screen.getByText('+2.10%')).toHaveStyle({ color: theme.color.status.safe });
    await rerender(
      <Row
        variant="token"
        leading={leading}
        title="Ether"
        value="$1"
        subValue="-1.42%"
        subValueTone="danger"
      />,
    );
    expect(screen.getByText('-1.42%')).toHaveStyle({ color: theme.color.status.danger });
    await rerender(
      <Row variant="token" leading={leading} title="Ether" value="$1" subValue="0.00%" />,
    );
    expect(screen.getByText('0.00%')).not.toHaveStyle({ color: theme.color.status.safe });
  });

  it('reads the context after the title without drawing it', async () => {
    await render(
      <Row
        variant="token"
        leading={leading}
        title="USD Coin"
        spokenContext="Base"
        subtitle="12 USDC"
        testID="r"
      />,
    );
    expect(screen.getByTestId('r')).toHaveProp('accessibilityLabel', 'USD Coin, Base, 12 USDC');
    expect(screen.queryByText('Base')).toBeNull();
  });
});

describe('Row grouped value tone', () => {
  it('reads a danger value in the danger colour on a card row', async () => {
    await render(
      <Row
        variant="setting"
        surface="card"
        title="Device check"
        value="Modified"
        valueTone="danger"
      />,
    );
    expect(screen.getByText('Modified')).toHaveStyle({ color: theme.color.status.danger });
  });
});
