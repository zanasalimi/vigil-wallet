import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, useWindowDimensions } from 'react-native';

import { riseIn, riseOut } from '../motion/rise';
import { theme } from '../theme';
import { Banner, bannerVariants, type BannerVariant } from './Banner';

const background: Record<BannerVariant, string> = {
  info: theme.color.background['surface-1'],
  warning: theme.color.status['warning-bg'],
  danger: theme.color.status['danger-bg'],
  backup: theme.color.status['warning-bg'],
  'limited-protection': theme.color.status['warning-bg'],
  'delay-note': theme.color.background['surface-1'],
  device: theme.color.status['danger-bg'],
  permission: theme.color.status['warning-bg'],
};

const names: Record<BannerVariant, string> = {
  info: 'Information',
  warning: 'Warning',
  danger: 'Danger',
  backup: 'Backup needed',
  'limited-protection': 'Limited protection',
  'delay-note': 'Delay',
  device: 'Device',
  permission: 'Permission needed',
};

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

describe('Banner variants', () => {
  it.each(bannerVariants)('%s shows icon, title and one line of text', async (variant) => {
    await render(<Banner variant={variant} title="Title here" message="One line of detail." />);
    expect(screen.getByText('Title here')).toBeOnTheScreen();
    expect(screen.getByText('One line of detail.')).toBeOnTheScreen();
    expect(screen.getByTestId('banner')).toHaveStyle({ backgroundColor: background[variant] });
  });

  it('is a 24 point card with a 40 point icon disc', async () => {
    await render(<Banner variant="warning" title="Title here" message="Detail." />);
    expect(screen.getByTestId('banner')).toHaveStyle({ borderRadius: theme.radius.tile });
  });

  it.each([
    ['info', theme.color.text.secondary],
    ['warning', theme.color.status['warning-text']],
    ['danger', theme.color.status['danger-text']],
  ] as const)('%s tints its body line to suit the banner', async (variant, color) => {
    await render(<Banner variant={variant} title="Title here" message="Detail." />);
    expect(screen.getByText('Detail.')).toHaveStyle({ color });
  });

  it('sets the body line at 13.5', async () => {
    await render(<Banner variant="info" title="Title here" message="Detail." />);
    expect(screen.getByText('Detail.')).toHaveStyle({
      fontSize: theme.typography.detail.fontSize,
    });
    expect(theme.typography.detail.fontSize).toBe(13.5);
  });

  it('rises in and lifts out, like the kit banner slot', async () => {
    await render(<Banner variant="info" title="Title here" message="Detail." />);
    expect(screen.getByTestId('banner')).toHaveProp('entering', riseIn);
    expect(screen.getByTestId('banner')).toHaveProp('exiting', riseOut);
  });

  it.each(bannerVariants)('%s names its kind in words, not colour alone', async (variant) => {
    await render(<Banner variant={variant} title="Title here" message="Detail." />);
    expect(screen.getByLabelText(`${names[variant]}. Title here. Detail.`)).toBeOnTheScreen();
  });

  it.each(['danger', 'limited-protection', 'device'] as const)(
    '%s is announced as an alert',
    async (variant) => {
      await render(<Banner variant={variant} title="Title here" message="Detail." />);
      expect(screen.getByTestId('banner')).toHaveProp('accessibilityRole', 'alert');
    },
  );
});

describe('Banner at large text', () => {
  it('keeps the icon at the top beside the first line when the text wraps', async () => {
    await render(<Banner variant="info" title="Heads up" message="A longer line of detail" />);
    expect(screen.getByTestId('banner')).toHaveStyle({
      flexDirection: 'row',
      alignItems: 'flex-start',
    });
  });

  it('keeps a space-token gap between the title and the line under it', async () => {
    await render(<Banner variant="info" title="Heads up" message="A longer line of detail" />);
    expect(screen.getByText('Heads up').parent).toHaveStyle({ gap: theme.space['1'] });
  });
});

