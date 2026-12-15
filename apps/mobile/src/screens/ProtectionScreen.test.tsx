import { fireEvent, render, screen } from '@testing-library/react-native';

import { protectionCopy } from '../copy/protection';
import { createProtectionSource, setProtectionSource } from '../protection/source';
import type { ProtectionStatus } from '../protection/status';
import { ProtectionScreen } from './ProtectionScreen';

const base: ProtectionStatus = { level: 'protected', reasons: [], notices: [], checkedAtMs: 1 };

async function show(status: ProtectionStatus, onBack = jest.fn()) {
  setProtectionSource(createProtectionSource(status));
  await render(<ProtectionScreen onBack={onBack} />);
  return onBack;
}

describe('ProtectionScreen', () => {
  it('says all is well when protected', async () => {
    await show(base);
    expect(screen.getByText(protectionCopy.screen.safe)).toBeOnTheScreen();
    expect(screen.getByText(protectionCopy.screen.safeBody)).toBeOnTheScreen();
  });

  it('lists every reason when limited', async () => {
    await show({
      ...base,
      level: 'limited',
      reasons: [
        { reason: 'alerts_off', chainId: null },
        { reason: 'chain_unreachable', chainId: 11155111 },
      ],
    });
    expect(screen.getByText(protectionCopy.screen.limitedBody)).toBeOnTheScreen();
    expect(screen.getByText('Notifications are off')).toBeOnTheScreen();
    expect(screen.getByText("Can't reach Sepolia")).toBeOnTheScreen();
  });

  it.each([
    ['checking', protectionCopy.screen.checkingBody],
    ['offline', protectionCopy.screen.offlineBody],
  ] as const)('explains the %s state with no reasons', async (level, body) => {
    await show({ ...base, level });
    expect(screen.getByText(body)).toBeOnTheScreen();
  });

  it('goes back', async () => {
    const onBack = await show(base);
    await fireEvent.press(screen.getByLabelText(/back/i));
    expect(onBack).toHaveBeenCalled();
  });
});
