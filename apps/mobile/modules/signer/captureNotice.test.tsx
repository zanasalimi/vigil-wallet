import { act, render, screen } from '@testing-library/react-native';

import { captureCopy } from '../../src/copy/capture';
import { parsePhraseState, VigilPhraseField } from './phraseField';
import { parseSecretState, VigilSecretField } from './secretField';

interface Event {
  nativeEvent: unknown;
}
const mockSent: { onState?: (event: Event) => void } = {};

jest.mock('expo', () => ({
  requireOptionalNativeModule: () => ({}),
  requireNativeView: () => (props: { onState: (event: Event) => void }) => {
    mockSent.onState = props.onState;
    return null;
  },
}));

const send = (payload: unknown) =>
  act(() => {
    mockSent.onState?.({ nativeEvent: payload });
  });

describe('a field that cannot be kept out of screenshots', () => {
  it('is read from the event, and only as a plain true', () => {
    expect(parseSecretState({ empty: true, unprotected: true }).unprotected).toBe(true);
    expect(parseSecretState({ empty: true, unprotected: 'yes' }).unprotected).toBeUndefined();
    expect(parsePhraseState({ count: 0, size: 12, unprotected: true }).unprotected).toBe(true);
    expect(parsePhraseState({ count: 0, size: 12 }).unprotected).toBeUndefined();
  });

  it('says why under the password field, without passing the notice on as typing', async () => {
    const onState = jest.fn();
    await render(<VigilSecretField purpose="unlock" onState={onState} />);
    expect(screen.queryByText(captureCopy.fieldUnprotected)).toBeNull();
    await send({ empty: true, unprotected: true });
    expect(screen.getByText(captureCopy.fieldUnprotected)).toBeOnTheScreen();
    expect(onState).not.toHaveBeenCalled();
  });

  it('says why under the phrase field and keeps counting', async () => {
    const onState = jest.fn();
    await render(<VigilPhraseField onState={onState} />);
    await send({ count: 2, size: 12, complete: false, height: 200, unprotected: true });
    expect(screen.getByText(captureCopy.fieldUnprotected)).toBeOnTheScreen();
    expect(onState).toHaveBeenCalledWith(expect.objectContaining({ count: 2 }));
  });
});
