import { fireEvent, render, screen } from '@testing-library/react-native';

import { AddressFoundSheet } from './AddressFoundSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

const address = '0x71C9aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa8a3F';

function setup(overrides: Partial<React.ComponentProps<typeof AddressFoundSheet>> = {}) {
  const handlers = { onCopy: jest.fn(), onSend: jest.fn(), onDismiss: jest.fn() };
  const view = (
    <AddressFoundSheet
      visible
      address={address}
      name="Sara"
      copied={false}
      {...handlers}
      {...overrides}
    />
  );
  return { handlers, view };
}

describe('AddressFoundSheet', () => {
  it('names a contact, shortens the address and says it is in the address book', async () => {
    await render(setup().view);
    expect(screen.getByRole('header', { name: 'Address found' })).toBeOnTheScreen();
    expect(screen.getByText('Sara')).toBeOnTheScreen();
    expect(screen.getByText('0x71C9…8a3F · in your address book')).toBeOnTheScreen();
    expect(screen.getByText('Send to Sara')).toBeOnTheScreen();
  });

  it('calls an address nobody has sent to new, and offers Send here', async () => {
    await render(setup({ name: null }).view);
    expect(screen.getByText('New address')).toBeOnTheScreen();
    expect(screen.getByText("0x71C9…8a3F · you've never sent here")).toBeOnTheScreen();
    expect(screen.getByText('Send here')).toBeOnTheScreen();
  });

  it('copies and sends through the two buttons', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByText('Copy'));
    expect(handlers.onCopy).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('Send to Sara'));
    expect(handlers.onSend).toHaveBeenCalledTimes(1);
  });

  it('says Copied once it has copied', async () => {
    await render(setup({ copied: true }).view);
    expect(screen.getByText('Copied')).toBeOnTheScreen();
  });

  it('dismisses from the close button', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByTestId('sheet-close'));
    expect(handlers.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('reads the card as one phrase', async () => {
    await render(setup().view);
    expect(screen.getByLabelText('Sara, 0x71C9…8a3F · in your address book')).toBeOnTheScreen();
  });
});
