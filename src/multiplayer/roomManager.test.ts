import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateRoomCode,
  getMaxPlayersForMode,
  normalizeRoomCode,
} from './roomManager';

test('generateRoomCode returns unambiguous 6-char uppercase room codes', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateRoomCode(6);
    assert.equal(code.length, 6);
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  }
});

test('normalizeRoomCode strips spaces/symbols, uppercases, and clamps to 6 chars', () => {
  assert.equal(normalizeRoomCode(' ab-7k 9p2! '), 'AB7K9P');
  assert.equal(normalizeRoomCode('x9'), 'X9');
});

test('getMaxPlayersForMode returns 2 for 1v1 and 7 for 1v6', () => {
  assert.equal(getMaxPlayersForMode('1v1'), 2);
  assert.equal(getMaxPlayersForMode('1v6'), 7);
});
