/**
 * @file sfxRules.js
 * @description 判斷音符是否有結尾音效。
 */

/** 滑星鏈最後一段的 Break 滑星 */
export function hasSlideEndSfx(note) {
    return Boolean(note.type === 'slide' && note.lastSlide && note.isBreak);
}

/** Hold 與 Touch Hold 的結尾音，可由設定關閉 */
export function hasHoldEndSfx(note, playHoldEnd) {
    return note.holdDuration !== undefined && note.type !== 'tap' && playHoldEnd !== false;
}

/** 是否需要在結束時間排入音效 */
export function hasEndSfx(note, playHoldEnd) {
    return Boolean(hasSlideEndSfx(note) || note.isHanabi || hasHoldEndSfx(note, playHoldEnd));
}
