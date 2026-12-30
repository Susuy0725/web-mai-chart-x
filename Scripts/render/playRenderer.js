import { SimaiRenderer as BaseSimaiRenderer } from './simaiRenderer.js';
import {
    scaleBase,
    innerCirleBase,
} from '../core/chartGeometry.js';
import {
    OUTER_KEY_MIN_R,
} from '../core/sensorGeometry.js';
import {
    getTouchPaths,
} from './renderPrimitives.js';

const HEATMAP_DEFAULT_BINS = 31;
const HEATMAP_HALF_MS = 155;
const HEATMAP_ROWS = 12;

const GRADE_DISPLAY_DEFS = [
    { key: 'cp', color: '#fde047' },
    { key: 'perfect', color: '#fb923c' },
    { key: 'great', color: '#f472b6' },
    { key: 'good', color: '#4ade80' },
    { key: 'miss', color: '#888' },
];

const HEATMAP_COLOR_LUT = (() => {
    const stops = [
        [0.00, 29, 78, 216, 0.52],   // 深藍
        [0.25, 6, 182, 212, 0.72],   // 青色
        [0.50, 34, 197, 94, 0.84],   // 翠綠
        [0.70, 250, 204, 21, 0.92],  // 金黃
        [0.85, 249, 115, 22, 0.96],  // 橘紅
        [0.95, 239, 68, 68, 0.98],   // 熾紅
        [1.00, 255, 243, 196, 1.00], // 高亮核心
    ];
    const lut = new Array(256);
    for (let i = 0; i < 256; i++) {
        const t = i / 255;
        let s0 = stops[0];
        let s1 = stops[stops.length - 1];
        for (let k = 0; k < stops.length - 1; k++) {
            if (t >= stops[k][0] && t <= stops[k + 1][0]) {
                s0 = stops[k];
                s1 = stops[k + 1];
                break;
            }
        }
        const span = (s1[0] - s0[0]) || 1;
        const u = Math.max(0, Math.min(1, (t - s0[0]) / span));
        const r = Math.round(s0[1] + (s1[1] - s0[1]) * u);
        const g = Math.round(s0[2] + (s1[2] - s0[2]) * u);
        const b = Math.round(s0[3] + (s1[3] - s0[3]) * u);
        const a = (s0[4] + (s1[4] - s0[4]) * u).toFixed(2);
        lut[i] = `rgba(${r},${g},${b},${a})`;
    }
    return lut;
})();

function getHeatmapColor(norm) {
    const idx = Math.max(0, Math.min(255, Math.round(norm * 255)));
    return HEATMAP_COLOR_LUT[idx];
}

/**
 * 遊玩模式專用 SimaiRenderer
 * 繼承主線 BaseSimaiRenderer 以自動同步所有渲染器與特效更新，
 * 僅透過鉤子與方法覆寫保留 _play 的判定狀態、感應區高亮、101%- 計分與開場動畫。
 */
export class SimaiRenderer extends BaseSimaiRenderer {
    constructor(canvas, settings = {}, options = {}) {
        super(canvas, settings, options);
        this._useEditorAuxiliaryHud = Boolean(options?.useEditorAuxiliaryHud);
    }

    invalidateCaches() {
        super.invalidateCaches();
        this._judgeHeatmapCanvas = null;
        this._judgeHeatmapCtx = null;
        this._judgeHeatmapParams = null;
    }

    destroy() {
        this._judgeHeatmapCanvas = null;
        this._judgeHeatmapCtx = null;
        this._judgeHeatmapParams = null;
        this._heatmapGridBuf = null;
        super.destroy();
    }

    // --- 1. 開關策略（未明確設為 false 時預設啟用） ---

    shouldDrawHitEffects() {
        return this.resolveHitEffectMode() !== 'off';
    }

    shouldDrawHanabiEffects() {
        return this.settings?.drawHanabiEffect !== false;
    }

    // --- 2. 真實遊玩判定與 Slide JUST / Break 分級 ---

    canSpawnJudgeEffect(note, judgeResult) {
        const active = this.isPlaying || this.preserveJudgeEffectsWhenPaused;
        return !!(active && this.settings && this.settings.showJudge !== false && note && judgeResult);
    }

    shouldDrawJudgeEffects() {
        const active = this.isPlaying || this.preserveJudgeEffectsWhenPaused;
        return !!(active && this.settings && this.settings.showJudge !== false && this.judgeEffects && this.judgeEffects.length > 0);
    }

