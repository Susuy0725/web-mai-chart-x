// 音符相關行為的快照測試。重構期間這些輸出必須維持不變。
import test from 'node:test';
import { load } from './helpers/env.mjs';
import { line, matchSnapshot } from './helpers/snapshot.mjs';
import { CHART, VALID_SEGMENTS, INVALID_SEGMENTS } from './fixtures/charts.mjs';

const { simaiDecode, getSlidePath } = await load('decode.js');
const { getSlideJudgeQueue } = await load('engine/slidetables.js');
const { evaluateHitGrade, evaluateSlideGrade } = await load('engine/judgeEngine.js');
const { getNoteBaseScores } = await load('core/noteScore.js');
const { audioManager } = await load('audioManager.js');
const noteModifier = await load('features/noteModifier.js');
const visualEditor = await load('features/visualEditor.js');
const { getLegalSlideEnds, detectSlideContext } = await load('features/editorAutocomplete.js');
const { isSlideLegal } = await load('modals/slideEditorModal.js');
const { getHighlight } = await load('helper.js');

const SHAPES = ['-', '>', '<', '^', 'v', 'p', 'q', 'pp', 'qq', 's', 'z', 'w', 'V'];
const KEYS = [1, 2, 3, 4, 5, 6, 7, 8];
const ALL_SEGMENTS = [...VALID_SEGMENTS, ...INVALID_SEGMENTS];

/** 列舉所有 (形狀, 起點, 終點, 中繼點) 組合 */
function* slideCombos() {
    for (const shape of SHAPES) {
        for (const start of KEYS) {
            for (const end of KEYS) {
                for (const mid of shape === 'V' ? KEYS : [undefined]) {
                    yield { shape, start, end, mid, label: `${start}${shape}${mid ?? ''}${end}` };
                }
            }
        }
    }
}

const decode = (chart) => simaiDecode(chart, true, { forceFull: true });

test('解析：完整譜面', () => {
    const { notes, tags, ...rest } = decode(CHART);
    matchSnapshot('decode-chart', [
        ...notes.map((n, i) => line(`note ${i}`, n)),
        ...tags.map((t, i) => line(`tag ${i}`, t)),
        ...Object.entries(rest).map(([k, v]) => line(k, v)),
    ]);
});

test('解析：單一區塊與錯誤語法', () => {
    matchSnapshot('decode-segments', ALL_SEGMENTS.map((segment) => {
        const r = decode(`(120){4}${segment},`);
        return line(segment, {
            notes: r.notes,
            counts: r.notesCounts,
            errors: r.errorItems,
            warnings: r.warningItems,
        });
    }));
});

test('滑星：幾何路徑與合法性', () => {
    matchSnapshot('slide-path', [...slideCombos()].map(({ shape, start, end, mid, label }) => {
        const { path, illegal, additional } = getSlidePath(start, end, shape, mid);
        const points = path.segments.length ? [0.25, 0.5, 0.75].map((t) => path.getPointAt(t)) : [];
        return line(label, {
            illegal,
            editorLegal: isSlideLegal(start, end, shape, mid ?? null),
            path,
            points,
            additional,
        });
    }));
});

test('滑星：判定區隊列', () => {
    const rows = [];
    for (const { shape, start, end, mid, label } of slideCombos()) {
        const { path } = getSlidePath(start, end, shape, mid);
        for (const firstSlide of [true, false]) {
            const note = { pos: start, slideEnd: end, slideType: shape, slideMid: mid, path, firstSlide };
            const q = getSlideJudgeQueue(note);
            const flat = (list) => list.map((a) => `${a.areas.join('+')}${a.isLast ? '!' : ''}${a.isSkippable ? '?' : ''}`).join(' ');
            rows.push(line(`${label}${firstSlide ? '' : ' chain'}`, {
                queue: flat(q),
                branches: q.branches ? Object.values(q.branches).map(flat) : undefined,
                meta: q._debugMeta && [q._debugMeta.baseKey, q._debugMeta.needMirror, q._debugMeta.diff],
                k: q.tableConst,
            }));
        }
    }
    matchSnapshot('slide-judge-queue', rows);
});

