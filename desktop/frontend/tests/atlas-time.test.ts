import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultLogRange, localDateTime } from '../src/features/atlas-time.ts';

test('log collection initially covers exactly ten minutes at second precision', () => {
  const now = new Date(2026, 10, 22, 16, 24, 38);
  const range = defaultLogRange(now);
  assert.equal(range.end, localDateTime(now));
  assert.equal(range.start, localDateTime(new Date(now.getTime() - 600_000)));
  assert.equal(new Date(range.end).getTime() - new Date(range.start).getTime(), 600_000);
});

test('log time formatting preserves local time fields and second precision', () => {
  const date = new Date(2026, 0, 1, 2, 3, 4);
  assert.equal(localDateTime(date), '2026-01-01T02:03:04');
});