    resolveJudgeEffectInfo(note, judgeResult) {
        const isBreak = !!note.isBreak;
        const grade = judgeResult.grade;
        let breakScoreValue = judgeResult.breakScoreValue;

        if (isBreak && (breakScoreValue === undefined || breakScoreValue === null)) {
            if (grade === 'CRITICAL_PERFECT') {
                breakScoreValue = 2600;
            } else if (grade === 'PERFECT') {
                breakScoreValue = (judgeResult.breakMultiplier === 0.5) ? 2500 : 2550;
            } else if (grade === 'GREAT') {
                breakScoreValue = (judgeResult.scoreMultiplier <= 0.5) ? 1250 : ((judgeResult.scoreMultiplier <= 0.6) ? 1500 : 2000);
            } else if (grade === 'GOOD') {
                breakScoreValue = 1000;
            } else {
                breakScoreValue = 0;
            }
        }

        const text = isBreak ? `${breakScoreValue}` : (grade === 'CRITICAL_PERFECT' ? 'PERFECT' : grade);
        const info = this._tempJudgeInfo;
        info.isBreak = isBreak;
        info.grade = grade;
        info.breakScoreValue = breakScoreValue;
        info.text = text;
        return info;
    }

    resolveSlideJustImageKeyByGrade(eff, state, showCP) {
        if (eff.grade === 'MISS') {
            return `miss_${state}`;
        }
        if (eff.grade === 'CRITICAL_PERFECT') {
            return showCP ? `just_${state}` : `just_${state}_p`;
        }
        if (eff.grade === 'PERFECT') {
            // 參照 SlideJudge.cs L215-248：FastPerfect / LatePerfect 不顯示 Critical，一律使用 Perfect
            return `just_${state}_p`;
        }
        if (eff.grade === 'GREAT') {
            return (eff.subGrade === 'FAST') ? `just_${state}_fast_gr` : `just_${state}_late_gr`;
        }
        if (eff.grade === 'GOOD') {
            return (eff.subGrade === 'FAST') ? `just_${state}_fast_gd` : `just_${state}_late_gd`;
        }
        return null;
    }

    drawSlideJustBreakOverlay(ctx, eff, img, drawX, drawY, judgeWidth, judgeHeight, elapsed) {
        // 參照 SlideJudge.cs L250-286：Break Slide 於 Critical 判定時疊加 SpriteRenderAdd 脈動閃光
        if (!eff.isBreak || eff.grade !== 'CRITICAL_PERFECT' || !img) return;
        const frameCount = Math.floor(elapsed * 60);
        const pulse = 0.5 + Math.sin(frameCount * Math.PI * 0.5) * 0.5;
        const addAlpha = 0.25 * pulse;
        if (addAlpha <= 0.005) return;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha *= addAlpha;
        ctx.drawImage(img, drawX, drawY, judgeWidth, judgeHeight);
        ctx.restore();
    }

    resolveJudgeTextImageKey(eff) {
        const res = this._tempJudgeImageInfo;
        res.isBreakFlashing = false;

        if (eff.isBreak) {
            if (eff.grade === 'CRITICAL_PERFECT') {
                const showCP = (this.settings.showBreakCriticalPerfect !== false) && (this.settings.showCriticalPerfect !== false);
                res.imgKey = showCP ? 'judge_text_cPerfect_break' : 'judge_text_perfect_break';
                res.isBreakFlashing = true;
            } else if (eff.grade === 'PERFECT') {
                res.imgKey = 'judge_text_perfect_break';
            } else if (eff.grade === 'GREAT') {
                res.imgKey = 'judge_text_great';
            } else if (eff.grade === 'GOOD') {
                res.imgKey = 'judge_text_good';
            } else {
                res.imgKey = 'judge_text_miss';
            }
        } else {
            if (eff.grade === 'CRITICAL_PERFECT') {
                res.imgKey = (this.settings.showCriticalPerfect !== false) ? 'judge_text_normal' : 'judge_text_perfect';
            } else if (eff.grade === 'PERFECT') {
                res.imgKey = 'judge_text_perfect';
            } else if (eff.grade === 'GREAT') {
                res.imgKey = 'judge_text_great';
            } else if (eff.grade === 'GOOD') {
                res.imgKey = 'judge_text_good';
            } else {
                res.imgKey = 'judge_text_miss';
            }
        }
        return res;
    }

    // --- 3. 音符遊玩判定狀態鉤子（triggered / isHolding / holdFinish / slideProgress） ---

