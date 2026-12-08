import { render, screen } from '@testing-library/react-native';

import { StepProgress } from './StepProgress';

describe('StepProgress', () => {
  it('fills as many segments as the step', async () => {
    await render(<StepProgress step={2} of={3} />);
    expect(screen.getAllByTestId('step-progress-full')).toHaveLength(2);
    expect(screen.getAllByTestId('step-progress-empty')).toHaveLength(1);
  });

  it('says where the person is in words', async () => {
    await render(<StepProgress step={2} of={3} />);
    expect(screen.getByRole('progressbar', { name: 'Step 2 of 3' })).toBeOnTheScreen();
  });

  it('shows no full segment at the start', async () => {
    await render(<StepProgress step={0} of={3} />);
    expect(screen.queryAllByTestId('step-progress-full')).toHaveLength(0);
  });
});
