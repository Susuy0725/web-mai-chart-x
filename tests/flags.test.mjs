// 旗標相關行為的快照測試：視覺化編輯器的修飾套用與放置、滑星與 Touch 編輯視窗。
import test from 'node:test';
import { load } from './helpers/env.mjs';
import { line, matchSnapshot } from './helpers/snapshot.mjs';
import { VALID_SEGMENTS } from './fixtures/charts.mjs';

const { simaiDecode } = await load('decode.js');
const visualEditor = await load('features/visualEditor.js');
const { parseSlideString, buildSlideString } = await load('modals/slideEditorModal.js');
const { buildSingleTouchString } = await load('modals/touchGroupModal.js');

const MODIFIERS = ['none', 'ex', 'break', 'mine', 'firework'];
globalThis.requestAnimationFrame = () => 0;
const decode = (chart) => simaiDecode(chart, true, { forceFull: true });

/** 以記憶體中的譜面建立編輯器回呼，回傳回呼與讀取目前譜面的函式 */
function createEditor(chart, settings = {}) {
    let raw = chart.split(',');
    let indexToTime = decode(chart).indexToTime;
    const callbacks = visualEditor.createVisualNoteCallbacks({
        quantizeTime: (time) => Math.round(time * 8) / 8,
        getRawData: () => [...raw],
        setRawData: (next) => { raw = [...next]; },
        getDataIndexToTime: () => indexToTime,
        setDataIndexToTime: (next) => { indexToTime = next; },
        getSettings: () => ({ gridDivision: 4, ...settings }),
        getClockBpm: () => 120,
        getDecodedTags: () => decode(raw.join(',')).tags,
        updateEditorAndSave: (content) => { raw = content.split(','); },
    });
    return { callbacks, content: () => raw.join(',') };
}

/** 回呼內部可能依賴未提供的介面；失敗訊息一併記入快照 */
const attempt = (run, editor) => {
    try {
        run();
        return editor.content();
    } catch (error) {
        return `error: ${error.message}`;
    }
};

test('旗標：對既有音符套用修飾', () => {
    const rows = [];
    for (const segment of VALID_SEGMENTS) {
        const chart = `(120){4}${segment},`;
        for (const modifier of MODIFIERS) {
            for (const hitPart of [undefined, 'head', 'track']) {
                const notes = decode(chart).notes.map((n) => ({ ...n, hitPart }));
                if (hitPart && !notes.some((n) => n.type === 'slide')) continue;
                const editor = createEditor(chart);
                rows.push(line(`${segment} ${modifier} ${hitPart ?? '-'}`,
                    attempt(() => editor.callbacks.visualApplyModifierToNotes(notes, modifier), editor)));
            }
        }
    }
    matchSnapshot('flags-apply', rows);
});

test('旗標：放置音符', () => {
    const rows = [];
    const types = ['tap', 'hold', 'slide', 'touch', 'touchhold', 'break'];
    for (const type of types) {
        for (const modifier of MODIFIERS) {
            const settings = { visualSelectedNoteType: type, visualSelectedModifier: modifier };
            const lane = type.startsWith('touch') ? 'T' : 1;
            for (const chart of ['(120){4},,', '(120){4}1b,,', '(120){4}1h[4:1],,', '(120){4}1-5[4:1],,', '(120){4}C,,', '(120){4}Chf[4:1],,']) {
                const editor = createEditor(chart, settings);
                rows.push(line(`place ${type} ${modifier} ${chart}`,
                    attempt(() => editor.callbacks.visualPlaceNote(lane, 2), editor)));
                const held = createEditor(chart, settings);
                rows.push(line(`holdPlace ${type} ${modifier} ${chart}`,
                    attempt(() => held.callbacks.visualPlaceHoldNote(lane, 2.5, 3), held)));
            }
        }
    }
    for (const original of [{ isMine: true }, { isBreak: true }, { isFirework: true }, {}]) {
        for (const lane of [1, 'T']) {
            const editor = createEditor('(120){4},,', { visualSelectedModifier: 'break' });
            rows.push(line(`holdMove ${lane} ${JSON.stringify(original)}`,
                attempt(() => editor.callbacks.visualPlaceHoldNote(lane, 2, 2.5, original), editor)));
        }
    }
    matchSnapshot('flags-place', rows);
});

test('旗標：滑星與 Touch 編輯視窗', () => {
    const rows = [];
    for (const segment of VALID_SEGMENTS) {
        const parsed = parseSlideString(segment, 1);
        rows.push(line(`slide ${segment}`, [parsed, buildSlideString(parsed)]));
    }
    const chars = ['b', 'x', 'f', 'm'];
    for (let mask = 0; mask < 16; mask++) {
        const flags = new Set(chars.filter((_, i) => mask & (1 << i)).reverse());
        for (const isHold of [false, true]) {
            rows.push(line(`touch ${mask} ${isHold}`, buildSingleTouchString({ pos: 'B2', flags, isHold, duration: '4:1' })));
        }
    }
    matchSnapshot('flags-modals', rows);
});
