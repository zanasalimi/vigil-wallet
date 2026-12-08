import type { PhishingPage, PhishingSource } from '../walletconnect/phishing';
import type { Send } from './signedRequest';

const maxDomainsPerPage = 5000;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? (value)
    : null;
}

/**
 * Strict reader for a verified `/v1/phishing-domains` body. Domain syntax is checked when the
 * pages are applied, which rejects every page of the sync on a single bad entry.
 */
export function parsePhishingPage(text: string): PhishingPage | null {
  let root: Record<string, unknown> | null;
  try {
    root = record(JSON.parse(text));
  } catch {
    return null;
  }
  const blockAdd = strings(root?.['block_add']);
  const blockRemove = strings(root?.['block_remove']);
  const allowAdd = strings(root?.['allow_add']);
  const allowRemove = strings(root?.['allow_remove']);
  const next = root?.['next'];
  const hasMore = root?.['has_more'];
  const updated = root?.['source_updated_at'];
  if (
    blockAdd === null ||
    blockRemove === null ||
    allowAdd === null ||
    allowRemove === null ||
    typeof next !== 'string' ||
    typeof hasMore !== 'boolean' ||
    typeof updated !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(updated)
  ) {
    return null;
  }
  const updatedMs = Date.parse(updated);
  if (
    Number.isNaN(updatedMs) ||
    blockAdd.length + blockRemove.length + allowAdd.length + allowRemove.length > maxDomainsPerPage
  ) {
    return null;
  }
  return {
    blockAdd,
    blockRemove,
    allowAdd,
    allowRemove,
    next,
    hasMore,
    sourceUpdatedAt: updatedMs / 1000,
  };
}

/** Pages of the signed phishing lists. A page that is not verified and parsed is an error. */
export function createPhishingSource(send: Send): PhishingSource {
  return {
    async fetchPage(since) {
      const result = await send({
        method: 'GET',
        path: '/v1/phishing-domains',
        ...(since === undefined ? {} : { query: `since=${encodeURIComponent(since)}` }),
      });
      if (!result.ok) {
        if (result.reason === 'gone') return 'gone';
        throw new Error(result.reason);
      }
      const page = parsePhishingPage(new TextDecoder().decode(result.body));
      if (page === null) throw new Error('unverified');
      return page;
    },
  };
}
