export const scanCopy = {
  title: 'Scan a code',
  hint: 'Point the camera at a QR code.',
  close: 'Close',
  pasteInstead: 'Paste instead',
  starting: 'Starting the camera...',
  unrecognised: "That code isn't one Vigil can use.",
  reading: (done: number, total: number) => `Reading code, ${String(done)} of ${String(total)}`,
  torchOn: 'Turn the torch on',
  torchOff: 'Turn the torch off',
  frame: 'Scanning area',
} as const;
