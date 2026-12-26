import { render, screen } from '@testing-library/react-native';

import { AppText } from './AppText';
import { Enter, staggerStepMs } from './Enter';

describe('Enter', () => {
  it('shows its content', async () => {
    await render(
      <Enter index={2}>
        <AppText>Ana</AppText>
      </Enter>,
    );
    expect(screen.getByText('Ana')).toBeOnTheScreen();
  });

  it('steps by 45 ms, the kit stagger', () => {
    expect(staggerStepMs).toBe(45);
  });
});
