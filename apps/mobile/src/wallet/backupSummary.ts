import type { BackupStatus } from '../store/persona';

export const shortDate = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** The latest moment either wallet backup was made, or null when the words were typed in. */
export function walletBackupDate(status: BackupStatus): string | null {
  const times = [
    status.phrase.state === 'checked' ? status.phrase.atMs : null,
    status.file === null ? null : status.file.atMs,
  ].filter((time): time is number => time !== null);
  return times.length === 0 ? null : shortDate(Math.max(...times));
}
