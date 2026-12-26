import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';

import { mockBackButton } from '../../test/backButton';
import { Overlay, OverlayProvider } from './Overlay';

afterEach(() => {
  jest.restoreAllMocks();
});

function Toggle({
  onClose = jest.fn(),
  label = 'Panel',
}: {
  onClose?: () => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        testID="trigger"
        onPress={() => {
          setOpen((value) => !value);
        }}
      >
        <Text>Open</Text>
      </Pressable>
      {open ? (
        <Overlay
          onRequestClose={() => {
            onClose();
            setOpen(false);
          }}
        >
          <Text>{label}</Text>
        </Overlay>
      ) : null}
    </>
  );
}

let mounts = 0;
function Counted() {
  useEffect(() => {
    mounts += 1;
  }, []);
  return <Text>content</Text>;
}

describe('Overlay', () => {
  it('leaves the content behind mounted and a real native view when something opens', async () => {
    mounts = 0;
    await render(
      <OverlayProvider>
        <Counted />
        <Toggle />
      </OverlayProvider>,
    );
    const before = screen.getByText('content');
    await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
    await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
    expect(mounts).toBe(1);
    expect(screen.getByText('content')).toBe(before);
    expect(screen.getByTestId('overlay-content', { includeHiddenElements: true })).toHaveProp(
      'collapsable',
      false,
    );
  });

  it('draws in place when there is no provider', async () => {
    await render(<Toggle />);
    await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
    expect(screen.getByText('Panel')).toBeOnTheScreen();
  });

  it('draws inside the provider, in a layer above the content', async () => {
    await render(
      <OverlayProvider>
        <Toggle />
      </OverlayProvider>,
    );
    expect(screen.queryByTestId('overlay-layer')).toBeNull();
    await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
    expect(screen.getByTestId('overlay-layer')).toBeOnTheScreen();
    expect(screen.getByText('Panel')).toBeOnTheScreen();
  });

  it('opens again on every tap, including quick open, close, open', async () => {
    await render(
      <OverlayProvider>
        <Toggle />
      </OverlayProvider>,
    );
    for (let round = 0; round < 4; round += 1) {
      await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
      expect(screen.getByText('Panel')).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
      expect(screen.queryByText('Panel')).toBeNull();
    }
    await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
    expect(screen.getByText('Panel')).toBeOnTheScreen();
  });

  it('hides what is behind it from screen readers and traps focus in the layer', async () => {
    await render(
      <OverlayProvider>
        <Toggle />
      </OverlayProvider>,
    );
    await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
    expect(screen.getByTestId('overlay-layer')).toHaveProp('accessibilityViewIsModal', true);
    expect(screen.queryByTestId('trigger')).toBeNull();
  });

  it('closes the top overlay on Android back, and only that one', async () => {
    const pressBack = mockBackButton();
    const lower = jest.fn();
    const upper = jest.fn();
    await render(
      <OverlayProvider>
        <Toggle onClose={lower} label="Lower" />
        <Toggle onClose={upper} label="Upper" />
      </OverlayProvider>,
    );
    const [first, second] = screen.getAllByTestId('trigger');
    if (first === undefined || second === undefined) throw new Error('missing triggers');
    await fireEvent.press(first);
    await fireEvent.press(second);
    await act(() => {
      expect(pressBack()).toBe(true);
    });
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
    expect(screen.getByText('Lower')).toBeOnTheScreen();
    expect(screen.queryByText('Upper')).toBeNull();
  });

  it('closes on the iOS escape gesture', async () => {
    const onClose = jest.fn();
    await render(
      <OverlayProvider>
        <Toggle onClose={onClose} />
      </OverlayProvider>,
    );
    await fireEvent.press(screen.getByTestId('trigger', { includeHiddenElements: true }));
    await fireEvent(screen.getByTestId('overlay-layer'), 'accessibilityEscape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
