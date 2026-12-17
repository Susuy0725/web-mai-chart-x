/**
 * @file slideShapes.js
 * @description 滑星形狀註冊表：符號、合法性、幾何路徑、判定模板與鏡像關係的唯一定義處。
 * 僅含純資料與純函式（解析 Web Worker 會引用），不可相依 DOM。
 *
 * 新增形狀時呼叫 defineSlideShape()，欄位如下：
 *  - symbol      simai 連接符
 *  - isLegal     (start, end, mid) => boolean
 *  - buildPath   (recorder, context) => void，context 為 { start, end, mid, c, isSameKey, startInfo, endInfo, additional }
 *  - judge       ({ head, end, mid, relEnd }) => { baseKey, needMirror }，對應 slidetables.js 的預定義表格
 *  - mirrorH     水平鏡像後的符號（預設為自身）
 *  - mirrorV     垂直鏡像後的符號（預設為自身）
 *  - rotateSwap  旋轉使起點跨越上下半圈時要換成的符號
 *  - isWifi      扇形（三分支）滑星
 *  - judgeEffectOffset  (ps, flip) => 判定文字位移
 */

import { PathRecorder, noteRefPos, innerCirleBase } from '../core/chartGeometry.js';

const PI = Math.PI;
const HALF_PI = Math.PI * 0.5;
const QUARTER_PI = Math.PI / 4;

const R_INNER_38 = innerCirleBase * 0.38;
const R_OUTER_42 = innerCirleBase * 0.42;
const R_INNER_S_Z = innerCirleBase * 0.414;
const R_CIR_CENTER = innerCirleBase * 0.456;
const R_CIR_ARC_1 = innerCirleBase * 0.472;
const R_CIR_ARC_2 = innerCirleBase * 0.466;

// pp / qq 出口角度的查表係數
const PP_C_FACTORS = [-0.3, -0.35, -0.2, 0, 0.02, 0, -0.15, -0.2];
const QQ_C_FACTORS = [0.3, 0.35, 0.2, 0, -0.02, 0, 0.15, 0.2];

/** 起點到終點的順時針鍵位距離 (0-7) */
const distance = (start, end) => (end - start + 8) % 8;
/** 以起點為 1 的反向相對終點 */
const mirroredRelEnd = (head, end) => ((head - end + 8) % 8) + 1;
/** 起點位於下半圈 (3-6) 時，圓弧方向相反 */
const isLowerHalf = (pos) => pos >= 3 && pos <= 6;

const plainTemplate = (baseKey) => ({ baseKey, needMirror: false });
const mirroredTemplate = (baseKey) => ({ baseKey, needMirror: true });
const NO_TEMPLATE = Object.freeze({ baseKey: null, needMirror: false });

const notOpposite = (start, end) => distance(start, end) !== 4 && start !== end;
const onlyOpposite = (start, end) => distance(start, end) === 4 && start !== end;
const anyEnd = () => true;

const straightLine = (r, { startInfo, endInfo }) => {
    r.moveTo(startInfo.x, startInfo.y);
    r.lineTo(endInfo.x, endInfo.y);
};

const rimArc = (isAnticlockwise) => (r, { start, startInfo, endInfo }) => {
    r.arc(0, 0, innerCirleBase, startInfo.rot - HALF_PI, endInfo.rot - HALF_PI, isAnticlockwise(start));
};

const shapes = new Map();

export function defineSlideShape(definition) {
    const shape = Object.freeze({
        mirrorH: definition.symbol,
        mirrorV: definition.symbol,
        rotateSwap: null,
        isWifi: false,
        judge: () => NO_TEMPLATE,
        judgeEffectOffset: () => ({ x: 0, y: 0, rot: 0 }),
        ...definition,
    });
    shapes.set(shape.symbol, shape);
    return shape;
}

export function getSlideShape(symbol) {
    return shapes.get(symbol) || null;
}

