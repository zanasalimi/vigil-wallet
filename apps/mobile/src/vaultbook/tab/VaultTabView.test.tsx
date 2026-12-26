import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { vaultAlertKey } from '../../alerts/state';
import { snapshotOf, testnet, vaultSummary } from '../../../test/fakes/vaultsService';
import { theme } from '../../theme';
import type { VaultsSnapshot } from '../types';
import { navigateAfterSheetMs } from './AddVaultSheet';
import { VaultTabView, type VaultTabViewProps } from './VaultTabView';

const afterSheet = () =>
  act(() => {
    jest.advanceTimersByTime(navigateAfterSheetMs);
  });

const now = 100_000;
const owned = (name: string, id: string) => vaultSummary({ id, name, peerName: 'Sam' });
const guarded = (name: string, id: string, extra = {}) =>
  vaultSummary({ id, name: `${name}'s vault`, role: 'guardian', peerName: name, ...extra });

async function setup(
  snapshot: Partial<VaultsSnapshot> = {},
  overrides: Partial<VaultTabViewProps> = {},
) {
  const props: VaultTabViewProps = {
    stage: { kind: 'ready', snapshot: snapshotOf(snapshot) },
    phase: 'idle',
    segment: 'owned',
    ios: false,
    now,
    onSegment: jest.fn(),
    onRetry: jest.fn(),
    onCreate: jest.fn(),
    onOpenOwned: jest.fn(),
    onAddGuardian: jest.fn(),
    onOpenGuarded: jest.fn(),
    onJoin: jest.fn(),
    onGuardAgain: jest.fn(),
    onAddExisting: jest.fn(),
    onOpenNetworks: jest.fn(),
    ...overrides,
  };
  const view = await render(<VaultTabView {...props} />);
  return { props, ...view };
}

