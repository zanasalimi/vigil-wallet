/** Minutes and seconds for a short countdown such as an invite's life. */
export function clock(seconds: number): string {
  const left = Math.max(0, Math.floor(seconds));
  const minutes = String(Math.floor(left / 60)).padStart(2, '0');
  const rest = String(left % 60).padStart(2, '0');
  return `${minutes}:${rest}`;
}
