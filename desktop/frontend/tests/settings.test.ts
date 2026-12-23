import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTextScale } from '../src/settings.ts';

test('text scale stays on the four settings stops', () => {
  assert.equal(normalizeTextScale(null), 100);
  assert.equal(normalizeTextScale(''), 100);
  assert.equal(normalizeTextScale('invalid'), 100);
  assert.equal(normalizeTextScale('20'), 90);
  assert.equal(normalizeTextScale('90'), 90);
  assert.equal(normalizeTextScale('100'), 100);
  assert.equal(normalizeTextScale('110'), 110);
  assert.equal(normalizeTextScale('200'), 125);
});
