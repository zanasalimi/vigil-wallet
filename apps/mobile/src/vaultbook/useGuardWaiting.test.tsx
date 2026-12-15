import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { fakeVaultsService, snapshotOf, vaultSummary } from '../../test/fakes/vaultsService';
import { VaultsProvider } from './context';
import type { QueuedWithdrawal, VaultsSnapshot } from './types';
import type { VaultsService } from './service';
import { useGuardWaiting } from './useGuardWaiting';

const withdrawal = (nonce: bigint): QueuedWithdrawal => ({
  nonce,
  value: 1n,
  to: '0x1111111111111111111111111111111111111111',
  readyAt: 10,
});

function Probe() {
  return <Text testID="waiting">{String(useGuardWaiting())}</Text>;
}

async function show(service: VaultsService) {
  await render(
    <VaultsProvider service={service}>
      <Probe />
    </VaultsProvider>,
  );
}

const snapshotWith = (queues: readonly (readonly QueuedWithdrawal[])[]): VaultsSnapshot =>
  snapshotOf({ guarded: queues.map((queue) => vaultSummary({ queue })) });

describe('useGuardWaiting', () => {
  it('adds up the withdrawals waiting on every guarded vault', async () => {
    const snapshot = snapshotWith([[withdrawal(1n), withdrawal(2n)], [withdrawal(3n)], []]);
    await show(
      fakeVaultsService({ snapshot: () => Promise.resolve({ ok: true, value: snapshot }) }),
    );
    expect(await screen.findByText('3')).toBeOnTheScreen();
  });

  it('is zero while loading and when the read failed with nothing to show', async () => {
    await show(
      fakeVaultsService({ snapshot: () => Promise.resolve({ ok: false, reason: 'offline' }) }),
    );
    expect(screen.getByTestId('waiting')).toHaveTextContent('0');
  });
});
