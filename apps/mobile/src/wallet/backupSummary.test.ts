import { backupGaps, shortDate, walletBackupDate } from './backupSummary';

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

describe('backupGaps', () => {
  const quiet = { fileStale: false, guarding: false, guardianDone: false };
  const both = { phrase: { state: 'checked' as const, atMs: dec8 }, file: { atMs: dec10 } };

  it('has nothing to do for words and a file on a phone that guards nothing', () => {
    expect(backupGaps(both, quiet)).toEqual([]);
  });

  it('asks for the words when only the file exists, and for the file when only the words do', () => {
    expect(backupGaps({ phrase: { state: 'none' }, file: { atMs: dec10 } }, quiet)).toEqual([
      'words',
    ]);
    expect(backupGaps({ phrase: { state: 'checked', atMs: dec8 }, file: null }, quiet)).toEqual([
      'file',
    ]);
  });

  it('asks for a newer file when wallets were added since it was saved', () => {
    expect(backupGaps(both, { ...quiet, fileStale: true })).toEqual(['fileStale']);
  });

  it('asks for the guardian words only on a phone that guards a vault', () => {
    expect(backupGaps(both, { ...quiet, guarding: true })).toEqual(['guardian']);
    expect(backupGaps(both, { ...quiet, guarding: true, guardianDone: true })).toEqual([]);
  });

  it('lists nothing for a wallet nobody backed up: that is its own state', () => {
    expect(backupGaps({ phrase: { state: 'none' }, file: null }, quiet)).toEqual([]);
  });
});
