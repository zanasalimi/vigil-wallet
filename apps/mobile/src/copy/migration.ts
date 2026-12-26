import nativeCopy from './native.json';

/**
 * The password step after the update. The words come from the native copy source, so the screens
 * the signer draws and this one cannot drift apart.
 */
export const migrationCopy = {
  title: nativeCopy['duress.migrate_title'],
  body: nativeCopy['duress.migrate_body'],
  step: (step: number, total: number) =>
    nativeCopy['duress.migrate_step']
      .replace('{step:Int}', String(step))
      .replace('{total:Int}', String(total)),
  secondTitle: nativeCopy['duress.migrate_second'],
  secondBody: nativeCopy['duress.migrate_second_body'],
  setSecond: 'Hold to set second password',
  pickTitle: nativeCopy['duress.second_title'],
  pickBody: nativeCopy['duress.migrate_pick_body'],
  skip: nativeCopy['duress.migrate_skip'],
  failed: { title: "Couldn't save your password", body: 'Your old PIN still works. Try again.' },
  secondFailed: {
    title: "Couldn't set the second password",
    body: "Try again, or choose I don't use one.",
  },
  securing: nativeCopy['duress.migrate_securing'],
  securingStuck: nativeCopy['duress.migrate_securing_stuck'],
  holdVerb: 'set',
  doneTitle: "You're set",
  doneBody: 'Use your password the next time you open Vigil. The old PIN no longer works.',
  open: 'Open Vigil',
} as const;
