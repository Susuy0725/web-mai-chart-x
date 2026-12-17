/**
 * @file flags.js
 * @description 音符修飾旗標註冊表。僅含純資料與純函式（解析 Web Worker 會引用），不可相依 DOM。
 * `h` 代表長度能力而非修飾，不列在此處。
 *
 * defineFlag() 欄位：
 *  - id / char / field   識別碼、simai 字元、音符物件欄位
 *  - order               重組字串時的排列順序
 *  - slots               編輯器解析時可出現的位置：tap、hold、touch、slideHead、slideTrack
 *  - modifierId          視覺化編輯器修飾選單的值
 *  - highlightClass      語法高亮樣式
 *  - excludes            視覺化編輯器套用本旗標時要移除的旗標字元
 *  - panelExcludes       Touch 群組視窗勾選本旗標時要移除的旗標字元
 *  - decodeStrip         解析器通用處理：'always' 一律套用；'nonSlide' 僅非滑星（滑星另由分段邏輯處理）
 *  - positionWarning     滑星段落旗標寫在段首時的警告
 *  - scoreCategory       帶有本旗標時覆蓋音符原本的計分類別
 */

const flags = new Map();
const DEFAULT_ORDER = 9;

function defineFlag(definition) {
    const flag = Object.freeze({
        field: null,
        order: DEFAULT_ORDER,
        modifierId: null,
        highlightClass: null,
        excludes: [],
        panelExcludes: [],
        decodeStrip: null,
        positionWarning: null,
        scoreCategory: null,
        ...definition,
    });
    flags.set(flag.char, flag);
}

defineFlag({
    id: 'break', char: 'b', field: 'isBreak', order: 1,
    slots: ['tap', 'hold', 'touch', 'slideHead', 'slideTrack'],
    modifierId: 'break', highlightClass: 'hl-break',
    scoreCategory: 'BREAK',
    panelExcludes: ['m'],
    positionWarning: {
        code: 'decode.warning.breakFlagPosition',
        message: "Not recommended to write break flag 'b' here; place it at the end of the slide segment",
    },
});

defineFlag({
    id: 'ex', char: 'x', field: 'isEx', order: 2,
    slots: ['tap', 'hold', 'touch', 'slideHead'],
    modifierId: 'ex', highlightClass: 'hl-ex',
    excludes: ['m'], panelExcludes: ['m'],
    decodeStrip: 'always',
});

defineFlag({
    id: 'hanabi', char: 'f', field: 'isHanabi', order: 3,
    slots: ['touch'],
    modifierId: 'firework', highlightClass: 'hl-hanabi',
});

defineFlag({
    id: 'mine', char: 'm', field: 'isMine', order: 4,
    slots: ['tap', 'hold', 'touch', 'slideHead', 'slideTrack'],
    modifierId: 'mine', highlightClass: 'hl-mine',
    excludes: ['x'], panelExcludes: ['b', 'x'],
    decodeStrip: 'nonSlide',
    positionWarning: {
        code: 'decode.warning.mineFlagPosition',
        message: "Not recommended to write mine flag 'm' here; place it at the end of the slide segment",
    },
});

// 一般 Tap 與滑星頭可用 `$`；Hold 與 Touch 不允許
defineFlag({ id: 'star', char: '$', field: 'isStar', slots: ['tap', 'slideHead'] });
defineFlag({ id: 'starless', char: '@', slots: ['slideHead'] });
defineFlag({ id: 'noHead', char: '?', slots: ['slideHead'] });
defineFlag({ id: 'hideHead', char: '!', slots: ['slideHead'] });

const allFlags = Object.freeze([...flags.values()].sort((a, b) => a.order - b.order));

export function getFlag(char) {
    return flags.get(char) || null;
}

/** 依排列順序取得旗標；可限定出現位置 */
export function getFlags(slot = null) {
    return slot ? allFlags.filter((flag) => flag.slots.includes(slot)) : allFlags;
}

/** 修飾選單值對應的旗標字元；沒有對應時回傳空字串 */
export function getModifierChar(modifierId) {
    return allFlags.find((flag) => flag.modifierId === modifierId)?.char || '';
}

/**
 * 依標準順序串接旗標字元
 * @param {Iterable<string>} chars
 * @returns {string}
 */
export function sortFlags(chars) {
    const orderOf = (char) => flags.get(char)?.order ?? DEFAULT_ORDER;
    return Array.from(chars || []).sort((a, b) => orderOf(a) - orderOf(b)).join('');
}

/**
 * 產生正規表示式字元類別的內容（不含中括號）
 * @param {string|null} [slot=null] 限定出現位置
 * @param {string} [extra=''] 一併納入的其他字元
 */
export function flagCharClass(slot = null, extra = '') {
    return [...getFlags(slot).map((flag) => flag.char), ...extra]
        .map((char) => (/[-\\\]^]/.test(char) ? `\\${char}` : char))
        .join('');
}
