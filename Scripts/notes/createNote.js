/**
 * @file createNote.js
 * @description 音符物件工廠：確保解析器產出的音符具備固定的布林欄位。
 * 僅含純函式（解析 Web Worker 會引用），不可相依 DOM。
 */

import { getFlags } from './flags.js';

const BOOLEAN_FIELDS = Object.freeze(['isHold', ...getFlags().map((flag) => flag.field).filter(Boolean)]);

/**
 * 補齊預設欄位後回傳同一個物件。
 * holdDuration、slideEnd 等欄位刻意不補，既有程式以「欄位不存在」判斷音符型態。
 * @param {Object} note 新建立的音符物件
 * @returns {Object}
 */
export function createNote(note) {
    if (note.type !== 'slide' && note.touchPos === undefined) note.touchPos = null;
    for (const field of BOOLEAN_FIELDS) {
        if (note[field] === undefined) note[field] = false;
    }
    return note;
}
