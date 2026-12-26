import { render, screen } from '@testing-library/react-native';

import DevScenarioRoute from '../app/dev-scenario';
import { kitScenarioOn } from '../src/dev/scenarioState';

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Redirect: ({ href }: { href: string }) => <Text>{`redirect to ${href}`}</Text>,
    useLocalSearchParams: () => ({ on: '1' }),
  };
});

describe('dev scenario route', () => {
  it('turns the scenario on in development and goes home', async () => {
    expect(kitScenarioOn.get()).toBe(false);
    await render(<DevScenarioRoute />);
    expect(screen.getByText('redirect to /')).toBeOnTheScreen();
    expect(kitScenarioOn.get()).toBe(true);
  });
});
