import { createWorkCanvas } from './renderPrimitives.js';
import { DEFAULT_RENDER_SETTINGS } from './defaultRenderSettings.js';

/**
 * 大量重疊 Slide 的疊層繪製。
 *
 * 同一條軌道、同一個狀態的 Slide 疊在一起時，畫面只取決於「疊了幾層」，因此：
 * 1. 圖層上相鄰且狀態相同的 Slide 併成一筆，只記層數，圖層順序不變。
 * 2. 每個箭頭由最上層往下數，滿 160 層後底下的不再繪製。8 位元畫布疊到這裡已經飽和，再畫也不會變。
 * 3. 層數少時逐層照畫；層數多時先把一層畫在離屏畫布，自疊成指定層數後整疊只貼一次。
 */

/** 同一層疊到這個次數後，8 位元畫布的像素不再變化 */
const STACK_SATURATION = 160;
/** 這個層數以內直接逐層繪製，結果與沒有合併時完全相同 */
const DIRECT_STACK_LIMIT = 8;
/** 逐層繪製的總次數超過此值時，已打擊的軌道 3 層以上就改用合成圖 */
const DIRECT_DRAW_BUDGET = 64;

/** 筆數超過此值才整併交錯排列（A、B、A、B…）的相同 Slide */
const COMPACT_OP_LIMIT = 48;
/** 整併交錯排列時，每種狀態最上面幾筆保留原本的圖層位置 */
const EXACT_OPS_PER_STATE = 3;
/** 等待中的軌道合計要畫這麼多次以上，才合成一張圖 */
const STATIC_LAYER_MIN_DRAWS = 17;
/** 合成等待中的軌道時，排除這段時間內就要出發的，避免合成圖立刻失效 */
const STATIC_LAYER_LEAD_SEC = 0.25;
/** 每條軌道每格最多保留幾疊可沿用到下一格的合成圖，其餘當格合成當格丟棄 */
const PERSISTENT_SLOTS = 4;
/** Break 閃爍的亮度級數上限（1.0～1.5，每 0.1 一級），各級分開保留 */
const BRIGHTNESS_LEVELS = 8;
/** 合成圖快取的像素上限 */
const MAX_CACHED_PIXELS = 16 * 1024 * 1024;
/** 箭頭與星頭陰影的平均濃度，用來換算漸顯時的等效層數 */
const SHADOW_DENSITY = 0.36;

/** 以最少貼圖次數組出 n 層：單層疊 b 次成為一組，整組疊 q 次，最後補 r 次單層 */
const STACK_PLANS = Array.from({ length: STACK_SATURATION }, (_, n) => {
    let best = { b: n, q: 1, r: 0, cost: n };
    for (let b = 2; b * 2 <= n; b++) {
        const q = Math.floor(n / b);
        const r = n - q * b;
        if (b + q + r < best.cost) best = { b, q, r, cost: b + q + r };
    }
    return best;
});
/** 飽和層數以 6×6×5 三段組成 */
const SATURATED_COST = 17;

/**
 * 漸顯中的 n 層換算成「不透明的 k 層，整疊以 alpha 顯示」：
 * 實心部分的結果完全相同，陰影部分以平均濃度換算。
 */
function resolveFadeStack(layers, alpha) {
    const solidGap = Math.pow(1 - alpha, layers);
    const shadowGap = Math.pow(1 - SHADOW_DENSITY * alpha, layers);
    const solid = 1 - solidGap;
    const k = Math.log((shadowGap - solidGap) / solid) / Math.log(1 - SHADOW_DENSITY);
    return { layers: Math.max(1, Math.min(STACK_SATURATION, Math.round(k))), alpha: solid };
}

function repeatBlit(ctx, src, w, h, times) {
    for (let i = 0; i < times; i++) ctx.drawImage(src, 0, 0, w, h, 0, 0, w, h);
}

/** 把一層畫面自疊成指定層數的離屏工作區，三張畫布重複使用 */
class LayerStacker {
    constructor(createCanvas) {
        this._createCanvas = createCanvas;
        this._pads = [null, null, null];
    }

    clear() {
        this._pads.fill(null);
    }

    _pad(index, w, h) {
        let pad = this._pads[index];
        if (!pad || pad.canvas.width < w || pad.canvas.height < h) {
            const canvas = createWorkCanvas(
                Math.max(64, w, pad ? pad.canvas.width : 0),
                Math.max(64, h, pad ? pad.canvas.height : 0),
                this._createCanvas
            );
            const ctx = canvas ? canvas.getContext('2d') : null;
            if (!ctx) return null;
            pad = this._pads[index] = { canvas, ctx };
        }
        pad.ctx.setTransform(1, 0, 0, 1, 0, 0);
        pad.ctx.globalAlpha = 1;
        pad.ctx.clearRect(0, 0, w, h);
        return pad;
    }

