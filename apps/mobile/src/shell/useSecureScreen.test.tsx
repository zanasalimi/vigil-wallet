import { render } from '@testing-library/react-native';

import { fakeVault } from '../../test/fakes/vault';
import { useSecureScreen } from './useSecureScreen';

function Probe({ vault }: { vault: ReturnType<typeof fakeVault> }) {
  useSecureScreen(vault);
  return null;
}

describe('useSecureScreen', () => {
  it('blocks capture while the screen is open and releases it when it closes', async () => {
    const vault = fakeVault();
    const view = await render(<Probe vault={vault} />);
    expect(vault.calls).toEqual(['setScreenSecure:true']);
    await view.unmount();
    expect(vault.calls).toEqual(['setScreenSecure:true', 'setScreenSecure:false']);
  });
});
