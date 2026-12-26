import { fireEvent, render, screen } from '@testing-library/react-native';

import { AddVaultView, type AddVaultStage } from './AddVaultView';

async function setup(stage: AddVaultStage, overrides: object = {}) {
  const props = {
    stage,
    phase: 'idle' as const,
    permission: 'granted' as const,
    onRequestPermission: jest.fn(),
    renderCamera: jest.fn<null, [(data: string) => void]>(() => null),
    onText: jest.fn(),
    readText: jest.fn(() => Promise.resolve('pasted')),
    onScanAgain: jest.fn(),
    onVerify: jest.fn(),
    onChooseRemove: jest.fn(),
    onNotMine: jest.fn(),
    onFinish: jest.fn(),
    onKeepWaiting: jest.fn(),
    onBack: jest.fn(),
    ...overrides,
  };
  await render(<AddVaultView {...props} />);
  return props;
}

describe('AddVaultView', () => {
  it('asks for the code and hands every scanned text on', async () => {
    const props = await setup({ kind: 'scan' });
    expect(screen.getByText('Scan the vault code from your old phone')).toBeOnTheScreen();
    const feed = props.renderCamera.mock.calls[0]?.[0];
    feed?.('vigil-vault:1:84532:0xabc:1:K7Q4M2XD');
    expect(props.onText).toHaveBeenCalledWith('vigil-vault:1:84532:0xabc:1:K7Q4M2XD');
  });

  it('takes the code by paste when the camera is denied', async () => {
    const props = await setup({ kind: 'scan' }, { permission: 'denied' });
    await fireEvent.press(screen.getByText('Paste code'));
    expect(props.readText).toHaveBeenCalled();
  });

  it.each([
    ['malformed', "That isn't a vault code."],
    ['forged', "That code doesn't add up. Ask for a new one."],
    ['expired', 'That code expired. Ask the old phone for a new one.'],
    ['wrong-network', 'That vault is on a different network than this app is using.'],
  ] as const)('says why a %s code was refused and offers another scan', async (reason, words) => {
    const props = await setup({ kind: 'refused', reason });
    expect(screen.getByText(words)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Scan again'));
    expect(props.onScanAgain).toHaveBeenCalledTimes(1);
  });

  it('says nothing was added when this wallet is not on the vault', async () => {
    await setup({ kind: 'none' });
    expect(
      screen.getByText('This wallet is not on that vault, so nothing was added.'),
    ).toBeOnTheScreen();
  });

  it('says when the network could not be reached', async () => {
    await setup({ kind: 'offline' });
    expect(screen.getByText(/Couldn't reach the network/)).toBeOnTheScreen();
  });

  it('shows the checking state', async () => {
    await setup({ kind: 'checking' });
    expect(screen.getByText('Checking the vault')).toBeOnTheScreen();
  });

  it('lists a found vault for the person to confirm', async () => {
    const props = await setup({
      kind: 'list',
      candidates: [
        { id: '84532:0xabc', role: 'owner', name: 'Vault 0xabc', network: 'Base Sepolia' },
      ],
      verifying: null,
      verified: [],
    });
    await fireEvent.press(screen.getByText('Verify'));
    expect(props.onVerify).toHaveBeenCalledWith('84532:0xabc');
  });
});
