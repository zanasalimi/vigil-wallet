/** Path of a rectangle with equal rounded corners, for shapes the svg Rect element draws awkwardly. */
export function roundedRectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string {
  const r = Math.min(radius, width / 2, height / 2);
  const right = x + width;
  const bottom = y + height;
  return [
    `M${String(x + r)} ${String(y)}`,
    `H${String(right - r)}`,
    `A${String(r)} ${String(r)} 0 0 1 ${String(right)} ${String(y + r)}`,
    `V${String(bottom - r)}`,
    `A${String(r)} ${String(r)} 0 0 1 ${String(right - r)} ${String(bottom)}`,
    `H${String(x + r)}`,
    `A${String(r)} ${String(r)} 0 0 1 ${String(x)} ${String(bottom - r)}`,
    `V${String(y + r)}`,
    `A${String(r)} ${String(r)} 0 0 1 ${String(x + r)} ${String(y)}`,
    'Z',
  ].join('');
}
