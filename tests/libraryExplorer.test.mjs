// Library explorer helpers that run without a window.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { moveLimitFromFolderName } = await import('../src/renderer/libraryExplorer.js');

test('move limit is read from mate-in folder names', () => {
  const cases = {
    'Mate in 3': 3,
    'mate in 4': 4,
    'MATE IN 5': 5,
    'Mate-in-2': 2,
    matein6: 6,
    M3: 3,
    'Chiếu hết 3 nước': 3,
    'Chiếu hết sau 2 nước': 2,
    '3 nước chiếu hết': 3,
    'Mate in 1 (cơ bản)': 1,
    'Khai cuộc': 0,
    'Tuần 12': 0,
    'Mate in 0': 0,
    'Mate in 101': 0,
    '': 0,
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(moveLimitFromFolderName(name), want, name);
});
