import { render, screen } from '@testing-library/react-native';

import { CheckLine, type CheckLineProps } from './CheckLine';

const base: CheckLineProps = {
  label: 'Simulated',
  value: 'Only this ETH leaves the vault',
  mark: 'ok',
  resolved: true,
  pendingLabel: 'Checking',
  landed: true,
};

describe('CheckLine', () => {
  it('shows the answer once the line has landed', async () => {
    await render(<CheckLine {...base} />);
    expect(screen.getByText('Only this ETH leaves the vault')).toBeOnTheScreen();
    expect(screen.getByLabelText('Simulated, Only this ETH leaves the vault')).toBeOnTheScreen();
  });

  it('holds the answer back, and says it is checking, until the line lands', async () => {
    await render(<CheckLine {...base} resolved={false} landed={false} />);
    expect(screen.queryByText('Only this ETH leaves the vault')).toBeNull();
    expect(screen.getByLabelText('Simulated, Checking')).toBeOnTheScreen();
  });

  it('writes a warning in words, not only in colour', async () => {
    await render(<CheckLine {...base} mark="warn" value="Couldn't be sure" />);
    expect(screen.getByText("Couldn't be sure")).toBeOnTheScreen();
  });
});
