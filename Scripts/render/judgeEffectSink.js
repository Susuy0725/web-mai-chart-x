/**
 * @file judgeEffectSink.js
 * @description 將判定引擎回報的事件轉為渲染器特效。判定引擎與渲染器互不認識，僅由此處銜接。
 */

import { touchRefPos } from '../core/chartGeometry.js';

/**
 * @param {import('./simaiRenderer.js').SimaiRenderer|(() => (import('./simaiRenderer.js').SimaiRenderer|null))} rendererOrGetter
 *   渲染器，或於每次事件發生時取得目前渲染器的函式（供宿主切換渲染器時使用）
 * @returns {Required<import('../engine/judgeEngine.js').JudgeEffects>}
 */
export function createJudgeEffectSink(rendererOrGetter) {
    const resolve = typeof rendererOrGetter === 'function' ? rendererOrGetter : () => rendererOrGetter;
    return {
        judge(note, judgeResult, time) {
            resolve()?.spawnJudgeEffect(note, judgeResult, time);
        },
        hit(note, judgeResult) {
            const renderer = resolve();
            if (!renderer) return;
            const zone = touchRefPos[note.touchPos];
            const { x, y } = zone?.[note.touchPos === 'C' ? 0 : note.pos - 1] ?? { x: 0, y: 0 };
            if (note.holdDuration > 0 || note.isHold) {
                renderer.queueHitEffect(null, 0, judgeResult, x, y);
            } else {
                renderer.queueTouchEffect(0, judgeResult, x, y);
            }
        },
        clear({ hitOnly = false } = {}) {
            const renderer = resolve();
            if (!renderer) return;
            if (!hitOnly) renderer.clearJudgeEffects();
            renderer.clearHitEffects();
        },
    };
}
