import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { fakeVaultsService, snapshotOf, vaultSummary } from '../../test/fakes/vaultsService';
import { useVaultsSnapshot, VaultsProvider } from './context';
import type { VaultsService } from './service';

function Probe() {
  const { state } = useVaultsSnapshot();
  return (
    <Text testID="probe">
      {state.status === 'ready' ? state.snapshot.owned.map((v) => v.name).join(',') : state.status}
    </Text>
  );
}

const show = (service: VaultsService) => (
  <VaultsProvider service={service}>
    <Probe />
  </VaultsProvider>
);

describe('useVaultsSnapshot', () => {
  it('starts from the last good read when a screen opens, then refreshes behind it', async () => {
    let release: (() => void) | undefined;
    let calls = 0;
    const service = fakeVaultsService({
      snapshot: () => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({
            ok: true,
            value: snapshotOf({ owned: [vaultSummary({ id: 'a', name: 'Savings' })] }),
          });
        }
        return new Promise((resolve) => {
          release = () => {
            resolve({
              ok: true,
              value: snapshotOf({ owned: [vaultSummary({ id: 'a', name: 'Renamed' })] }),
            });
          };
        });
      },
    });
    const first = await render(show(service));
    await act(() => undefined);
    expect(screen.getByTestId('probe')).toHaveTextContent('Savings');
    await first.unmount();

    await render(show(service));
    expect(screen.getByTestId('probe')).toHaveTextContent('Savings');
    await act(async () => {
      release?.();
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('Renamed');
  });

  it('still says loading for a service that has never answered', async () => {
    await render(show(fakeVaultsService({ snapshot: () => new Promise(() => undefined) })));
    expect(screen.getByTestId('probe')).toHaveTextContent('loading');
  });
});
