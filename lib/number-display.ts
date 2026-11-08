/** Presentation only. Zero remains numeric in editors, storage and calculations. */
export const ZERO_DISPLAY = '-';
export function isNumericZero(value: unknown): boolean {
  return (
    (typeof value === 'number' ||
      (typeof value === 'string' && value.trim() !== '')) &&
    Number(value) === 0
  );
}
export function formatNumber(value: number, decimals = 4): string {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return ZERO_DISPLAY;
  return value.toLocaleString('en-SG', { maximumFractionDigits: decimals });
}
export function formatPercent(value: number, decimals = 2): string {
  return value === 0 ? ZERO_DISPLAY : `${value.toFixed(decimals)}%`;
}
