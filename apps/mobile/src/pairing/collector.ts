/** The most parts a frame can have: the core refuses a longer set. */
export const maxParts = 4;

const header = /^vgp1:(\d{1,2})\/(\d{1,2}):[A-Za-z0-9_-]+={0,2}$/;

export type CollectResult =
  | { kind: 'ignored' }
  | { kind: 'partial'; have: number; total: number }
  | { kind: 'complete'; parts: string[] };

export interface Collector {
  add: (text: string) => CollectResult;
  reset: () => void;
}

/**
 * Gathers the text parts of one frame as the camera or the clipboard delivers them. It only
 * checks the shape of the header so it knows when it has them all; the core decides whether
 * the set is a valid frame. Anything that is not a part is ignored, so a stray QR code in view
 * does not cost progress.
 */
export function createCollector(): Collector {
  let total = 0;
  let parts = new Map<number, string>();

  return {
    add(text) {
      const match = header.exec(text.trim());
      if (match === null) return { kind: 'ignored' };
      const index = Number(match[1]);
      const count = Number(match[2]);
      if (count < 1 || count > maxParts || index < 1 || index > count) return { kind: 'ignored' };
      const cleaned = text.trim();
      const known = parts.get(index);
      // A different size or different content at the same place means the camera moved to another frame.
      if (count !== total || (known !== undefined && known !== cleaned)) {
        total = count;
        parts = new Map();
      }
      parts.set(index, cleaned);
      if (parts.size < total) return { kind: 'partial', have: parts.size, total };
      const ordered = [...parts.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
      return { kind: 'complete', parts: ordered };
    },
    reset() {
      total = 0;
      parts = new Map();
    },
  };
}
