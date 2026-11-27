import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLUMNS, COLUMN_MAX, clampColumn, validColumnWidths,
} from '../extension/src/app/columns.mjs';

test('clampColumn holds a width between the column minimum and the maximum', () => {
  assert.equal(clampColumn('title', 10), COLUMNS.title.min);
  assert.equal(clampColumn('title', 333.6), 334);
  assert.equal(clampColumn('file', 5000), COLUMN_MAX);
  assert.equal(clampColumn('model', 'abc'), COLUMNS.model.def, 'not a number falls back to the default');
  assert.equal(clampColumn('pick', 100), null, 'the checkbox column is not resizable');
});

test('validColumnWidths keeps only known columns with numbers in range', () => {
  assert.deepEqual(validColumnWidths({
    title: 300,
    file: 412.4,
    style: 20,            // under its minimum
    model: '80',          // a string
    status: Number.NaN,
    result: COLUMN_MAX + 1,
    pick: 50,             // not a resizable column
    __proto__x: 200,      // unknown key
  }), { title: 300, file: 412 });
});

test('validColumnWidths survives anything that is not a plain object', () => {
  for (const raw of [null, undefined, 3, 'x', [], [300]]) assert.deepEqual(validColumnWidths(raw), {});
});

test('every default sits inside its own range', () => {
  for (const [key, c] of Object.entries(COLUMNS)) {
    assert.ok(c.min <= c.def && c.def <= COLUMN_MAX, key);
  }
});
