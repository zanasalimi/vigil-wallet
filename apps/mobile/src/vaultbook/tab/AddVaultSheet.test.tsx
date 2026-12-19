import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { AddVaultSheet, navigateAfterSheetMs } from './AddVaultSheet';

async function setup() {
  const props = {
    visible: true,
    onDismiss: jest.fn(),
    onCreate: jest.fn(),
    onAddExisting: jest.fn(),
  };
  const view = await render(<AddVaultSheet {...props} />);
  return { props, ...view };
}

describe('AddVaultSheet', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('has the title and two rows with no subtitle', async () => {
    await setup();
    expect(await screen.findByText('Add a vault')).toBeOnTheScreen();
    expect(screen.getByText('Create a vault')).toBeOnTheScreen();
    expect(screen.getByText('Add an existing vault')).toBeOnTheScreen();
  });

  it('closes first and goes on once the sheet has left', async () => {
    const { props } = await setup();
    await fireEvent.press(await screen.findByTestId('vault-add-existing'));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
    expect(props.onAddExisting).not.toHaveBeenCalled();
    await act(() => {
      jest.advanceTimersByTime(navigateAfterSheetMs - 1);
    });
    expect(props.onAddExisting).not.toHaveBeenCalled();
    await act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(props.onAddExisting).toHaveBeenCalledTimes(1);
    expect(props.onCreate).not.toHaveBeenCalled();
  });

  it('does not navigate if the screen goes away first', async () => {
    const { props, unmount } = await setup();
    await fireEvent.press(await screen.findByTestId('vault-add-create'));
    await unmount();
    await act(() => {
      jest.advanceTimersByTime(navigateAfterSheetMs);
    });
    expect(props.onCreate).not.toHaveBeenCalled();
  });
});
