/**
 * @file noteMotion.js
 * @description 音符移動公式：時間軸、判定引擎與渲染器共用的單一來源，
 * 確保「何時可見」與「畫在哪裡」永遠一致。零相依、零副作用。
 */

/**
 * 將使用者設定的流速換算為移動係數
 * @param {number} x
 * @returns {number}
 */
export function calcPiecewiseSpeed(x) {
    if (x >= 1) return x * 0.8833 + 0.8167;
    if (x <= -1) return x * 0.8833 - 0.8167;
    return x * 1.7;
}

/**
 * 音符接近曲線：輸入「距離判定的秒數 × 移動係數」，輸出尚未走完的路程比例。
 * 音符進度為 `1 - timeFunction(x)`，1 表示抵達判定線。
 * @param {number} x
 * @returns {number}
 */
export function timeFunction(x) {
    return 0.02160482279616 * x * x * x - 0.07553691072 * x * x + 0.43509924 * x + 0.000250029;
}
