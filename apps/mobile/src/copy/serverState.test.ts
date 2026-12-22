import { homeCopy } from './home';
import { protectionCopy } from './protection';
import { networksCopy, settingsCopy } from './settings';

describe('the words for the server and network states', () => {
  it('say a silent server the same way in Settings, Networks and Protection', () => {
    expect(settingsCopy.protectionSubtitle.limited).toBe(protectionCopy.serverState.unreachable);
    expect(networksCopy.limitedBody).toBe(protectionCopy.serverState.unreachable);
    expect(protectionCopy.reason('backend_unreachable', 'Sepolia', null)?.line).toBe(
      protectionCopy.serverState.unreachable,
    );
  });

  it('say unreliable checks the same way in Settings, Networks and Protection', () => {
    expect(settingsCopy.protectionSubtitle.checks).toBe(protectionCopy.serverState.unreliable);
    expect(networksCopy.limitedChecksBody).toBe(protectionCopy.serverState.unreliable);
  });

  it('say an unreachable network the same way on Home and in Protection', () => {
    const home = homeCopy.banners.unreachable('Sepolia');
    const reason = protectionCopy.reason('chain_unreachable', 'Sepolia', null);
    expect({ title: home.title, line: home.message }).toEqual({
      title: reason?.title,
      line: reason?.line,
    });
  });
});
