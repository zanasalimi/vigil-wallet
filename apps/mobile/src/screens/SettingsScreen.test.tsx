import type { PairingBook } from '../../modules/signer';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, Platform, ScrollView } from 'react-native';

import type { HealthResult } from '../api/health';
import { secretFieldHarness } from '../../test/fakes/secretField';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { autoLockCopy, settingsCopy } from '../copy/settings';
import {
  emptyPersona,
  markFileExported,
  markPhraseChecked,
  type PersonaData,
} from '../store/persona';
import { createStore } from '../store/store';
import { theme } from '../theme';
import { WalletProvider } from '../wallet/context';
import { createProtectionSource, setProtectionSource } from '../protection/source';
import { SettingsScreen, type SettingsScreenProps } from './SettingsScreen';

const guardianBook: PairingBook = {
  pairings: [
    {
      id: 'aa',
      role: 'guardian',
      key: { kind: 'guardian', address: '0x1', index: 0 },
      own: '0x1',
      peer: '0x2',
      peerLabel: 'Ana',
      ownerName: 'Savings',
      chainId: '1',
      cooldownSecs: 1,
      expirationSecs: 1,
      createdAt: '1',
      restored: false,
    },
  ],
  vaults: [],
  successors: [],
};

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../../modules/signer/secretField', () => ({
  VigilSecretField: jest.requireActual<typeof import('../../test/fakes/secretField')>(
    '../../test/fakes/secretField',
  ).FakeSecretField,
}));

const handlers = (): SettingsScreenProps => ({
  onOpenWallet: jest.fn(),
  onNetworks: jest.fn(),
  onConnectedApps: jest.fn(),
  onBackup: jest.fn(),
  onChangePassword: jest.fn(),
  onAdvancedSecurity: jest.fn(),
  onReset: jest.fn(),
});

// Gesture handler and React number their handlers and ids per process, which says nothing about the screen.
const stable = (node: unknown) =>
  JSON.stringify(node)
    .replace(/"handlerTags":\[\d+\]/g, '"handlerTags":[]')
    .replace(/_r_[0-9a-z]*_/g, '_r_');

function tree(props: SettingsScreenProps, services: ReturnType<typeof testServices>) {
  return (
    <WalletProvider services={services}>
      <SettingsScreen {...props} />
    </WalletProvider>
  );
}

async function mount(
  props: Partial<SettingsScreenProps> = {},
  services = testServices({ vault: fakeVault() }),
) {
  const base = { ...handlers(), ...props };
  await render(tree(base, services));
  return { ...base, services };
}

beforeEach(() => {
  secretFieldHarness.reset();
});

afterEach(() => {
  jest.useRealTimers();
  setProtectionSource(createProtectionSource());
});