// 註冊順序即編輯器中的顯示順序

defineSlideShape({
    symbol: '-',
    isLegal: (start, end) => {
        const c = distance(start, end);
        return !(c === 1 || c === 7 || start === end);
    },
    buildPath: straightLine,
    judge: ({ relEnd }) => (relEnd >= 3 && relEnd <= 7 ? plainTemplate(`line${relEnd}`) : NO_TEMPLATE),
    judgeEffectOffset: (ps) => (ps == 3 || ps == 5 ? { x: -1, y: -0.5 } : { x: 3, y: -0.5 }),
});

defineSlideShape({
    symbol: '>',
    mirrorH: '<',
    rotateSwap: '<',
    isLegal: anyEnd,
    buildPath: rimArc((start) => isLowerHalf(start)),
    judge: ({ head, end, relEnd }) => (isLowerHalf(head)
        ? mirroredTemplate(`circle${mirroredRelEnd(head, end)}`)
        : plainTemplate(`circle${relEnd}`)),
});

defineSlideShape({
    symbol: '<',
    mirrorH: '>',
    rotateSwap: '>',
    isLegal: anyEnd,
    buildPath: rimArc((start) => !isLowerHalf(start)),
    judge: ({ head, end, relEnd }) => (isLowerHalf(head)
        ? plainTemplate(`circle${relEnd}`)
        : mirroredTemplate(`circle${mirroredRelEnd(head, end)}`)),
});

defineSlideShape({
    symbol: '^',
    isLegal: notOpposite,
    buildPath: (r, context) => {
        const { c, isSameKey, startInfo } = context;
        if (isSameKey) {
            r.moveTo(startInfo.x, startInfo.y);
            return;
        }
        rimArc(() => c > 4)(r, context);
    },
    judge: ({ head, end, relEnd }) => (distance(head, end) <= 4
        ? plainTemplate(`circle${relEnd}`)
        : mirroredTemplate(`circle${mirroredRelEnd(head, end)}`)),
});

defineSlideShape({
    symbol: 'v',
    isLegal: notOpposite,
    buildPath: (r, { startInfo, endInfo }) => {
        r.moveTo(startInfo.x, startInfo.y);
        r.lineTo(0, 0);
        r.lineTo(endInfo.x, endInfo.y);
    },
    judge: ({ relEnd }) => (relEnd >= 1 && relEnd <= 8 ? plainTemplate(`v${relEnd}`) : NO_TEMPLATE),
});

defineSlideShape({
    symbol: 'p',
    mirrorH: 'q',
    mirrorV: 'q',
    isLegal: anyEnd,
    buildPath: (r, { start, end, startInfo, endInfo }) => {
        const startAngle = startInfo.rot + PI * 1.09;
        const endAngle = endInfo.rot - PI * 0.12;
        const exitAngle = endInfo.rot - PI * 0.26;

        r.moveTo(startInfo.x, startInfo.y);
        r.lineToArc(0, 0, R_INNER_38, startAngle);
        r.arc(0, 0, R_INNER_38 * 1.001, startAngle, endAngle, !(end < start && distance(start, end) <= 4));
        r.lineToArc(0, 0, R_OUTER_42, exitAngle);
        r.lineTo(endInfo.x, endInfo.y);
    },
    judge: ({ relEnd }) => plainTemplate(`pq${relEnd}`),
});

defineSlideShape({
    symbol: 'q',
    mirrorH: 'p',
    mirrorV: 'p',
    isLegal: anyEnd,
    buildPath: (r, { start, end, c, startInfo, endInfo }) => {
        const startAngle = startInfo.rot - PI * 0.12;
        const endAngle = endInfo.rot + PI * 1.09;
        const exitAngle = endInfo.rot + PI * 1.265;

        r.moveTo(startInfo.x, startInfo.y);
        r.lineToArc(0, 0, R_INNER_38, startAngle);
        r.arc(0, 0, R_INNER_38 * 1.001, startAngle, endAngle, start < end && c >= 4);
        r.lineToArc(0, 0, R_OUTER_42, exitAngle);
        r.lineTo(endInfo.x, endInfo.y);
    },
    judge: ({ head, end }) => mirroredTemplate(`pq${mirroredRelEnd(head, end)}`),
});

