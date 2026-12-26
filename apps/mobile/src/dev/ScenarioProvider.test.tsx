import { act, render } from '@testing-library/react-native';

import { spenderName } from '../approvals/spenderName';
import { testServices } from '../../test/fakes/services';
import { spenders } from './kitScenario';
import { ScenarioProvider } from './ScenarioProvider';
import setKitScenario from './scenarioState';

afterEach(() => {
  setKitScenario(false);
});

describe('ScenarioProvider names', () => {
  it('names the kit apps while the scenario is on and forgets them when it goes off', async () => {
    await render(<ScenarioProvider services={testServices()}>{null}</ScenarioProvider>);
    expect(spenderName(spenders.fastBridge, 8453)).toBeNull();
    await act(() => {
      setKitScenario(true);
    });
    expect(spenderName(spenders.fastBridge, 8453)).toBe('FastBridge');
    expect(spenderName(spenders.pendle, 1)).toBe('Pendle');
    await act(() => {
      setKitScenario(false);
    });
    expect(spenderName(spenders.fastBridge, 8453)).toBeNull();
  });
});
