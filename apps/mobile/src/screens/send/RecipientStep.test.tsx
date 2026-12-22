import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import type { Address } from 'viem';

import type { RecipientState } from '../../send/useRecipient';
import { RecipientStep, type RecipientStepProps } from './RecipientStep';

// The dot grid runs a frame loop that spins forever under fake timers, so it is stood in for.
jest.mock('../../components/DotMatrix', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { DotMatrix: () => <View /> };
});

jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

const ana: Address = '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F';
const bo: Address = '0x3Bd2F0a91c77E4b2D10e8aC5b6F4D2e9a01d19aC';

function ready(
  overrides: Partial<Extract<RecipientState, { kind: 'ready' }>> = {},
): RecipientState {
  return {
    kind: 'ready',
    address: ana,
    name: null,
    chainRecordMissing: false,
    plain: true,
    status: { kind: 'new' },
    cautions: [],
    acknowledgement: false,
    canContinue: true,
    ...overrides,
  };
}

function setup(props: Partial<RecipientStepProps> = {}) {
  const handlers = {
    onChangeText: jest.fn(),
    onTextPicked: jest.fn(),
    onPaste: jest.fn(),
    onTextPasted: jest.fn(),
    onContinue: jest.fn(),
    onRetryCheck: jest.fn(),
  };
  const view = (
    <RecipientStep
      text=""
      state={{ kind: 'empty' }}
      chainName="Sepolia"
      recents={[]}
      contacts={[]}
      offline={false}
      {...handlers}
      {...props}
    />
  );
  return { handlers, view };
}

describe('RecipientStep empty and recents', () => {
  it('says who will appear here when nobody has been paid yet', async () => {
    await render(setup().view);
    expect(screen.getByText('People you send to will appear here.')).toBeOnTheScreen();
    expect(screen.getByText('Or pick someone below')).toBeOnTheScreen();
    expect(screen.queryByTestId('send-continue')).toBeNull();
  });

  it('asks for a name, an ENS name or an address, with the one hint under the field', async () => {
    await render(setup().view);
    expect(screen.getByPlaceholderText('Name, ENS or 0x address')).toBeOnTheScreen();
    expect(screen.queryByText('Paste an address, scan a code or type a name.')).toBeNull();
  });

  it('lists recent recipients as a list, named from the address book when there is one', async () => {
    const { view, handlers } = setup({
      recents: [
        { address: ana, name: 'Ana', when: 'yesterday' },
        { address: bo, name: null, when: 'last week' },
      ],
    });
    await render(view);
    expect(screen.getByLabelText('Recent recipients')).toHaveProp('accessibilityRole', 'list');
    expect(screen.getByText('Ana')).toBeOnTheScreen();
    expect(screen.getByText('0x71c9…8a3F · yesterday')).toBeOnTheScreen();
    // A person with no name shows the short address as the title.
    expect(screen.getAllByText('0x3bD2…19AC')).toHaveLength(1);
    expect(screen.getByText('last week')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Ana'));
    expect(handlers.onTextPicked).toHaveBeenCalledWith(ana);
  });

  it('shows the address book under the recents', async () => {
    await render(setup({ contacts: [{ name: 'Mom', address: bo }] }).view);
    expect(screen.getByText('Address book')).toBeOnTheScreen();
    expect(screen.getByText('Mom')).toBeOnTheScreen();
  });

  it('hides the lists once something is typed', async () => {
    await render(setup({ text: '0x', state: { kind: 'invalid' } }).view);
    expect(screen.queryByText('Recent')).toBeNull();
  });
});

describe('RecipientStep while typing', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows no error for the start of an address', async () => {
    await render(setup({ text: '0x12', state: { kind: 'empty' } }).view);
    expect(screen.queryByText("That's not an address or a name")).toBeNull();
    expect(screen.getByText('Recent')).toBeOnTheScreen();
  });

  it('keeps the Android keyboard from suggesting or learning addresses', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await render(setup().view);
    const input = screen.getByTestId('send-recipient-input');
    expect(input).toHaveProp('keyboardType', 'visible-password');
    expect(input).toHaveProp('autoCorrect', false);
  });
});

describe('RecipientStep resolved name', () => {
  it('shows the name that was looked up beside the address it resolved to', async () => {
    await render(setup({ text: 'vitalik.eth', state: ready({ name: 'vitalik.eth' }) }).view);
    expect(screen.getByTestId('resolved-name')).toHaveTextContent('vitalik.eth');
    expect(screen.getByTestId('resolved-address')).toBeOnTheScreen();
  });
});

