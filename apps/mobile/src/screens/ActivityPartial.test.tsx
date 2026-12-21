import { render, screen } from '@testing-library/react-native';

import { activityCopy } from '../copy/activity';
import { ActivityPartial } from './ActivityList';

describe('ActivityPartial', () => {
  it('says nothing when every network loaded', async () => {
    await render(<ActivityPartial networks={[]} />);
    expect(screen.queryByText(/Couldn't load activity/)).toBeNull();
  });

  it('names one failed network in one line', async () => {
    await render(<ActivityPartial networks={['OP Sepolia']} />);
    expect(screen.getByText(activityCopy.partial('OP Sepolia'))).toBeOnTheScreen();
  });

  it('merges several failed networks into one line instead of repeating it', async () => {
    await render(<ActivityPartial networks={['Sepolia', 'Base Sepolia', 'OP Sepolia']} />);
    expect(screen.getAllByText(/Couldn't load activity/)).toHaveLength(1);
    expect(
      screen.getByText(activityCopy.partial('Sepolia, Base Sepolia and OP Sepolia')),
    ).toBeOnTheScreen();
  });
});
