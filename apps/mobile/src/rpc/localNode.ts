/**
 * Local nodes that replace a chain's public endpoints in a development build, so end-to-end
 * runs read a forked chain on the computer instead of busy public nodes. Set with
 * `VIGIL_LOCAL_RPC="11155111=8545,18545;84532=8546,18546"`: per chain, two loopback ports.
 *
 * Signing reads from two endpoints and compares them, so each chain needs two. They may forward
 * to the one node, which agrees with itself, but they must be different ports: the HTTP client
 * treats two spellings of one address as the same request. The device reaches them through
 * `adb reverse`, or the simulator's own loopback.
 *
 * A release build ignores the setting, and the setting carries only ports: a build that read
 * its chain from an arbitrary host would sign whatever that host claims.
 */
export function readLocalNodes(
  extra: Readonly<Record<string, unknown>> | undefined,
  development: boolean,
): Readonly<Record<number, readonly string[]>> {
  const value = extra?.['localRpc'];
  if (!development || typeof value !== 'string') return {};
  const nodes: Record<number, readonly string[]> = {};
  for (const entry of value.split(';')) {
    const match = /^(\d{1,12})=(\d{2,5}),(\d{2,5})$/.exec(entry.trim());
    if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) continue;
    const first = Number(match[2]);
    const second = Number(match[3]);
    if (first === second || !isPort(first) || !isPort(second)) continue;
    nodes[Number(match[1])] = [
      `http://127.0.0.1:${String(first)}`,
      `http://127.0.0.1:${String(second)}`,
    ];
  }
  return nodes;
}

function isPort(value: number): boolean {
  return value >= 1 && value <= 65535;
}
