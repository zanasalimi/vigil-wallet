import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { AppText } from './AppText';
import { Disclosure } from './Disclosure';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));
jest.mock('./useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

describe('Disclosure', () => {
  it('keeps its content closed until asked, and says so', async () => {
    await render(
      <Disclosure label="Details">
        <AppText>Gas limit</AppText>
      </Disclosure>,
    );
    const toggle = screen.getByRole('button', { name: 'Details' });
    expect(toggle).toBeCollapsed();
    expect(screen.queryByText('Gas limit')).toBeNull();
  });

  it('always states its height, so a height left over from the opening spring cannot stay', async () => {
    await render(
      <Disclosure label="Details">
        <AppText>Gas limit</AppText>
      </Disclosure>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    const clip = screen.getByTestId('disclosure-content');
    await fireEvent(clip.children[0] as never, 'layout', {
      nativeEvent: { layout: { height: 24, width: 100, x: 0, y: 0 } },
    });
    expect(StyleSheet.flatten(clip.props.style as never)).toHaveProperty('height');
  });

  it('opens and closes with a selection tick, and speaks the new state', async () => {
    await render(
      <Disclosure label="Details">
        <AppText>Gas limit</AppText>
      </Disclosure>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Gas limit')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Details' })).toBeExpanded();
    expect(haptic).toHaveBeenCalledWith('selection');
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    await waitFor(() => {
      expect(screen.queryByText('Gas limit')).toBeNull();
    });
  });

  it('keeps the content mounted while it folds away', async () => {
    await render(
      <Disclosure label="Details" initiallyOpen>
        <AppText>Gas limit</AppText>
      </Disclosure>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByRole('button', { name: 'Details' })).toBeCollapsed();
    expect(screen.getByText('Gas limit')).toBeOnTheScreen();
  });

  it('can start open', async () => {
    await render(
      <Disclosure label="Details" initiallyOpen>
        <AppText>Gas limit</AppText>
      </Disclosure>,
    );
    expect(screen.getByText('Gas limit')).toBeOnTheScreen();
  });
});
