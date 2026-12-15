import { fireEvent, render, screen } from '@testing-library/react-native';

import { PermissionState, permissionVariants } from './PermissionState';

const copy = {
  'camera-undetermined': ['Allow the camera to scan', 'Allow camera'],
  'camera-denied': ['Camera is off for Vigil', 'Open settings'],
  'notifications-denied': ['Notifications are off', 'Open settings'],
  'file-denied': ['No file chosen', 'Choose a file'],
} as const;

describe('PermissionState', () => {
  it.each(permissionVariants)('%s shows its title and its action', async (variant) => {
    await render(<PermissionState variant={variant} onAction={jest.fn()} />);
    expect(screen.getByRole('header', { name: copy[variant][0] })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: copy[variant][1] })).toBeOnTheScreen();
  });

  it.each(permissionVariants)('%s runs its action once', async (variant) => {
    const onAction = jest.fn();
    await render(<PermissionState variant={variant} onAction={onAction} />);
    await fireEvent.press(screen.getByRole('button', { name: copy[variant][1] }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('offers to paste instead only when the camera is blocked', async () => {
    const onAlternative = jest.fn();
    const view = await render(
      <PermissionState
        variant="camera-denied"
        onAction={jest.fn()}
        onAlternative={onAlternative}
      />,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Paste instead' }));
    expect(onAlternative).toHaveBeenCalledTimes(1);
    await view.rerender(
      <PermissionState
        variant="notifications-denied"
        onAction={jest.fn()}
        onAlternative={onAlternative}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Paste instead' })).toBeNull();
  });

  it('says why the camera is wanted in plain words', async () => {
    await render(<PermissionState variant="camera-undetermined" onAction={jest.fn()} />);
    expect(
      screen.getByText('Vigil uses it only to read QR codes. Nothing is saved or sent.'),
    ).toBeOnTheScreen();
  });
});