    /**
     * @param {number} w
     * @param {number} h
     * @param {number} layers
     * @param {string} quality 繪製單層時的平滑品質
     * @param {(ctx: CanvasRenderingContext2D) => void} paint 以左上角為原點畫出一層
     * @returns {HTMLCanvasElement|OffscreenCanvas|null} 只有左上角 w×h 有效，下次呼叫即失效
     */
    compose(w, h, layers, quality, paint) {
        const base = this._pad(0, w, h);
        if (!base) return null;
        base.ctx.imageSmoothingEnabled = true;
        base.ctx.imageSmoothingQuality = quality;
        paint(base.ctx);
        if (layers <= 1) return base.canvas;

        const first = this._pad(1, w, h);
        if (!first) return null;
        if (layers >= STACK_SATURATION) {
            repeatBlit(first.ctx, base.canvas, w, h, 6);
            const second = this._pad(2, w, h);
            if (!second) return null;
            repeatBlit(second.ctx, first.canvas, w, h, 6);
            const third = this._pad(1, w, h);
            repeatBlit(third.ctx, second.canvas, w, h, 5);
            return third.canvas;
        }

        const { b, q, r } = STACK_PLANS[layers];
        repeatBlit(first.ctx, base.canvas, w, h, b);
        if (q === 1 && r === 0) return first.canvas;
        const second = this._pad(2, w, h);
        if (!second) return null;
        repeatBlit(second.ctx, first.canvas, w, h, q);
        repeatBlit(second.ctx, base.canvas, w, h, r);
        return second.canvas;
    }
}

/** 同一軌道、同一樣式的共用資料；計數與狀態每一格重設 */
class SlideTrack {
    constructor(id, arrows) {
        this.id = id;
        this.arrows = arrows;
        this.frame = 0;
        /** 每個箭頭上方已經疊了幾層（以不透明度加權） */
        this.counts = new Float32Array(arrows.length);
        /** 尚未出現逐箭頭遮罩時，整條軌道共用的累計層數，避免每筆都掃過所有箭頭 */
        this.uniformCount = 0;
        this.hasArrowMask = false;
        this.states = [];
        this.stateCount = 0;
        this.slots = 0;
        this.isKept = false;
        /** 每個箭頭在裝置像素座標的外框 [x0, y0, x1, y1, …] */
        this.boxes = new Float32Array(arrows.length * 4);
        this.boxKey = '';
    }

    beginFrame(frame) {
        if (this.frame === frame) return;
        this.frame = frame;
        this.uniformCount = 0;
        this.hasArrowMask = false;
        this.stateCount = 0;
        this.slots = 0;
        this.isKept = false;
    }
}

/** 前 count 個外框 [x0, y0, x1, y1, …] 是否有任兩個相交 */
function hasOverlap(boxes, count) {
    for (let i = 0; i < count; i++) {
        for (let j = i + 1; j < count; j++) {
            const p = i * 4;
            const q = j * 4;
            if (boxes[p] < boxes[q + 2] && boxes[q] < boxes[p + 2]
                && boxes[p + 1] < boxes[q + 3] && boxes[q + 1] < boxes[p + 3]) return true;
        }
    }
    return false;
}

function isSameStar(a, b) {
    if (a.startTime !== b.startTime || a.duration !== b.duration || a.image !== b.image
        || a.size !== b.size || a.alpha !== b.alpha || a.pointCount !== b.pointCount
        || (a.scaleX ?? 1) !== (b.scaleX ?? 1) || (a.scaleY ?? 1) !== (b.scaleY ?? 1)
        || (a.angleRad || 0) !== (b.angleRad || 0)) return false;
    for (let i = 0; i < a.pointCount; i++) {
        const p = a.points[i];
        const q = b.points[i];
        if (p.x !== q.x || p.y !== q.y || p.rot !== q.rot) return false;
    }
    return true;
}

