import { bundledPhishingList } from './bundledPhishing';
import snapshot from './phishingSnapshot.json';

describe('bundled phishing lists', () => {
  it('blocks every listed domain and its subdomains', () => {
    const list = bundledPhishingList();
    for (const domain of snapshot.block) {
      expect(list.check(domain)).toBe('blocked');
      expect(list.check(`login.${domain}`)).toBe('blocked');
    }
  });

  it('lets an allowlisted domain through and leaves unknown hosts clear', () => {
    const list = bundledPhishingList();
    expect(list.check('app.uniswap.org')).toBe('clear');
    expect(list.check('example.com')).toBe('clear');
  });

  it('carries the cursor and the age of the snapshot', () => {
    const list = bundledPhishingList();
    expect(list.cursor).toBe(snapshot.cursor);
    expect(list.updatedAt).toBe(snapshot.sourceUpdatedAt);
    expect(list.freshness(snapshot.sourceUpdatedAt + 60)).toBe('fresh');
  });
});
