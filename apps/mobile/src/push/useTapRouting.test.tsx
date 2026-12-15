import { act, render } from '@testing-library/react-native';

import { fakeVaultsService, snapshotOf, vaultSummary } from '../../test/fakes/vaultsService';
import { testServices } from '../../test/fakes/services';
import type { Alert } from '../alerts/types';
import { VaultsProvider } from '../vaultbook/context';
import type { VaultsService } from '../vaultbook/service';
import { WalletProvider } from '../wallet/context';
import { createTapInbox } from './tapInbox';
import { useTapRouting } from './useTapRouting';

function Probe({
  inbox,
  navigate,
}: {
  inbox: ReturnType<typeof createTapInbox>;
  navigate: (route: string) => void;
}) {
  useTapRouting(inbox, navigate);
  return null;
}

const safe = `0x${'0'.repeat(38)}aa` as const;

async function mount(
  inbox: ReturnType<typeof createTapInbox>,
  options: { alerts?: Alert[]; vaults?: Partial<VaultsService> } = {},
) {
  const services = testServices();
  if (options.alerts !== undefined) {
    services.persona.set({
      ...services.persona.get(),
      alerts: { ...services.persona.get().alerts, items: options.alerts },
    });
  }
  const flags = jest.spyOn(services.backend, 'flags');
  const navigate = jest.fn();
  const view = await render(
    <WalletProvider services={services}>
      <VaultsProvider service={fakeVaultsService(options.vaults)}>
        <Probe inbox={inbox} navigate={navigate} />
      </VaultsProvider>
    </WalletProvider>,
  );
  return { navigate, flags, view };
}

const queued = (): Alert =>
  ({
    key: 'k',
    kind: 'vault_withdrawal_queued',
    level: 'caution',
    chainId: 84532,
    address: safe,
    role: 'vault',
    nonce: '1',
    flagId: 'f',
    blockNumber: 1n,
    facts: {},
    state: 'open',
    count: 1,
    firstSeenMs: 1,
    lastSeenMs: 10,
    handledAtMs: null,
    expectedUntilMs: null,
  }) as Alert;

const withGuarded = {
  snapshot: () =>
    Promise.resolve({
      ok: true as const,
      value: snapshotOf({
        guarded: [vaultSummary({ id: 'g1', role: 'guardian', key: { chainId: 84532n, safe } })],
      }),
    }),
};

describe('useTapRouting', () => {
  it('opens the alerts list for a tap that waited through the lock screen', async () => {
    const inbox = createTapInbox();
    inbox.put();
    const { navigate } = await mount(inbox);
    await act(() => undefined);
    expect(navigate).toHaveBeenCalledWith('/alerts');
    expect(inbox.take()).toBe(false);
  });

  it('opens the guarded vault when the newest open event is on it', async () => {
    const inbox = createTapInbox();
    inbox.put();
    const { navigate } = await mount(inbox, { alerts: [queued()], vaults: withGuarded });
    await act(() => undefined);
    expect(navigate).toHaveBeenCalledWith('/guarding/g1');
  });

  it('falls back to the alerts list when the vaults cannot be read', async () => {
    const inbox = createTapInbox();
    inbox.put();
    const { navigate } = await mount(inbox, { alerts: [queued()] });
    await act(() => undefined);
    expect(navigate).toHaveBeenCalledWith('/alerts');
  });

  it('routes a tap that arrives while the wallet is open, and checks the feed', async () => {
    const inbox = createTapInbox();
    const { navigate, flags } = await mount(inbox);
    expect(navigate).not.toHaveBeenCalled();
    await act(() => {
      inbox.put();
    });
    await act(() => undefined);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(flags).toHaveBeenCalled();
  });

  it('does nothing without a tap', async () => {
    const { navigate, flags } = await mount(createTapInbox());
    await act(() => undefined);
    expect(navigate).not.toHaveBeenCalled();
    expect(flags).not.toHaveBeenCalled();
  });

  it('stops listening when it unmounts', async () => {
    const inbox = createTapInbox();
    const { navigate, view } = await mount(inbox);
    await view.unmount();
    inbox.put();
    expect(navigate).not.toHaveBeenCalled();
  });
});
