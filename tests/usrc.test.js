import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../src/engine/engine.js';

test('usrc registers immutable resources with dimensions', () => {
  const { api } = createEngine();
  const a = api.usrc('12345670', 0, 0, 8, 8);
  const b = api.usrc('12345670', 0, 0, 8, 8);
  assert.deepEqual(a, { width: 8, height: 8 });
  assert.ok(Object.isFrozen(a));
  assert.notEqual(a, b);
  assert.throws(() => { a.width = 16; }, TypeError);
});

test('usrc accepts empty and non-string source data', () => {
  const { api } = createEngine();
  for (const img of [undefined, null, '', 123, [], {}])
    assert.deepEqual(api.usrc(img, 0, 0, 8, 8), { width: 8, height: 8 });
});

test('usrc accepts negative coordinates and truncates dimensions', () => {
  const { api } = createEngine();
  assert.deepEqual(api.usrc('123', -2.9, -1.5, 8.9, 16.9), { width: 8, height: 16 });
  assert.deepEqual(api.usrc('', 0, 0, 480, 432), { width: 480, height: 432 });
});

test('usrc rejects invalid dimensions and non-finite arguments', () => {
  const { api } = createEngine();
  for (const [w, h] of [[0, 8], [-8, 8], [7, 8], [8, 9], [488, 8], [8, 440]])
    assert.throws(() => api.usrc('', 0, 0, w, h), RangeError);
  for (const x of [undefined, NaN, Infinity, '0'])
    assert.throws(() => api.usrc('', x, 0, 8, 8), TypeError);
});
