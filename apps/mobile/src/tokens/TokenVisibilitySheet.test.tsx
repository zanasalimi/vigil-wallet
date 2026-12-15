import { fireEvent, render, screen } from '@testing-library/react-native';

import { tokenCopy } from '../copy/home';
import { TokenVisibilitySheet } from './TokenVisibilitySheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const copy = tokenCopy.visibility;

async function show(props: Partial<React.ComponentProps<typeof TokenVisibilitySheet>> = {}) {
  const onConfirm = jest.fn();
  const onDismiss = jest.fn();
  await render(
    <TokenVisibilitySheet
      mode="show"
      symbol="FOO"
      visible
      onConfirm={onConfirm}
      onDismiss={onDismiss}
      {...props}
    />,
  );
  return { onConfirm, onDismiss };
}

describe('TokenVisibilitySheet', () => {
  it('asks before showing a token Vigil cannot verify, naming the symbol', async () => {
    const { onConfirm } = await show();
    expect(await screen.findByText(copy.showTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.showBody('FOO'))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(copy.showAction));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('keeps the token hidden on the ghost choice', async () => {
    const { onConfirm, onDismiss } = await show();
    await fireEvent.press(await screen.findByText(copy.keepHidden));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('says where a hidden token goes and that it can come back', async () => {
    const { onConfirm } = await show({ mode: 'hide' });
    expect(await screen.findByText(copy.hideTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.hideBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(copy.hideAction));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels a hide without changing anything', async () => {
    const { onConfirm, onDismiss } = await show({ mode: 'hide' });
    await fireEvent.press(await screen.findByText(copy.cancel));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('renders nothing while closed', async () => {
    await show({ visible: false });
    expect(screen.queryByText(copy.showTitle)).toBeNull();
  });
});
