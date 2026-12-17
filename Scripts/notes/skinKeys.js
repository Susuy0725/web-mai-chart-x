/**
 * @file skinKeys.js
 * @description 音符狀態對應的貼圖鍵名。三套渲染器共用，鍵名同時是擴充程式覆寫外觀的介面，不可更改。
 * 變體優先序：地雷 > Break > Each（黃色）> 一般。多數貼圖沒有地雷 Each 版本。
 * 僅含純函式；位於熱迴圈，避免在此配置物件。
 */

/** 依優先序挑選變體鍵名 */
function pick(isMine, isBreak, isDouble, mineBreak, mine, brk, each, normal) {
    if (isMine) return isBreak ? mineBreak : mine;
    if (isBreak) return brk;
    return isDouble ? each : normal;
}

export function tapSkinKey(isMine, isBreak, isDouble) {
    return pick(isMine, isBreak, isDouble, 'tap_break_mine', 'tap_mine', 'tap_break', 'tap_each', 'tap');
}

export function starSkinKey(isMine, isBreak, isDouble, isMultiple, isPink) {
    if (isMultiple) {
        return pick(isMine, isBreak, isDouble, 'star_break_double_mine', 'star_mine_double', 'star_break_double', 'star_each_double', isPink ? 'star_pink_double' : 'star_double');
    }
    return pick(isMine, isBreak, isDouble, 'star_break_mine', 'star_mine', 'star_break', 'star_each', isPink ? 'star_pink' : 'star');
}

export function holdSkinKey(isMine, isBreak, isDouble, isOn = false) {
    return isOn
        ? pick(isMine, isBreak, isDouble, 'hold_break_mine_on', 'hold_mine_on', 'hold_break_on', 'hold_each_on', 'hold_on')
        : pick(isMine, isBreak, isDouble, 'hold_break_mine', 'hold_mine', 'hold_break', 'hold_each', 'hold');
}

export function holdEndSkinKey(isMine, isBreak, isDouble) {
    return pick(isMine, isBreak, isDouble, 'Hold_Mine_End', 'Hold_Mine_End', 'Hold_Break_End', 'Hold_Each_End', 'Hold_End');
}

export function slideSkinKey(isMine, isBreak, isDouble) {
    return pick(isMine, isBreak, isDouble, 'slide_break_mine', 'slide_mine', 'slide_break', 'slide_each', 'slide');
}

/** WiFi 滑星的貼圖前綴，後面接箭頭序號 */
export function wifiSkinPrefix(isMine, isBreak, isDouble) {
    return pick(isMine, isBreak, isDouble, 'wifi_mine_', 'wifi_mine_', 'wifi_break_', 'wifi_each_', 'wifi_');
}

export function touchSkinKey(isMine, isBreak, isDouble) {
    return pick(isMine, isBreak, isDouble, 'touch_break_mine', 'touch_mine', 'touch_break', 'touch_each', 'touch');
}

export function touchPointSkinKey(isMine, isBreak, isDouble) {
    return pick(isMine, isBreak, isDouble, 'touch_break_point_mine', 'touch_point_mine', 'touch_break_point', 'touch_point_each', 'touch_point');
}

/** Touch 外框：同一區域疊放兩顆與三顆時使用 */
export function touchBorderSkinKey(layer, isMine, isBreak, isDouble) {
    if (layer === 2) {
        return pick(isMine, isBreak, isDouble, 'touch_break_mine_border_2', 'touch_border_2_mine', 'touch_break_border_2', 'touch_border_2_each', 'touch_border_2');
    }
    return pick(isMine, isBreak, isDouble, 'touch_break_mine_border_3', 'touch_border_3_mine', 'touch_break_border_3', 'touch_border_3_each', 'touch_border_3');
}

const TOUCHHOLD_PIECES = Object.freeze(['touchhold_0', 'touchhold_1', 'touchhold_2', 'touchhold_3']);
const TOUCHHOLD_PIECES_BREAK = Object.freeze(['touchhold_break_0', 'touchhold_break_1', 'touchhold_break_2', 'touchhold_break_3']);
const TOUCHHOLD_PIECES_MINE = Object.freeze(['touchhold_0_mine', 'touchhold_1_mine', 'touchhold_2_mine', 'touchhold_3_mine']);

/** Touch Hold 的四片貼圖鍵名 */
export function touchHoldPieceSkinKeys(isMine, isBreak) {
    if (isMine) return TOUCHHOLD_PIECES_MINE;
    return isBreak ? TOUCHHOLD_PIECES_BREAK : TOUCHHOLD_PIECES;
}

export function touchHoldBorderSkinKey(isMine, isBreak) {
    if (isMine) return 'touchhold_border_mine';
    return isBreak ? 'touchhold_break_border' : 'touchhold_border';
}
