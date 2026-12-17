// 音符種類判斷：以解析器產出的音符驗證。
import test from 'node:test';
import { load } from './helpers/env.mjs';
import { line, matchSnapshot } from './helpers/snapshot.mjs';
import { VALID_SEGMENTS } from './fixtures/charts.mjs';

const { simaiDecode } = await load('decode.js');
const kinds = await load('notes/kinds.js');

test('音符種類判斷', () => {
    matchSnapshot('note-kinds', VALID_SEGMENTS.map((segment) => {
        const { notes } = simaiDecode(`(120){4}${segment},`, true, { forceFull: true });
        return line(segment, notes.map((n) => [
            kinds.getNoteKind(n),
            [kinds.isHoldNote(n), kinds.isTouchNote(n), kinds.isTouchHold(n), kinds.hasHoldDuration(n)].map(Number).join(''),
        ].join(' ')));
    }));
});