describe('RecipientStep slow, loading and offline', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows the spinner row at once and words after 2 s, then what to do after 10 s', async () => {
    await render(setup({ text: 'ana.eth', state: { kind: 'looking-up' } }).view);
    expect(screen.getByText('Looking up name…')).toBeOnTheScreen();
    expect(screen.queryByTestId('send-lookup-progress')).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText('Looking up that name…')).toBeOnTheScreen();
    // The progress line takes over, so the lookup is never announced twice at once.
    expect(screen.queryByText('Looking up name…')).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(8000);
    });
    expect(screen.getByText("Couldn't look it up. Paste the address instead.")).toBeOnTheScreen();
  });

  it('does not call an address a name lookup while its code is read', async () => {
    await render(setup({ text: ana, state: { kind: 'looking-up' } }).view);
    await act(() => {
      jest.advanceTimersByTime(11000);
    });
    expect(screen.queryByText('Looking up name…')).toBeNull();
    expect(screen.queryByText("Couldn't look it up. Paste the address instead.")).toBeNull();
  });

  it('shows a checking row while an address is read, with Continue off', async () => {
    await render(setup({ text: ana, state: { kind: 'looking-up' } }).view);
    expect(screen.getByText('Checking this address…')).toBeOnTheScreen();
    expect(screen.queryByText('Looking up name…')).toBeNull();
  });

  it('says a name needs a connection and does not pretend to look it up', async () => {
    await render(setup({ text: 'ana.eth', state: { kind: 'looking-up' }, offline: true }).view);
    expect(
      screen.getByText('Names need a connection. Paste an address instead.'),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('send-looking-up')).toBeNull();
  });

  it('lets a pasted address through while offline', async () => {
    await render(setup({ text: ana, state: ready(), offline: true }).view);
    expect(screen.queryByTestId('send-name-offline')).toBeNull();
    expect(screen.getByTestId('send-continue')).toBeEnabled();
  });
});

describe('RecipientStep errors', () => {
  it.each([
    [{ kind: 'invalid' } as const, "That's not an address or a name"],
    [{ kind: 'typo' } as const, 'This address has a typo. Check it and try again.'],
    [
      { kind: 'name-problem', problem: { kind: 'no-address', name: 'x.eth' } } as const,
      "We couldn't find that name. Check the spelling.",
    ],
  ])('explains %j in words', async (state, words) => {
    await render(setup({ text: 'x', state }).view);
    expect(screen.getByText(words)).toBeOnTheScreen();
    expect(screen.queryByTestId('send-continue')).toBeNull();
  });
});

describe('RecipientStep first-time address', () => {
  const explainer =
    "Check it with the person another way, like a call, before you send. A wrong address can't be undone.";

  it('explains how to check a new address, between the notice and Continue', async () => {
    await render(setup({ text: ana, state: ready() }).view);
    expect(screen.getByTestId('recipient-status')).toBeOnTheScreen();
    expect(screen.getByText(explainer)).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeEnabled();
  });

  it('keeps the long address cut with an ellipsis in the field', async () => {
    await render(setup({ text: ana, state: ready() }).view);
    expect(screen.getByTestId('text-field-idle', { includeHiddenElements: true })).toHaveProp(
      'numberOfLines',
      1,
    );
  });

  it('says nothing extra for a recipient the person already knows', async () => {
    await render(
      setup({ text: ana, state: ready({ status: { kind: 'known', name: 'Ana', times: 2 } }) }).view,
    );
    expect(screen.queryByText(explainer)).toBeNull();
  });
});