    handleHoldCompletedOrTriggered(s, noteT, posInfo, drawHitEffect) {
        if (!s.holdFinish) return false;
        if (drawHitEffect && s.judgeResult && s.judgeResult.grade !== 'MISS') {
            this.queueHitEffect(s.pos, s.holdDuration + noteT, s.judgeResult, posInfo.x, posInfo.y);
        }
        return true;
    }

    resolveHoldVisualState(s, noteT) {
        const state = this._tempHoldState;
        const isHoldingClean = !!s.isHolding && !s.isMine;
        if (noteT > -0.1) {
            state.img = this.getHoldImage(s.isMine, s.isBreak, s.isDouble, false);
            state.isOn = false;
            state.holdJudge = null;
        } else if (isHoldingClean) {
            state.img = this.getHoldImage(s.isMine, s.isBreak, s.isDouble, true);
            state.isOn = true;
            state.holdJudge = s._headJudge || s.judgeResult || null;
        } else {
            state.img = this.images[s.isMine ? (s.isBreak ? "hold_break_mine" : "hold_mine") : "hold_off"];
            state.isOn = false;
            state.holdJudge = null;
        }
        return state;
    }

    handleTapOrStarCompletedOrTriggered(s, noteT, posInfo, drawHitEffect) {
        if (!s.triggered) return false;
        if (drawHitEffect && (!s.judgeResult || s.judgeResult.grade !== 'MISS')) {
            this.queueHitEffect(s.pos, s.triggeredTime - this.globalTime, s.judgeResult, posInfo.x, posInfo.y);
        }
        return true;
    }

    isNoteHiddenForEachGuide(s) {
        return s.type === 'hold' ? !!s.holdFinish : !!s.triggered;
    }

    getTouchHanabiTiming(s) {
        if (!s.isHanabi) return null;
        if (s.holdDuration) {
            if (!s.holdFinish || !s.judgeResult || s.judgeResult.grade === 'MISS') return null;
        } else {
            if (!s.triggered || (s.judgeResult && s.judgeResult.grade === 'MISS')) return null;
        }
        const noteT = (s.triggered && s.triggeredTime !== undefined)
            ? (s.triggeredTime - this.globalTime)
            : (s.time - this.globalTime);
        const out = this._tempTouchHanabi;
        out.effT = s.holdDuration ? (s.holdDuration + noteT) : noteT;
        out.clearIfNotHanabi = false;
        return out;
    }

    handleTouchHoldCompletedOrTriggered(s, noteT, posInfo) {
        if (!s.holdFinish) return false;
        if (this.shouldDrawHitEffects() && s.judgeResult && s.judgeResult.grade !== 'MISS') {
            this.queueHitEffect(null, s.holdDuration + noteT, s.judgeResult, posInfo.x, posInfo.y);
        }
        return true;
    }

    resolveTouchHoldVisualState(s, noteT) {
        const isActiveVisual = s.isMine ? true : (noteT > -0.1 || !!s.isHolding);
        const state = this._tempTouchHoldState;
        state.borderKey = s.isMine
            ? "touchhold_border_mine"
            : (isActiveVisual ? (s.isBreak ? "touchhold_break_border" : "touchhold_border") : "touchhold_off");
        state.isOn = !s.isMine && isActiveVisual && noteT <= -0.1;
        state.holdJudge = s._headJudge || s.judgeResult || null;
        return state;
    }

    shouldQueueTouchHoldHeadHitEffect() {
        return false;
    }

    handleTouchTapCompletedOrTriggered(s, noteT, posInfo) {
        if (!s.triggered) return false;
        if (this.shouldDrawHitEffects() && (!s.judgeResult || s.judgeResult.grade !== 'MISS')) {
            this.queueTouchEffect(s.triggeredTime - this.globalTime, s.judgeResult, posInfo.x, posInfo.y);
        }
        return true;
    }

    drawTouchExtraOverlay(s, noteT, size) {
        if (noteT < 0 && this.images?.touch_just) {
            this.drawImgAtcenter(this.images.touch_just, size * 1.8);
        }
    }

    shouldSkipSlideTrack(s, noteT, displaySlideProgress) {
        const tail = s.chainTail || s;
        if (tail.slideFinish || s.chainFinished) return true;
        if (s.isMine && this.settings?.majdataMineSlide) {
            if (s._mineBarsHidden || s.slideFinish || displaySlideProgress >= 1) return true;
        }
        return false;
    }

    getSlideTrackProgress(s, noteT, displaySlideProgress) {
        const tail = s.chainTail || s;
        const isNoteReached = -noteT >= 0;
        if (!isNoteReached) return 0;
        if (tail.slideFinish || s.chainFinished) return 1;
        if (s.isMine) {
            if (!this.settings?.majdataMineSlide) return 0;
            return Math.min(1, Math.max(0, s.slideProgress || 0, displaySlideProgress || 0));
        }
        return Math.min(1, Math.max(0, s.slideProgress || 0));
    }

