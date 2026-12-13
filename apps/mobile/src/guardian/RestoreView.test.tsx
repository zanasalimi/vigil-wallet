import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { copy } from '../copy/copy';
import { fakeVault } from '../../test/fakes/vault';
import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { GuardianRestoreView, type GuardianRestoreViewProps } from './RestoreView';

const text = copy.guardianMode;

function view(overrides: Partial<GuardianRestoreViewProps> = {}) {
  const props: GuardianRestoreViewProps = {
    status: { kind: 'scan' },
    camera: {
      permission: 'granted',
      onRequestPermission: jest.fn(),
      renderCamera: () => <Text>camera</Text>,
    },
    onAdd: jest.fn(),
    onDone: jest.fn(),
    onRetry: jest.fn(),
    ...overrides,
  };
  return {
    props,
    ui: (
      <WalletProvider services={testServices({ vault: fakeVault({ exists: true }) })}>
        <GuardianRestoreView {...props} />
      </WalletProvider>
    ),
  };
}

describe('guardian restore view', () => {
  it('asks for the vault code and offers the scanner', async () => {
    await render(view().ui);
    expect(screen.getByText(text.restoreTitle)).toBeOnTheScreen();
    expect(screen.getByText(text.restoreBody)).toBeOnTheScreen();
  });

  it('says it is checking and shows no scanner meanwhile', async () => {
    await render(view({ status: { kind: 'checking' } }).ui);
    expect(screen.getByLabelText(text.restoreChecking)).toBeOnTheScreen();
    expect(screen.queryByText(copy.guardianMode.restoreBody)).toBeNull();
  });

  it.each([
    ['not-a-vault', text.restoreNotVaultTitle, text.restoreNotVaultBody],
    ['unreadable', text.restoreUnreadableTitle, text.restoreUnreadableBody],
    ['declined', text.restoreDeclinedTitle, text.restoreDeclinedBody],
    ['full', text.restoreFullTitle, text.restoreFullBody],
    ['refused', text.restoreRefusedTitle, text.restoreRefusedBody],
  ] as const)(
    'says in plain words what %s means and offers another try',
    async (kind, title, body) => {
      const { props, ui } = view({ status: { kind } });
      await render(ui);
      expect(screen.getByText(title)).toBeOnTheScreen();
      expect(screen.getByText(body)).toBeOnTheScreen();
      await fireEvent.press(screen.getByText(copy.common.retry));
      expect(props.onRetry).toHaveBeenCalledTimes(1);
    },
  );

  it('confirms the vault is guarded again and leaves', async () => {
    const { props, ui } = view({ status: { kind: 'pinned' } });
    await render(ui);
    expect(screen.getByText(text.restoreDone)).toBeOnTheScreen();
    expect(screen.getByText(text.restoreDoneBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(copy.common.done));
    expect(props.onDone).toHaveBeenCalledTimes(1);
  });
});
