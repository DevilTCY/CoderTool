export const textScaleStops = [90, 100, 110, 125] as const;

export function normalizeTextScale(stored: string | null | undefined): number {
  const value = stored?.trim() ? Number(stored) : 100;
  if (!Number.isFinite(value)) return 100;
  const clamped = Math.min(125, Math.max(90, value));
  return textScaleStops.reduce((best, step) => Math.abs(step - clamped) < Math.abs(best - clamped) ? step : best);
}

