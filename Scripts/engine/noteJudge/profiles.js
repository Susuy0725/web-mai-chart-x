/**
 * @file profiles.js
 * @description 音符的判定設定：判定窗口與輸入方式。
 * 新增以按鍵或感應區輸入的音符時，在 getJudgeProfile() 對應到一組設定。
 * 滑星以路徑判定，不在此列。
 */

import { JUDGE_WINDOWS } from './windows.js';

const touchSensorOf = (note) => note._touchSensor || (note._touchSensor = (note.touchPos === 'C') ? 'C' : (note.touchPos + note.pos));
const keySensorOf = (note) => note._kSensor || (note._kSensor = 'K' + note.pos);
const areaSensorOf = (note) => note._aSensor || (note._aSensor = 'A' + note.pos);

/** 外圈按鍵：實體按鍵 K 與外圈感應區 A 皆可觸發 */
const BUTTON_PROFILE = Object.freeze({
    input: 'button',
    earlyWindow: JUDGE_WINDOWS.TAP.GOOD,
    lateWindow: JUDGE_WINDOWS.TAP.GOOD,
    holdHeadIgnoreSec: JUDGE_WINDOWS.HOLD.HEAD_IGNORE_SEC,
    isPressed: (note, sensors) => sensors.has(keySensorOf(note)) || sensors.has(areaSensorOf(note)),
    autoSensor: (note, useButton) => (useButton ? keySensorOf(note) : areaSensorOf(note)),
    laneKey: (note) => 'OUTER_' + note.pos,
    inputSlot: (note) => 'BTN_A_' + note.pos,
});

/** 觸控感應區 */
const SENSOR_PROFILE = Object.freeze({
    input: 'sensor',
    earlyWindow: JUDGE_WINDOWS.TOUCH.FAST_WINDOW,
    lateWindow: JUDGE_WINDOWS.TOUCH.GOOD_LATE,
    holdHeadIgnoreSec: JUDGE_WINDOWS.HOLD.TOUCH_HEAD_IGNORE_SEC,
    isPressed: (note, sensors) => sensors.has(touchSensorOf(note)),
    autoSensor: (note) => touchSensorOf(note),
    laneKey: (note) => (note.touchPos === 'C' ? 'TOUCH_C' : ('TOUCH_' + note.touchPos + '_' + note.pos)),
    inputSlot: (note) => {
        if (note.touchPos === 'C') return 'C';
        if (note.touchPos === 'A') return 'BTN_A_' + note.pos;
        return note.touchPos + note.pos;
    },
});

export function getJudgeProfile(note) {
    return note.type === 'touch' ? SENSOR_PROFILE : BUTTON_PROFILE;
}

export function getNoteTouchSensor(note) {
    return touchSensorOf(note);
}

export function getFrontmostLaneKey(note) {
    return note._laneKey || (note._laneKey = getJudgeProfile(note).laneKey(note));
}

export function getFrameInputSlot(note) {
    return note._slotKey || (note._slotKey = getJudgeProfile(note).inputSlot(note));
}
