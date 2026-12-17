/**
 * @file kinds.js
 * @description 音符種類判斷。note.type 僅有 tap、hold、touch、slide，
 * Touch Hold 的 type 仍是 'touch'，需以這裡的函式區分。
 * 僅含純函式（解析 Web Worker 可引用），不可相依 DOM。
 */

import { getFlags } from './flags.js';

const scoreFlags = getFlags().filter((flag) => flag.scoreCategory);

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

/**
 * 計分類別，對應 NOTE_SCORE_TYPE 的鍵名。帶有覆蓋類別的旗標優先。
 * @returns {'TAP'|'HOLD'|'SLIDE'|'TOUCH'|'BREAK'}
 */
export function getScoreCategory(note) {
    for (const flag of scoreFlags) {
        if (note[flag.field]) return flag.scoreCategory;
    }
    if (note.type === 'slide') return 'SLIDE';
    // 只要帶有 holdDuration 欄位（即使為 0）就以 Hold 計分
    if (note.type === 'hold' || note.isHold || note.holdDuration !== undefined) return 'HOLD';
    return note.type === 'touch' ? 'TOUCH' : 'TAP';
}
