import { render, screen } from '@testing-library/react-native';
import { Dimensions, Text } from 'react-native';

import { StepLayout } from './StepLayout';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

function setFontScale(fontScale: number) {
  jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
}

describe('StepLayout', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('marks the step title as a header', async () => {
    setFontScale(1);
    await render(<StepLayout title="Make your keys" actions={<Text>Continue</Text>} />);
    expect(screen.getByRole('header')).toHaveTextContent('Make your keys');
  });

  it('draws a bar title without progress segments', async () => {
    setFontScale(1);
    await render(<StepLayout title="T" barTitle="Step 1 of 2" />);
    expect(screen.getByTestId('onboarding-bar-title')).toHaveTextContent('Step 1 of 2');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('spaces each action in a fragment apart, not the fragment as one block', async () => {
    setFontScale(1);
    await render(
      <StepLayout
        testID="step"
        title="T"
        actions={
          <>
            <Text testID="first">Create</Text>
            <Text testID="second">Import</Text>
          </>
        }
      />,
    );
    const first = screen.getByTestId('first').parent;
    const second = screen.getByTestId('second').parent;
    expect(first).not.toBe(second);
  });

  it('pins actions below the content at normal text size', async () => {
    setFontScale(1);
    await render(
      <StepLayout testID="step" title="T" actions={<Text testID="act">Continue</Text>}>
        <Text>Body</Text>
      </StepLayout>,
    );
    expect(screen.getByTestId('step-scroll')).not.toContainElement(screen.getByTestId('act'));
  });

  it('moves actions into the scrolling content at large text sizes', async () => {
    setFontScale(1.6);
    await render(
      <StepLayout testID="step" title="T" actions={<Text testID="act">Continue</Text>}>
        <Text>Body</Text>
      </StepLayout>,
    );
    expect(screen.getByTestId('step-scroll')).toContainElement(screen.getByTestId('act'));
  });
});