    prepareSlideJudgeEffects() {
        // 遊玩模式由判定系統於結算時呼叫 spawnJudgeEffect，不在渲染前預先排程
    }

    shouldSkipSlideStar(s) {
        const tail = s.chainTail || s;
        if (this.isSlideWaitingForJudgeDisplay(tail)) {
            // 參照 MajdataViewX SlideUpdateJob：實際判定後仍在 lastStayTime 停留期間時，
            // 依目前時間保留對應區段的引導星（含抵達終點後停留至判定顯示當下）
            const startT = s.time + (s.slideDelay ?? 0);
            const endT = startT + (s.slideDuration ?? 0);
            const isFirst = Boolean(s.firstSlide || !s.prevSlide);
            const isTail = s === tail;
            const inWindow = (this.globalTime >= startT || isFirst) && (this.globalTime < endT || isTail);
            return !inWindow;
        }
        return !!(s.hideStar || tail.slideFinish || s.chainFinished);
    }

    // --- 4. 即時感應區高亮與觸控範圍偵測 ---

    hasActiveSensorOverlay(activeSensors) {
        return (this.settings.sensorHighlight !== false) && !!(activeSensors && activeSensors.size > 0);
    }

    drawActiveSensorOverlay(activeSensors) {
        if (!activeSensors || activeSensors.size === 0) return;
        const { ctx } = this;
        const wPx = this.canvas.width;
        const hPx = this.canvas.height;
        const p = Math.min(wPx, hPx) / scaleBase * this.scale;
        ctx.setTransform(p, 0, 0, p, wPx * 0.5, hPx * 0.5);

        // 1. 內圈感應區高亮
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, innerCirleBase, 0, Math.PI * 2);
        ctx.clip();

        ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
        //ctx.strokeStyle = '#ffffff60';
        //ctx.lineWidth = 0.6;

        const paths = getTouchPaths();
        for (let j = 0; j < paths.length; j++) {
            const shape = paths[j];
            const normId = (shape.id === 'C1' || shape.id === 'C2') ? 'C' : shape.id;
            if (activeSensors.has(normId)) {
                ctx.fill(shape.path);
                //ctx.stroke(shape.path);
            }
        }
        ctx.restore();

