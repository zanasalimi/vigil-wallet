export interface BalanceParts {
  /** Anything before the first digit, such as "$". */
  symbol: string;
  whole: string;
  /** The decimal point, the digits after it and any unit, such as ".32" or ".0123 ETH". */
  fraction: string;
}

/**
 * Splits text the shared formatter already produced so the cents can be set smaller. It never
 * parses or rounds the number: the three parts always join back to the exact input.
 */
export function splitBalance(text: string): BalanceParts {
  const symbol = /^[^0-9]*/.exec(text)?.[0] ?? '';
  const rest = text.slice(symbol.length);
  const point = rest.indexOf('.');
  if (point === -1) return { symbol, whole: rest, fraction: '' };
  return { symbol, whole: rest.slice(0, point), fraction: rest.slice(point) };
}
