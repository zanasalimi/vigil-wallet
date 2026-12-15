import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { forgetCopy } from '../copy/settings';
import { StopGuardingDialog, type StopGuardingDialogProps } from './StopGuardingDialog';

jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

const props = (over: Partial<StopGuardingDialogProps> = {}): StopGuardingDialogProps => ({
  visible: true,
  role: 'guardian',
  name: 'Ana',
  offline: false,
  onConfirm: jest.fn(() => Promise.resolve()),
  onCancel: jest.fn(),
  ...over,
});

describe('StopGuardingDialog as the guardian', () => {
  it('says what stops and that the funds stay safe', async () => {
    await render(<StopGuardingDialog {...props()} />);
    expect(screen.getByText(forgetCopy.guardian.title('Ana'))).toBeOnTheScreen();
    expect(screen.getByText(new RegExp("Ana's funds stay safe"))).toBeOnTheScreen();
    expect(screen.getByText(forgetCopy.guardian.confirm)).toBeOnTheScreen();
    expect(screen.queryByText(/erase this phone/i)).toBeNull();
  });

  it('mentions the leftover fee money and offers to return it', async () => {
    const onReturnFees = jest.fn();
    await render(<StopGuardingDialog {...props({ onReturnFees })} />);
    expect(screen.getByText(new RegExp(forgetCopy.guardian.fees))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(forgetCopy.guardian.returnFees));
    expect(onReturnFees).toHaveBeenCalledTimes(1);
  });

  it('offers no fee return when there is nothing to return it with', async () => {
    await render(<StopGuardingDialog {...props()} />);
    expect(screen.queryByText(forgetCopy.guardian.returnFees)).toBeNull();
  });

  it('confirms and cancels', async () => {
    const p = props();
    await render(<StopGuardingDialog {...p} />);
    await fireEvent.press(screen.getByText(forgetCopy.guardian.confirm));
    expect(p.onConfirm).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText(forgetCopy.guardian.cancel));
    expect(p.onCancel).toHaveBeenCalledTimes(1);
  });

  it('says Stopping after two seconds and offers Keep waiting after ten', async () => {
    await render(
      <StopGuardingDialog {...props({ onConfirm: () => new Promise(() => undefined) })} />,
    );
    await fireEvent.press(screen.getByText(forgetCopy.guardian.confirm));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText(new RegExp(forgetCopy.guardian.working))).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(forgetCopy.keepWaiting)).toBeOnTheScreen();
  });

  it('cannot be confirmed offline and says why', async () => {
    const p = props({ offline: true });
    await render(<StopGuardingDialog {...p} />);
    expect(screen.getByText(new RegExp(forgetCopy.offline))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(forgetCopy.guardian.confirm));
    expect(p.onConfirm).not.toHaveBeenCalled();
  });
});

describe('StopGuardingDialog as the owner', () => {
  it('asks to remove the guardian with its own words', async () => {
    const p = props({ role: 'owner' });
    await render(<StopGuardingDialog {...p} />);
    expect(screen.getByText(forgetCopy.owner.title)).toBeOnTheScreen();
    expect(screen.getByText(new RegExp(forgetCopy.owner.body))).toBeOnTheScreen();
    expect(screen.queryByText(forgetCopy.guardian.returnFees)).toBeNull();
    await fireEvent.press(screen.getByText(forgetCopy.owner.confirm));
    expect(p.onConfirm).toHaveBeenCalledTimes(1);
  });
});