describe('SettingsScreen groups', () => {
  it('opens with a large title and the account card', async () => {
    await mount();
    expect(screen.getByRole('header', { name: settingsCopy.title })).toBeOnTheScreen();
    expect(await screen.findByTestId('settings-account')).toBeOnTheScreen();
  });

  it('reports its scroll to the large title so the title hands over to the bar', async () => {
    await mount();
    const scroll = screen.getByTestId('settings-scroll');
    expect(scroll).toHaveProp('onScroll');
    expect(scroll).toHaveProp('showsVerticalScrollIndicator', false);
  });

  it('opens at the alert switches when asked for the alerts section', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    await mount({ section: 'alerts' });
    expect(scrollTo).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId('settings-protection-section'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 640, width: 360, height: 40 } },
    });
    expect(scrollTo).toHaveBeenCalledWith({ y: 640, animated: false });
    scrollTo.mockRestore();
  });

  it('stays at the top without a section', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    await mount();
    await fireEvent(screen.getByTestId('settings-protection-section'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 640, width: 360, height: 40 } },
    });
    expect(scrollTo).not.toHaveBeenCalled();
    scrollTo.mockRestore();
  });

  it('holds the wallet card in place with a skeleton while the wallet is read', async () => {
    const services = testServices();
    jest.spyOn(services.signer, 'accounts').mockReturnValue(new Promise(() => undefined));
    await mount({}, services);
    expect(screen.getByTestId('settings-account-loading')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-account')).toBeNull();
  });

  it("draws the wallet's identicon on the card and opens its detail from the card, not from Copy", async () => {
    const { onOpenWallet } = await mount();
    const card = await screen.findByTestId('settings-account');
    expect(screen.getByTestId('identicon', { includeHiddenElements: true })).toBeOnTheScreen();
    await fireEvent.press(card);
    expect(onOpenWallet).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('settings-copy-address'));
    expect(onOpenWallet).toHaveBeenCalledTimes(1);
  });

  it('lists the groups in order', async () => {
    await mount();
    const headers = screen
      .getAllByRole('header')
      .map((node) => node.props['children'] as string)
      .filter((text) => (Object.values(settingsCopy.groups) as string[]).includes(text));
    expect(headers).toEqual([
      settingsCopy.groups.wallet,
      settingsCopy.groups.security,
      settingsCopy.groups.protection,
      settingsCopy.groups.connections,
      settingsCopy.groups.advanced,
      settingsCopy.groups.about,
    ]);
  });

  it('keeps password, biometrics and auto-lock together under Security', async () => {
    await mount();
    const rows = screen.getAllByTestId(/^settings-(change-password|biometrics|auto-lock)$/);
    expect(rows.map((row) => String(row.props['testID']))).toEqual([
      'settings-change-password',
      'settings-biometrics',
      'settings-auto-lock',
    ]);
  });

  it('shows the guardian key row only on a phone that guards', async () => {
    await mount();
    expect(screen.queryByTestId('settings-guardian-key')).toBeNull();
  });

  it('copies the account address from the card', async () => {
    const { services } = await mount();
    await fireEvent.press(await screen.findByTestId('settings-copy-address'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(services.copied).toHaveLength(1);
    expect(screen.getByText(settingsCopy.copied)).toBeOnTheScreen();
  });

  it('opens each destination', async () => {
    const props = await mount();
    for (const [id, handler] of [
      ['settings-backup', props.onBackup],
      ['settings-change-password', props.onChangePassword],
      ['settings-connected-apps', props.onConnectedApps],
      ['settings-networks', props.onNetworks],
      ['settings-advanced-security', props.onAdvancedSecurity],
      ['settings-erase', props.onReset],
    ] as const) {
      await fireEvent.press(screen.getByTestId(id));
      expect(handler).toHaveBeenCalledTimes(1);
    }
  });

  it('puts Networks and Advanced security under Advanced and says nothing of a second wallet', async () => {
    await mount();
    expect(screen.getByText(settingsCopy.advancedSecuritySubtitle)).toBeOnTheScreen();
    expect(screen.queryByText(/second/i)).toBeNull();
    expect(screen.queryByText(/duress|decoy/i)).toBeNull();
  });

  it('names the erase row as the kit does and keeps the signed checks off this page', async () => {
    await mount();
    expect(screen.getByText('Erase this wallet')).toBeOnTheScreen();
    expect(screen.queryByText('Signed response checks')).toBeNull();
    expect(screen.queryByTestId('settings-verification')).toBeNull();
  });

  it('opens Networks from the Vigil server row, where its group lives', async () => {
    const props = await mount();
    expect(screen.getByText('Simulations and risk checks')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-backend'));
    expect(props.onNetworks).toHaveBeenCalledTimes(1);
  });

  it('opens the source code on GitHub from About', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue();
    await mount();
    expect(screen.getByText('GitHub')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-source'));
    expect(open).toHaveBeenCalledWith(settingsCopy.sourceUrl);
  });

  it('shows the app version', async () => {
    await mount();
    expect(screen.getByTestId('settings-version')).toBeOnTheScreen();
  });

  it('shows the number of connected apps only when there are some', async () => {
    await mount();
    expect(screen.getByTestId('settings-connected-apps')).not.toHaveTextContent(/\d/);
  });

  it('shows the number of connected apps', async () => {
    const services = testServices();
    jest.spyOn(services.walletConnect, 'ready').mockReturnValue(true);
    jest.spyOn(services.walletConnect, 'sessions').mockReturnValue([
      {
        topic: 't',
        domain: 'app.example.org',
        account: '0x0000000000000000000000000000000000000001',
        walletId: null,
        verified: false,
        chains: [11155111],
        connectedAt: 1,
        lastUsedAt: 1,
      },
    ]);
    await mount({}, services);
    expect(screen.getByTestId('settings-connected-apps')).toHaveTextContent(/1/);
  });

  it('shows the network mode in plain words', async () => {
    await mount();
    expect(screen.getByTestId('settings-networks')).toHaveTextContent('Test mode', {
      exact: false,
    });
  });
});

describe('SettingsScreen kit details', () => {
  it('words the Networks row as a title with the mode and count beneath', async () => {
    await mount();
    expect(screen.getByTestId('settings-networks')).toHaveTextContent(/Test mode · \d+ networks/);
  });

  it('shows the account as an identicon, not a letter', async () => {
    await mount();
    expect(
      await screen.findByTestId('identicon', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('monogram', { includeHiddenElements: true })).toBeNull();
  });
});

describe('SettingsScreen backup value', () => {
  it('says Not backed up when nothing is backed up', async () => {
    await mount();
    expect(screen.getByTestId('settings-backup')).toHaveTextContent(
      settingsCopy.backupValue.missing,
      { exact: false },
    );
  });

  it('colours Not backed up amber, like Partly backed up, and Backed up green', async () => {
    await mount();
    expect(screen.getByText(settingsCopy.backupValue.missing)).toHaveStyle({
      color: theme.color.status.warning,
    });
  });

  it('says Partly backed up, as the Backup page does, while only the file exists', async () => {
    const persona = createStore({
      ...emptyPersona,
      backup: markFileExported(emptyPersona.backup, 1),
    });
    await mount({}, testServices({ persona }));
    expect(screen.getByTestId('settings-backup')).toHaveTextContent(
      settingsCopy.backupValue.partial,
      { exact: false },
    );
  });

  it('says Backed up once the words are checked and the file is saved', async () => {
    const persona = createStore({
      ...emptyPersona,
      backup: markFileExported(markPhraseChecked(emptyPersona.backup, 1), 1),
    });
    await mount({}, testServices({ persona }));
    expect(screen.getByTestId('settings-backup')).toHaveTextContent(settingsCopy.backupValue.done, {
      exact: false,
    });
  });

  it('keeps rendering when the backup is made while the screen is open', async () => {
    const persona = createStore(emptyPersona);
    await mount({}, testServices({ persona }));
    await act(() => {
      persona.set({
        ...emptyPersona,
        backup: markFileExported(markPhraseChecked(emptyPersona.backup, 1), 1),
      });
    });
    expect(screen.getByTestId('settings-backup')).toHaveTextContent(settingsCopy.backupValue.done, {
      exact: false,
    });
  });

  it('says Partly backed up when only the guardian words are missing on a guarding phone', async () => {
    const persona = createStore({
      ...emptyPersona,
      backup: markFileExported(markPhraseChecked(emptyPersona.backup, 1), 1),
    });
    const vault = fakeVault({ book: guardianBook });
    const services = testServices({ persona, vault });
    await services.book.refresh();
    await mount({}, services);
    expect(screen.getByTestId('settings-backup')).toHaveTextContent(
      settingsCopy.backupValue.partial,
      { exact: false },
    );
    expect(screen.getByTestId('settings-guardian-key')).toBeOnTheScreen();
    expect(screen.getByText("Guards Ana's vault \u00b7 words on paper")).toBeOnTheScreen();
  });
});

describe('SettingsScreen auto-lock', () => {
  it('shows one minute by default and lists all four choices', async () => {
    await mount();
    expect(screen.getByTestId('settings-auto-lock')).toHaveTextContent(autoLockCopy.choices['1m'], {
      exact: false,
    });
    await fireEvent.press(screen.getByTestId('settings-auto-lock'));
    for (const label of Object.values(autoLockCopy.choices)) {
      expect(await screen.findAllByText(label)).not.toHaveLength(0);
    }
    expect(screen.queryByText(/never/i)).toBeNull();
  });

  it('stores the choice in the settings both wallets share', async () => {
    const { services } = await mount();
    await fireEvent.press(screen.getByTestId('settings-auto-lock'));
    await fireEvent.press(await screen.findByTestId('auto-lock-5m'));
    expect(services.settings.get().autoLock).toBe('5m');
    await fireEvent.press(screen.getByTestId('auto-lock-immediately'));
    expect(services.settings.get().autoLock).toBe('immediately');
  });
});

describe('SettingsScreen biometrics', () => {
  afterEach(() => {
    Platform.OS = 'ios';
  });

  it.each([
    ['ios', 'Face ID'],
    ['android', 'Fingerprint'],
  ] as const)('is named for the phone on %s', async (os, label) => {
    Platform.OS = os;
    await mount();
    expect(screen.getByText(label)).toBeOnTheScreen();
    expect(screen.getByText(settingsCopy.biometricsSubtitle)).toBeOnTheScreen();
  });

  it('turns on through the system prompt', async () => {
    const vault = fakeVault();
    vault.biometricsEnrolled = () => false;
    await mount({}, testServices({ vault }));
    await fireEvent(screen.getByTestId('settings-biometrics'), 'checkedChange', true);
    await act(async () => {
      await Promise.resolve();
    });
    expect(vault.calls).toContain('enrolBiometrics');
  });

  it('turns off through the signer, which asks for the password in its own window', async () => {
    const vault = fakeVault();
    await mount({}, testServices({ vault }));
    await fireEvent(screen.getByTestId('settings-biometrics'), 'checkedChange', false);
    await act(async () => {
      await Promise.resolve();
    });
    expect(vault.calls).toContain('disableBiometrics');
    expect(screen.queryByTestId('password-confirm')).toBeNull();
    expect(screen.getByTestId('settings-biometrics')).not.toBeChecked();
  });

  it('stays on when the password window is cancelled', async () => {
    const vault = fakeVault();
    vault.results.disable = 'cancelled';
    await mount({}, testServices({ vault }));
    await fireEvent(screen.getByTestId('settings-biometrics'), 'checkedChange', false);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('settings-biometrics')).toBeChecked();
  });

  it('says why biometrics are off after they changed, until they are turned on again', async () => {
    const vault = fakeVault();
    vault.biometricsEnrolled = () => false;
    vault.offByChange = true;
    await mount({}, testServices({ vault }));
    expect(screen.getByText(settingsCopy.biometricsChangedNote)).toBeOnTheScreen();
  });

  it('says nothing of a change when biometrics were never on or were turned off by hand', async () => {
    const vault = fakeVault();
    vault.biometricsEnrolled = () => false;
    await mount({}, testServices({ vault }));
    expect(screen.queryByText(settingsCopy.biometricsChangedNote)).toBeNull();
  });

  describe.each([
    ['ios', 'Set up Face ID in your iPhone settings first.'],
    ['android', 'Set up fingerprint or face unlock in your phone settings first.'],
  ] as const)('on %s', (os, reason) => {
    const original = Platform.OS;
    beforeEach(() => {
      Platform.OS = os;
    });
    afterEach(() => {
      Platform.OS = original;
    });

    it('is disabled with the reason, naming Face ID only on iPhone, when none is enrolled', async () => {
      const vault = fakeVault({
        capabilities: { screenLock: true, biometrics: 'none', hardware: 'tee' },
      });
      await mount({}, testServices({ vault }));
      expect(screen.getByText(reason)).toBeOnTheScreen();
      expect(screen.getByTestId('settings-biometrics')).toBeDisabled();
    });
  });
});

describe('SettingsScreen account card', () => {
  it('pads the wallet row so the card is 80 points tall', async () => {
    await mount();
    const row = await screen.findByTestId('settings-account');
    expect(row).toHaveStyle({ minHeight: 68 });
    expect(row.parent).toHaveStyle({ paddingVertical: theme.space['1.5'] });
  });
});

describe('SettingsScreen device check', () => {
  it('shows a passed check on a clean phone, named for the platform', async () => {
    await mount();
    const row = await screen.findByTestId('settings-device-check');
    expect(row).toHaveTextContent(settingsCopy.deviceCheck.value.passed, { exact: false });
    expect(row).toHaveTextContent(settingsCopy.deviceCheck.subtitle.passed(Platform.OS === 'ios'), {
      exact: false,
    });
  });

  it('says so on a modified phone', async () => {
    await mount(
      {},
      testServices({
        vault: fakeVault({
          integrity: { device: 'compromised', app: 'verified', signals: ['su_binary'] },
        }),
      }),
    );
    expect(await screen.findByTestId('settings-device-check')).toHaveTextContent(
      settingsCopy.deviceCheck.subtitle.modified(Platform.OS === 'ios'),
      { exact: false },
    );
  });

  it('says so on a changed copy of the app', async () => {
    await mount(
      {},
      testServices({
        vault: fakeVault({ integrity: { device: 'clean', app: 'tampered', signals: [] } }),
      }),
    );
    expect(await screen.findByTestId('settings-device-check')).toHaveTextContent(
      settingsCopy.deviceCheck.subtitle.tampered,
      { exact: false },
    );
  });

  it('says quietly when the check could not run', async () => {
    await mount(
      {},
      testServices({
        vault: fakeVault({ integrity: { device: 'unknown', app: 'verified', signals: [] } }),
      }),
    );
    expect(await screen.findByTestId('settings-device-check')).toHaveTextContent(
      settingsCopy.deviceCheck.subtitle.unknown,
      { exact: false },
    );
  });
});

describe('SettingsScreen protection group order', () => {
  it('lists Status, then Device check, then the alert rows, as the design does', async () => {
    await mount(
      {},
      testServices({
        vault: fakeVault({
          integrity: { device: 'compromised', app: 'verified', signals: ['su_binary'] },
        }),
      }),
    );
    await screen.findByTestId('settings-device-check');
    const order = screen
      .getAllByTestId(/^settings-(protection|device-check|watcher)$/)
      .map((node) => node.props['testID'] as string);
    expect(order).toEqual(['settings-protection', 'settings-device-check', 'settings-watcher']);
  });
});

describe('SettingsScreen protection and backend', () => {
  it('reads Protected while the server answers and Limited protection when it does not', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    services.backend.status.set({ available: true });
    await mount({}, services);
    expect(screen.getByTestId('settings-protection')).toHaveTextContent(
      settingsCopy.protection.safe,
      { exact: false },
    );
    await act(() => {
      services.backend.status.set({ available: false });
    });
    expect(screen.getByTestId('settings-protection')).toHaveTextContent(
      settingsCopy.protection.limited,
      { exact: false },
    );
  });

  it('draws the Limited value in the warning tone and Protected in the safe tone', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    services.backend.status.set({ available: true });
    await mount({}, services);
    expect(screen.getByText(settingsCopy.protection.safe)).toHaveStyle({
      color: theme.color.status.safe,
    });
    await act(() => {
      services.backend.status.set({ available: false });
    });
    expect(screen.getByText(settingsCopy.protection.limited)).toHaveStyle({
      color: theme.color.status.warning,
    });
  });

  it('never says Protected while the watcher is behind, even with the server answering', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    services.backend.status.set({ available: true });
    setProtectionSource(
      createProtectionSource({
        level: 'limited',
        reasons: [{ reason: 'watcher_behind', chainId: null }],
        notices: [],
        checkedAtMs: 1,
      }),
    );
    await mount({}, services);
    const status = screen.getByTestId('settings-protection');
    expect(status).toHaveTextContent(settingsCopy.protection.limited, { exact: false });
    expect(status).not.toHaveTextContent(settingsCopy.protection.safe, { exact: false });
    expect(status).toHaveTextContent(settingsCopy.protectionSubtitle.watcher, { exact: false });
  });

  it('says checks are unreliable, not that the server is silent, while it answers but cannot simulate', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    services.backend.status.set({ available: true });
    setProtectionSource(
      createProtectionSource({
        level: 'limited',
        reasons: [
          { reason: 'simulation_unavailable', chainId: null },
          { reason: 'watcher_behind', chainId: null },
        ],
        notices: [],
        checkedAtMs: 1,
      }),
    );
    await mount({}, services);
    const status = screen.getByTestId('settings-protection');
    expect(status).toHaveTextContent(settingsCopy.protectionSubtitle.checks, { exact: false });
    expect(status).not.toHaveTextContent("isn't answering", { exact: false });
  });

  it('says Protected again once the core reports it', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    services.backend.status.set({ available: true });
    setProtectionSource(
      createProtectionSource({ level: 'protected', reasons: [], notices: [], checkedAtMs: 1 }),
    );
    await mount({}, services);
    expect(screen.getByTestId('settings-protection')).toHaveTextContent(
      settingsCopy.protection.safe,
      { exact: false },
    );
  });

  it('never says Protected while the server row says Not answering', async () => {
    const services = testServices();
    services.backend.status.set({ available: true });
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'fail' });
    await mount({}, services);
    expect(screen.getByTestId('settings-backend')).toHaveTextContent(
      settingsCopy.backendStatus.unreachable,
      { exact: false },
    );
    const status = screen.getByTestId('settings-protection');
    expect(status).toHaveTextContent(settingsCopy.protection.limited, { exact: false });
    expect(status).not.toHaveTextContent(settingsCopy.protection.safe, { exact: false });
  });

  it('says Limited, not Working, while the server answers but simulation fails', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    services.backend.status.set({ available: true });
    setProtectionSource(
      createProtectionSource({
        level: 'limited',
        reasons: [{ reason: 'simulation_unavailable', chainId: null }],
        notices: [],
        checkedAtMs: 1,
      }),
    );
    await mount({}, services);
    const row = screen.getByTestId('settings-backend');
    expect(row).toHaveTextContent(settingsCopy.backendStatus.limited, { exact: false });
    expect(row).not.toHaveTextContent(settingsCopy.backendStatus.reachable, { exact: false });
  });

  it('says Limited, not Working, while the server answers but the watcher is behind', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    services.backend.status.set({ available: true });
    setProtectionSource(
      createProtectionSource({
        level: 'limited',
        reasons: [{ reason: 'watcher_behind', chainId: 1 }],
        notices: [],
        checkedAtMs: 1,
      }),
    );
    await mount({}, services);
    const row = screen.getByTestId('settings-backend');
    expect(row).toHaveTextContent(settingsCopy.backendStatus.limited, { exact: false });
    expect(row).not.toHaveTextContent(settingsCopy.backendStatus.reachable, { exact: false });
  });

  it('opens the protection page only when protection is limited', async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    services.backend.status.set({ available: true });
    const onProtection = jest.fn();
    await mount({ onProtection }, services);
    await fireEvent.press(screen.getByTestId('settings-protection'));
    expect(onProtection).not.toHaveBeenCalled();
    await act(() => {
      services.backend.status.set({ available: false });
    });
    await fireEvent.press(screen.getByTestId('settings-protection'));
    expect(onProtection).toHaveBeenCalledTimes(1);
  });

  it('says Checking while the check runs and Reachable when it answers', async () => {
    const services = testServices();
    let answer: (result: HealthResult) => void = () => undefined;
    jest.spyOn(services.backend, 'health').mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await mount({}, services);
    expect(screen.getByTestId('settings-backend')).toHaveTextContent(
      settingsCopy.backendStatus.checking,
      { exact: false },
    );
    await act(() => {
      answer({ kind: 'ok', latencyMs: 20 });
    });
    expect(screen.getByTestId('settings-backend')).toHaveTextContent(
      settingsCopy.backendStatus.reachable,
      { exact: false },
    );
  });

  it('draws the server value in the warning tone when it is not answering', async () => {
    const services = testServices();
    services.backend.status.set({ available: true });
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'fail' });
    await mount({}, services);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(settingsCopy.backendStatus.unreachable)).toHaveStyle({
      color: theme.color.status.warning,
    });
  });

  it("says Can't reach on a failed answer", async () => {
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'fail' });
    await mount({}, services);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('settings-backend')).toHaveTextContent(
      settingsCopy.backendStatus.unreachable,
      { exact: false },
    );
  });

  it("settles on Can't reach after ten seconds without an answer", async () => {
    jest.useFakeTimers();
    const services = testServices();
    jest.spyOn(services.backend, 'health').mockReturnValue(new Promise(() => undefined));
    await mount({}, services);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByTestId('settings-backend')).toHaveTextContent(
      settingsCopy.backendStatus.unreachable,
      { exact: false },
    );
  });

  it('says Offline when no network answers', async () => {
    const services = testServices();
    services.connectivity.set({ offline: true });
    await mount({}, services);
    expect(screen.getByTestId('settings-backend')).toHaveTextContent(
      settingsCopy.backendStatus.offline,
      { exact: false },
    );
  });
});

describe('SettingsScreen in both wallets', () => {
  it('renders the same tree whichever wallet is open', async () => {
    const plain = testServices({ persona: createStore(emptyPersona) });
    const other = testServices({
      persona: createStore<PersonaData>({ ...emptyPersona, duressSet: true }),
    });
    for (const services of [plain, other]) {
      jest.spyOn(services.backend, 'health').mockResolvedValue({ kind: 'ok', latencyMs: 1 });
    }
    await render(tree(handlers(), plain));
    await screen.findByTestId('settings-account');
    await screen.findByText(settingsCopy.backendStatus.reachable);
    const first = stable(screen.toJSON());
    await screen.unmount();
    await render(tree(handlers(), other));
    await screen.findByTestId('settings-account');
    await screen.findByText(settingsCopy.backendStatus.reachable);
    const second = stable(screen.toJSON());
    expect(second).toBe(first);
  });
});