        // 2. 外鍵延伸區域高亮 (1~8)：僅在實體按鍵 K1~K8 觸發時亮起，不與內框 A1~A8 連動
        const outerR1 = OUTER_KEY_MIN_R;
        const outerR2 = innerCirleBase * 1.28;
        for (let i = 1; i <= 8; i++) {
            if (activeSensors.has('K' + i)) {
                const startAng = -Math.PI / 2 + (i - 1) * (Math.PI / 4);
                const endAng = -Math.PI / 2 + i * (Math.PI / 4);
                ctx.save();
                ctx.beginPath();
                ctx.arc(0, 0, outerR2, startAng, endAng);
                ctx.arc(0, 0, outerR1, endAng, startAng, true);
                ctx.closePath();
                ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
                ctx.fill();
                ctx.restore();
            }
        }
    }

    /**
     * 遊玩模式外圈按鍵區域映射為 K1~K8（供手動點擊外鍵判定）；
     * Slide 路徑感應區蒐集則透過基底 getTouchSensorIdAtPoint 一律維持 A1~A8。
     */
    getOuterSensorPrefix() {
        return 'K';
    }

    shouldHideSlideArrowsBySensor() {
        return false;
    }

    // --- 5. 遊玩專屬外圍計數 / 101%- 減分制 & 開場資訊卡動畫 ---

    drawAuxiliaryText(dt, globalTime, noteQuantity, playScoreRes, playCombo, playScore) {
        if (this._useEditorAuxiliaryHud) {
            return super.drawAuxiliaryText(dt, globalTime, noteQuantity, playScoreRes, playCombo, playScore);
        }
        const { width: w, height: h } = this.getCanvasWH();
        if (h >= w) return;
        const { ctx } = this;

        const absTime = Math.abs(globalTime % 60).toFixed(2).padStart(5, '0');
        const minTime = globalTime < 0 ? '-' + Math.abs(Math.ceil(globalTime / 60)) : Math.floor(globalTime / 60);

        ctx.save();
        ctx.fillStyle = "white";
        ctx.textAlign = "right";
        ctx.textBaseline = "bottom";
        ctx.font = "9px mono";
        ctx.letterSpacing = "-1px";
        ctx.fillText(`${minTime}:${absTime}`, scaleBase / -2 - 5, -1);

        ctx.letterSpacing = "0px";
        ctx.font = '4px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
        ctx.fillText('Powered by', scaleBase / -2 - 3, h * 0.5 - 5);
        ctx.font = '2.5px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
        ctx.fillText('susuy0725/web-mai-chart-x', scaleBase / -2 - 3, h * 0.5 - 2);

        const gq = this.judgeGradeQuantity;
        const makeFallbackCounts = (val) => ({ cp: val || 0, perfect: 0, great: 0, good: 0, miss: 0 });
        const tapCounts = gq?.tap || makeFallbackCounts(noteQuantity.tap);
        const holdCounts = gq?.hold || makeFallbackCounts(noteQuantity.hold);
        const slideCounts = gq?.slide || makeFallbackCounts(noteQuantity.slide);
        const touchCounts = gq?.touch || makeFallbackCounts(noteQuantity.touch);
        const breakCounts = gq?.break || makeFallbackCounts(noteQuantity.break);
        const allCounts = {
            cp: tapCounts.cp + holdCounts.cp + slideCounts.cp + touchCounts.cp + breakCounts.cp,
            perfect: tapCounts.perfect + holdCounts.perfect + slideCounts.perfect + touchCounts.perfect + breakCounts.perfect,
            great: tapCounts.great + holdCounts.great + slideCounts.great + touchCounts.great + breakCounts.great,
            good: tapCounts.good + holdCounts.good + slideCounts.good + touchCounts.good + breakCounts.good,
            miss: tapCounts.miss + holdCounts.miss + slideCounts.miss + touchCounts.miss + breakCounts.miss,
        };

        const rightX = scaleBase * 0.5 + 3;
        const maxRightWidth = Math.max(8, w * 0.5 - rightX - 1.5);
        const auxRows = [
            { label: 'ALL:', counts: allCounts },
            { label: 'BRK:', counts: breakCounts },
            { label: 'TOH:', counts: touchCounts },
            { label: 'SLD:', counts: slideCounts },
            { label: 'HOD:', counts: holdCounts },
            { label: 'TAP:', counts: tapCounts },
        ];

        ctx.textAlign = "left";
        const sp = 6;
        const totalLines = auxRows.length * 2;
        const lil = (totalLines * sp - Math.floor(totalLines / 2)) * 0.5 + sp;
        for (let r = 0; r < auxRows.length; r++) {
            const labelIdx = r * 2 + 1;
            const valueIdx = r * 2;
            ctx.fillStyle = "white";
            ctx.font = "bold 5px mono";
            ctx.fillText(auxRows[r].label, rightX, lil - labelIdx * sp);
            this.drawJudgeGradeRatioLine(ctx, auxRows[r].counts, rightX, lil - valueIdx * sp - 1, maxRightWidth);
        }

        ctx.fillStyle = "white";
        ctx.textBaseline = "top";
        ctx.textAlign = "right";
        ctx.font = "bold 5px mono";
        const isMinus = (this.settings.middleDisplay === 3);
        ctx.fillText(isMinus ? 'DELUXE Rate (101%-):' : 'DELUXE Rate:', scaleBase / -2 - 3, 1);
        ctx.font = "7px mono";
        const displayScore = isMinus ? (this.playScoreMinus ?? 101) : (playScore ?? 0);
        ctx.fillText(displayScore.toFixed(4) + "%", scaleBase / -2 - 3, 8);

        //this.drawJudgeOffsetHeatmap(ctx, w, h);

        ctx.restore();
    }

    drawJudgeGradeRatioLine(ctx, counts, x, y, maxWidth) {
        const baseFontSize = 4;
        ctx.font = `${baseFontSize}px mono`;
        ctx.textAlign = "left";
        const slashW = ctx.measureText('/').width;
        let totalW = slashW * (GRADE_DISPLAY_DEFS.length - 1);
        for (let i = 0; i < GRADE_DISPLAY_DEFS.length; i++) {
            const text = String(counts?.[GRADE_DISPLAY_DEFS[i].key] ?? 0);
            totalW += ctx.measureText(text).width;
        }
        if (maxWidth > 0 && totalW > maxWidth) {
            const scaledSize = Math.max(2.0, baseFontSize * (maxWidth / totalW));
            ctx.font = `${scaledSize.toFixed(2)}px mono`;
        }
        let curX = x;
        for (let i = 0; i < GRADE_DISPLAY_DEFS.length; i++) {
            if (i > 0) {
                ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
                ctx.fillText('/', curX, y);
                curX += ctx.measureText('/').width;
            }
            const def = GRADE_DISPLAY_DEFS[i];
            const text = String(counts?.[def.key] ?? 0);
            ctx.fillStyle = def.color;
            ctx.fillText(text, curX, y);
            curX += ctx.measureText(text).width;
        }
    }

    drawJudgeOffsetHeatmapTo(hctx, stats, panelW, panelH) {
        const padX = 1.5;
        const padY = 1.1;
        const innerW = panelW - padX * 2;
        const gridX = padX;

        // 1. 圓角暗色底板
        const radius = 1.4;
        hctx.beginPath();
        if (typeof hctx.roundRect === 'function') {
            hctx.roundRect(0, 0, panelW, panelH, radius);
        } else {
            hctx.rect(0, 0, panelW, panelH);
        }
        hctx.fillStyle = 'rgba(10, 14, 22, 0.72)';
        hctx.fill();
        hctx.lineWidth = 0.25;
        hctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        hctx.stroke();

        const bins = stats?.bins;
        const cols = bins?.length || HEATMAP_DEFAULT_BINS;
        const hitCount = stats?.hitCount || 0;
        const fastCount = stats?.fastCount || 0;
        const lateCount = stats?.lateCount || 0;
        const missCount = stats?.missCount || 0;
        const sumMs = stats?.sumMs || 0;
        const sumSqMs = stats?.sumSqMs || 0;

        const meanMs = hitCount > 0 ? (sumMs / hitCount) : 0;
        const varianceMs = hitCount > 0 ? Math.max(0, (sumSqMs / hitCount) - meanMs * meanMs) : 0;
        const stdDevMs = Math.sqrt(varianceMs);

        // 2. 標題與均值 / 標準差
        hctx.letterSpacing = '0px';
        hctx.textBaseline = 'top';
        hctx.font = 'bold 2.1px mono';
        hctx.textAlign = 'left';
        hctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        hctx.fillText(panelW >= 27 ? 'OFFSET HEATMAP' : 'OFFSET', padX, padY);

        hctx.textAlign = 'right';
        hctx.font = '2.05px mono';
        if (hitCount > 0) {
            const meanSign = meanMs > 0.05 ? '+' : '';
            const meanStr = `${meanSign}${meanMs.toFixed(1)}ms`;
            const meanColor = meanMs < -2 ? '#38bdf8' : (meanMs > 2 ? '#fb923c' : 'rgba(255, 255, 255, 0.92)');
            if (panelW >= 26) {
                const sdStr = ` ±${stdDevMs.toFixed(1)}`;
                const sdWidth = hctx.measureText(sdStr).width;
                hctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
                hctx.fillText(sdStr, panelW - padX, padY);
                hctx.fillStyle = meanColor;
                hctx.fillText(meanStr, panelW - padX - sdWidth, padY);
            } else {
                hctx.fillStyle = meanColor;
                hctx.fillText(meanStr, panelW - padX, padY);
            }
        } else {
            hctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
            hctx.fillText('--ms', panelW - padX, padY);
        }

        // 3. 版面幾何分割
        const showSubStats = panelH >= 19.5;
        const footerH = showSubStats ? 4.8 : 2.5;
        const histH = Math.max(1.8, Math.min(2.8, panelH * 0.12));
        const gridY = 3.85;
        const histGap = 0.75;
        const gridH = Math.max(4.0, panelH - gridY - histGap - histH - footerH - padY * 0.6);
        const histY = gridY + gridH + histGap;
        const axisY = histY + histH + 0.45;
        const subStatsY = axisY + 2.25;

        const cellW = innerW / cols;
        const cellH = gridH / HEATMAP_ROWS;
        const msToX = (ms) => gridX + ((ms + HEATMAP_HALF_MS) / (HEATMAP_HALF_MS * 2)) * innerW;

        // 4. 2D 時間 × 偏移熱圖主區
        hctx.fillStyle = 'rgba(4, 7, 13, 0.8)';
        hctx.fillRect(gridX, gridY, innerW, gridH);

        const eventsTime = stats?.eventsTime;
        const eventsBin = stats?.eventsBin;
        const evLen = eventsTime ? eventsTime.length : 0;

        if (evLen > 0 && eventsBin) {
            const neededSize = HEATMAP_ROWS * cols;
            if (!this._heatmapGridBuf || this._heatmapGridBuf.length !== neededSize) {
                this._heatmapGridBuf = new Int32Array(neededSize);
            } else {
                this._heatmapGridBuf.fill(0);
            }
            const gridBuf = this._heatmapGridBuf;

            let tMin = eventsTime[0];
            let tMax = eventsTime[0];
            for (let i = 1; i < evLen; i++) {
                const tVal = eventsTime[i];
                if (tVal < tMin) tMin = tVal;
                if (tVal > tMax) tMax = tVal;
            }
            const span = Math.max(12, tMax - tMin);

            for (let i = 0; i < evLen; i++) {
                const rawRow = Math.floor(((eventsTime[i] - tMin) / span) * HEATMAP_ROWS);
                const r = rawRow < 0 ? 0 : (rawRow >= HEATMAP_ROWS ? HEATMAP_ROWS - 1 : rawRow);
                const c = eventsBin[i];
                if (c >= 0 && c < cols) {
                    gridBuf[r * cols + c]++;
                }
            }

            let maxCell = 0;
            for (let i = 0; i < neededSize; i++) {
                if (gridBuf[i] > maxCell) maxCell = gridBuf[i];
            }

            if (maxCell > 0) {
                const denom = Math.max(2, maxCell);
                for (let r = 0; r < HEATMAP_ROWS; r++) {
                    const rowBase = r * cols;
                    const cy = gridY + r * cellH;
                    for (let c = 0; c < cols; c++) {
                        const cnt = gridBuf[rowBase + c];
                        if (cnt <= 0) continue;
                        const norm = Math.pow(Math.min(1, cnt / denom), 0.65);
                        hctx.fillStyle = getHeatmapColor(norm);
                        hctx.fillRect(gridX + c * cellW, cy, cellW + 0.04, cellH + 0.04);
                    }
                }
            }
        }

        // 判定窗口參考線 (±100ms Great, ±50ms Perfect, ±16.67ms 1f CP, 0ms Center)
        const drawGuideLine = (ms, color, width) => {
            const x = msToX(ms);
            hctx.fillStyle = color;
            hctx.fillRect(x - width * 0.5, gridY, width, gridH);
        };
        drawGuideLine(-100, 'rgba(236, 72, 153, 0.28)', 0.16);
        drawGuideLine(100, 'rgba(236, 72, 153, 0.28)', 0.16);
        drawGuideLine(-50, 'rgba(250, 204, 21, 0.30)', 0.16);
        drawGuideLine(50, 'rgba(250, 204, 21, 0.30)', 0.16);
        drawGuideLine(-16.67, 'rgba(56, 189, 248, 0.22)', 0.14);
        drawGuideLine(16.67, 'rgba(56, 189, 248, 0.22)', 0.14);
        drawGuideLine(0, 'rgba(255, 255, 255, 0.45)', 0.22);

        hctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        hctx.lineWidth = 0.2;
        hctx.strokeRect(gridX, gridY, innerW, gridH);

        // 5. 1D 累積偏移分佈直方 / 熱力條
        hctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
        hctx.fillRect(gridX, histY, innerW, histH);
        hctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
        hctx.fillRect(msToX(0) - 0.1, histY, 0.2, histH);

        if (bins && hitCount > 0) {
            let maxBin = 0;
            for (let c = 0; c < cols; c++) {
                if (bins[c] > maxBin) maxBin = bins[c];
            }
            if (maxBin > 0) {
                const histDenom = Math.max(2, maxBin);
                const barW = Math.max(0.2, cellW * 0.84);
                const barOffset = (cellW - barW) * 0.5;
                for (let c = 0; c < cols; c++) {
                    const v = bins[c];
                    if (v <= 0) continue;
                    const barH = Math.max(0.32, Math.pow(v / maxBin, 0.7) * histH);
                    const heatNorm = Math.pow(Math.min(1, v / histDenom), 0.65);
                    hctx.fillStyle = getHeatmapColor(heatNorm);
                    hctx.fillRect(gridX + c * cellW + barOffset, histY + histH - barH, barW, barH);
                }
            }

            // 均值倒三角指示標記
            const clampedMean = Math.max(-150, Math.min(150, meanMs));
            const mx = msToX(clampedMean);
            hctx.fillStyle = '#ffffff';
            hctx.beginPath();
            hctx.moveTo(mx, histY + 0.65);
            hctx.lineTo(mx - 0.55, histY - 0.25);
            hctx.lineTo(mx + 0.55, histY - 0.25);
            hctx.closePath();
            hctx.fill();
        }

        // 6. 刻度標籤與 FAST / LATE 統計
        hctx.font = '1.85px mono';
        hctx.textBaseline = 'top';
        hctx.textAlign = 'left';
        hctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
        hctx.fillText('-150', gridX, axisY);
        hctx.textAlign = 'center';
        hctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
        hctx.fillText('0', gridX + innerW * 0.5, axisY);
        hctx.textAlign = 'right';
        hctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
        hctx.fillText('+150', gridX + innerW, axisY);

        if (showSubStats) {
            hctx.textAlign = 'left';
            hctx.fillStyle = 'rgba(56, 189, 248, 0.88)';
            hctx.fillText(`F:${fastCount}`, gridX, subStatsY);

            hctx.textAlign = 'center';
            if (missCount > 0) {
                hctx.fillStyle = 'rgba(248, 113, 113, 0.88)';
                hctx.fillText(`M:${missCount}`, gridX + innerW * 0.5, subStatsY);
            } else {
                hctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
                hctx.fillText(`N:${hitCount}`, gridX + innerW * 0.5, subStatsY);
            }

            hctx.textAlign = 'right';
            hctx.fillStyle = 'rgba(251, 146, 60, 0.88)';
            hctx.fillText(`L:${lateCount}`, gridX + innerW, subStatsY);
        }
    }

    drawJudgeOffsetHeatmap(ctx, w, h) {
        if (this.settings?.showOffsetHeatmap === false) return;

        const rightX = scaleBase / -2 - 3;
        const leftBound = -w * 0.5 + 2.5;
        const availW = rightX - leftBound;
        const topY = 17.5;
        const bottomBound = h * 0.5 - 10.2;
        const availH = bottomBound - topY;

        if (availW < 18 || availH < 13) return;

        const panelW = Math.min(34, availW);
        const panelH = Math.min(22.8, availH);
        const panelX = rightX - panelW;
        const panelY = topY;

        const stats = this.judgeOffsetStats || null;
        const rev = stats ? (stats.revision ?? 0) : -1;
        const wPx = this.canvas ? this.canvas.width : 0;
        const hPx = this.canvas ? this.canvas.height : 0;
        const minDim = Math.min(wPx, hPx);
        const p = (minDim > 0 && this.scale > 0) ? (minDim / scaleBase * this.scale) : 0;
        const canUseCache = !this._isRenderingVideo && p > 0 && this.canCreateOffscreenCanvas();

        if (canUseCache) {
            const boxPxW = Math.max(1, Math.ceil(panelW * p));
            const boxPxH = Math.max(1, Math.ceil(panelH * p));
            const hp = this._judgeHeatmapParams;
            const dirty = !this._judgeHeatmapCanvas || !hp ||
                hp.boxPxW !== boxPxW || hp.boxPxH !== boxPxH ||
                hp.panelW !== panelW || hp.panelH !== panelH ||
                hp.statsRef !== stats || hp.rev !== rev;

            if (dirty) {
                if (!this._judgeHeatmapCanvas) {
                    this._judgeHeatmapCanvas = this.createOffscreenCanvas(boxPxW, boxPxH);
                    this._judgeHeatmapCtx = this._judgeHeatmapCanvas ? this._judgeHeatmapCanvas.getContext('2d') : null;
                }
                const hctx = this._judgeHeatmapCtx;
                if (this._judgeHeatmapCanvas && hctx) {
                    if (this._judgeHeatmapCanvas.width !== boxPxW || this._judgeHeatmapCanvas.height !== boxPxH) {
                        this._judgeHeatmapCanvas.width = boxPxW;
                        this._judgeHeatmapCanvas.height = boxPxH;
                    }
                    hctx.setTransform(1, 0, 0, 1, 0, 0);
                    hctx.clearRect(0, 0, boxPxW, boxPxH);
                    hctx.save();
                    hctx.setTransform(p, 0, 0, p, 0, 0);
                    this.drawJudgeOffsetHeatmapTo(hctx, stats, panelW, panelH);
                    hctx.restore();
                } else {
                    this._judgeHeatmapCanvas = null;
                    this._judgeHeatmapCtx = null;
                }
                this._judgeHeatmapParams = {
                    boxPxW, boxPxH, panelW, panelH,
                    statsRef: stats, rev,
                };
            }
            if (this._judgeHeatmapCanvas && this._judgeHeatmapCanvas.width > 0 && this._judgeHeatmapCanvas.height > 0) {
                ctx.drawImage(this._judgeHeatmapCanvas, panelX, panelY, panelW, panelH);
                return;
            }
        }

        ctx.save();
        ctx.translate(panelX, panelY);
        this.drawJudgeOffsetHeatmapTo(ctx, stats, panelW, panelH);
        ctx.restore();
    }
}