describe('VaultTabView', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows the title, the Test mode chip and the two segments', async () => {
    await setup();
    expect(screen.getAllByText('Vault').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Test mode').length).toBeGreaterThan(0);
    expect(screen.getByText('My vaults')).toBeOnTheScreen();
    expect(screen.getByText('Guarding')).toBeOnTheScreen();
  });

  it('never calls a vault with an open alert quiet', async () => {
    const vault = owned('Savings', 'aa');
    await setup(
      { owned: [vault] },
      { alertedVaults: new Set([vaultAlertKey(vault.key.chainId, vault.key.safe)]) },
    );
    expect(screen.getByText('Settings changed')).toBeOnTheScreen();
  });

  it('puts the waiting count on the Guarding segment', async () => {
    const queue = [{ nonce: 1n, value: 1n, to: '0xa', readyAt: now + 10 }];
    await setup({ guarded: [guarded('Ana', 'g1', { status: 'waiting', queue })] });
    expect(screen.getByTestId('guarded-count')).toHaveTextContent('1');
    expect(screen.getByLabelText('Guarding, 1')).toBeOnTheScreen();
  });

  it('puts Test mode in the bar and a plus button beside it', async () => {
    const { props } = await setup();
    expect(screen.getAllByText('Test mode')).toHaveLength(2);
    expect(screen.getByTestId('vault-test-note')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'New vault' }));
    await fireEvent.press(await screen.findByTestId('vault-add-create'));
    expect(props.onCreate).not.toHaveBeenCalled();
    await afterSheet();
    expect(props.onCreate).toHaveBeenCalled();
  });

  it('opens a sheet from the plus with both ways to add a vault, also once a vault exists', async () => {
    const { props } = await setup({ owned: [owned('Savings', 'o1')] });
    await fireEvent.press(screen.getByRole('button', { name: 'New vault' }));
    expect(await screen.findByText('Add a vault')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('vault-add-existing'));
    await afterSheet();
    expect(props.onAddExisting).toHaveBeenCalledTimes(1);
    expect(props.onCreate).not.toHaveBeenCalled();
  });

  it('offers Add an existing vault under Create a vault when nothing is owned yet', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByText('Add an existing vault'));
    expect(props.onAddExisting).toHaveBeenCalledTimes(1);
  });

  it('draws no extra row for it once a vault is listed, as the kit has none', async () => {
    await setup({ owned: [owned('Savings', 'o1')] });
    expect(screen.queryByText('Add an existing vault')).toBeNull();
  });

  it('sets the Test mode pill in the first line of the note', async () => {
    await setup({ owned: [owned('Savings', 'o1')] });
    const note = screen.getByTestId('vault-test-note');
    expect(note).toHaveTextContent('Test mode', { exact: false });
    expect(note).toHaveTextContent('Vaults run on test networks', { exact: false });
    // The words leave a gap for the pill instead of holding it inline, so no line is clipped.
    expect(screen.getByTestId('vault-test-note-gap')).toBeOnTheScreen();
  });

  it('insets the test note 4 points and stacks the cards 10 apart, as the kit does', async () => {
    await setup({ owned: [owned('Savings', 'o1')] });
    expect(screen.getByTestId('vault-test-note')).toHaveStyle({ marginLeft: 4 });
    expect(screen.getByTestId('owned-section')).toHaveStyle({ gap: 10 });
  });

  it('leaves no empty banner block between the segment and the first card', async () => {
    await setup({ owned: [owned('Savings', 'o1')] });
    expect(screen.queryByTestId('vault-banners')).toBeNull();
  });

  it('tells the segment change to the parent', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByText('Guarding'));
    expect(props.onSegment).toHaveBeenCalledWith('guarded');
  });

  describe('a vault that does not match', () => {
    const mismatched = () => ({
      owned: [vaultSummary({ id: 'm1', name: 'Savings', peerName: 'Sam', status: 'mismatch' })],
    });

    it('says so above the cards and turns off every way in and out under them', async () => {
      await setup(mismatched());
      expect(screen.getByTestId('vault-mismatch-banner')).toHaveTextContent(
        "This vault doesn't match what was set up. Don't send funds to it.",
        { exact: false },
      );
      for (const id of ['tile-withdraw', 'tile-receive', 'tile-top-up']) {
        expect(screen.getByTestId(id)).toBeDisabled();
      }
      expect(
        screen.getByText(
          "Withdraw, Receive and Top up stay off until the vault matches what was set up. Your guardian can still stop anything that's waiting.",
        ),
      ).toBeOnTheScreen();
    });

    it('shows none of it when every vault matches', async () => {
      await setup();
      expect(screen.queryByTestId('vault-mismatch-banner')).toBeNull();
      expect(screen.queryByTestId('tile-withdraw')).toBeNull();
    });
  });

  describe('loading', () => {
    it('shows skeleton cards at the final size', async () => {
      await setup({}, { stage: { kind: 'loading' }, phase: 'working' });
      expect(screen.getAllByTestId('vault-row')).toHaveLength(2);
    });

    it('says what is happening after 2 s', async () => {
      await setup({}, { stage: { kind: 'loading' }, phase: 'explain' });
      expect(screen.getByText('Getting your vaults...')).toBeOnTheScreen();
    });

    it('draws the wait as a spinner with the words beside it, and Try again as a small secondary button', async () => {
      await setup({}, { stage: { kind: 'loading' }, phase: 'stuck' });
      expect(screen.getByTestId('progress-line-mark')).toBeOnTheScreen();
      expect(
        screen.getByText('This is taking longer than usual. Nothing is lost.'),
      ).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveStyle({
        backgroundColor: theme.color.action.secondary,
      });
    });

    it('offers Try again when stuck', async () => {
      const { props } = await setup({}, { stage: { kind: 'loading' }, phase: 'stuck' });
      await fireEvent.press(screen.getByText('Try again'));
      expect(props.onRetry).toHaveBeenCalledTimes(1);
    });
  });

  describe('when the vaults cannot be loaded', () => {
    it('shows the kit error with its title, reassurance and Try again', async () => {
      const { props } = await setup({}, { stage: { kind: 'error' } });
      expect(screen.getByText("Couldn't load your vaults")).toBeOnTheScreen();
      expect(
        screen.getByText('Nothing is lost. Your vaults are safe on the network.'),
      ).toBeOnTheScreen();
      expect(
        screen.getByTestId('empty-action-icon', { includeHiddenElements: true }),
      ).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Try again'));
      expect(props.onRetry).toHaveBeenCalledTimes(1);
    });

    it('centres the notes under the error so every line shares one axis', async () => {
      await setup({}, { stage: { kind: 'error' }, ios: true });
      expect(screen.getByTestId('vault-test-note')).toHaveStyle({
        alignItems: 'center',
      });
      expect(screen.getByTestId('ios-delay-note')).toHaveStyle({
        textAlign: 'center',
      });
    });

    it('shows the Test mode chip once, in the bar, with the plus button and the footer note', async () => {
      await setup({}, { stage: { kind: 'error' } });
      expect(screen.getAllByText('Test mode')).toHaveLength(1);
      expect(screen.getByTestId('vault-new')).toBeOnTheScreen();
      expect(screen.getByTestId('vault-test-note')).toBeOnTheScreen();
    });

    it('shows the same error under Guarding', async () => {
      await setup({}, { stage: { kind: 'error' }, segment: 'guarded' });
      expect(screen.getByText("Couldn't load your vaults")).toBeOnTheScreen();
      expect(screen.getByTestId('vault-test-note')).toBeOnTheScreen();
    });
  });

  describe('my vaults', () => {
    it('shows the intro with the three steps when there is no vault', async () => {
      const { props } = await setup();
      expect(screen.getByText('Keep your main funds in a vault')).toBeOnTheScreen();
      expect(screen.getByText('Back up your wallet')).toBeOnTheScreen();
      expect(screen.getByText('Choose a waiting time')).toBeOnTheScreen();
      expect(screen.getByText('Pair a guardian')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Create a vault'));
      expect(props.onCreate).toHaveBeenCalledTimes(1);
    });

    it('lists a single vault as a card and opens it on a tap', async () => {
      const { props } = await setup({ owned: [owned('Savings', 'a')] });
      expect(screen.queryByTestId('vault-dashboard')).toBeNull();
      expect(screen.getByText('Base Sepolia · test network')).toBeOnTheScreen();
      await fireEvent.press(screen.getByLabelText(/^Savings, you are the owner/));
      expect(props.onOpenOwned).toHaveBeenCalledWith('a');
    });

    it('lists more than one vault and opens one', async () => {
      const { props } = await setup({ owned: [owned('Savings', 'a'), owned('Travel', 'b')] });
      expect(screen.queryByTestId('vault-dashboard')).toBeNull();
      await fireEvent.press(screen.getByLabelText(/^Travel, you are the owner/));
      expect(props.onOpenOwned).toHaveBeenCalledWith('b');
    });

    it('creates a vault from the plus in the bar, not from a button under the cards', async () => {
      const { props } = await setup({ owned: [owned('Savings', 'a'), owned('Travel', 'b')] });
      expect(screen.queryByText('Create a vault')).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'New vault' }));
      await fireEvent.press(await screen.findByTestId('vault-add-create'));
      await afterSheet();
      expect(props.onCreate).toHaveBeenCalledTimes(1);
    });

    it('says the limit and hides Create at it, with the number from the core', async () => {
      const full = ['a', 'b'].map((id) => owned(id, id));
      await setup({ owned: full, limits: { owned: 2, guarded: 8 } });
      expect(
        screen.getByText('You have 2 vaults, the most this wallet can own.'),
      ).toBeOnTheScreen();
      expect(screen.queryByText('Create a vault')).toBeNull();
    });
  });

  describe('guarding', () => {
    it("shows the empty state with Join someone's vault as the primary action", async () => {
      const { props } = await setup({}, { segment: 'guarded' });
      expect(screen.getByText("You're not guarding anyone yet")).toBeOnTheScreen();
      await fireEvent.press(screen.getByText("Join someone's vault"));
      expect(props.onJoin).toHaveBeenCalledTimes(1);
    });

    it('lists vaults named by their owner with a Guardian chip', async () => {
      const { props } = await setup(
        { guarded: [guarded('Ana', 'g1'), guarded('Leo', 'g2')] },
        { segment: 'guarded' },
      );
      expect(screen.getAllByText('Guardian')).toHaveLength(2);
      await fireEvent.press(screen.getByLabelText(/^Ana's vault, you are a guardian/));
      expect(props.onOpenGuarded).toHaveBeenCalledWith('g1');
    });

    it('offers Guard again for a new phone', async () => {
      const { props } = await setup({ guarded: [guarded('Ana', 'g1')] }, { segment: 'guarded' });
      await fireEvent.press(screen.getByText('New phone? Guard again'));
      expect(props.onGuardAgain).toHaveBeenCalledTimes(1);
    });

    it('says the limit and hides Join at it', async () => {
      await setup(
        { guarded: [guarded('Ana', 'g1')], limits: { owned: 4, guarded: 1 } },
        { segment: 'guarded' },
      );
      expect(
        screen.getByText(
          'This phone is guarding 1 vaults, the most it can guard. Stop guarding one to add another.',
        ),
      ).toBeOnTheScreen();
      expect(screen.queryByText("Join someone's vault")).toBeNull();
    });
  });

  describe('mainnet', () => {
    const mainnet = { network: { ...testnet, test: false, name: 'Base' } };

    it.each(['owned', 'guarded'] as const)(
      'shows the test network notice on %s',
      async (segment) => {
        const { props } = await setup(mainnet, { segment });
        expect(screen.getByText('Vaults work on test networks for now')).toBeOnTheScreen();
        expect(screen.queryByText('Create a vault')).toBeNull();
        expect(screen.queryByText("Join someone's vault")).toBeNull();
        await fireEvent.press(screen.getByText('Open network settings'));
        expect(props.onOpenNetworks).toHaveBeenCalledTimes(1);
      },
    );

    it('hides the Test mode chip', async () => {
      await setup(mainnet);
      expect(screen.queryByText('Test mode')).toBeNull();
    });
  });

  describe('banners', () => {
    it('says it is showing what it last saw while offline', async () => {
      await setup({ offline: true, checkedAt: now - 240 });
      expect(screen.getByText("You're offline")).toBeOnTheScreen();
      expect(screen.getByText('Showing what we saw 4 min ago.')).toBeOnTheScreen();
    });

    it('carries the iPhone delay footnote on lists', async () => {
      await setup({}, { ios: true });
      expect(screen.getByTestId('ios-delay-note')).toBeOnTheScreen();
    });

    it('puts the delay footnote after the Test mode note, as plain text with no icon', async () => {
      await setup({}, { ios: true });
      const tree = JSON.stringify(screen.toJSON());
      expect(tree.indexOf('vault-test-note')).toBeGreaterThan(-1);
      expect(tree.indexOf('vault-test-note')).toBeLessThan(tree.indexOf('ios-delay-note'));
      expect(screen.getByTestId('ios-delay-note').type).toBe('Text');
    });

    it('shows nothing about delays on Android', async () => {
      await setup({}, { ios: false });
      expect(screen.queryByTestId('ios-delay-note')).toBeNull();
    });

    it('flags a book that could not be converted', async () => {
      await setup({ health: 'conversion-failed' });
      expect(screen.getByText('Guarding needs attention')).toBeOnTheScreen();
    });
  });

  describe('persona parity', () => {
    const shape = (tree: ReturnType<typeof screen.toJSON>): string[] => {
      const ids: string[] = [];
      const walk = (node: unknown): void => {
        if (node === null || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        const entry = node as { props?: { testID?: string }; children?: unknown };
        if (entry.props?.testID !== undefined) ids.push(entry.props.testID);
        walk(entry.children);
      };
      walk(tree);
      return ids;
    };

    it.each(['owned', 'guarded'] as const)(
      'renders the same list container whether %s is empty or full',
      async (segment) => {
        const empty = await setup({}, { segment });
        const emptyIds = shape(screen.toJSON()).filter((id) => id.endsWith('-section'));
        await empty.unmount();
        await setup(
          {
            owned: [owned('Savings', 'a'), owned('Travel', 'b')],
            guarded: [guarded('Ana', 'g1')],
          },
          { segment },
        );
        const fullIds = shape(screen.toJSON()).filter((id) => id.endsWith('-section'));
        expect(fullIds).toEqual(emptyIds);
        expect(emptyIds.length).toBeGreaterThan(0);
      },
    );
  });
});
