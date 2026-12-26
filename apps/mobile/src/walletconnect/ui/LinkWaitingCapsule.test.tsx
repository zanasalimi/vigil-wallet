import { act, render, screen } from '@testing-library/react-native';

import { createLinkInbox } from '../links';
import { LinkWaitingCapsule } from './LinkWaitingCapsule';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const uri = 'wc:abc@2?relay-protocol=irn&symKey=k';

describe('LinkWaitingCapsule', () => {
  it('says nothing while no link waits', async () => {
    await render(<LinkWaitingCapsule inbox={createLinkInbox()} />);
    expect(screen.queryByTestId('link-waiting')).toBeNull();
  });

  it('says an app is opening after unlock while its link waits', async () => {
    const inbox = createLinkInbox();
    await render(<LinkWaitingCapsule inbox={inbox} />);
    await act(() => {
      inbox.put(uri);
    });
    expect(screen.getByText('Opening an app after unlock')).toBeOnTheScreen();
  });

  it('goes away once the unlocked wallet takes the link', async () => {
    const inbox = createLinkInbox();
    inbox.put(uri);
    await render(<LinkWaitingCapsule inbox={inbox} />);
    expect(screen.getByTestId('link-waiting')).toBeOnTheScreen();
    await act(() => {
      inbox.take();
    });
    expect(screen.queryByTestId('link-waiting')).toBeNull();
  });
});