const ppqqEffectOffset = () => ({ x: 3, y: -0.5 });

defineSlideShape({
    symbol: 'pp',
    mirrorH: 'qq',
    mirrorV: 'qq',
    isLegal: anyEnd,
    buildPath: (r, { start, end, c, startInfo, endInfo }) => {
        const cir = {
            x: Math.cos((start - 0.971) * QUARTER_PI) * R_CIR_CENTER,
            y: Math.sin((start - 0.971) * QUARTER_PI) * R_CIR_CENTER,
        };
        const angleFactor = PP_C_FACTORS[c] || 0;
        const anticlockwise = (end > start && distance(start, end) >= 3) || (start > end && distance(start, end) === 3);

        r.moveTo(startInfo.x, startInfo.y);
        r.lineToArc(cir.x, cir.y, R_CIR_ARC_1, startInfo.rot - PI);
        r.arc(cir.x, cir.y, R_CIR_ARC_2, startInfo.rot - PI, endInfo.rot + PI * angleFactor, true, anticlockwise);
        r.lineTo(endInfo.x, endInfo.y);
    },
    judge: ({ relEnd }) => plainTemplate(`ppqq${relEnd}`),
    judgeEffectOffset: ppqqEffectOffset,
});

defineSlideShape({
    symbol: 'qq',
    mirrorH: 'pp',
    mirrorV: 'pp',
    isLegal: anyEnd,
    buildPath: (r, { start, end, startInfo, endInfo }) => {
        const qc = (start - end + 8) % 8;
        const cir = {
            x: Math.cos((start - 4.028) * QUARTER_PI) * R_CIR_CENTER,
            y: Math.sin((start - 4.028) * QUARTER_PI) * R_CIR_CENTER,
        };
        const angleFactor = QQ_C_FACTORS[qc] || 0;
        const anticlockwise = (start > end && qc >= 3) || (end > start && qc === 3);

        r.moveTo(startInfo.x, startInfo.y);
        r.lineToArc(cir.x, cir.y, R_CIR_ARC_1, startInfo.rot);
        r.arc(cir.x, cir.y, R_CIR_ARC_2, startInfo.rot, endInfo.rot + PI * (-1 + angleFactor), false, anticlockwise);
        r.lineTo(endInfo.x, endInfo.y);
    },
    judge: ({ head, end }) => mirroredTemplate(`ppqq${mirroredRelEnd(head, end)}`),
    judgeEffectOffset: ppqqEffectOffset,
});

defineSlideShape({
    symbol: 's',
    mirrorH: 'z',
    mirrorV: 'z',
    isLegal: onlyOpposite,
    buildPath: (r, { startInfo, endInfo }) => {
        r.moveTo(startInfo.x, startInfo.y);
        r.lineToArc(0, 0, R_INNER_S_Z, startInfo.rot - PI);
        r.lineToArc(0, 0, R_INNER_S_Z, startInfo.rot - PI * 2);
        r.lineTo(endInfo.x, endInfo.y);
    },
    judge: () => plainTemplate('s'),
});

defineSlideShape({
    symbol: 'z',
    mirrorH: 's',
    mirrorV: 's',
    isLegal: onlyOpposite,
    buildPath: (r, { startInfo, endInfo }) => {
        r.moveTo(startInfo.x, startInfo.y);
        r.lineToArc(0, 0, R_INNER_S_Z, startInfo.rot - PI * 2);
        r.lineToArc(0, 0, R_INNER_S_Z, startInfo.rot - PI);
        r.lineTo(endInfo.x, endInfo.y);
    },
    judge: () => mirroredTemplate('s'),
});

