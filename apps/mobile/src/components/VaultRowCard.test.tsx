import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { haptic } from './haptics';
import { VaultRowCard, vaultRowStates } from './VaultRowCard';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const base = {
  name: "Ana's vault",
  role: 'guardian',
  status: 'Guarding since March',
  statusIcon: 'shieldCheck',
  statusWord: 'Watching',
} as const;

describe('VaultRowCard owner card', () => {
  const owner = {
    name: 'Savings',
    role: 'owner',
    subtitle: 'Base Sepolia · test network',
    balance: '9.2000 ETH',
    status: 'Guarded by Sam',
    statusIcon: 'shieldCheck',
    statusWord: 'Watching',
  } as const;

  it('sets the network line 2 points under the name, as the kit does', async () => {
    await render(<VaultRowCard {...owner} testID="vc" />);
    expect(screen.getByTestId('vc-heading')).toHaveStyle({ gap: theme.space['0.5'] });
  });

  it('writes "No guardian yet" in amber beside its amber icon', async () => {
    await render(<VaultRowCard {...owner} status="No guardian yet" statusIcon="alert" />);
    expect(screen.getByText('No guardian yet')).toHaveStyle({ color: theme.color.status.warning });
  });

  it('draws the name, network, balance and guardian footer', async () => {
    await render(<VaultRowCard {...owner} />);
    expect(screen.getByText('Savings')).toBeOnTheScreen();
    expect(screen.getByText('Base Sepolia · test network')).toBeOnTheScreen();
    expect(screen.getByText('9.2000 ETH')).toBeOnTheScreen();
    expect(screen.getByText('Guarded by Sam')).toBeOnTheScreen();
    expect(screen.getByText('Owner')).toBeOnTheScreen();
  });

  it('keeps the guardian on the left and the waiting time on the right', async () => {
    await render(
      <VaultRowCard
        {...owner}
        guardian="Guarded by Sam"
        guardianAddress="0x8F3a91C2d1000000000000000000000000000001"
        status="1 waiting · 31h left"
        statusIcon="timer"
      />,
    );
    const face = screen.getByTestId('identicon', { includeHiddenElements: true });
    expect(face).toBeOnTheScreen();
    expect(face.props['width']).toBe(22);
    expect(screen.getByText('Guarded by Sam')).toBeOnTheScreen();
    expect(screen.getByText('1 waiting · 31h left')).toBeOnTheScreen();
  });

  it('offers an action button on the footer without opening the card', async () => {
    const onAction = jest.fn();
    const onPress = jest.fn();
    await render(
      <VaultRowCard
        {...owner}
        onPress={onPress}
        action={{ label: 'Add a guardian', onPress: onAction }}
      />,
    );
    await fireEvent.press(screen.getByText('Add a guardian'));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('says the balance in its one spoken label and opens on press', async () => {
    const onPress = jest.fn();
    await render(<VaultRowCard {...owner} onPress={onPress} />);
    await fireEvent.press(
      screen.getByRole('button', {
        name: /^Savings, you are the owner\. Base Sepolia · test network\. 9\.2000 ETH\. Guarded by Sam/,
      }),
    );
    expect(onPress).toHaveBeenCalled();
  });
});

describe('VaultRowCard', () => {
  it('shows name, role chip, status line and status word', async () => {
    await render(<VaultRowCard {...base} />);
    expect(screen.getByText("Ana's vault")).toBeOnTheScreen();
    expect(screen.getByText('Guardian')).toBeOnTheScreen();
    expect(screen.getByText('Guarding since March')).toBeOnTheScreen();
    expect(screen.getByText('Watching')).toBeOnTheScreen();
  });

  it('is one button that says the role and the status in words', async () => {
    await render(<VaultRowCard {...base} waiting={2} />);
    expect(
      screen.getByRole('button', {
        name: "Ana's vault, you are a guardian. Guarding since March. Watching. 2 waiting",
      }),
    ).toBeOnTheScreen();
  });

  it('shows a count badge only when something waits', async () => {
    const view = await render(<VaultRowCard {...base} />);
    expect(screen.queryByTestId('vault-row-count')).toBeNull();
    await view.rerender(<VaultRowCard {...base} waiting={2} />);
    expect(screen.getByText('2 waiting')).toBeOnTheScreen();
  });

  it('draws the waiting count as an amber chip', async () => {
    await render(<VaultRowCard {...base} waiting={1} />);
    expect(screen.getByTestId('vault-row-count')).toHaveStyle({
      backgroundColor: theme.color.status['warning-bg'],
    });
    expect(screen.getByText('1 waiting')).toHaveStyle({ color: theme.color.status.warning });
  });

  it('cleans an owner name and never shows an address in its place', async () => {
    await render(<VaultRowCard {...base} name={'\u202e\u200b'} />);
    expect(screen.getByText('A vault')).toBeOnTheScreen();
  });

  it('presses with a selection haptic', async () => {
    const onPress = jest.fn();
    await render(<VaultRowCard {...base} onPress={onPress} />);
    await fireEvent.press(screen.getByTestId('vault-row'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('selection');
  });

  it('does nothing when disabled', async () => {
    const onPress = jest.fn();
    await render(<VaultRowCard {...base} state="disabled" onPress={onPress} />);
    await fireEvent.press(screen.getByTestId('vault-row'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByTestId('vault-row')).toHaveStyle({ opacity: theme.opacity.disabled });
  });

  it('draws the pressed surface', async () => {
    await render(<VaultRowCard {...base} state="pressed" />);
    expect(screen.getByTestId('vault-row')).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
    });
  });

  it('holds its space with an avatar and two skeleton lines while loading', async () => {
    await render(<VaultRowCard {...base} state="loading" />);
    expect(screen.getAllByTestId('skeleton', { includeHiddenElements: true })).toHaveLength(3);
    expect(screen.queryByText("Ana's vault")).toBeNull();
  });

  it('covers every state', () => {
    expect(vaultRowStates).toEqual(['default', 'pressed', 'disabled', 'loading']);
  });

  it('lets the name wrap instead of cutting it', async () => {
    await render(<VaultRowCard {...base} name={'A long vault name here'} />);
    expect(screen.getByText('A long vault name here')).not.toHaveProp('numberOfLines', 1);
  });
});

describe('VaultRowCard spoken label', () => {
  const spoken = async (status: string, statusWord: string, waiting: number) => {
    await render(
      <VaultRowCard
        name="Ana"
        role="guardian"
        status={status}
        statusIcon="timer"
        statusWord={statusWord}
        waiting={waiting}
      />,
    );
    return String(screen.getByTestId('vault-row').props['accessibilityLabel']);
  };

  it('says the waiting count once', async () => {
    const label = await spoken('1 waiting', 'Waiting', 1);
    expect(label.match(/waiting/giu)).toHaveLength(1);
    expect(label.endsWith('1 waiting')).toBe(true);
  });

  it('does not repeat a count the status already carries', async () => {
    const label = await spoken('2 waiting \u00b7 31h left', 'Waiting', 2);
    expect(label.match(/waiting/giu)).toHaveLength(1);
  });

  it('keeps a status word that adds something', async () => {
    const label = await spoken('Settings changed', 'Check', 1);
    expect(label).toContain('Settings changed. Check. 1 waiting');
  });
});
