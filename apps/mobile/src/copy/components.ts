// Words the shared components speak or show on their own, so no component carries a literal
// string, accessibility labels included.

export const componentCopy = {
  back: 'Back',
  close: 'Close',
  gotIt: 'Got it',
  sheet: {
    announce: (title: string) => `Sheet, ${title}`,
    handle: 'Drag handle',
  },
  slowOp: {
    working: 'Working on it...',
    keepWaiting: 'Keep waiting',
    tryAgain: 'Try again',
    cancel: 'Cancel',
    stuck: 'This is taking longer than usual.',
    count: (done: number, total: number, verb: string) =>
      `${verb} ${String(done)} of ${String(total)}`,
  },
  banner: {
    more: (count: number) => `${String(count)} more`,
    moreHint: 'Shows the other notices',
    less: 'Show fewer',
    dismiss: 'Dismiss',
  },
  toast: { dismiss: 'Dismiss' },
  switch: { on: 'On', off: 'Off' },
  hold: {
    hold: (verb: string) => `Hold to ${verb}`,
    again: (verb: string, seconds: number) =>
      `Tap again to ${verb}, within ${String(seconds)} seconds`,
    armedLabel: (verb: string) => `Tap again to ${verb}`,
    expired: (action: string, verb: string) =>
      `${action} was not confirmed. Start again to ${verb}.`,
  },
  swipe: {
    revoke: 'Revoke',
    swipe: 'Swipe to revoke',
    release: 'Release to revoke',
  },
  slide: { hint: 'Slide to confirm' },
  tabs: {
    position: (label: string, index: number, total: number, selected: boolean) =>
      `${label}, tab ${String(index)} of ${String(total)}${selected ? ', selected' : ''}`,
    waiting: (count: number) => `${String(count)} waiting`,
  },
  qr: {
    label: (what: string) => `QR code for ${what}`,
  },
  more: 'More',
  moreCount: (count: number) => (count > 9 ? '9+' : String(count)),
  role: {
    owner: 'Owner',
    guardian: 'Guardian',
    ownerSpoken: 'you are the owner',
    guardianSpoken: 'you are a guardian',
  },
  vault: {
    unnamed: 'A vault',
    waiting: (count: number) => `${String(count)} waiting`,
  },
  permission: {
    cameraUndetermined: {
      title: 'Allow the camera to scan',
      body: 'Vigil uses it only to read QR codes. Nothing is saved or sent.',
      action: 'Allow camera',
    },
    cameraDenied: {
      title: 'Camera is off for Vigil',
      body: 'To scan, turn the camera on for Vigil in your phone settings. You can also paste the code instead.',
      action: 'Open settings',
      alternative: 'Paste instead',
    },
    notificationsDenied: {
      title: 'Notifications are off',
      body: "Vigil can't warn you about approvals or vault activity.",
      action: 'Open settings',
    },
    fileDenied: {
      title: 'No file chosen',
      body: 'Nothing was opened. You can choose the file again whenever you are ready.',
      action: 'Choose a file',
    },
  },
  amountPad: {
    amount: 'Amount',
    point: 'Decimal point',
    delete: 'Delete',
    presets: 'Quick amounts',
    quarter: '25%',
    half: '50%',
    max: 'Max',
    over: 'More than you have',
    available: (amount: string) => `Available ${amount}`,
    maxOf: (amount: string) => `max ${amount}`,
  },
} as const;
