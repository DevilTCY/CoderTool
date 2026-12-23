/** Wall-clock local date-time used by the Go bridge's log range inputs. */
export function localDateTime(date: Date): string {
  const p = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

export function defaultLogRange(now = new Date()) {
  return { start: localDateTime(new Date(now.getTime() - 600_000)), end: localDateTime(now) };
}
