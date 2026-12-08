import { domainChain } from './domain';

/** One verified page of `GET /v1/phishing-domains`, already parsed from the signed body. */
export interface PhishingPage {
  blockAdd: readonly string[];
  blockRemove: readonly string[];
  allowAdd: readonly string[];
  allowRemove: readonly string[];
  next: string;
  hasMore: boolean;
  /** Unix seconds when the server last fetched its upstream lists. */
  sourceUpdatedAt: number;
}

/**
 * Where pages come from. The implementation verifies the response signature against the
 * pinned key before returning; a page that does not verify is an error, never a list.
 */
export interface PhishingSource {
  /** Resolves to `'gone'` when the cursor is older than the server's retention. */
  fetchPage(since: string | undefined): Promise<PhishingPage | 'gone'>;
}

export type PhishingVerdict = 'blocked' | 'clear';
export type ListFreshness = 'fresh' | 'stale' | 'unavailable';

const maxAgeSeconds = 7 * 86_400;
const maxDomainLength = 253;
const domainPattern = /^(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)+[a-z0-9-]+$/;

function assertValid(domains: readonly string[]): void {
  for (const domain of domains) {
    if (domain.length > maxDomainLength || !domainPattern.test(domain)) {
      throw new Error('invalid_page');
    }
  }
}

/** An immutable snapshot of the block and allow lists. Updates return a new snapshot. */
export class PhishingList {
  private constructor(
    private readonly block: ReadonlySet<string>,
    private readonly allow: ReadonlySet<string>,
    readonly cursor: string | undefined,
    private readonly sourceUpdatedAt: number | undefined,
  ) {}

  static empty(): PhishingList {
    return new PhishingList(new Set(), new Set(), undefined, undefined);
  }

  /** The bundled snapshot, which carries the bundled backend's cursor. */
  static fromSnapshot(snapshot: {
    block: readonly string[];
    allow: readonly string[];
    cursor: string;
    sourceUpdatedAt: number;
  }): PhishingList {
    assertValid(snapshot.block);
    assertValid(snapshot.allow);
    return new PhishingList(
      new Set(snapshot.block),
      new Set(snapshot.allow),
      snapshot.cursor,
      snapshot.sourceUpdatedAt,
    );
  }

  /**
   * Applies pages to a copy. With `incremental` false the pages replace the lists; with true
   * they are changes on top of this snapshot. Any malformed entry rejects every page.
   */
  applied(pages: readonly PhishingPage[], incremental: boolean): PhishingList {
    for (const page of pages) {
      assertValid(page.blockAdd);
      assertValid(page.blockRemove);
      assertValid(page.allowAdd);
      assertValid(page.allowRemove);
    }
    const block = new Set(incremental ? this.block : []);
    const allow = new Set(incremental ? this.allow : []);
    for (const page of pages) {
      page.blockRemove.forEach((domain) => block.delete(domain));
      page.allowRemove.forEach((domain) => allow.delete(domain));
      page.blockAdd.forEach((domain) => block.add(domain));
      page.allowAdd.forEach((domain) => allow.add(domain));
    }
    const last = pages[pages.length - 1];
    return new PhishingList(
      block,
      allow,
      last?.next ?? this.cursor,
      last?.sourceUpdatedAt ?? this.sourceUpdatedAt,
    );
  }

  /** The most specific allowlist entry wins over any blocklist entry above or below it. */
  check(host: string): PhishingVerdict {
    const chain = domainChain(host);
    if (chain.some((domain) => this.allow.has(domain))) return 'clear';
    return chain.some((domain) => this.block.has(domain)) ? 'blocked' : 'clear';
  }

  freshness(nowSeconds: number): ListFreshness {
    if (this.sourceUpdatedAt === undefined) return 'unavailable';
    return nowSeconds - this.sourceUpdatedAt > maxAgeSeconds ? 'stale' : 'fresh';
  }

  /** Unix seconds the list was last refreshed upstream, for "Lists from 9 days ago". */
  get updatedAt(): number | undefined {
    return this.sourceUpdatedAt;
  }
}

async function collect(
  source: PhishingSource,
  since: string | undefined,
): Promise<PhishingPage[] | 'gone'> {
  const pages: PhishingPage[] = [];
  let cursor = since;
  for (;;) {
    const page = await source.fetchPage(cursor);
    if (page === 'gone') return 'gone';
    pages.push(page);
    if (!page.hasMore) return pages;
    cursor = page.next;
  }
}

/**
 * Brings a list up to date. The result replaces the old list only after the last page
 * verified and applied; on any failure the old list is returned unchanged, because a stale
 * list is better than a half-applied one and the freshness rule already covers staleness.
 */
export async function syncPhishingList(
  current: PhishingList,
  source: PhishingSource,
): Promise<PhishingList> {
  try {
    let pages = await collect(source, current.cursor);
    let incremental = current.cursor !== undefined;
    if (pages === 'gone') {
      pages = await collect(source, undefined);
      incremental = false;
    }
    if (pages === 'gone') return current;
    return current.applied(pages, incremental);
  } catch {
    return current;
  }
}