export class SlideStackPainter {
    /** @param {Object} renderer 負責解析單條 Slide 狀態與實際繪製的渲染器 */
    constructor(renderer) {
        this.renderer = renderer;
        this._stacker = new LayerStacker(renderer._createCanvas);
        this._nextTrackId = 1;
        this._frame = 0;
        this._ops = [];
        this._state = {};
        this._directLimit = DIRECT_STACK_LIMIT;
        this._transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, key: '' };
        this._regionFlags = new Uint8Array(128);
        this._cache = new Map();
        this._starRun = {};
        this._starNext = {};
        this._starBoxes = new Float32Array(12);
        this.clear();
    }

    /** 釋放所有離屏畫布；圖片、尺寸或造型改變時呼叫 */
    clear() {
        this._stacker.clear();
        this._tracks = new WeakMap();
        this._trackOfSlide = new WeakMap();
        this._cache.clear();
        this._cachedPixels = 0;
        this._staticLayer = null;
        this._ops.length = 0;
    }

    // --- 軌道 ---

    /** 依圖層順序（索引小的在下方）繪製所有 Slide 軌道 */
    drawTracks(slides) {
        const r = this.renderer;
        const len = slides.length;
        const limit = this._getOpLimit();
        if ((len <= DIRECT_STACK_LIMIT && len <= limit) || !r.canCreateOffscreenCanvas()) {
            for (let i = 0; i < len; i++) r.drawSlideTrack(slides[i]);
            return;
        }

        this._frame++;
        let count = this._planTracks(slides);
        if (count > COMPACT_OP_LIMIT) count = this._compactOps(count);
        if (count > limit) count = this._limitOps(count, limit);
        this._chooseDirectLimit(count);
        this._loadTransform();

        const layer = r.isVideoMode ? null : this._prepareStaticLayer(count);
        for (let k = count - 1; k >= 0; k--) {
            if (layer && k === layer.lastOp) {
                const { width, height } = layer.canvas;
                this._blit(r.ctx, layer.canvas, 0, 0, width, height, 1);
                k = layer.firstOp;
                continue;
            }
            this._drawOp(this._ops[k]);
        }
    }

    /** 同時顯示的軌道筆數上限；沒有開啟限制或匯出影片時不限制 */
    _getOpLimit() {
        const { isVideoMode, settings } = this.renderer;
        if (isVideoMode || !settings.limitSlideCount) return Infinity;
        return Math.max(1, Math.floor(settings.maxSlideCount ?? DEFAULT_RENDER_SETTINGS.maxSlideCount));
    }

    /** 由上往下整理成繪製清單，回傳筆數；清單索引 0 為最上層 */
    _planTracks(slides) {
        const r = this.renderer;
        const st = this._state;
        const len = slides.length;
        let total = len;
        for (let i = 0; i < len; i++) {
            const dup = slides[i]._renderDupCount;
            if (dup > 1) total += dup - 1;
        }
        const limitLayers = total > STACK_SATURATION;

        let count = 0;
        let op = null;
        for (let i = len - 1; i >= 0; i--) {
            const s = slides[i];
            if (!r.resolveSlideTrackState(s, st)) continue;
            const track = this._getTrack(s, st);
            const signature = st.progress > 0 ? this._getArrowSignature(track, st) : 0;

            const isSame = op !== null && op.track === track && op.signature === signature
                && op.alpha === st.alpha && op.brightness === st.brightness && op.tapped === st.tapped;
            if (!isSame) {
                if (op !== null && limitLayers) this._addCoverage(op);
                op = this._openOp(count, s, st, track, signature, limitLayers);
                if (op.visibleCount > 0) count++;
            }
            if (op.isFull) continue;
            op.layers += s._renderDupCount > 1 ? s._renderDupCount : 1;
            if (op.layers * op.alpha >= op.room) op.isFull = true;
        }
        return count;
    }

    _getTrack(slide, st) {
        const arrows = this.renderer.getSlideArrows(st.path, st.typew);
        const hex = st.colorInfo ? st.colorInfo.hex : '';
        let ref = this._trackOfSlide.get(slide);
        if (!ref || ref.arrows !== arrows || ref.prefixOrKey !== st.prefixOrKey || ref.hex !== hex) {
            let styles = this._tracks.get(arrows);
            if (!styles) {
                styles = new Map();
                this._tracks.set(arrows, styles);
            }
            const styleKey = `${st.prefixOrKey}|${hex}`;
            let track = styles.get(styleKey);
            if (!track) {
                track = new SlideTrack(this._nextTrackId++, arrows);
                styles.set(styleKey, track);
            }
            ref = { arrows, prefixOrKey: st.prefixOrKey, hex, track };
            this._trackOfSlide.set(slide, ref);
        }
        ref.track.beginFrame(this._frame);
        return ref.track;
    }

    /**
     * 滑動中仍顯示哪些箭頭的識別值，相同代表畫出來完全一樣；0 保留給尚未出發的軌道。
     * 順便把星頭所在的感應區記在 st.starSensorId。
     */
    _getArrowSignature(track, st) {
        const r = this.renderer;
        const { arrows } = track;
        const starDist = st.progress * st.path.totalLength;
        st.starSensorId = r.getSlideStarSensorId(st.path, arrows, st.progress);

        // 一般箭頭由終點往起點排列，先找出還沒被星頭越過的數量；WiFi 只有 11 片，直接逐片檢查
        let remaining = arrows.length;
        if (!st.typew) {
            let lo = 0;
            while (lo < remaining) {
                const mid = (lo + remaining) >>> 1;
                if (arrows[mid].dist > starDist) lo = mid + 1;
                else remaining = mid;
            }
        }
        let hidden = 0;
        for (let i = remaining - 1; i >= 0; i--) {
            if (!st.typew && arrows[i].dist - starDist > 35) break;
            if (!r.isSlideArrowVisible(arrows[i], starDist, st.starSensorId)) {
                hidden = Math.imul(hidden ^ (i + 1), 16777619);
            }
        }
        return 1 + remaining + (hidden >>> 0) * 4096;
    }

    _openOp(index, slide, st, track, signature, limitLayers) {
        const op = this._ops[index] || (this._ops[index] = { flags: new Uint8Array(64) });
        op.path = st.path;
        op.typew = st.typew;
        op.prefixOrKey = st.prefixOrKey;
        op.colorInfo = st.colorInfo;
        op.alpha = st.alpha;
        op.progress = st.progress;
        op.tapped = st.tapped;
        op.brightness = st.brightness;
        op.starSensorId = st.starSensorId;
        op.track = track;
        op.signature = signature;
        op.startTime = slide.time + (slide.slideDelay ?? 0);
        op.isStaticTrack = Boolean(slide.isMine && !this.renderer.settings?.majdataMineSlide);
        op.layers = 0;
        /** 還能疊幾層才飽和 */
        op.room = Infinity;
        op.isFull = false;
        op.isMasked = false;

        const { arrows, counts } = track;
        const n = arrows.length;
        if (signature === 0) {
            if (!limitLayers) {
                op.isAllVisible = true;
                op.visibleCount = n;
                return op;
            }
            if (!track.hasArrowMask) {
                const left = STACK_SATURATION - track.uniformCount;
                if (left <= 0) {
                    op.isAllVisible = false;
                    op.visibleCount = 0;
                    op.isFull = true;
                    return op;
                }
                op.isAllVisible = true;
                op.visibleCount = n;
                op.room = left;
                return op;
            }
        }

        if (limitLayers && !track.hasArrowMask) {
            counts.fill(track.uniformCount);
            track.hasArrowMask = true;
        }

        const r = this.renderer;
        if (op.flags.length < n) op.flags = new Uint8Array(n * 2);
        const starDist = st.progress * st.path.totalLength;
        op.visibleCount = 0;
        if (limitLayers) op.room = 0;
        for (let i = 0; i < n; i++) {
            op.flags[i] = 0;
            if (signature !== 0 && !r.isSlideArrowVisible(arrows[i], starDist, st.starSensorId)) continue;
            if (limitLayers) {
                const left = STACK_SATURATION - counts[i];
                if (left <= 0) {
                    op.isMasked = true;
                    continue;
                }
                if (left > op.room) op.room = left;
            }
            op.flags[i] = 1;
            op.visibleCount++;
        }
        op.isAllVisible = op.visibleCount === n;
        if (op.visibleCount === 0) op.isFull = true;
        return op;
    }

    /** 把一筆的層數計入各箭頭上方的累計層數 */
    _addCoverage(op) {
        if (op.visibleCount === 0) return;
        const { track } = op;
        const weight = op.layers * op.alpha;
        if (!track.hasArrowMask && op.isAllVisible) {
            track.uniformCount += weight;
            return;
        }
        const { counts } = track;
        if (!track.hasArrowMask) {
            counts.fill(track.uniformCount);
            track.hasArrowMask = true;
        }
        for (let i = 0; i < counts.length; i++) {
            if (op.isAllVisible || op.flags[i]) counts[i] += weight;
        }
    }

    /**
     * 交錯排列的相同 Slide（A、B、A、B…）無法直接併成連續的一筆，筆數過多時改用近似：
     * 每種狀態最上面三筆保留原位，更深的併入同狀態最近的一筆。上方三層已決定實心部分的樣子，
     * 更深處只影響陰影濃度。還沒滿三筆的狀態會擋住半透明／滑動中狀態的合併；
     * 數量龐大時（>512 筆）尚未出發的軌道在滿層後可直接併回同狀態，超大規模（>2000 筆）且
     * 不透明靜止軌道只保留 1 筆，避免大量交錯軌道分裂並重複繪製單層箭頭。
     */
    _compactOps(count) {
        const ops = this._ops;
        const allowFadeCrossZone = count > 512;
        const collapseOpaqueStatic = count > 2000;
        let write = 0;
        let zoneStart = 0;
        for (let k = 0; k < count; k++) {
            const op = ops[k];
            const state = this._getOpState(op);
            state.seen++;
            const isOpaqueStatic = op.signature === 0 && op.alpha >= 0.999 && !op.isMasked;
            const exactLimit = (collapseOpaqueStatic && isOpaqueStatic) ? 1 : EXACT_OPS_PER_STATE;
            if (state.seen <= exactLimit) {
                zoneStart = write;
            } else if (
                state.target >= zoneStart
                || (
                    state.target >= 0
                    && op.signature === 0
                    && !op.isMasked
                    && !ops[state.target].isMasked
                    && (op.alpha >= 0.999 || allowFadeCrossZone)
                )
            ) {
                ops[state.target].layers += op.layers;
                continue;
            }
            state.target = write;
            ops[k] = ops[write];
            ops[write++] = op;
        }
        return write;
    }

    _getOpState(op) {
        const { track } = op;
        const oldest = Math.max(0, track.stateCount - 8);
        for (let i = track.stateCount - 1; i >= oldest; i--) {
            const state = track.states[i];
            if (state.signature === op.signature && state.alpha === op.alpha
                && state.brightness === op.brightness && state.tapped === op.tapped) return state;
        }
        const index = track.stateCount++;
        const state = track.states[index] || (track.states[index] = {});
        state.signature = op.signature;
        state.alpha = op.alpha;
        state.brightness = op.brightness;
        state.tapped = op.tapped;
        state.seen = 0;
        state.target = -1;
        return state;
    }

    /** 超過上限時先保留每條不同軌道最早出發的一筆，再依出發時間補滿；圖層順序不變 */
    _limitOps(count, limit) {
        const ops = this._ops;
        const order = ops.slice(0, count).sort((a, b) => a.startTime - b.startTime);
        let kept = 0;
        for (let i = 0; i < count; i++) {
            const { track } = order[i];
            order[i].isKept = !track.isKept && kept < limit;
            if (order[i].isKept) kept++;
            track.isKept = true;
        }
        for (let i = 0; i < count && kept < limit; i++) {
            if (order[i].isKept) continue;
            order[i].isKept = true;
            kept++;
        }

        let write = 0;
        for (let k = 0; k < count; k++) {
            const op = ops[k];
            if (!op.isKept) continue;
            ops[k] = ops[write];
            ops[write++] = op;
        }
        return write;
    }

    _chooseDirectLimit(count) {
        let draws = 0;
        for (let k = 0; k < count; k++) {
            const { layers } = this._ops[k];
            if (layers > 1 && layers <= DIRECT_STACK_LIMIT) draws += layers;
        }
        this._directLimit = draws > DIRECT_DRAW_BUDGET ? 2 : DIRECT_STACK_LIMIT;
    }

    _drawOp(op) {
        const r = this.renderer;
        // 漸顯中的不透明度每格都在變，層數少時逐層畫最準也最省
        const directLimit = op.tapped ? this._directLimit : DIRECT_STACK_LIMIT;
        const isReady = r.isSlideSpriteReady(op.prefixOrKey, op.typew);
        if (op.layers > directLimit && isReady) {
            this._drawStack(op);
            return;
        }

        const layers = Math.min(op.layers, DIRECT_STACK_LIMIT);
        if (!op.isMasked) {
            for (let i = 0; i < layers; i++) r.drawSlideTrackState(op);
            return;
        }
        const { ctx } = r;
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = op.alpha;
        for (let i = 0; i < layers; i++) {
            this._paintArrows(ctx, op, op.flags, r.quantizeSlideBrightness(op.brightness), 0, 0);
        }
        ctx.globalAlpha = prevAlpha;
        this._restoreTransform(ctx);
    }

    // --- 合成 ---

    _loadTransform() {
        const r = this.renderer;
        const m = r.getBaseTransform();
        const t = this._transform;
        t.a = m.a; t.b = m.b; t.c = m.c; t.d = m.d; t.e = m.e; t.f = m.f;
        t.key = `${t.a},${t.b},${t.c},${t.d},${t.e},${t.f},${r.canvas.width},${r.canvas.height},${r.getSlideArrowScale()}`;
    }

    _restoreTransform(ctx) {
        const t = this._transform;
        ctx.setTransform(t.a, t.b, t.c, t.d, t.e, t.f);
    }

    /** 以裝置像素對齊貼上合成圖 */
    _blit(ctx, src, x, y, w, h, alpha) {
        const prevAlpha = ctx.globalAlpha;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = alpha;
        ctx.drawImage(src, 0, 0, w, h, x, y, w, h);
        ctx.globalAlpha = prevAlpha;
        this._restoreTransform(ctx);
    }

    _paintArrows(ctx, op, flags, brightness, offsetX, offsetY) {
        const t = this._transform;
        this.renderer.paintSlideArrows(
            ctx, op.track.arrows, flags, op.prefixOrKey, op.typew, brightness, op.colorInfo,
            t.a, t.b, t.c, t.d, t.e - offsetX, t.f - offsetY
        );
    }

    _getBoxes(track) {
        const { arrows, boxes } = track;
        if (track.boxKey === this._transform.key) return boxes;
        track.boxKey = this._transform.key;
        const { a, b, c, d, e, f } = this._transform;
        const half = this.renderer.getSlideArrowScale() * 0.5;
        for (let i = 0; i < arrows.length; i++) {
            const arr = arrows[i];
            const w = arr.dw * half;
            const h = arr.dh * half;
            const x = a * arr.x + c * arr.y + e;
            const y = b * arr.x + d * arr.y + f;
            const hx = Math.abs((a * arr.cos + c * arr.sin) * w) + Math.abs((c * arr.cos - a * arr.sin) * h) + 1;
            const hy = Math.abs((b * arr.cos + d * arr.sin) * w) + Math.abs((d * arr.cos - b * arr.sin) * h) + 1;
            boxes[i * 4] = x - hx;
            boxes[i * 4 + 1] = y - hy;
            boxes[i * 4 + 2] = x + hx;
            boxes[i * 4 + 3] = y + hy;
        }
        return boxes;
    }

    /** 外框的聯集，對齊整數像素並裁到畫布範圍內；沒有任何可見範圍時回傳 null */
    _getBounds(boxes, count, includes = null) {
        const { canvas } = this.renderer;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < count; i++) {
            if (includes && !includes(i)) continue;
            const k = i * 4;
            if (boxes[k] < x0) x0 = boxes[k];
            if (boxes[k + 1] < y0) y0 = boxes[k + 1];
            if (boxes[k + 2] > x1) x1 = boxes[k + 2];
            if (boxes[k + 3] > y1) y1 = boxes[k + 3];
        }
        x0 = Math.max(0, Math.floor(x0));
        y0 = Math.max(0, Math.floor(y0));
        x1 = Math.min(canvas.width, Math.ceil(x1));
        y1 = Math.min(canvas.height, Math.ceil(y1));
        return (x1 > x0 && y1 > y0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
    }

    _drawStack(op) {
        const r = this.renderer;
        const { track } = op;
        const boxes = this._getBoxes(track);
        const flags = op.isAllVisible ? null : op.flags;

        let layers = Math.min(STACK_SATURATION, op.layers);
        let alpha = 1;
        let baseAlpha = 1;
        if (op.alpha < 1) {
            // 固定半透明的軌道照實疊；漸顯中每格都在變，換算成等效層數後只需逐格補上增加的層數
            if (op.tapped && op.layers <= STACK_SATURATION) baseAlpha = op.alpha;
            else ({ layers, alpha } = resolveFadeStack(op.layers, op.alpha));
        }

        const brightness = r.quantizeSlideBrightness(op.brightness);
        const entry = track.slots < PERSISTENT_SLOTS
            ? this._getEntry(op, track.slots++, boxes, flags, layers, baseAlpha, brightness)
            : null;
        if (entry) {
            this._blit(r.ctx, entry.canvas, entry.x, entry.y, entry.w, entry.h, alpha);
            return;
        }

        const box = this._getBounds(boxes, track.arrows.length, flags ? (i) => flags[i] : null);
        if (!box) return;
        const canvas = this._stacker.compose(box.w, box.h, layers, r.getSmoothingQuality(), (ctx) => {
            ctx.globalAlpha = baseAlpha;
            this._paintArrows(ctx, op, flags, brightness, box.x, box.y);
        });
        if (canvas) this._blit(r.ctx, canvas, box.x, box.y, box.w, box.h, alpha);
    }

    /** 取得已更新到目前狀態的合成圖；快取空間不足時回傳 null */
    _getEntry(op, slot, boxes, flags, layers, baseAlpha, brightness) {
        const { track } = op;
        const n = track.arrows.length;
        const level = Math.round((brightness - 1) * 10);
        const key = (track.id * PERSISTENT_SLOTS + slot) * BRIGHTNESS_LEVELS + level;
        let entry = this._cache.get(key);
        this._cache.delete(key);
        if (entry && entry.transformKey !== this._transform.key) {
            this._cachedPixels -= entry.w * entry.h;
            entry = null;
        }
        if (!entry) {
            const box = this._getBounds(boxes, n);
            if (!box || !this._reserve(box.w * box.h)) return null;
            const canvas = createWorkCanvas(box.w, box.h, this.renderer._createCanvas);
            const ctx = canvas ? canvas.getContext('2d') : null;
            if (!ctx) return null;
            entry = { ...box, canvas, ctx, transformKey: this._transform.key, layers: 0, baseAlpha: 1, flags: new Uint8Array(n), frame: 0 };
            this._cachedPixels += box.w * box.h;
        }
        this._cache.set(key, entry);
        entry.frame = this._frame;

        const isShown = (i) => (flags ? flags[i] : 1);
        const isChanged = (i) => entry.flags[i] !== isShown(i);
        const isSameAlpha = entry.baseAlpha === baseAlpha;
        let changed = 0;
        for (let i = 0; i < n; i++) if (isChanged(i)) changed++;

        const extra = layers - entry.layers;
        const cost = layers >= STACK_SATURATION ? SATURATED_COST : STACK_PLANS[layers].cost;
        if (isSameAlpha && extra === 0) {
            // 星頭越過箭頭時只有附近幾個箭頭改變，重做那一小塊即可
            const dirty = changed > 0 ? this._getBounds(boxes, n, isChanged) : null;
            if (dirty) this._repaintEntry(entry, op, boxes, isShown, layers, baseAlpha, brightness, dirty);
        } else if (isSameAlpha && changed === 0 && extra > 0 && extra <= cost) {
            const canvas = this._composeRegion(op, boxes, isShown, extra, baseAlpha, brightness, entry);
            if (canvas) entry.ctx.drawImage(canvas, 0, 0, entry.w, entry.h, 0, 0, entry.w, entry.h);
        } else {
            this._repaintEntry(entry, op, boxes, isShown, layers, baseAlpha, brightness, entry);
        }
        entry.layers = layers;
        entry.baseAlpha = baseAlpha;
        for (let i = 0; i < n; i++) entry.flags[i] = isShown(i);
        return entry;
    }

    _composeRegion(op, boxes, isShown, layers, baseAlpha, brightness, region) {
        const n = op.track.arrows.length;
        if (this._regionFlags.length < n) this._regionFlags = new Uint8Array(n * 2);
        const flags = this._regionFlags;
        const right = region.x + region.w;
        const bottom = region.y + region.h;
        for (let i = 0; i < n; i++) {
            const k = i * 4;
            flags[i] = isShown(i) && boxes[k] < right && boxes[k + 2] > region.x
                && boxes[k + 1] < bottom && boxes[k + 3] > region.y ? 1 : 0;
        }
        return this._stacker.compose(region.w, region.h, layers, this.renderer.getSmoothingQuality(), (ctx) => {
            ctx.globalAlpha = baseAlpha;
            this._paintArrows(ctx, op, flags, brightness, region.x, region.y);
        });
    }

    _repaintEntry(entry, op, boxes, isShown, layers, baseAlpha, brightness, region) {
        const canvas = this._composeRegion(op, boxes, isShown, layers, baseAlpha, brightness, region);
        if (!canvas) return;
        const x = region.x - entry.x;
        const y = region.y - entry.y;
        entry.ctx.clearRect(x, y, region.w, region.h);
        entry.ctx.drawImage(canvas, 0, 0, region.w, region.h, x, y, region.w, region.h);
    }

    /** 騰出合成圖快取空間；目前這一格正在使用的不會被移除 */
    _reserve(pixels) {
        for (const [key, entry] of this._cache) {
            if (this._cachedPixels + pixels <= MAX_CACHED_PIXELS || entry.frame === this._frame) break;
            this._cache.delete(key);
            this._cachedPixels -= entry.w * entry.h;
        }
        return this._cachedPixels + pixels <= MAX_CACHED_PIXELS;
    }

    // --- 等待中的軌道 ---

    /**
     * 把圖層上相連的等待中軌道合成一張圖。出發與剛打擊的軌道只會出現在這段的上下兩端，
     * 因此上端即將出發的不放進去，下端新加入的直接墊在底下，不必每格重做。
     */
    _prepareStaticLayer(count) {
        const r = this.renderer;
        const { width: w, height: h } = r.canvas;
        if (!(w > 0 && h > 0 && w <= 4096 && h <= 4096)) return null;

        let first = -1;
        let last = -1;
        let mostDraws = STATIC_LAYER_MIN_DRAWS - 1;
        for (let k = 0; k < count; k++) {
            const start = k;
            let draws = 0;
            while (k < count && this._isWaitingOp(this._ops[k])) {
                draws += Math.min(this._ops[k].layers, this._directLimit);
                k++;
            }
            if (draws > mostDraws) {
                mostDraws = draws;
                first = start;
                last = k - 1;
            }
        }
        if (first < 0) return null;

        let layer = this._staticLayer;
        if (layer && layer.transformKey === this._transform.key) {
            const matched = this._matchStaticLayer(layer, first, last);
            if (matched >= 0) {
                for (let k = matched + layer.count; k <= last; k++) this._addUnderLayer(layer, this._ops[k]);
                layer.firstOp = matched;
                layer.lastOp = last;
                return layer;
            }
        } else {
            const canvas = r.createOffscreenCanvas(w, h);
            const ctx = canvas ? canvas.getContext('2d') : null;
            if (!ctx) return null;
            layer = this._staticLayer = { canvas, ctx, transformKey: this._transform.key, ids: [], layers: [], count: 0, firstOp: 0, lastOp: 0 };
        }

        if (r.isPlaying) {
            let next = first;
            while (next <= last && !this._ops[next].isStaticTrack && this._ops[next].startTime - r.globalTime < STATIC_LAYER_LEAD_SEC) next++;
            if (last - next + 1 >= STATIC_LAYER_MIN_DRAWS) first = next;
        }

        const { ctx } = layer;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = r.getSmoothingQuality();
        this._restoreTransform(ctx);
        r.drawTracksTo(ctx, () => {
            for (let k = last; k >= first; k--) this._drawOp(this._ops[k]);
        });
        layer.count = 0;
        for (let k = first; k <= last; k++) this._recordLayerOp(layer, this._ops[k]);
        layer.firstOp = first;
        layer.lastOp = last;
        return layer;
    }

    _isWaitingOp(op) {
        return op.signature === 0 && op.brightness === 0 && op.alpha >= 0.999 && !op.isMasked
            && this.renderer.isSlideSpriteReady(op.prefixOrKey, op.typew);
    }

    _recordLayerOp(layer, op) {
        layer.ids[layer.count] = op.track.id;
        layer.layers[layer.count] = Math.min(STACK_SATURATION, op.layers);
        layer.count++;
    }

    /** 合成圖內容是否仍是目前等待中軌道的連續一段，回傳起始位置；否則回傳 -1 */
    _matchStaticLayer(layer, first, last) {
        for (let start = first; start + layer.count - 1 <= last; start++) {
            let i = 0;
            while (i < layer.count && layer.ids[i] === this._ops[start + i].track.id
                && layer.layers[i] === Math.min(STACK_SATURATION, this._ops[start + i].layers)) i++;
            if (i === layer.count) return start;
        }
        return -1;
    }

    _addUnderLayer(layer, op) {
        const { track } = op;
        const box = this._getBounds(this._getBoxes(track), track.arrows.length);
        if (box) {
            const layers = Math.min(STACK_SATURATION, op.layers);
            const canvas = this._stacker.compose(box.w, box.h, layers, this.renderer.getSmoothingQuality(), (ctx) => {
                this._paintArrows(ctx, op, null, 1, box.x, box.y);
            });
            if (canvas) {
                layer.ctx.globalCompositeOperation = 'destination-over';
                this._blit(layer.ctx, canvas, box.x, box.y, box.w, box.h, 1);
                layer.ctx.globalCompositeOperation = 'source-over';
            }
        }
        this._recordLayerOp(layer, op);
    }

    // --- 星頭 ---

    /**
     * 依圖層順序繪製星頭。只有同時出發、滑動時間相同且畫面狀態完全一樣的才會疊在一起，
     * 錯開出發的一律逐顆繪製。
     */
    drawStars(slides) {
        const r = this.renderer;
        const len = slides.length;
        if (len <= DIRECT_STACK_LIMIT || !r.canCreateOffscreenCanvas()) {
            for (let i = 0; i < len; i++) r.drawSlideStar(slides[i]);
            return;
        }

        this._loadTransform();
        let run = this._starRun;
        let next = this._starNext;
        let layers = 0;
        for (let i = 0; i < len; i++) {
            if (!r.resolveSlideStarState(slides[i], next)) continue;
            const dup = slides[i]._renderDupCount;
            const count = dup > 1 ? dup : 1;
            if (layers > 0 && isSameStar(run, next)) {
                layers += count;
                continue;
            }
            if (layers > 0) this._drawStarRun(run, layers);
            [run, next] = [next, run];
            layers = count;
        }
        if (layers > 0) this._drawStarRun(run, layers);
        this._starRun = run;
        this._starNext = next;
    }

    _drawStarRun(star, layers) {
        const r = this.renderer;
        if (layers <= DIRECT_STACK_LIMIT) {
            for (let i = 0; i < layers; i++) r.drawSlideStarState(star);
            return;
        }

        const t = this._transform;
        const radius = star.size * Math.max(star.scaleX ?? 1, star.scaleY ?? 1) * Math.SQRT1_2;
        const hx = (Math.abs(t.a) + Math.abs(t.c)) * radius + 2;
        const hy = (Math.abs(t.b) + Math.abs(t.d)) * radius + 2;
        const boxes = this._starBoxes;
        for (let i = 0; i < star.pointCount; i++) {
            const pt = star.points[i];
            const x = t.a * pt.x + t.c * pt.y + t.e;
            const y = t.b * pt.x + t.d * pt.y + t.f;
            boxes[i * 4] = x - hx;
            boxes[i * 4 + 1] = y - hy;
            boxes[i * 4 + 2] = x + hx;
            boxes[i * 4 + 3] = y + hy;
        }
        const stack = star.alpha < 1
            ? resolveFadeStack(layers, star.alpha)
            : { layers: Math.min(STACK_SATURATION, layers), alpha: 1 };
        // WiFi 的三顆星頭重疊時必須一起疊才會保持前後關係；分開後各自合成，範圍小得多
        const isSplit = star.pointCount > 1 && !hasOverlap(boxes, star.pointCount);
        const step = isSplit ? 1 : star.pointCount;
        for (let first = 0; first < star.pointCount; first += step) {
            const end = first + step;
            const box = this._getBounds(boxes, end, (i) => i >= first);
            if (!box) continue;
            const canvas = this._stacker.compose(box.w, box.h, stack.layers, r.getSmoothingQuality(), (ctx) => {
                r.paintSlideStar(ctx, star, first, end, t.a, t.b, t.c, t.d, t.e - box.x, t.f - box.y);
            });
            if (canvas) this._blit(r.ctx, canvas, box.x, box.y, box.w, box.h, stack.alpha);
        }
    }
}