describe('RecipientStep cautions', () => {
  it('draws a first send as a warning row and still lets the person go on', async () => {
    await render(setup({ text: ana, state: ready() }).view);
    expect(screen.getByText('First time sending here')).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeEnabled();
  });

  it('shows a known recipient with the number of times and no identicon', async () => {
    await render(
      setup({ text: ana, state: ready({ status: { kind: 'known', name: 'Ana', times: 4 } }) }).view,
    );
    expect(screen.getByText('Ana · sent 4 times')).toBeOnTheScreen();
    expect(screen.queryByTestId('identicon', { includeHiddenElements: true })).toBeNull();
  });

  it('asks for a tick before a lookalike can be used and marks the differing characters', async () => {
    const state = ready({
      status: { kind: 'similar', of: { address: bo, label: 'Ana' } },
      acknowledgement: true,
    });
    const { view, handlers } = setup({ text: ana, state });
    await render(view);
    expect(screen.getByText("Looks like Ana, but isn't.")).toBeOnTheScreen();
    expect(screen.getByTestId('diff-typed')).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('send-lookalike-check'));
    expect(screen.getByTestId('send-continue')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('send-continue'));
    expect(handlers.onContinue).toHaveBeenCalled();
  });

  it('offers the address that was copied when the clipboard and the field disagree', async () => {
    const state = ready({
      status: { kind: 'clipboard-mismatch', copied: bo },
      acknowledgement: true,
    });
    const { view, handlers } = setup({ text: ana, state });
    await render(view);
    expect(screen.getByText(/isn't the one you copied/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('clipboard-use-copied'));
    expect(handlers.onTextPicked).toHaveBeenCalledWith(bo);
  });

  it('blocks a burn address with no way past', async () => {
    await render(
      setup({
        text: ana,
        state: ready({ status: { kind: 'blocked', reason: 'burn' }, canContinue: false }),
      }).view,
    );
    expect(screen.getByTestId('recipient-status')).toHaveTextContent(
      /This address can't receive funds you can get back\./,
    );
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });

  it('leads a blocked address with its own words, apart from the yellow warnings', async () => {
    await render(
      setup({
        text: ana,
        state: ready({ status: { kind: 'blocked', reason: 'burn' }, canContinue: false }),
      }).view,
    );
    expect(screen.getByTestId('recipient-status')).toHaveTextContent(/^Can't send here/);
    expect(screen.queryByText(/Check this/)).toBeNull();
  });

  it.each([
    ['other', 'This is your wallet Savings.'],
    ['sender', "This is the wallet you're sending from."],
    ['watch', "You're watching this address."],
  ] as const)('names your own wallet when it is %s', async (role, line) => {
    await render(
      setup({
        text: ana,
        state: ready({ status: { kind: 'own', name: 'Savings', role } }),
      }).view,
    );
    expect(screen.getByTestId('recipient-status')).toHaveAccessibleName(
      `Information. Savings. ${line}`,
    );
  });

  it('warns about a contract and a delegated address in words', async () => {
    await render(setup({ text: ana, state: ready({ status: { kind: 'contract' } }) }).view);
    expect(screen.getByText(/Sending here may not reach a person/)).toBeOnTheScreen();
  });

  it('says why Continue is off when the address cannot be checked on two sources', async () => {
    await render(setup({ text: ana, state: ready({ canContinue: false }) }).view);
    expect(screen.getByTestId('recipient-unverified')).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });

  it('offers Try again in place and asks for the check once more when pressed', async () => {
    const { handlers, view } = setup({ text: ana, state: ready({ canContinue: false }) });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(handlers.onRetryCheck).toHaveBeenCalledTimes(1);
  });

  it('offers no Try again when the check passed or the address is blocked', async () => {
    await render(setup({ text: ana, state: ready() }).view);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await render(
      setup({
        text: ana,
        state: ready({ canContinue: false, status: { kind: 'blocked', reason: 'burn' } }),
      }).view,
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('RecipientStep moving on', () => {
  const known = () => ready({ status: { kind: 'known', name: 'Ana', times: 4 } });

  it('offers Continue for someone already known who was not just picked, such as after Back', async () => {
    const { view, handlers } = setup({ text: ana, state: known() });
    await render(view);
    await fireEvent.press(screen.getByTestId('send-continue'));
    expect(handlers.onContinue).toHaveBeenCalledTimes(1);
  });

  it('does not move on by itself when the person only arrives on the screen', async () => {
    const { view, handlers } = setup({ text: ana, state: known() });
    await render(view);
    expect(handlers.onContinue).not.toHaveBeenCalled();
  });

  it('moves on once a picked person has been checked', async () => {
    const { view, handlers } = setup({
      recents: [{ address: ana, name: 'Ana', when: 'yesterday' }],
    });
    const { rerender } = await render(view);
    await fireEvent.press(screen.getByText('Ana'));
    expect(handlers.onContinue).not.toHaveBeenCalled();
    await rerender(setup({ ...handlers, text: ana, state: known() }).view);
    expect(handlers.onContinue).toHaveBeenCalledTimes(1);
  });

  it('moves on for a typed address that turns out to be known', async () => {
    const { view, handlers } = setup();
    const { rerender } = await render(view);
    await fireEvent.changeText(screen.getByTestId('send-recipient-input'), ana);
    await rerender(setup({ ...handlers, text: ana, state: known() }).view);
    expect(handlers.onContinue).toHaveBeenCalledTimes(1);
  });

  it('ignores a known state that belongs to the text before the last edit', async () => {
    const edited = ana.slice(0, -1);
    const { view, handlers } = setup({ text: edited, state: known() });
    await render(view);
    await fireEvent.changeText(screen.getByTestId('send-recipient-input'), edited);
    expect(handlers.onContinue).not.toHaveBeenCalled();
  });

  it('keeps a Continue button for a first-time address, because it carries a warning', async () => {
    await render(setup({ text: ana, state: ready() }).view);
    expect(screen.getByTestId('send-continue')).toBeEnabled();
  });

  it('never moves on by itself for a lookalike, even when picked', async () => {
    const state = ready({
      status: { kind: 'similar', of: { address: bo, label: 'Ana' } },
      acknowledgement: true,
    });
    const { view, handlers } = setup({
      recents: [{ address: ana, name: 'Ana', when: 'today' }],
    });
    const { rerender } = await render(view);
    await fireEvent.press(screen.getByText('Ana'));
    await rerender(setup({ ...handlers, text: ana, state }).view);
    expect(handlers.onContinue).not.toHaveBeenCalled();
  });

  it('draws an identicon on every recent and address book row', async () => {
    await render(
      setup({
        recents: [{ address: ana, name: 'Ana', when: 'yesterday' }],
        contacts: [{ name: 'Mom', address: bo, sends: 3 }],
      }).view,
    );
    const avatars = screen.getAllByTestId('identicon', { includeHiddenElements: true });
    expect(avatars).toHaveLength(2);
    for (const avatar of avatars) {
      expect(avatar).toHaveProp('width', 44);
      expect(avatar).toHaveProp('height', 44);
    }
  });

  it('lists a person once: the address book skips anyone already in recents, in any letter case', async () => {
    await render(
      setup({
        recents: [{ address: ana, name: 'Ana', when: 'yesterday' }],
        contacts: [
          { name: 'Ana', address: ana.toLowerCase(), sends: 2 },
          { name: 'Mom', address: bo, sends: 3 },
        ],
      }).view,
    );
    expect(screen.getAllByText('Ana')).toHaveLength(1);
    expect(screen.getByText('0x71c9…8a3F · yesterday')).toBeOnTheScreen();
    expect(screen.queryByText('0x71c9…8a3F · 2 sends')).toBeNull();
    expect(screen.getByText('Mom')).toBeOnTheScreen();
  });

  it('drops the address book heading when every contact is already in recents', async () => {
    await render(
      setup({
        recents: [{ address: ana, name: 'Ana', when: 'today' }],
        contacts: [{ name: 'Ana', address: ana, sends: 1 }],
      }).view,
    );
    expect(screen.queryByText('Address book')).toBeNull();
  });

  it('shows the time on a recent row and the send count on an address book row', async () => {
    await render(
      setup({
        recents: [{ address: ana, name: 'Ana', when: 'last week' }],
        contacts: [{ name: 'Mom', address: bo, sends: 1 }],
      }).view,
    );
    expect(screen.getByText('0x71c9…8a3F · last week')).toBeOnTheScreen();
    expect(screen.getByText('0x3bD2…19AC · 1 send')).toBeOnTheScreen();
  });

  it('shows a contact note in place of the send count', async () => {
    await render(
      setup({
        contacts: [
          { name: 'Cold storage', address: bo, sends: 2, note: 'Ledger' },
          { name: 'Mom', address: ana, sends: 3, note: '' },
        ],
      }).view,
    );
    expect(screen.getByText('0x3bD2…19AC · Ledger')).toBeOnTheScreen();
    expect(screen.getByText('0x71c9…8a3F · 3 sends')).toBeOnTheScreen();
  });

  it('writes addresses in checksum case even when they were stored in lower case', async () => {
    await render(
      setup({
        recents: [{ address: ana.toLowerCase() as Address, name: 'Ana', when: 'today' }],
        contacts: [{ name: 'Mom', address: bo.toLowerCase(), sends: 1 }],
      }).view,
    );
    expect(screen.getByText('0x71c9…8a3F · today')).toBeOnTheScreen();
    expect(screen.getByText('0x3bD2…19AC · 1 send')).toBeOnTheScreen();
  });

  it('puts the helper line in the kit 52 point box, centred, and tucks the lists under it', async () => {
    await render(setup().view);
    const box = screen.getByTestId('send-recipient-hint');
    expect(box).toHaveStyle({ minHeight: 52, justifyContent: 'center' });
  });

  it('draws the address book with the number of sends and a chevron', async () => {
    await render(
      setup({
        contacts: [
          { name: 'Mom', address: bo, sends: 3 },
          { name: 'Cold storage', address: ana, sends: 0 },
        ],
      }).view,
    );
    expect(screen.getByText('Address book')).toBeOnTheScreen();
    expect(screen.getByText('0x3bD2…19AC · 3 sends')).toBeOnTheScreen();
    expect(screen.getByText('0x71c9…8a3F')).toBeOnTheScreen();
    expect(screen.getAllByTestId('row-chevron', { includeHiddenElements: true })).toHaveLength(2);
  });
});

describe('RecipientStep editing the address book', () => {
  const book = [
    { name: 'Mom', address: bo, sends: 3 },
    { name: 'Cold storage', address: '0xC01d00000000000000000000000000000000d77e', note: 'Ledger' },
  ];

  it('has no Edit link when the screen cannot edit contacts', async () => {
    await render(setup({ contacts: book }).view);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('puts an Edit link on the Address book header', async () => {
    await render(setup({ contacts: book, onEditContact: jest.fn() }).view);
    expect(screen.getByRole('header', { name: 'Address book' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeOnTheScreen();
  });

  it('turns the link into Done and swaps the chevrons for pencils', async () => {
    await render(setup({ contacts: book, onEditContact: jest.fn() }).view);
    await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('button', { name: 'Done' })).toBeOnTheScreen();
    expect(screen.getAllByTestId('row-pencil', { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.queryAllByTestId('row-chevron', { includeHiddenElements: true })).toHaveLength(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getAllByTestId('row-chevron', { includeHiddenElements: true })).toHaveLength(2);
  });

  it('leaves edit mode when the last address book contact is removed', async () => {
    const onEditContact = jest.fn();
    const { view } = setup({ contacts: book, onEditContact });
    const { rerender } = await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
    await rerender(setup({ contacts: [], onEditContact }).view);
    expect(screen.queryByText('Address book')).toBeNull();
    await rerender(setup({ contacts: book, onEditContact }).view);
    expect(screen.getByRole('button', { name: 'Edit' })).toBeOnTheScreen();
    expect(screen.queryAllByTestId('row-pencil', { includeHiddenElements: true })).toHaveLength(0);
  });

  it('opens the contact for editing instead of choosing it while editing', async () => {
    const onEditContact = jest.fn();
    const { handlers, view } = setup({ contacts: book, onEditContact });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
    await fireEvent.press(screen.getByText('Mom'));
    expect(onEditContact).toHaveBeenCalledWith(bo);
    expect(handlers.onChangeText).not.toHaveBeenCalled();
  });

  it('still chooses the contact as the recipient when not editing', async () => {
    const onEditContact = jest.fn();
    const { handlers, view } = setup({ contacts: book, onEditContact });
    await render(view);
    await fireEvent.press(screen.getByText('Mom'));
    expect(handlers.onTextPicked).toHaveBeenCalledWith(bo);
    expect(onEditContact).not.toHaveBeenCalled();
  });

  it('opens the contact on a long press, and a screen reader reaches it as an action', async () => {
    const onEditContact = jest.fn();
    await render(setup({ contacts: book, onEditContact }).view);
    const row = screen.getByTestId(`contact-${bo}`);
    await fireEvent(row, 'longPress');
    expect(onEditContact).toHaveBeenCalledWith(bo);
    expect(row.props['accessibilityActions']).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Edit Mom' })]),
    );
  });

  it('long press also edits a saved person shown under Recent', async () => {
    const onEditContact = jest.fn();
    await render(
      setup({
        contacts: [{ name: 'Sara', address: ana }],
        recents: [{ address: ana, name: 'Sara', when: 'yesterday' }],
        onEditContact,
      }).view,
    );
    await fireEvent(screen.getByTestId(`recent-${ana}`), 'longPress');
    expect(onEditContact).toHaveBeenCalledWith(ana);
  });

  it('does not offer to edit a recent who is not saved', async () => {
    const onEditContact = jest.fn();
    await render(
      setup({ recents: [{ address: ana, name: null, when: 'today' }], onEditContact }).view,
    );
    await fireEvent(screen.getByTestId(`recent-${ana}`), 'longPress');
    expect(onEditContact).not.toHaveBeenCalled();
  });
});
