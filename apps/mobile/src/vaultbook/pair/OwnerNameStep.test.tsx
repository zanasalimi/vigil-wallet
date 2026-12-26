import { fireEvent, render, screen } from '@testing-library/react-native';

import { OwnerNameStep } from './OwnerNameStep';

describe('OwnerNameStep', () => {
  it('disabled: Show my code waits for a name', async () => {
    const onSubmit = jest.fn();
    await render(
      <OwnerNameStep kind="owner" hasVaultName defaultVaultName="My vault" onSubmit={onSubmit} />,
    );
    expect(screen.getByText('Show my code')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Show my code'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('sends the trimmed name and the vault name', async () => {
    const onSubmit = jest.fn();
    await render(
      <OwnerNameStep kind="owner" hasVaultName defaultVaultName="My vault" onSubmit={onSubmit} />,
    );
    await fireEvent.changeText(screen.getByLabelText('Your name for your guardian'), '  Ana ');
    await fireEvent.press(screen.getByText('Show my code'));
    expect(onSubmit).toHaveBeenCalledWith({ ownerName: 'Ana', vaultName: 'My vault' });
  });

  it('replace: says why and has no vault name field', async () => {
    await render(
      <OwnerNameStep
        kind="replace"
        hasVaultName={false}
        defaultVaultName="My vault"
        onSubmit={jest.fn()}
      />,
    );
    expect(screen.getByText(/Your current guardian approves this once/)).toBeOnTheScreen();
    expect(screen.queryByLabelText('Name of this vault')).toBeNull();
  });

  it('shows step 1 of 5', async () => {
    await render(
      <OwnerNameStep kind="owner" hasVaultName defaultVaultName="My vault" onSubmit={jest.fn()} />,
    );
    expect(screen.getByText('Step 1 of 5')).toBeOnTheScreen();
  });
});