test('滑星：自動完成', () => {
    const rows = [];
    for (const shape of SHAPES) {
        for (const head of KEYS) {
            for (const mid of [null, ...(shape === 'V' ? KEYS : [])]) {
                rows.push(line(`ends ${head}${shape}${mid ?? ''}`, getLegalSlideEnds(head, shape, mid)));
            }
        }
        for (const text of [`1${shape}`, `1-5*${shape}`, `A1${shape}`, `2bx${shape}`, `1${shape}3`]) {
            rows.push(line(`context ${text}`, detectSlideContext(text, text.length)));
        }
    }
    matchSnapshot('slide-autocomplete', rows);
});

test('判定：時間差掃描', () => {
    const variants = {
        tap: { type: 'tap' },
        break: { type: 'tap', isBreak: true },
        ex: { type: 'tap', isEx: true },
        mine: { type: 'tap', isMine: true },
        touch: { type: 'touch' },
        slide: { type: 'slide', slideDuration: 0.5, tableConst: 0.18 },
        slideBreak: { type: 'slide', slideDuration: 0.5, tableConst: 0.18, isBreak: true },
    };
    const rows = [];
    const sweep = (label, fn) => {
        let previous;
        // 每 1/240 秒取樣，只記錄結果改變的位置
        for (let i = -180; i <= 180; i++) {
            const result = fn(i / 240);
            const key = result && JSON.stringify([result.grade, result.subGrade, result.breakScoreValue, result.scoreMultiplier, result.breakMultiplier, result.isFast]);
            if (key !== previous) rows.push(line(`${label} ${i}`, key));
            previous = key;
        }
    };
    for (const [name, note] of Object.entries(variants)) {
        if (note.type === 'slide') {
            sweep(name, (d) => evaluateSlideGrade(d, note));
        } else {
            for (const policy of ['permissive', 'strict']) {
                sweep(`${name} ${policy}`, (d) => evaluateHitGrade(d, note, policy));
            }
        }
    }
    matchSnapshot('judge-grade', rows);
});

test('計分與音效', () => {
    const rows = [];
    decode(CHART).notes.forEach((note, i) => {
        rows.push(line(`score ${i}`, getNoteBaseScores(note)));
        for (const isPlayMode of [false, true]) {
            for (const startEffectPlayed of [false, true]) {
                const events = audioManager.getSfxEventsForNote(note, 1, { isPlayMode, startEffectPlayed });
                rows.push(line(`sfx ${i} ${Number(isPlayMode)}${Number(startEffectPlayed)}`, events));
            }
        }
    });
    matchSnapshot('score-sfx', rows);
});

test('編輯器：文字轉換與高亮', () => {
    const rows = [];
    for (const segment of ALL_SEGMENTS) {
        rows.push(line(`transform ${segment}`, [
            noteModifier.transformTokenRotate(segment, 1),
            noteModifier.transformTokenRotate(segment, -1),
            noteModifier.transformTokenVerticalFlip(segment),
            noteModifier.transformTokenHorizontalFlip(segment),
            noteModifier.toggleNoteFlag(segment, 'bk'),
            noteModifier.toggleNoteFlag(segment, 'ex'),
        ]));
        const peeled = visualEditor.peelNoteStructure(segment);
        rows.push(line(`peel ${segment}`, peeled));
        rows.push(line(`rebuild ${segment}`, visualEditor.rebuildPeeledNote(peeled)));
        rows.push(line(`highlight ${segment}`, getHighlight(segment)));
    }
    matchSnapshot('editor-text', rows);
});

test('編輯器：視覺化旋轉與翻轉', () => {
    const rows = [];
    for (const segment of VALID_SEGMENTS) {
        const rawData = ['(120){4}' + segment];
        const { notes } = decode(rawData[0] + ',');
        for (const kind of ['rotate', 'flipV', 'flipH']) {
            const result = visualEditor.transformNotesInSimai({ rawData, notes, kind, direction: 1 });
            rows.push(line(`${kind} ${segment}`, result));
        }
    }
    matchSnapshot('editor-visual', rows);
});
