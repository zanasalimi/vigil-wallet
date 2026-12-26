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

/** The date with its year, as the backup page writes it: "2 Dec 2026". */
export const fullDate = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export type BackupGap = 'words' | 'file' | 'fileStale' | 'guardian';

export interface BackupContext {
  /** An import or a change to the wallet list since the file was saved. */
  fileStale: boolean;
  /** This phone guards a vault, so its guardian words are part of being backed up. */
  guarding: boolean;
  guardianDone: boolean;
}

/**
 * What is still missing once something is backed up. The Backup page and the Settings row read this one list,
 * so they can never disagree about whether the wallet is fully backed up.
 */
export function backupGaps(status: BackupStatus, context: BackupContext): BackupGap[] {
  if (status.phrase.state === 'none' && status.file === null) return [];
  const gaps: BackupGap[] = [];
  if (status.phrase.state === 'none') gaps.push('words');
  if (status.file === null) gaps.push('file');
  else if (context.fileStale) gaps.push('fileStale');
  if (context.guarding && !context.guardianDone) gaps.push('guardian');
  return gaps;
}
