import { fireEvent, render, screen } from '@testing-library/react-native';

import { eraseCopy } from '../copy/backup';
import { ErasedPage } from './ErasedPage';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

describe('ErasedPage', () => {
  it('says the wallet is gone and how to bring it back, with one way on', async () => {
    const onContinue = jest.fn();
    await render(<ErasedPage onContinue={onContinue} />);
    expect(screen.getByText(eraseCopy.done.title)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.done.body)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(eraseCopy.done.action));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
