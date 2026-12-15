import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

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

describe('Banner variants', () => {
  it.each(bannerVariants)('%s shows icon, title and one line of text', async (variant) => {
    await render(<Banner variant={variant} title="Title here" message="One line of detail." />);
    expect(screen.getByText('Title here')).toBeOnTheScreen();
    expect(screen.getByText('One line of detail.')).toBeOnTheScreen();
    expect(screen.getByTestId('banner')).toHaveStyle({ backgroundColor: background[variant] });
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
    expect(screen.getByTestId('banner-spinner', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.queryByText('Retry')).toBeNull();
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
    expect(screen.getByRole('button', { name: 'Fix it' })).toHaveStyle({
      minHeight: theme.size['touch-min-ios'],
    });
  });
});

describe('Banner dismissal', () => {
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
