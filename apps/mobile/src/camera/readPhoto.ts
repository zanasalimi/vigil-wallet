/** What came of choosing a photo: its code, no usable code in it, or no choice made. */
export type PhotoRead = { kind: 'code'; data: string } | { kind: 'none' } | { kind: 'cancelled' };

export interface PhotoReader {
  /** Opens the system photo picker; null when the user closes it without choosing. */
  pick: () => Promise<string | null>;
  /** The data of every QR code found in the image. */
  scan: (uri: string) => Promise<readonly string[]>;
}

/**
 * Finds the one code in a chosen photo. A photo that shows two different codes is refused rather
 * than guessed at: the wrong one could be an address the user never meant to pay.
 */
export async function readPhotoCode({ pick, scan }: PhotoReader): Promise<PhotoRead> {
  const uri = await pick();
  if (uri === null) return { kind: 'cancelled' };
  const found = new Set(await scan(uri));
  const [only] = found;
  return found.size === 1 && only !== undefined ? { kind: 'code', data: only } : { kind: 'none' };
}
