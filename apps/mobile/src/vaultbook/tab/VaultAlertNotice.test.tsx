import { fireEvent, render, screen } from '@testing-library/react-native';

import { applyDrafts } from '../../alerts/state';
import { emptyAlerts, type AlertDraft } from '../../alerts/types';
import { alertsCopy } from '../../copy/alerts';
import { VaultAlertNotice } from './VaultAlertNotice';

const changed: AlertDraft = {
  key: 'vault_config_changed|84532|0xv|1',
  kind: 'vault_config_changed',
  level: 'caution',
  chainId: 84532,
  address: '0x1111111111111111111111111111111111111111',
  role: 'vault',
  nonce: '1',
  flagId: '1',
  blockNumber: 1n,
  facts: {},
  count: 1,
};

describe('VaultAlertNotice', () => {
  it('says what changed, what to do, and opens the alert', async () => {
    const [alert] = applyDrafts(emptyAlerts, [changed], 1000).data.items;
    if (alert === undefined) throw new Error('fixture has an alert');
    const onOpen = jest.fn();
    await render(<VaultAlertNotice alert={alert} onOpen={onOpen} />);
    expect(screen.getByText(alertsCopy.vault.configTitle)).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.vault.configBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(alertsCopy.newAlert.view));
    expect(onOpen).toHaveBeenCalledWith(changed.key);
  });
});