defineSlideShape({
    symbol: 'w',
    isWifi: true,
    isLegal: onlyOpposite,
    buildPath: (r, context) => {
        const { end, startInfo, additional } = context;
        straightLine(r, context);

        const sides = { w1: noteRefPos[(end - 2 + 8) % 8], w2: noteRefPos[end % 8] };
        for (const [key, target] of Object.entries(sides)) {
            additional[key] = new PathRecorder();
            additional[key].moveTo(startInfo.x, startInfo.y);
            additional[key].lineTo(target.x, target.y);
        }
    },
    judgeEffectOffset: (ps, flip) => (flip ? { x: -60, y: -7 } : { x: -61, y: 3 }),
});

defineSlideShape({
    symbol: 'V',
    isLegal: (start, end, mid) => {
        const s = (start - mid + 8) % 8;
        const m = (mid - end + 8) % 8;
        return !(
            (s !== 2 && s !== 6) || start === end ||
            mid === end || start === mid ||
            (s === 2 && !(m >= 2 && m <= 5)) ||
            (s === 6 && !(m >= 3 && m <= 6))
        );
    },
    buildPath: (r, { mid, startInfo, endInfo }) => {
        const midInfo = noteRefPos[mid - 1];
        r.moveTo(startInfo.x, startInfo.y);
        r.lineTo(midInfo.x, midInfo.y);
        r.lineTo(endInfo.x, endInfo.y);
    },
    judge: ({ head, end, mid, relEnd }) => {
        if (mid === undefined || mid === null) return NO_TEMPLATE;
        const relMid = ((mid - head + 8) % 8) + 1;
        if (relMid === 7 && relEnd >= 2 && relEnd <= 5) return plainTemplate(`L${relEnd}`);
        if (relMid === 3) {
            const reversed = mirroredRelEnd(head, end);
            if (reversed >= 2 && reversed <= 5) return mirroredTemplate(`L${reversed}`);
        }
        return NO_TEMPLATE;
    },
});

// ---------------------------------------------------------------------------
// 由註冊表衍生的清單與正規表示式（在此之後註冊的形狀不會納入）
// ---------------------------------------------------------------------------

export const SLIDE_SYMBOLS = Object.freeze([...shapes.keys()]);

const escapeInClass = (ch) => (/[-\\\]^]/.test(ch) ? `\\${ch}` : ch);
const multiCharSymbols = SLIDE_SYMBOLS.filter((s) => s.length > 1);
const singleCharSymbols = SLIDE_SYMBOLS.filter((s) => s.length === 1);

/** 比對任一滑星符號的正規表示式原始字串（多字元符號優先，不含擷取群組） */
export const SLIDE_SYMBOL_SOURCE = [
    ...multiCharSymbols.map((s) => `(?:${s})`),
    `[${singleCharSymbols.map(escapeInClass).join('')}]`,
].join('|');

/** 語法高亮用：比對已經過 HTML 跳脫的文字 */
export const SLIDE_SYMBOL_HTML_SOURCE = [
    ...multiCharSymbols.map((s) => `(?:${s})`),
    '(?:&amp;)',
    `[${singleCharSymbols.filter((s) => s !== '<' && s !== '>').map(escapeInClass).join('')}]`,
    '(?:&lt;)',
    '(?:&gt;)',
].join('|');

/**
 * 逐字元文字翻轉用的符號替換表（多字元符號由其組成字元涵蓋）
 * @param {'mirrorH'|'mirrorV'} axis
 * @returns {Record<string,string>}
 */
export function getMirrorCharMap(axis) {
    const map = {};
    for (const symbol of singleCharSymbols) {
        const mirrored = shapes.get(symbol)[axis];
        if (mirrored !== symbol) map[symbol] = mirrored;
    }
    return map;
}
