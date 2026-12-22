import { render } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { WalletProvider } from '../wallet/context';
import { SecureScreen } from './SecureScreen';

describe('SecureScreen', () => {
  it('blocks capture while mounted and releases it on unmount', async () => {
    const vault = fakeVault();
    const view = await render(
      <WalletProvider services={testServices({ vault })}>
        <SecureScreen />
      </WalletProvider>,
    );
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });
});
