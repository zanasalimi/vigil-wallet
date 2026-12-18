import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
    onPaste: jest.fn(),
    onTextPasted: jest.fn(),
    onContinue: jest.fn(),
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
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });

  it('asks for a name, an ENS name or an address, with the one hint under the field', async () => {
    await render(setup().view);
    expect(screen.getByPlaceholderText('Name, ENS or 0x address')).toBeOnTheScreen();
    expect(screen.queryByText('Paste an address, scan a code or type a name.')).toBeNull();
  });

  it('lists recent recipients as a list, named from the address book when there is one', async () => {
    const { view, handlers } = setup({
      recents: [
        { address: ana, name: 'Ana' },
        { address: bo, name: null },
      ],
    });
    await render(view);
    expect(screen.getByLabelText('Recent recipients')).toHaveProp('accessibilityRole', 'list');
    expect(screen.getByText('Ana')).toBeOnTheScreen();
    expect(screen.getByText('0x71C9…8a3F')).toBeOnTheScreen();
    // A person with no name shows the short address as the title.
    expect(screen.getByText('0x3Bd2…19aC')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Ana'));
    expect(handlers.onChangeText).toHaveBeenCalledWith(ana);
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
    await act(() => {
      jest.advanceTimersByTime(8000);
    });
    expect(screen.getByText("Couldn't look it up. Paste the address instead.")).toBeOnTheScreen();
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
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });
});

describe('RecipientStep cautions', () => {
  it('draws a first send as a warning row and still lets the person go on', async () => {
    await render(setup({ text: ana, state: ready() }).view);
    expect(screen.getByText('First time sending here')).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeEnabled();
  });

  it('shows a known recipient with the number of times and an identicon', async () => {
    await render(
      setup({ text: ana, state: ready({ status: { kind: 'known', name: 'Ana', times: 4 } }) }).view,
    );
    expect(screen.getByText('Ana · sent 4 times')).toBeOnTheScreen();
    expect(
      screen.getAllByTestId('identicon', { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0);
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
    expect(handlers.onChangeText).toHaveBeenCalledWith(bo);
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

  it('warns about a contract and a delegated address in words', async () => {
    await render(setup({ text: ana, state: ready({ status: { kind: 'contract' } }) }).view);
    expect(screen.getByText(/Sending here may not reach a person/)).toBeOnTheScreen();
  });

  it('says why Continue is off when the address cannot be checked on two sources', async () => {
    await render(setup({ text: ana, state: ready({ canContinue: false }) }).view);
    expect(screen.getByTestId('recipient-unverified')).toBeOnTheScreen();
    expect(screen.getByTestId('send-continue')).toBeDisabled();
  });
});
