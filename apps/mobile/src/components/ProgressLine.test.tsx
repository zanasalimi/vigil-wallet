import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { theme } from '../theme';
import { ProgressLine } from './ProgressLine';

let announce: jest.SpyInstance;

beforeEach(() => {
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('ProgressLine', () => {
  it.each(['idle', 'quick', 'working', 'timeout'] as const)(
    'says nothing in the %s phase',
    async (phase) => {
      await render(<ProgressLine phase={phase} words="Checking this transaction..." />);
      expect(screen.queryByTestId('progress-line')).toBeNull();
    },
  );

  it('says what is happening at the explain step and announces it once', async () => {
    const { rerender } = await render(
      <ProgressLine phase="explain" words="Checking this transaction..." />,
    );
    expect(screen.getByText('Checking this transaction...')).toBeOnTheScreen();
    await rerender(<ProgressLine phase="explain" words="Checking this transaction..." />);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Checking this transaction...');
  });

  it('uses the default words when the screen names only the operation', async () => {
    await render(<ProgressLine phase="explain" />);
    expect(screen.getByText('Working on it...')).toBeOnTheScreen();
  });

  it('offers only the choices it is given once stuck, and each works', async () => {
    const wait = jest.fn();
    const retry = jest.fn();
    await render(
      <ProgressLine
        phase="stuck"
        stuckWords="Still waiting for the network."
        actions={[
          { label: 'Keep waiting', onPress: wait },
          { label: 'Try again', onPress: retry },
        ]}
      />,
    );
    expect(screen.getByText('Still waiting for the network.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Keep waiting' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(wait).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('shows no buttons before the stuck step', async () => {
    await render(
      <ProgressLine phase="explain" actions={[{ label: 'Try again', onPress: jest.fn() }]} />,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  describe('align', () => {
    const actions = [{ label: 'Try again', onPress: jest.fn() }];

    it('centres the words on the middle axis by default', async () => {
      await render(
        <ProgressLine phase="stuck" actions={actions} words="Getting your activity..." />,
      );
      expect(screen.queryByTestId('progress-line-mark')).toBeNull();
      expect(screen.getByTestId('progress-line')).toHaveStyle({ alignItems: 'center' });
      expect(screen.getByTestId('progress-line-words')).toHaveStyle({ textAlign: 'center' });
      expect(screen.getByTestId('progress-line-actions')).toHaveStyle({ justifyContent: 'center' });
    });

    it('starts with a spinner left of the words when asked, for a line under a field', async () => {
      await render(<ProgressLine phase="explain" align="start" words="Getting your activity..." />);
      expect(screen.getByTestId('progress-line-mark')).toBeOnTheScreen();
      expect(screen.getByTestId('spinner', { includeHiddenElements: true })).toBeOnTheScreen();
      expect(screen.getByTestId('progress-line')).toHaveStyle({
        flexDirection: 'row',
      });
    });

    it('swaps the spinner for the amber warning mark once stuck', async () => {
      await render(<ProgressLine phase="stuck" align="start" actions={actions} />);
      expect(screen.getByTestId('progress-line-mark')).toBeOnTheScreen();
      expect(screen.queryByTestId('spinner', { includeHiddenElements: true })).toBeNull();
    });

    it('keeps the actions under the words, in the text column', async () => {
      await render(<ProgressLine phase="stuck" align="start" actions={actions} />);
      const column = screen.getByTestId('progress-line-actions').parent;
      expect(column).toHaveStyle({ alignItems: 'flex-start' });
    });

    it('draws each action as a small secondary button, never bare text', async () => {
      await render(<ProgressLine phase="stuck" align="start" actions={actions} />);
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveStyle({
        backgroundColor: theme.color.action.secondary,
      });
    });

    it('stacks the spinner over centred words when asked', async () => {
      await render(<ProgressLine phase="explain" align="stacked" words="Checking..." />);
      expect(screen.getByTestId('progress-line-mark')).toBeOnTheScreen();
      expect(screen.getByTestId('progress-line-words')).toHaveStyle({ textAlign: 'center' });
      expect(screen.getByTestId('progress-line')).toHaveStyle({ alignItems: 'center' });
    });

    it('centres the words and actions without a spinner when asked', async () => {
      await render(<ProgressLine phase="stuck" align="center" actions={actions} />);
      expect(screen.queryByTestId('progress-line-mark')).toBeNull();
      expect(screen.queryByTestId('spinner', { includeHiddenElements: true })).toBeNull();
      expect(screen.getByTestId('progress-line-words')).toHaveStyle({ textAlign: 'center' });
      expect(screen.getByTestId('progress-line-actions')).toHaveStyle({ justifyContent: 'center' });
      expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    });

    it('centres the words in the explain step too', async () => {
      await render(<ProgressLine phase="explain" align="center" words="Securing..." />);
      expect(screen.getByText('Securing...')).toBeOnTheScreen();
      expect(screen.queryByTestId('spinner', { includeHiddenElements: true })).toBeNull();
    });
  });
});