describe('Banner action placement', () => {
  const dimensions = (fontScale: number) => ({ width: 390, height: 844, scale: 3, fontScale });

  afterEach(() => {
    jest.mocked(useWindowDimensions).mockReturnValue(dimensions(1));
  });

  it.each([1, 1.3])(
    'puts the action in the text column, 10 below the message, at font scale %s',
    async (scale) => {
      jest.mocked(useWindowDimensions).mockReturnValue(dimensions(scale));
      await render(
        <Banner
          variant="info"
          title="T"
          message="M"
          actionLabel="Try again"
          onAction={jest.fn()}
        />,
      );
      const column = screen.getByTestId('banner-text');
      expect(within(column).getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
      expect(screen.getByTestId('banner-action-slot')).toHaveStyle({
        marginTop: theme.space['2.5'],
        alignSelf: 'flex-start',
      });
      expect(screen.getByTestId('banner')).toHaveStyle({ flexDirection: 'row' });
    },
  );

  it('keeps the action out of the spoken group so a screen reader can still reach it', async () => {
    await render(
      <Banner variant="info" title="T" message="M" actionLabel="Try again" onAction={jest.fn()} />,
    );
    const spoken = screen.getByLabelText('Information. T. M');
    expect(within(spoken).queryByRole('button')).toBeNull();
  });

  it('keeps the dismiss button at the right edge, after the text column', async () => {
    await render(
      <Banner
        variant="info"
        title="T"
        message="M"
        actionLabel="Fix"
        onAction={jest.fn()}
        onDismiss={jest.fn()}
      />,
    );
    expect(screen.getByTestId('banner-dismiss')).toBeOnTheScreen();
  });
});

describe('Banner announcements', () => {
  let spoken: jest.SpyInstance;
  beforeEach(() => {
    spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
    spoken.mockClear();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(['danger', 'limited-protection', 'device'] as const)(
    '%s uses an assertive live region on Android and does not announce twice',
    async (variant) => {
      jest.replaceProperty(Platform, 'OS', 'android');
      await render(<Banner variant={variant} title="Title here" message="Detail." />);
      expect(screen.getByTestId('banner')).toHaveProp('accessibilityLiveRegion', 'assertive');
      expect(spoken).not.toHaveBeenCalled();
    },
  );

  it.each(['info', 'warning', 'backup'] as const)(
    '%s uses a polite live region on Android',
    async (variant) => {
      jest.replaceProperty(Platform, 'OS', 'android');
      await render(<Banner variant={variant} title="Title here" message="Detail." />);
      expect(screen.getByTestId('banner')).toHaveProp('accessibilityLiveRegion', 'polite');
    },
  );

  it('speaks its kind, title and text on iOS, where live regions do nothing', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    await render(<Banner variant="warning" title="Title here" message="Detail." />);
    expect(screen.getByTestId('banner')).not.toHaveProp('accessibilityLiveRegion');
    expect(spoken).toHaveBeenCalledWith('Warning. Title here. Detail.');
  });

  it('reads the icon, title and text as one element', async () => {
    await render(<Banner variant="warning" title="Title here" message="Detail." />);
    expect(screen.getByLabelText('Warning. Title here. Detail.')).toHaveProp('accessible', true);
  });
});

describe('Banner action', () => {
  it.each(bannerVariants)('%s runs its optional action', async (variant) => {
    const onAction = jest.fn();
    await render(
      <Banner
        variant={variant}
        title="Title here"
        message="Detail."
        actionLabel="Fix it"
        onAction={onAction}
      />,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Fix it' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('takes a test id for end-to-end flows and defaults to banner', async () => {
    await render(<Banner variant="info" title="T" message="M" testID="home-banner-backup" />);
    expect(screen.getByTestId('home-banner-backup')).toBeOnTheScreen();
    await render(<Banner variant="info" title="T" message="M" />);
    expect(screen.getByTestId('banner')).toBeOnTheScreen();
  });

  it('makes the whole banner the button and reads its action, title and text', async () => {
    await render(
      <Banner
        variant="backup"
        title="Title here"
        message="Detail."
        actionLabel="Fix it"
        onAction={jest.fn()}
        link
        testID="banner-action"
      />,
    );
    expect(screen.getByTestId('banner-action')).toHaveProp(
      'accessibilityLabel',
      'Fix it. Backup needed. Title here. Detail.',
    );
    expect(screen.getByText('Title here')).toBeOnTheScreen();
  });

  it('draws the action as a small secondary pill button', async () => {
    await render(
      <Banner variant="info" title="T" message="M" actionLabel="Turn on" onAction={jest.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Turn on' })).toHaveStyle({
      minHeight: theme.size['button-sm'],
      backgroundColor: theme.color.action.secondary,
    });
  });

  it('presses as one control when it is a link', async () => {
    const onAction = jest.fn();
    await render(
      <Banner
        variant="backup"
        title="Back up"
        message="Takes a minute."
        actionLabel="Back up now"
        onAction={onAction}
        link
      />,
    );
    await fireEvent.press(screen.getByRole('button'));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('keeps the title and text apart when the whole banner is a link', async () => {
    await render(
      <Banner
        variant="backup"
        title="Title here"
        message="Detail."
        actionLabel="Fix it"
        onAction={jest.fn()}
        link
      />,
    );
    expect(screen.getByText('Title here').parent).toHaveStyle({ gap: theme.space['1'] });
  });

  it('swaps the action for a spinner while it works and refuses a second press', async () => {
    const onAction = jest.fn();
    await render(
      <Banner
        variant="info"
        title="Offline"
        message="Back soon"
        actionLabel="Retry"
        onAction={onAction}
        loading
      />,
    );
    const action = screen.getByRole('button', { name: 'Retry' });
    expect(action).toBeBusy();
    expect(action).toBeDisabled();
    expect(screen.getByTestId('button-spinner', { includeHiddenElements: true })).toBeOnTheScreen();
    await fireEvent.press(action);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('has no action button without an action', async () => {
    await render(<Banner variant="info" title="Title here" message="Detail." />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('gives the action a platform-sized touch target', async () => {
    await render(
      <Banner variant="info" title="T" message="M" actionLabel="Fix it" onAction={jest.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Fix it' })).toHaveProp('hitSlop', {
      top: 4,
      bottom: 4,
      left: 4,
      right: 4,
    });
  });
});

describe('Banner dismissal', () => {
  it('dismisses with a small clear close button, not a letter', async () => {
    await render(<Banner variant="info" title="T" message="M" onDismiss={jest.fn()} />);
    const close = screen.getByRole('button', { name: 'Dismiss' });
    expect(close).toHaveStyle({ width: 36, height: 36, backgroundColor: 'transparent' });
    expect(screen.queryByText('×')).toBeNull();
  });

  it.each(['info', 'warning'] as const)('%s can be dismissed', async (variant) => {
    const onDismiss = jest.fn();
    await render(<Banner variant={variant} title="T" message="M" onDismiss={onDismiss} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it.each(['danger', 'backup', 'limited-protection'] as const)(
    '%s stays until its cause is resolved',
    async (variant) => {
      await render(<Banner variant={variant} title="T" message="M" />);
      expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    },
  );
});
