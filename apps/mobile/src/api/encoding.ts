const urlAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const standardAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encode(bytes: Uint8Array, alphabet: string, pad: boolean): string {
  let out = '';
  for (let at = 0; at < bytes.length; at += 3) {
    const chunk = ((bytes[at] ?? 0) << 16) | ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0);
    const remaining = bytes.length - at;
    out += alphabet.charAt((chunk >> 18) & 63) + alphabet.charAt((chunk >> 12) & 63);
    out += remaining > 1 ? alphabet.charAt((chunk >> 6) & 63) : pad ? '=' : '';
    out += remaining > 2 ? alphabet.charAt(chunk & 63) : pad ? '=' : '';
  }
  return out;
}

/** RFC 4648 section 5 without padding, the form every contract field uses. */
export function base64Url(bytes: Uint8Array): string {
  return encode(bytes, urlAlphabet, false);
}

/** Standard base64 with padding, the form the native signer takes envelopes in. */
export function base64(bytes: Uint8Array): string {
  return encode(bytes, standardAlphabet, true);
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Lowercase or uppercase hex without prefix, or null when it is not whole bytes of hex. */
export function fromHex(text: string): Uint8Array | null {
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(text)) return null;
  const bytes = new Uint8Array(text.length / 2);
  bytes.forEach((_, index) => {
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  });
  return bytes;
}
