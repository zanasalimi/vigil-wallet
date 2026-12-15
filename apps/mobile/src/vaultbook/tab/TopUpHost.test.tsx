import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { VaultsProvider } from '../context';
import type { TopUpPlan, VaultsService } from '../service';
import { TopUpHost } from './TopUpHost';

const plan: TopUpPlan = { have: 10n ** 18n, need: 10n ** 13n, cap: 10n ** 14n, leftover: 0n };

async function setup(service: Partial<VaultsService>, onReceive = jest.fn()) {
  const onClose = jest.fn();
  await render(
    <VaultsProvider service={fakeVaultsService(service)}>
      <TopUpHost
        target={{ kind: 'guardian', vaultId: 'g1' }}
        symbol="ETH"
        decimals={18}
        onClose={onClose}
        onReceive={onReceive}
      />
    </VaultsProvider>,
  );
  await act(() => undefined);
  return { onClose, onReceive };
}

describe('TopUpHost', () => {
  it('reads the plan and sends exactly what is needed', async () => {
    const topUp = jest.fn().mockResolvedValue({ ok: true, value: undefined });
    const { onClose } = await setup({
      topUpPlan: () => Promise.resolve({ ok: true, value: plan }),
      topUp,
    });
    await fireEvent.press(screen.getByText('Top up 0.00001 ETH'));
    expect(topUp).toHaveBeenCalledWith({ kind: 'guardian', vaultId: 'g1' }, plan.need);
    await act(() => undefined);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows an error and keeps the sheet open when sending fails', async () => {
    const { onClose } = await setup({
      topUpPlan: () => Promise.resolve({ ok: true, value: plan }),
      topUp: () => Promise.resolve({ ok: false, reason: 'rejected' }),
    });
    await fireEvent.press(screen.getByText('Top up 0.00001 ETH'));
    await act(() => undefined);
    expect(screen.getByText("Couldn't send. Nothing moved. Try again.")).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says it is offline when the plan cannot be read without a connection', async () => {
    await setup({ topUpPlan: () => Promise.resolve({ ok: false, reason: 'offline' }) });
    expect(screen.getByText('Connect to the internet to add fees.')).toBeOnTheScreen();
  });

  it('reads the plan again on Try again', async () => {
    const topUpPlan = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'unavailable' })
      .mockResolvedValueOnce({ ok: true, value: plan });
    await setup({ topUpPlan });
    await fireEvent.press(screen.getByText('Try again'));
    await act(() => undefined);
    expect(topUpPlan).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Top up 0.00001 ETH')).toBeOnTheScreen();
  });
});
