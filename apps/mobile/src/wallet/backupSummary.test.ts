import { shortDate, walletBackupDate } from './backupSummary';

const dec8 = Date.UTC(2026, 11, 8, 12);
const dec10 = Date.UTC(2026, 11, 10, 12);

describe('walletBackupDate', () => {
  it('has no date for a wallet nobody backed up', () => {
    expect(walletBackupDate({ phrase: { state: 'none' }, file: null })).toBeNull();
  });

  it('has no date for words that were typed in', () => {
    expect(walletBackupDate({ phrase: { state: 'imported' }, file: null })).toBeNull();
  });

  it('takes the later of the phrase check and the file', () => {
    expect(
      walletBackupDate({ phrase: { state: 'checked', atMs: dec8 }, file: { atMs: dec10 } }),
    ).toBe(shortDate(dec10));
    expect(
      walletBackupDate({ phrase: { state: 'checked', atMs: dec10 }, file: { atMs: dec8 } }),
    ).toBe(shortDate(dec10));
  });
});
