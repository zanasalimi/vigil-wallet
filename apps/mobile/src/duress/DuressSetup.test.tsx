import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { duressCopy } from '../copy/duress';
import { emptyPersona } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import { DuressSetup } from './DuressSetup';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

function texts(node: unknown, found: string[] = []): string[] {
  if (typeof node === 'string') found.push(node);
  else if (Array.isArray(node)) node.forEach((child) => texts(child, found));
  else if (typeof node === 'object' && node !== null && 'children' in node) {
    texts(node.children, found);
  }
  return found;
}

async function run(duressSet: boolean, result: 'set' | 'failed' | 'cancelled') {
  const vault = fakeVault();
  vault.results.duress = result;
  const services = testServices({ vault });
  services.persona.set(() => ({ ...emptyPersona, duressSet }));
  const view = await render(
    <WalletProvider services={services}>
      <DuressSetup visible onClose={jest.fn()} />
    </WalletProvider>,
  );
  await fireEvent.press(await screen.findByText(duressCopy.explainerContinue));
  await act(async () => {
    await Promise.resolve();
  });
  const outcome = { calls: [...vault.calls], text: texts(screen.toJSON()) };
  await view.unmount();
  return outcome;
}

// Slot B runs the same flow to its last step, so the screens must not depend on persona state.
describe('duress setup parity', () => {
  it.each(['set', 'failed', 'cancelled'] as const)(
    'shows the same words and calls the same native function with or without a duress PIN (%s)',
    async (result) => {
      const first = await run(false, result);
      const second = await run(true, result);
      expect(second).toEqual(first);
    },
  );
});
