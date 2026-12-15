import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { ReleaseScreen } from './ReleaseScreen';

let feed: (data: string) => void = () => undefined;

const request = {
  kind: 'payment' as const,
  ownerName: 'Ana',
  vaultName: "Ana's vault",
  value: 10n ** 18n,
  to: '0x8F3a000000000000000000000000000000004e2B',
  expiresAt: Math.floor(Date.now() / 1000) + 600,
};

async function mount(service: VaultsService, vault = fakeVault({})) {
  const onClose = jest.fn();
  await render(
    <WalletProvider services={testServices({ vault })}>
      <VaultsProvider service={service}>
        <ReleaseScreen
          permission="granted"
          onRequestPermission={jest.fn()}
          renderCamera={(onCode) => {
            feed = onCode;
            return <Text>camera</Text>;
          }}
          readText={() => Promise.resolve('')}
          onShare={jest.fn()}
          onClose={onClose}
        />
      </VaultsProvider>
    </WalletProvider>,
  );
  return { onClose, vault };
}

describe('ReleaseScreen', () => {
  it('blocks screenshots while it is open', async () => {
    const { vault } = await mount(fakeVaultsService());
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('shows the request that passed verification', async () => {
    await mount(
      fakeVaultsService({
        verifyReleaseRequest: () => Promise.resolve({ ok: true, value: request }),
      }),
    );
    await act(() => {
      feed('vgp1:1/1:AAAA');
    });
    expect(await screen.findByText('Release this withdrawal')).toBeOnTheScreen();
    expect(screen.getByText('1 ETH')).toBeOnTheScreen();
  });

  it('takes the request pasted as text when the camera is not used', async () => {
    const verifyReleaseRequest = jest.fn(() =>
      Promise.resolve({ ok: true, value: request } as const),
    );
    await mount(fakeVaultsService({ verifyReleaseRequest }));
    await fireEvent.changeText(
      screen.getByTestId('release-scan-paste'),
      'vgp1:1/2:AAAA vgp1:2/2:BBBB',
    );
    await fireEvent.press(screen.getByTestId('release-scan-paste-submit'));
    expect(await screen.findByText('Release this withdrawal')).toBeOnTheScreen();
    expect(verifyReleaseRequest).toHaveBeenCalledWith(['vgp1:1/2:AAAA', 'vgp1:2/2:BBBB']);
  });

  it('shows the refusal when the request does not verify', async () => {
    await mount(fakeVaultsService());
    await act(() => {
      feed('vgp1:1/1:AAAA');
    });
    expect(
      await screen.findByText("Couldn't release it. Nothing moved. Try again."),
    ).toBeOnTheScreen();
  });

  it('tells the service and closes when the guardian declines', async () => {
    const declineRelease = jest.fn();
    const { onClose } = await mount(
      fakeVaultsService({
        declineRelease,
        verifyReleaseRequest: () => Promise.resolve({ ok: true, value: request }),
      }),
    );
    await act(() => {
      feed('vgp1:1/1:AAAA');
    });
    await fireEvent.press(await screen.findByText("Don't release"));
    expect(declineRelease).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('approves a replacement and shows the answer for the owner phone', async () => {
    const approveRelease = jest.fn(() =>
      Promise.resolve({ ok: true, value: ['vgp1:1/1:CCCC'] } as const),
    );
    await mount(
      fakeVaultsService({
        approveRelease,
        verifyReleaseRequest: () =>
          Promise.resolve({
            ok: true,
            value: {
              kind: 'replacement',
              ownerName: 'Ana',
              vaultName: "Ana's vault",
              expiresAt: request.expiresAt,
            },
          }),
      }),
    );
    await act(() => {
      feed('vgp1:1/1:AAAA');
    });
    expect(await screen.findByText('Approve a new guardian?')).toBeOnTheScreen();
    expect(screen.queryByText('1 ETH')).toBeNull();
  });
});
