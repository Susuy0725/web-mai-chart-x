/**
 * @file kinds.js
 * @description 音符種類判斷。note.type 僅有 tap、hold、touch、slide，
 * Touch Hold 的 type 仍是 'touch'，需以這裡的函式區分。
 * 僅含純函式（解析 Web Worker 可引用），不可相依 DOM。
 */

/** Hold 或 Touch Hold */
export function isHoldNote(note) {
    return Boolean(note && (note.holdDuration > 0 || note.isHold || note.type === 'hold'));
}

/** Touch 或 Touch Hold（含僅帶 touchPos 的暫時物件） */
export function isTouchNote(note) {
    return Boolean(note && (note.type === 'touch' || note.touchPos));
}

export function isTouchHold(note) {
    return Boolean(note && note.type === 'touch' && note.holdDuration > 0);
}

/** 是否帶有可調整的長度欄位（編輯器的長度拖曳柄） */
export function hasHoldDuration(note) {
    return Boolean(note && (note.type === 'hold'
        || (note.type === 'touch' && note.holdDuration !== undefined && note.holdDuration !== null)));
}

/**
 * @returns {'tap'|'hold'|'touch'|'touchhold'|'slide'|null}
 */
export function getNoteKind(note) {
    if (!note) return null;
    if (note.type === 'slide') return 'slide';
    if (note.type === 'touch') return isHoldNote(note) ? 'touchhold' : 'touch';
    return isHoldNote(note) ? 'hold' : 'tap';
}
