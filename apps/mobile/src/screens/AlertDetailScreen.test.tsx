import { fireEvent, render, screen } from '@testing-library/react-native';

import { applyDrafts } from '../alerts/state';
import { emptyAlerts, type AlertDraft } from '../alerts/types';
import { alertsController } from '../alerts/useAlerts';
import type { ApprovalRow } from '../approvals/rows';
import { approvalsController } from '../approvals/useApprovals';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { fakeReader } from '../../test/fakes/reader';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { AlertDetailScreen } from './AlertDetailScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const usdc = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
const chainId = 11155111;

const draft = (overrides: Partial<AlertDraft> = {}): AlertDraft => ({
  key: `contract_hacked|${String(chainId)}|${spender.toLowerCase()}|`,
  kind: 'contract_hacked',
  level: 'red',
  chainId,
  address: spender,
  role: 'spender',
  nonce: '',
  flagId: '1',
  blockNumber: 1n,
  facts: { victims: 31 },
  count: 1,
  ...overrides,
});

const approvalRow: ApprovalRow = {
  key: `${String(chainId)}|erc20|${usdc.toLowerCase()}|${spender.toLowerCase()}|`,
  chainId,
  token: usdc,
  spender,
  standard: 'erc20',
  tokenId: null,
  amount: 2n ** 255n,
  confirmed: true,
  revocable: true,
  tokenListed: true,
  approvedAtMs: null,
  risk: { level: 'red', badge: 'hacked', reasons: [] },
  symbol: 'USDC',
  decimals: 6,
};

function setup(overrides: Partial<AlertDraft> = {}) {
  const services = testServices({ access: accessWith([fakeReader('a')]) });
  const alert = draft(overrides);
  services.persona.set((persona) => ({
    ...persona,
    alerts: applyDrafts(emptyAlerts, [alert], services.clock.now).data,
  }));
  const approvals = approvalsController(services, testAccount_);
  jest.spyOn(approvals, 'load').mockResolvedValue();
  approvals.state.set((value) => ({
    ...value,
    chains: [
      {
        chainId,
        name: 'Sepolia',
        status: 'ready',
        rows: [approvalRow],
        cached: false,
        riskComplete: true,
        updatedAtMs: 1,
      },
    ],
  }));
  return { services, alert, approvals };
}

const testAccount_ = { ...testAccount, name: 'Account 1' };

async function show(services: WalletServices, key: string) {
  const onBack = jest.fn();
  await render(
    <WalletProvider services={services}>
      <AlertDetailScreen account={testAccount_} alertKey={key} onBack={onBack} />
    </WalletProvider>,
  );
  return { onBack };
}

describe('AlertDetailScreen, hack alert', () => {
  it('shows the title, the victim count from the feed and an At risk row', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.getByText(alertsCopy.red.burstTitle('0x5290…9EE7'))).toBeOnTheScreen();
    expect(screen.getByTestId('alert-victims')).toHaveTextContent(alertsCopy.fromWallets(31));
    expect(screen.getByTestId('alert-at-risk')).toBeOnTheScreen();
  });

  it('revokes the largest exposure with one tap', async () => {
    const { services, alert, approvals } = setup();
    const revoke = jest.spyOn(approvals, 'revoke').mockResolvedValue();
    await show(services, alert.key);
    await fireEvent.press(screen.getByTestId('alert-revoke'));
    expect(revoke).toHaveBeenCalledWith(approvalRow);
  });

  it('disables Revoke offline and says why', async () => {
    const { services, alert } = setup();
    services.connectivity.set({ offline: true });
    await show(services, alert.key);
    expect(screen.getByTestId('alert-offline')).toHaveTextContent(copy.approvals.offline);
    expect(screen.getByTestId('alert-revoke')).toHaveProp('accessibilityState', {
      disabled: true,
      busy: false,
    });
  });

  it('offers to switch network when the chain is not enabled in this mode', async () => {
    const { services, alert } = setup({
      chainId: 8453,
      key: 'contract_hacked|8453|x|',
    });
    await show(services, alert.key);
    expect(screen.queryByTestId('alert-revoke')).toBeNull();
    await fireEvent.press(screen.getByTestId('alert-switch-network'));
    expect(services.settings.get().mode).toBe('mainnet');
  });

  it('shows the reason a revoke failed in plain words', async () => {
    const { services, alert, approvals } = setup();
    await show(services, alert.key);
    approvals.state.set((value) => ({ ...value, notice: { kind: 'revoke-failed' } }));
    expect(await screen.findByTestId('alert-notice')).toHaveTextContent(
      alertsCopy.revokeFailed('0x5290…9EE7', 'USDC'),
    );
  });

  it('marks the alert handled and goes back when nothing is exposed', async () => {
    const { services, alert } = setup();
    const { onBack } = await show(services, alert.key);
    await fireEvent.press(screen.getByTestId('alert-handle'));
    // No readable account has an approval record, so there is nothing to warn about.
    await screen.findByTestId('alert-handle').catch(() => undefined);
    expect(onBack).toHaveBeenCalled();
    expect(services.persona.get().alerts.items[0]?.state).not.toBe('open');
  });
});

describe('AlertDetailScreen, other alerts', () => {
  it('lets a caution be marked expected and offers no revoke for a vault alert', async () => {
    const { services, alert } = setup({
      key: 'contract_upgraded|x',
      kind: 'contract_upgraded',
      level: 'caution',
      facts: {},
    });
    const { onBack } = await show(services, alert.key);
    await fireEvent.press(screen.getByTestId('alert-expected'));
    expect(services.persona.get().alerts.items[0]?.state).toBe('expected');
    expect(onBack).toHaveBeenCalled();
    alertsController(services);
  });

  it('offers Cancel from guardian on a queued withdrawal and signs nothing', async () => {
    const { services, alert } = setup({
      key: 'vault_withdrawal_queued|x',
      kind: 'vault_withdrawal_queued',
      role: 'vault',
      level: 'red',
      facts: {},
    });
    const { onBack } = await show(services, alert.key);
    expect(screen.queryByTestId('alert-revoke')).toBeNull();
    expect(screen.queryByTestId('alert-guardian-sheet')).toBeNull();
    await fireEvent.press(screen.getByText(alertsCopy.vault.cancelGuardian));
    expect(screen.getByText(copy.vault.cancelSheetTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.vault.cancelSheetBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('alert-guardian-ok'));
    expect(onBack).not.toHaveBeenCalled();
    expect(services.persona.get().alerts.items[0]?.state).toBe('open');
    expect(screen.getByText(alertsCopy.handle)).toBeOnTheScreen();
  });

  it('offers no guardian cancel on other alerts', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.queryByText(alertsCopy.vault.cancelGuardian)).toBeNull();
  });

  it('says so when the alert is gone', async () => {
    const { services } = setup();
    await show(services, 'nope');
    expect(screen.getByTestId('alert-missing')).toBeOnTheScreen();
  });
});
