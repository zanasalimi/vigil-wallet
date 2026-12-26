import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { sendCopy } from '../../copy/send';
import { theme } from '../../theme';
import { ContactSheet, type ContactSheetProps } from './ContactSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../components/haptics', () => ({ haptic: jest.fn() }));
let mockReducedMotion = false;
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => mockReducedMotion,
  useScreenReaderEnabled: () => false,
}));

const address = '0x4ba27CE09d13f5A6b8C2d4e6F8A0B1C3D5E79E1F';
const copy = sendCopy.contacts;
const holdMs = theme.motion.duration['hold-to-confirm'];
// The kit shows Saving for 800 ms, then Saved for 100 ms before the sheet closes.
const savingMs = 800;
const savedMs = 100;

beforeEach(() => {
  mockReducedMotion = false;
});

function props(over: Partial<ContactSheetProps> = {}): ContactSheetProps {
  return {
    visible: true,
    mode: 'save',
    address,
    lookalike: null,
    onSave: jest.fn(),
    onDismiss: jest.fn(),
    ...over,
  };
}

const nameField = () => screen.getByLabelText(copy.name);

describe('ContactSheet saving a new contact', () => {
  it('shows the identicon and the checksum short address, read only, under the title', async () => {
    await render(<ContactSheet {...props()} />);
    expect(screen.getByText(copy.saveTitle)).toBeOnTheScreen();
    expect(screen.getByTestId('contact-identicon', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('0x4ba2\u20269E1F')).toBeOnTheScreen();
    expect(screen.getByText(copy.sameEverywhere)).toBeOnTheScreen();
  });

  it('starts with Save off and says what is needed', async () => {
    await render(<ContactSheet {...props()} />);
    expect(screen.getByText(copy.nameHelp)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled();
    expect(screen.getByPlaceholderText(copy.notePlaceholder)).toBeOnTheScreen();
    expect(screen.getByText(copy.note, { includeHiddenElements: true })).toBeTruthy();
  });

  it('keeps Save off for a name of only spaces', async () => {
    await render(<ContactSheet {...props()} />);
    await fireEvent.changeText(nameField(), '    ');
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled();
    expect(screen.getByText(copy.nameHelp)).toBeOnTheScreen();
  });

  it('counts the characters, morphs Saving then Saved, and saves the name and note', async () => {
    jest.useFakeTimers();
    const onSave = jest.fn();
    await render(<ContactSheet {...props({ onSave })} />);
    await fireEvent.changeText(nameField(), '  Coinbase deposit 2 ');
    expect(screen.getByText(copy.nameCount(18, 24))).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText(copy.note), 'your exchange');
    await fireEvent.press(screen.getByRole('button', { name: copy.save }));
    expect(screen.getByRole('button', { name: copy.saving })).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(savingMs);
    });
    expect(screen.getByRole('button', { name: copy.savedLabel })).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(savedMs);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ name: 'Coinbase deposit 2', note: 'your exchange' });
    jest.useRealTimers();
  });

  it('saves at once, with no morph, when motion is reduced', async () => {
    mockReducedMotion = true;
    const onSave = jest.fn();
    await render(<ContactSheet {...props({ onSave })} />);
    await fireEvent.changeText(nameField(), 'Mom');
    await fireEvent.press(screen.getByRole('button', { name: copy.save }));
    expect(onSave).toHaveBeenCalledWith({ name: 'Mom', note: '' });
    expect(screen.queryByRole('button', { name: copy.saving })).toBeNull();
  });

  it('allows exactly 24 characters and refuses 25 with words, not colour alone', async () => {
    await render(<ContactSheet {...props()} />);
    await fireEvent.changeText(nameField(), 'x'.repeat(24));
    expect(screen.getByRole('button', { name: copy.save })).toBeEnabled();
    await fireEvent.changeText(nameField(), 'x'.repeat(25));
    expect(screen.getByText(copy.nameTooLong(24))).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled();
  });

  it('shows a refusal from the store under the name', async () => {
    await render(<ContactSheet {...props({ problem: copy.duplicate('Mom') })} />);
    expect(screen.getByText(copy.duplicate('Mom'))).toBeOnTheScreen();
  });

  it('has no Remove row when the contact is new', async () => {
    await render(<ContactSheet {...props()} />);
    expect(screen.queryByText(copy.remove)).toBeNull();
  });
});

describe('ContactSheet saving a look-alike', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('warns in red words and asks for a hold instead of a tap', async () => {
    await render(<ContactSheet {...props({ lookalike: { label: 'Sara' } })} />);
    expect(screen.getByText(copy.lookalike('Sara'))).toBeOnTheScreen();
    expect(screen.getByText(copy.lookalikeBody('Sara'))).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: copy.save })).toBeNull();
    expect(screen.getByRole('button', { name: copy.saveAnyway })).toBeOnTheScreen();
  });

  it('keeps the hold off until the name is valid, and does not save on a short press', async () => {
    const onSave = jest.fn();
    await render(<ContactSheet {...props({ onSave, lookalike: { label: 'Sara' } })} />);
    const hold = screen.getByRole('button', { name: copy.saveAnyway });
    expect(hold).toBeDisabled();
    await fireEvent.changeText(nameField(), 'Fake Sara');
    await fireEvent(hold, 'pressIn');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs - 100);
    });
    await fireEvent(hold, 'pressOut');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('saves once the hold completes', async () => {
    const onSave = jest.fn();
    await render(<ContactSheet {...props({ onSave, lookalike: { label: 'Sara' } })} />);
    await fireEvent.changeText(nameField(), 'Fake Sara');
    const hold = screen.getByRole('button', { name: copy.saveAnyway });
    await fireEvent(hold, 'pressIn');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs + 50);
    });
    await fireEvent(hold, 'pressOut');
    expect(onSave).toHaveBeenCalledWith({ name: 'Fake Sara', note: '' });
  });
});

describe('ContactSheet editing', () => {
  const edit = (over: Partial<ContactSheetProps> = {}) =>
    props({
      mode: 'edit',
      initial: { name: 'Mom', note: 'home' },
      onRemove: jest.fn(),
      ...over,
    });

  it('opens with the saved name and note, and Save off until something changes', async () => {
    await render(<ContactSheet {...edit()} />);
    expect(screen.getByText(copy.editTitle)).toBeOnTheScreen();
    expect(nameField()).toHaveDisplayValue('Mom');
    expect(screen.getByLabelText(copy.note)).toHaveDisplayValue('home');
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled();
    await fireEvent.changeText(nameField(), 'Mum');
    expect(screen.getByRole('button', { name: copy.save })).toBeEnabled();
  });

  it('turns Save back off when the change is undone', async () => {
    await render(<ContactSheet {...edit()} />);
    await fireEvent.changeText(nameField(), 'Mum');
    await fireEvent.changeText(nameField(), ' Mom ');
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled();
  });

  it('offers Remove contact, as a button named for what it does', async () => {
    const onRemove = jest.fn();
    await render(<ContactSheet {...edit({ onRemove })} />);
    await fireEvent.press(screen.getByRole('button', { name: copy.remove }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('never shows the look-alike warning for a contact that is already saved', async () => {
    await render(<ContactSheet {...edit({ lookalike: { label: 'Sara' } })} />);
    expect(screen.queryByText(copy.lookalike('Sara'))).toBeNull();
    expect(screen.getByRole('button', { name: copy.save })).toBeOnTheScreen();
  });
});
