import {
    scaleBase,
    innerCirleBase,
    noteRefPos,
    visualNoteRefPos,
    touchRefPos,
    buildBpmTimeline,
    timeToBeatPos,
    beatPosToTime,
} from './core/chartGeometry.js';
import { renderOverlayRegistry } from './core/renderOverlayRegistry.js';
import { parseCanvasAspectRatio } from './core/panelLayout.js';
import { getSpectrogramChunkTiles } from './core/audioSpectrogram.js';
import {
    imgNotExists,
    getTintedImage,
    getBrightenedImage,
    generatePath,
    touchPaths,
    wSlideRatio,
    clamp,
    drawImgAtcenter,
    exColor,
    easeOutQuad,
    easeInBack,
} from './helper.js';

// Safari / WebKit 專屬優化與 Polyfill: ctx.setAlpha()
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.setAlpha) {
    CanvasRenderingContext2D.prototype.setAlpha = function (alpha) {
        this.globalAlpha = alpha;
    };
}
if (typeof OffscreenCanvasRenderingContext2D !== 'undefined' && !OffscreenCanvasRenderingContext2D.prototype.setAlpha) {
    OffscreenCanvasRenderingContext2D.prototype.setAlpha = function (alpha) {
        this.globalAlpha = alpha;
    };
}

// 檢測 iOS / iPadOS / Safari 環境 (用於避開 WebKit Metal 著色器在透明畫布上 lighter 混色產生的黑塊與除零 bug)
const IS_IOS_OR_SAFARI = typeof navigator !== 'undefined' && (
    /iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ||
    (/^((?!chrome|android).)*safari/i.test(navigator.userAgent || ''))
);

export function isFlippedSlideJustKey(imgKey) {
    if (!imgKey || typeof imgKey !== 'string') return false;
    return /(?:^|_)(?:str|curv)_l(?:_|$)|(?:^|_)wifi_d(?:_|$)/.test(imgKey);
}

const charWidthCache = {};
// 順時針色序對齊實機（vid_frame）：藍 → 萊姆綠 → 金黃 → 橘 → 洋紅
const RICH_HANABI_COLOR_MAP = ['#0086d6', '#9cb800', '#eab900', '#e64b00', '#d81b78'];
const TWO_PI = Math.PI * 2;
const INV_TWO_PI = 1 / TWO_PI;

const _customImgIds = new WeakMap();
let _nextCustomImgId = 1;
let _nextTrackCacheId = 1;
const _fastSpriteCache = new WeakMap();

/**
 * 將已載入完成的瀏覽器 HTMLImageElement 預先解碼至同尺寸離屏 Canvas，
 * 避免 Skia/Chrome 每幀對數百個箭頭與音符觸發 LazyPixelRef 重複檢查與同步解碼。
 */
function getFastSprite(img) {
    if (!img || typeof HTMLImageElement === 'undefined' || !(img instanceof HTMLImageElement)) {
        return img;
    }
    const src = img.currentSrc || img.src || '';
    const cached = _fastSpriteCache.get(img);
    if (cached && cached.src === src) return cached.canvas;
    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        if (cached) _fastSpriteCache.delete(img);
        return img;
    }
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    let canvas = null;
    if (typeof OffscreenCanvas !== 'undefined') {
        canvas = new OffscreenCanvas(w, h);
    } else if (typeof document !== 'undefined') {
        canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
    }
    if (!canvas) return img;
    try {
        const ctx = canvas.getContext('2d');
        if (!ctx) return img;
        ctx.drawImage(img, 0, 0, w, h);
        _fastSpriteCache.set(img, { src, canvas });
        return canvas;
    } catch (_) {
        return img;
    }
}

function resolveImageInput(images, imgKeyOrImg) {
    if (typeof imgKeyOrImg === 'string') {
        return { imgKey: imgKeyOrImg, img: images?.[imgKeyOrImg] || null };
    }
    if (imgKeyOrImg && typeof imgKeyOrImg === 'object') {
        let imgKey = imgKeyOrImg._tintKey || imgKeyOrImg.src;
        if (!imgKey) {
            imgKey = _customImgIds.get(imgKeyOrImg);
            if (!imgKey) {
                imgKey = `custom_img_${_nextCustomImgId++}`;
                _customImgIds.set(imgKeyOrImg, imgKey);
            }
        }
        return { imgKey, img: imgKeyOrImg };
    }
    return { imgKey: null, img: null };
}

function getOrSetMemoizedImage(cache, cacheKey, createFn, maxSize = 250, evictCount = 50) {
    if (cache.has(cacheKey)) {
        return cache.get(cacheKey);
    }
    const result = createFn();
    if (!result) return null;

    if (cache.size >= maxSize) {
        const iter = cache.keys();
        for (let i = 0; i < evictCount; i++) {
            const next = iter.next();
            if (next.done) break;
            cache.delete(next.value);
        }
    }
    cache.set(cacheKey, result);
    return result;
}

function memoizeTintedImage(images, cache, imgKeyOrImg, opacity, config, snapOpacity = false) {
    const { imgKey, img } = resolveImageInput(images, imgKeyOrImg);
    if (!img) return null;

    const conf = typeof config === 'string' ? { colorCode: config } : (config || { colorCode: '#ffffff' });
    const quantizedOpacity = snapOpacity ? Math.round((opacity || 0) * 20) / 20 : (opacity || 0).toFixed(2);
    const cacheKey = `${imgKey}_${quantizedOpacity}_${conf.colorCode}`;
    return getOrSetMemoizedImage(cache, cacheKey, () => getTintedImage(img, opacity, conf));
}

function memoizeBrightenedImage(images, cache, imgKeyOrImg, brightness = 1) {
    const { imgKey, img } = resolveImageInput(images, imgKeyOrImg);
    if (!img) return null;

    const safeBrightness = Number.isFinite(brightness) ? Math.max(0, brightness) : 1;
    const snappedBrightness = Math.round(safeBrightness * 20) / 20;
    if (snappedBrightness === 1) return img;

    const cacheKey = `${imgKey}_${snappedBrightness.toFixed(2)}`;
    return getOrSetMemoizedImage(cache, cacheKey, () => getBrightenedImage(img, snappedBrightness));
}

const RICH_HANABI_COLOR_DATA = RICH_HANABI_COLOR_MAP.map(color => {
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);
    const ir = Math.round(r * 0.68);
    const ig = Math.round(g * 0.68);
    const ib = Math.round(b * 0.68);
    const mr = Math.round(r * 0.84);
    const mg = Math.round(g * 0.84);
    const mb = Math.round(b * 0.84);
    const lr = Math.min(255, Math.round(r + (255 - r) * 0.36));
    const lg = Math.min(255, Math.round(g + (255 - g) * 0.36));
    const lb = Math.min(255, Math.round(b + (255 - b) * 0.36));
    return {
        hex: color,
        r, g, b,
        baseInner: `rgba(${ir}, ${ig}, ${ib}, 0.78)`,
        baseMid: `rgba(${mr}, ${mg}, ${mb}, 0.90)`,
        dotBright: `rgba(${lr}, ${lg}, ${lb}, 0.92)`,
        transparent: `rgba(${r}, ${g}, ${b}, 0)`
    };
});

// 預計算半徑 50 內部的靜態點陣幾何資料（依距離排序便於範圍早退，並預存單位角 u0 與 sin/cos 相位基底）
const HANABI_SLICES = 30;
const HANABI_HALF_SECTOR = Math.PI / HANABI_SLICES;
const HANABI_GRID_STEP = 1.85;
const HANABI_DOT_DIST_FACTOR = Math.PI * 0.08;
const HANABI_GRID_DOTS = [];
for (let y = -50; y <= 50; y += HANABI_GRID_STEP) {
    for (let x = -50; x <= 50; x += HANABI_GRID_STEP) {
        const dist = Math.hypot(x, y);
        if (dist <= 50) {
            const dArg = dist * HANABI_DOT_DIST_FACTOR;
            let u0 = (Math.atan2(y, x) * INV_TWO_PI) % 1;
            if (u0 < 0) u0 += 1;
            HANABI_GRID_DOTS.push({
                x,
                y,
                dist,
                u0,
                sinD: Math.sin(dArg),
                cosD: Math.cos(dArg),
            });
        }
    }
}
HANABI_GRID_DOTS.sort((a, b) => a.dist - b.dist);
const HANABI_GRID_BUCKETS = [[], [], [], [], []];
const HANABI_SECTOR_COLOR_IDX = new Int32Array(15);
const HANABI_SECTOR_COLOR_GROUPS = [[], [], [], [], []];
const HANABI_COLOR_GRADIENTS = new Array(5);
const HANABI_UNIT_SECTORS = Array.from({ length: 15 }, (_, sIdx) => {
    const centerAngle = ((sIdx * 2 + 1) / HANABI_SLICES) * TWO_PI;
    const a0 = centerAngle - HANABI_HALF_SECTOR;
    const a1 = centerAngle + HANABI_HALF_SECTOR;
    return { cos0: Math.cos(a0), sin0: Math.sin(a0), cos1: Math.cos(a1), sin1: Math.sin(a1) };
});

function createHanabiCacheCanvas(size) {
    if (typeof OffscreenCanvas !== 'undefined') {
        return new OffscreenCanvas(size, size);
    }
    if (typeof document !== 'undefined') {
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        return c;
    }
    return null;
}

// 確定性 PRNG 預生成煙霧、四角星與星塵表（確保時間軸拖曳/影片匯出幀一致）
function createHanabiPrng(seed) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

let _hanabiMistCanvas = null;
function getHanabiMistCanvas() {
    if (_hanabiMistCanvas) return _hanabiMistCanvas;
    const size = 256;
    const c = createHanabiCacheCanvas(size);
    if (!c) return null;
    const mctx = c.getContext('2d');
    if (!mctx) return null;

    const half = size * 0.5;
    const rand = createHanabiPrng(0x534D4F4B);

    // 柔和底盤煙霧團塊
    for (let i = 0; i < 42; i++) {
        const angle = rand() * TWO_PI;
        const dist = (0.12 + rand() * 0.72) * half;
        const px = half + Math.cos(angle) * dist;
        const py = half + Math.sin(angle) * dist;
        const pr = (0.14 + rand() * 0.22) * half;
        const bright = 145 + Math.floor(rand() * 85);
        const a = 0.05 + rand() * 0.07;
        const g = mctx.createRadialGradient(px, py, 0, px, py, pr);
        g.addColorStop(0, `rgba(${bright}, ${bright + 4}, ${bright + 10}, ${a})`);
        g.addColorStop(1, `rgba(${bright}, ${bright + 4}, ${bright + 10}, 0)`);
        mctx.fillStyle = g;
        mctx.beginPath();
        mctx.arc(px, py, pr, 0, TWO_PI);
        mctx.fill();
    }

    // 外緣平滑遮罩，確保圓邊柔順消散不生硬
    mctx.globalCompositeOperation = 'destination-in';
    const mask = mctx.createRadialGradient(half, half, half * 0.15, half, half, half);
    mask.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
    mask.addColorStop(0.76, 'rgba(255, 255, 255, 0.92)');
    mask.addColorStop(1, 'rgba(255, 255, 255, 0)');
    mctx.fillStyle = mask;
    mctx.fillRect(0, 0, size, size);

    _hanabiMistCanvas = c;
    return c;
}

let _hanabiMistHaloCanvas = null;
function getHanabiMistHaloCanvas() {
    if (_hanabiMistHaloCanvas) return _hanabiMistHaloCanvas;
    const size = 256;
    const c = createHanabiCacheCanvas(size);
    if (!c) return null;
    const mctx = c.getContext('2d');
    if (!mctx) return null;

    const half = size * 0.5;
    const g = mctx.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0, 'rgba(200, 210, 225, 0)');
    g.addColorStop(0.18, 'rgba(165, 175, 190, 0.16)');
    g.addColorStop(0.86, 'rgba(220, 228, 240, 0.20)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    mctx.fillStyle = g;
    mctx.beginPath();
    mctx.arc(half, half, half, 0, TWO_PI);
    mctx.fill();

    _hanabiMistHaloCanvas = c;
    return c;
}

let _hanabiWheelCanvas = null;
function getHanabiWheelCanvas() {
    if (_hanabiWheelCanvas) return _hanabiWheelCanvas;
    const size = 256;
    const c = createHanabiCacheCanvas(size);
    if (!c) return null;
    const wctx = c.getContext('2d');
    if (!wctx) return null;

    const half = size * 0.5;
    const p2 = 10 / 53;
    const p3 = 0.76;

    for (let ci = 0; ci < 5; ci++) {
        const col = RICH_HANABI_COLOR_DATA[ci];
        const grad = wctx.createRadialGradient(half, half, 0, half, half, half);
        grad.addColorStop(0, col.baseInner);
        grad.addColorStop(p2, col.baseMid);
        grad.addColorStop(p3, col.baseMid);
        grad.addColorStop(1, col.transparent);

        wctx.fillStyle = grad;
        wctx.beginPath();
        for (let sIdx = ci; sIdx < 15; sIdx += 5) {
            const sec = HANABI_UNIT_SECTORS[sIdx];
            wctx.moveTo(half, half);
            wctx.lineTo(half + sec.cos0 * half, half + sec.sin0 * half);
            wctx.lineTo(half + sec.cos1 * half, half + sec.sin1 * half);
            wctx.closePath();
        }
        wctx.fill();
    }

    _hanabiWheelCanvas = c;
    return c;
}

let _hanabiCoreCanvas = null;
function getHanabiCoreCanvas() {
    if (_hanabiCoreCanvas) return _hanabiCoreCanvas;
    const size = 128;
    const c = createHanabiCacheCanvas(size);
    if (!c) return null;
    const gctx = c.getContext('2d');
    if (!gctx) return null;

    const half = size * 0.5;
    const grad = gctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.28, 'rgba(255, 246, 175, 0.92)');
    grad.addColorStop(0.62, 'rgba(255, 195, 220, 0.40)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    gctx.fillStyle = grad;
    gctx.beginPath();
    gctx.arc(half, half, half, 0, TWO_PI);
    gctx.fill();

    _hanabiCoreCanvas = c;
    return c;
}

const HANABI_STAR_TINTS = [null, null, '#ffd6f0', '#b8f4ff', '#fff7a8', '#d6ff9e'];
const HANABI_SPARKLES = (() => {
    const rand = createHanabiPrng(0x4D414921);
    const list = [];
    // 前中段爆發主星群（invt ~0.04..0.58，含成對與小簇四角星）
    for (let i = 0; i < 24; i++) {
        const baseAngle = rand() * TWO_PI;
        const isClustered = i % 3 === 1;
        const angle = isClustered && list.length > 0
            ? list[list.length - 1].angle + (rand() - 0.5) * 0.18
            : baseAngle;
        const maxDist = isClustered && list.length > 0
            ? clamp(list[list.length - 1].maxDist + (rand() - 0.5) * 5.0, 12, 42)
            : 14 + rand() * 24;
        list.push({
            cosA: Math.cos(angle),
            sinA: Math.sin(angle),
            minDist: 2 + rand() * 5,
            maxDist,
            size: 2.8 + rand() * 3.8,
            rot0: (rand() - 0.5) * 0.35,
            rotSpeed: (rand() - 0.5) * 0.45,
            lifeStart: 0.03 + rand() * 0.08,
            lifeEnd: 0.42 + rand() * 0.18,
            twinklePhase: rand() * TWO_PI,
            tint: HANABI_STAR_TINTS[Math.floor(rand() * HANABI_STAR_TINTS.length)],
            hollow: rand() < 0.22
        });
    }
    // 中後段外圍點綴微閃爍星（invt ~0.18..0.86，保持後半段畫面乾淨）
    for (let i = 0; i < 10; i++) {
        const angle = (i / 10) * TWO_PI + (rand() - 0.5) * 0.4;
        list.push({
            cosA: Math.cos(angle),
            sinA: Math.sin(angle),
            minDist: 16 + rand() * 8,
            maxDist: 34 + rand() * 14,
            size: 1.5 + rand() * 1.1,
            rot0: (rand() - 0.5) * 0.25,
            rotSpeed: (rand() - 0.5) * 0.3,
            lifeStart: 0.16 + rand() * 0.16,
            lifeEnd: 0.72 + rand() * 0.16,
            twinklePhase: rand() * TWO_PI,
            tint: HANABI_STAR_TINTS[2 + Math.floor(rand() * (HANABI_STAR_TINTS.length - 2))],
            hollow: false
        });
    }
    return list;
})();

function drawFallbackFourPointStar(ctx, x, y, halfSize, rot = 0) {
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    const inner = halfSize * 0.26;
    ctx.beginPath();
    ctx.moveTo(0, -halfSize);
    ctx.quadraticCurveTo(inner * 0.5, -inner * 0.5, halfSize, 0);
    ctx.quadraticCurveTo(inner * 0.5, inner * 0.5, 0, halfSize);
    ctx.quadraticCurveTo(-inner * 0.5, inner * 0.5, -halfSize, 0);
    ctx.quadraticCurveTo(-inner * 0.5, -inner * 0.5, 0, -halfSize);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}
const TOUCH_GROUP_TO_INDEX = { A: 0, B: 8, C: 16, D: 17, E: 25 };

const JUDGE_COLORS = {
    PERFECT: "#FFFE02",
    GREAT: "#FE5454",
    GOOD: "#45FD43",
};

function hexToRgb(hex) {
    if (!hex) return { r: 255, g: 254, b: 2 };
    let c = String(hex).replace('#', '').trim();
    if (c.length === 3) {
        c = c.split('').map(x => x + x).join('');
    } else if (c.length === 8) {
        c = c.slice(0, 6);
    }
    const num = parseInt(c, 16);
    if (isNaN(num)) {
        return { r: 255, g: 254, b: 2 };
    }
    return {
        r: (num >> 16) & 255,
        g: (num >> 8) & 255,
        b: num & 255
    };
}

const calcPiecewiseSpeed = (x) => {
    if (x >= 1) return x * 0.8833 + 0.8167;
    if (x <= -1) return x * 0.8833 - 0.8167;
    return x * 1.7;
};

function resolveJudgeColorHex(judge, defaultHex = JUDGE_COLORS.PERFECT) {
    let colorHex = defaultHex;
    if (judge) {
        if (typeof judge === 'object' && judge.grade) {
            judge = judge.grade;
        }
        if (typeof judge === 'string') {
            const upper = judge.toUpperCase();
            if (upper.includes('PERFECT')) colorHex = defaultHex;
            else if (upper.includes('GREAT')) colorHex = JUDGE_COLORS.GREAT;
            else if (upper.includes('GOOD')) colorHex = JUDGE_COLORS.GOOD;
            else if (JUDGE_COLORS[upper]) colorHex = JUDGE_COLORS[upper];
            else if (judge.startsWith('#')) colorHex = judge;
        }
    }
    return colorHex;
}

function getJudgeRgba(judge, alpha = 1) {
    const colorHex = resolveJudgeColorHex(judge, JUDGE_COLORS.PERFECT);
    const rgb = hexToRgb(colorHex);
    const safeAlpha = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${safeAlpha})`;
}

function textMonospace(ctx, text, x, y, cellWidth, mode = 'stroke') {
    ctx.textAlign = 'left';
    const fontKey = ctx.font;
    if (!charWidthCache[fontKey]) {
        charWidthCache[fontKey] = {};
    }
    const cache = charWidthCache[fontKey];

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        let charWidth = cache[char];
        if (charWidth === undefined) {
            charWidth = ctx.measureText(char).width;
            cache[char] = charWidth;
        }

        const offsetX = (cellWidth - charWidth) / 2;

        if (mode === 'stroke') {
            ctx.strokeText(char, x + (i * cellWidth) + offsetX, y);
        } else {
            ctx.fillText(char, x + (i * cellWidth) + offsetX, y);
        }
    }
}

function outlineText(ctx, text, x, y, fontSize, outlinePx = 2, {
    fillStyle = "#FFFFFF",
    strokeStyle = "#000000",
    strokeWidth = outlinePx,
    fontWeight = "bold",
    fontFamily = "combo",
    textAlign = "center",
    textBaseline = "middle",
    letterSpacing = "0px",
    shadowHeight = 0.3,
    cellWidth = fontSize * 0.8,
} = {}) {
    cellWidth += letterSpacing ? fontSize * parseFloat(letterSpacing) : 0;
    cellWidth = Math.max(cellWidth, 0);
    let calX = x;
    if (textAlign === "center") {
        calX = x - ((text.length * cellWidth) / 2);
    }
    if (textAlign === "right") {
        calX = x - (text.length * cellWidth);
    }
    ctx.save();
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textBaseline = textBaseline;
    ctx.fillStyle = fillStyle;
    ctx.lineWidth = strokeWidth;
    if (strokeWidth > 0) {
        ctx.strokeStyle = "#000";
        textMonospace(ctx, text, calX, y + shadowHeight, cellWidth);
        ctx.strokeStyle = strokeStyle;
        textMonospace(ctx, text, calX, y, cellWidth);
    }
    textMonospace(ctx, text, calX, y, cellWidth, 'fill');
    ctx.restore();
}

export class SimaiRenderer {
    constructor(canvas, settings) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.settings = settings;
        if (this.ctx) {
            this.ctx.imageSmoothingEnabled = true;
            this.ctx.imageSmoothingQuality = this.getSmoothingQuality();
        }
        this.images = null;
        this.globalTime = 0;
        this._outlineImage = null;

        this.scale = 0.98;

        this._tintCache = new Map();
        this._brightnessCache = new Map();
        this._slideTrackCache = new Map();
        this._middleGlyphCache = new Map();

        // EX 顏色定義 (shared)
        this.exColor = exColor;

        // 傳感器靜態快取 (pixel canvas)
        this._sensorShapeCache = null; // canvas for sensor shapes
        this._sensorTextCache = null;  // canvas for sensor labels
        this._sensorCacheParams = { w: 0, h: 0, scale: this.scale };

        // 靜態背景與中間顯示快取
        this._staticBackgroundCache = null;
        this._staticBackgroundCacheParams = { w: 0, h: 0, scale: this.scale };
        this._middleDisplayCacheParams = {
            w: 0,
            h: 0,
            scale: this.scale,
            middleDisplay: null,
            play_combo: null,
            play_score: null,
            backgroundDarkness: null,
        };

        // 優化垃圾回收 (GC) 的重用物件與快取
        this._zoneCounts = new Int32Array(33);
        this.drawnBorders = new Uint8Array(33);
        this.hanabiEffect = Array.from({ length: 33 }, () => ({
            time: -99999, x: 0, y: 0, noteT: 0, isCenter: false, cleared: true
        }));
        this._tempColorConfig = { colorCode: '' };
        this._tempSize = [1, 1];
        this._auxTextList = new Array(12);
        this._tempJudgeInfo = { isBreak: false, grade: 'CRITICAL_PERFECT', breakScoreValue: null, text: '' };
        this._tempJudgeImageInfo = { imgKey: null, isBreakFlashing: false };
        this._tempHoldState = { img: null, isOn: false, holdJudge: null };
        this._tempTouchHoldState = { borderKey: 'touchhold_border', isOn: false, holdJudge: null };
        this._tempTouchHanabi = { effT: 0, clearIfNotHanabi: true };

        // outlineText / middleDisplay 快取配置
        this._middleDisplayConfig1 = { fillStyle: "#A1435D", strokeStyle: "#A6ABAE" };
        this._middleDisplayConfig2 = { fillStyle: "#A1435D", strokeStyle: "#A6ABAE", letterSpacing: -0.1 };
        this._middleDisplayConfigScore = { fillStyle: "#4061A8", strokeStyle: "#A6ABAE", letterSpacing: -0.1, textAlign: "right" };
        this._middleDisplayConfigDot = { fillStyle: "#4061A8", strokeStyle: "#A6ABAE", letterSpacing: -0.12, textAlign: "left" };
        this._middleDisplayConfigFrac = { fillStyle: "#4061A8", strokeStyle: "#A6ABAE", letterSpacing: -0.12, textAlign: "left" };
        this._middleDisplayConfigPercent = { fillStyle: "#4061A8", strokeStyle: "#A6ABAE", letterSpacing: -0.12, textAlign: "left" };

        // 打擊與持續判定特效池 (Hit / Hold Effect Pool)
        this._hitEffectQueue = [];
        this._hitEffectCount = 0;
        this._hitPosMap = new Int16Array(9).fill(-1);
        this._holdPosMap = new Int16Array(9).fill(-1);

        // 打擊判定文字特效佇列 (Judge Text / Break Effect Queue)
        this.judgeEffects = [];

        // EachLine / TapHold / Frame Transform 重用物件池，避免每幀配置陣列與 DOMMatrix
        this._eachPosBuf = new Int8Array(8);
        this._eachSortedBuf = new Int8Array(8);
        this._eachGroupMap = new Map();
        this._eachGroupPool = [];
        this._eachGroupPoolUsed = 0;
        this._tapHoldRenderItems = [];
        this._tapHoldRenderItemCount = 0;
        this._eachLineItems = [];
        this._eachLineItemCount = 0;
        this._frameTransform = { active: false, a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
        this._currentFrameBreakBrightness = 1;
    }


    getSmoothingQuality() {
        if (this._isRenderingVideo) return 'high';
        return this.settings?.lowRes ? 'low' : 'medium';
    }

    getCanvasWH() {
        const w = this.canvas ? this.canvas.width : 0;
        const h = this.canvas ? this.canvas.height : 0;
        const minDim = Math.min(w, h);
        const scale = this.scale || 1;
        const invP = (minDim > 0 && scale > 0) ? (scaleBase / (minDim * scale)) : 1;
        if (!this._canvasWH) {
            this._canvasWH = { width: 0, height: 0, halfWidth: 0, halfHeight: 0 };
        }
        const width = Number.isFinite(w * invP) && w > 0 ? w * invP : scaleBase;
        const height = Number.isFinite(h * invP) && h > 0 ? h * invP : scaleBase;
        this._canvasWH.width = width;
        this._canvasWH.height = height;
        this._canvasWH.halfWidth = width * 0.5;
        this._canvasWH.halfHeight = height * 0.5;
        return this._canvasWH;
    }

    /**
     * 預算座標縮放比例與速度因子，減少重複計算
     */
    updateCanvasMetrics() {
        const w = this.canvas ? this.canvas.width : 0;
        const h = this.canvas ? this.canvas.height : 0;
        const minDim = Math.min(w, h);
        const scale = this.scale || 1;
        this._p = (minDim > 0 && scale > 0) ? (minDim / scaleBase * scale) : 1;
        this._invP = (minDim > 0 && scale > 0) ? (scaleBase / (minDim * scale)) : 1;
        this._hw = Number.isFinite(w * this._invP) ? w * this._invP * 0.5 : scaleBase * 0.5;
        this._hh = Number.isFinite(h * this._invP) ? h * this._invP * 0.5 : scaleBase * 0.5;
        this._cx = w * 0.5;
        this._cy = h * 0.5;

        const speed = this.settings.speed ?? 1;
        const touchSpeed = this.settings.touchSpeed ?? 1;
        this._speedFactor = calcPiecewiseSpeed(speed);
        this._touchSpeedFactor = calcPiecewiseSpeed(touchSpeed);
    }

    resetBaseTransform() {
        this.ctx.setTransform(this._p, 0, 0, this._p, this._cx, this._cy);
    }

    setImages(images) {
        this.images = images;
        this._touchBorderCache = null;
        this._tintCache?.clear();
        this._brightnessCache?.clear();
        this._slideTrackCache?.clear();
        this._middleGlyphCache?.clear();
        this._hanabiSparkleCache?.clear();
        this._hanabiColorBallFast = null;

        // 非同步預解碼 WiFi Break 等多片式貼圖，避免首次播放進入畫面時同步解碼卡頓
        if (images) {
            for (let i = 0; i <= 10; i++) {
                const img = images[`wifi_break_${i}`];
                if (img && typeof img.decode === 'function') {
                    img.decode().catch(() => { });
                }
            }
        }
    }

    /**
     * 優化染色圖片取得方式，採用整數化透明度快取 Key
     */
    getMemoizedTintedImage(imgKeyOrImg, opacity, config) {
        return memoizeTintedImage(this.images, this._tintCache, imgKeyOrImg, opacity, config, true);
    }

    /**
     * 取得調整亮度後的快取圖片，採用 0.05 粒度量化 Key 避免動畫期間重複重繪
     * @param {string|HTMLImageElement|HTMLCanvasElement|OffscreenCanvas} imgKeyOrImg
     * @param {number} [brightness=1] 亮度倍率 (0 = 全黑, 1 = 原圖, > 1 = 提亮)
     */
    getMemoizedBrightnessImage(imgKeyOrImg, brightness = 1) {
        return memoizeBrightenedImage(this.images, this._brightnessCache, imgKeyOrImg, brightness);
    }

    // --- 圖片與皮膚樣式分離選擇器 (Image Selection Helpers) ---

    getArcImage(isMine, isBreak, isDouble, isStar = false) {
        if (isMine) return this.images["MineArc"];
        if (isBreak) return this.images["BreakArc"];
        if (isDouble) return this.images["EachArc"];
        return this.images[isStar ? "SlideArc" : "NormalArc"];
    }

    getEachLineImage(steps) {
        if (steps < 1 || steps > 4 || !this.images) return null;
        return this.images[`EachLine${steps}`] || null;
    }

    isNoteHiddenForEachGuide(s, noteT) {
        return s.type === "hold" ? (-noteT > s.holdDuration) : (noteT <= 0);
    }

    /**
     * 計算同一時刻多個外圈音符對應的 Each 輔助弧線 ({ startPos, steps })
     * 參照 sdgb NoteBase.GetEachAngle 與 NoteGuide.Initialize：
     * - steps 1~3 對應 EachLine1~3 (45°/90°/135° 順時針弧)
     * - steps 4 對應 EachLine4 (180° 對位全環 360°)
     */
    _resolveEachLineSpecFromPositions(posMask, rawPositions, rawCount, outSpec = null) {
        if (!posMask || rawCount < 2) return null;
        const sorted = this._eachSortedBuf;
        let sortedCount = 0;
        for (let p = 1; p <= 8; p++) {
            if (posMask & (1 << p)) {
                sorted[sortedCount++] = p;
            }
        }
        if (sortedCount < 2) return null;

        // 先找最小順時針包覆弧 (maxGap 最大補角)，讓 2 押與 <=180° 的多押一律完整相連且不因書寫順序斷裂
        let maxGap = -1;
        let maxGapIdx = 0;
        for (let i = 0; i < sortedCount; i++) {
            const curr = sorted[i];
            const next = sorted[(i + 1) % sortedCount];
            const gap = (next - curr + 8) % 8;
            if (gap > maxGap) {
                maxGap = gap;
                maxGapIdx = i;
            }
        }

        const result = outSpec || { startPos: 1, steps: 1 };
        const cwSteps = 8 - maxGap;
        const cwStart = sorted[(maxGapIdx + 1) % sortedCount];
        if (cwSteps >= 1 && cwSteps <= 3) {
            result.startPos = cwStart;
            result.steps = cwSteps;
            return result;
        }
        if (cwSteps === 4) {
            result.startPos = 1;
            result.steps = 4;
            return result;
        }

        // 跨越超過 180° 的 3+ 押 (如 1/3/6、1/4/5)：參照 NoteBase.GetEachAngle 由首顆音符起算最大有號角距
        const anchor = rawPositions[rawCount - 1];
        let bestSignedSteps = 0;
        for (let i = rawCount - 2; i >= 0; i--) {
            const delta = (rawPositions[i] - anchor + 8) % 8;
            const signedSteps = (delta <= 4) ? delta : -(8 - delta);
            if (Math.abs(signedSteps) > Math.abs(bestSignedSteps)) {
                bestSignedSteps = signedSteps;
            }
        }
        if (bestSignedSteps === 0) return null;
        if (Math.abs(bestSignedSteps) === 4) {
            result.startPos = 1;
            result.steps = 4;
            return result;
        }
        if (bestSignedSteps > 0) {
            result.startPos = anchor;
            result.steps = bestSignedSteps;
            return result;
        }
        const steps = -bestSignedSteps;
        result.startPos = ((anchor - 1 - steps + 8) % 8) + 1;
        result.steps = steps;
        return result;
    }

    _resolveEachLineSpec(groupNotes, outSpec = null) {
        if (!groupNotes || groupNotes.length < 2) return null;
        let posMask = 0;
        const rawPositions = this._eachPosBuf;
        let rawCount = 0;
        for (let i = 0; i < groupNotes.length; i++) {
            const p = groupNotes[i].pos | 0;
            if (p >= 1 && p <= 8 && !(posMask & (1 << p))) {
                posMask |= (1 << p);
                rawPositions[rawCount++] = p;
                if (rawCount >= 8) break;
            }
        }
        return this._resolveEachLineSpecFromPositions(posMask, rawPositions, rawCount, outSpec);
    }

    getTapImage(isMine, isBreak, isDouble) {
        if (isMine) return this.images[isBreak ? "tap_break_mine" : "tap_mine"];
        if (isBreak) {
            this._tempColorConfig.colorCode = "#fff8a6";
            const br = this.getBreakTint(isBreak, isMine);
            return this.getMemoizedTintedImage("tap_break", br, this._tempColorConfig);
        }
        if (isDouble) return this.images["tap_each"];
        return this.images["tap"];
    }

    getStarImage(isMine, isBreak, isDouble, isMultiple, forceblue = false) {
        const isPink = this.settings.pinkStars && !forceblue;
        const imgKey = isMultiple ?
            (isMine ? (isBreak ? "star_break_double_mine" : "star_mine_double") : (isBreak ? "star_break_double" : (isDouble ? "star_each_double" : (isPink ? "star_pink_double" : "star_double")))) :
            (isMine ? (isBreak ? "star_break_mine" : "star_mine") : (isBreak ? "star_break" : (isDouble ? "star_each" : (isPink ? "star_pink" : "star"))));

        if (isBreak && !isMine) {
            this._tempColorConfig.colorCode = "#fff8a6";
            const br = this.getBreakTint(isBreak, isMine);
            return this.getMemoizedTintedImage(imgKey, br, this._tempColorConfig);
        }
        return this.images[imgKey];
    }

    getHoldImage(isMine, isBreak, isDouble, isOn) {
        const holdImgKey = isOn ?
            (isMine ? (isBreak ? "hold_break_mine_on" : "hold_mine_on") : (isBreak ? "hold_break_on" : (isDouble ? "hold_each_on" : "hold_on"))) :
            (isMine ? (isBreak ? "hold_break_mine" : "hold_mine") : (isBreak ? "hold_break" : (isDouble ? "hold_each" : "hold")));

        if (isBreak && !isMine) {
            this._tempColorConfig.colorCode = "#fff8a6";
            const br = this.getBreakTint(isBreak, isMine);
            return this.getMemoizedTintedImage(holdImgKey, br, this._tempColorConfig);
        }
        return this.images[holdImgKey] || (isMine ? this.images[isBreak ? "hold_break_mine" : "hold_mine"] : null);
    }

    getHoldEndImage(isMine, isBreak, isDouble) {
        if (isMine) return this.images["Hold_Mine_End"];
        if (isBreak) return this.images["Hold_Break_End"];
        if (isDouble) return this.images["Hold_Each_End"];
        return this.images["Hold_End"];
    }

    getTouchBorderImages(isMine, isDouble, isBreak = false) {
        const key = isMine ? (isBreak ? "break_mine" : "mine") : (isBreak ? "break" : (isDouble ? "each" : "normal"));
        if (!this._touchBorderCache) this._touchBorderCache = {};
        if (!this._touchBorderCache[key]) {
            if (isMine && isBreak) {
                this._touchBorderCache[key] = {
                    borderImg: this.images["touch_break_mine_border_2"],
                    borderImg3: this.images["touch_break_mine_border_3"],
                    touchPoint: this.images["touch_break_point_mine"],
                    touchImg: this.images["touch_break_mine"]
                };
            } else if (isMine) {
                this._touchBorderCache[key] = {
                    borderImg: this.images["touch_border_2_mine"],
                    borderImg3: this.images["touch_border_3_mine"],
                    touchPoint: this.images["touch_point_mine"],
                    touchImg: this.images["touch_mine"]
                };
            } else if (isBreak) {
                this._touchBorderCache[key] = {
                    borderImg: this.images["touch_break_border_2"],
                    borderImg3: this.images["touch_break_border_3"],
                    touchPoint: this.images["touch_break_point"],
                    touchImg: this.images["touch_break"]
                };
            } else {
                this._touchBorderCache[key] = {
                    borderImg: this.images[isDouble ? "touch_border_2_each" : "touch_border_2"],
                    borderImg3: this.images[isDouble ? "touch_border_3_each" : "touch_border_3"],
                    touchPoint: this.images[isDouble ? "touch_point_each" : "touch_point"],
                    touchImg: this.images[isDouble ? "touch_each" : "touch"]
                };
            }
        }
        return this._touchBorderCache[key];
    }

    getEXColor(isBreak, isDouble, noteType, isPink = false) {
        if (isBreak) return this.exColor.break;
        if (isDouble) return this.exColor.double;
        return isPink ? this.exColor.tap : (this.exColor[noteType] || this.exColor.tap);
    }

    getBreakTint(isBreak, isMine) {
        if (!isBreak || isMine) return 0;
        return (this._currentFrameBreakTint !== undefined) ? this._currentFrameBreakTint : Math.pow(Math.sin(this.globalTime * -6), 2) * 0.7;
    }

    getNoteSizeScaled(size) {
        if (typeof size === 'number') {
            this._tempSize[0] = size;
            this._tempSize[1] = size;
            return this._tempSize;
        }
        if (size instanceof Array) {
            this._tempSize[0] = size[0];
            this._tempSize[1] = size.length < 2 ? size[0] : size[1];
            return this._tempSize;
        }
        this._tempSize[0] = 1;
        this._tempSize[1] = 1;
        return this._tempSize;
    }

    setContext(ctx) {
        this.canvas = ctx.canvas;
        this.ctx = ctx;
        if (this.ctx) {
            this.ctx.imageSmoothingEnabled = true;
            this.ctx.imageSmoothingQuality = 'high';
        }
        this.updateCanvasMetrics();
        this.invalidateCaches();
    }

    resize(width, height, dpr = 1, force = false) {
        if (!this.canvas || !this.ctx) return false;
        this.dpr = dpr;
        const w = Math.round(width * dpr);
        const h = Math.round(height * dpr);

        const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;
        if (!force && !sizeChanged) {
            return false;
        }

        if (sizeChanged) {
            this.canvas.width = w;
            this.canvas.height = h;
        }

        this.ctx.imageSmoothingEnabled = true;
        this.ctx.imageSmoothingQuality = this.getSmoothingQuality();

        const minDim = Math.min(w, h);
        const p = (minDim > 0 && this.scale > 0) ? (minDim / scaleBase * this.scale) : 1;
        this.ctx.setTransform(p, 0, 0, p, w / 2, h / 2);

        this.updateCanvasMetrics();
        this._canvasWH = null;
        return true;
    }

    invalidateCaches() {
        this._staticBackgroundCache = null;
        this._staticBackgroundCacheParams = null;
        this._sensorShapeCache = null;
        this._sensorTextCache = null;
        this._sensorCacheParams = null;
        this._middleDisplayCanvas = null;
        this._auxPanelCanvas = null;
        this._auxPanelParams = null;
        this._slideTrackCache?.clear();
        this._middleGlyphCache?.clear();
        this._canvasWH = null;
        this._cachedDomOutline = null;
    }

    // --- 核心工具函式 ---

    drawImgAtcenter(img, size, offsetX = 0, offsetY = 0, imgWidthMul = 1, imgHeightMul = 1) {
        return drawImgAtcenter(this.ctx, getFastSprite(img), size, offsetX, offsetY, imgWidthMul, imgHeightMul);
    }

    timeFunction(x) {
        return 0.02160482279616 * x * x * x - 0.07553691072 * x * x + 0.43509924 * x + 0.000250029;
    }

    touchTimeFunction(x) {
        if (x > 10.24938) return 1.62102;
        return 0.000753454 * x * x * x - 0.0298793 * x * x + 0.375038 * x + 0.104685;
    }

    // --- 視覺效果 ---

    /**
     * 支援 Safari 原生 ctx.setAlpha 與標準 ctx.globalAlpha 回退
     * @param {number} alpha
     */
    setAlpha(alpha) {
        if (this.ctx.setAlpha) {
            this.ctx.setAlpha(alpha);
        } else {
            this.ctx.globalAlpha = alpha;
        }
    }

    resolveHitEffectMode() {
        const mode = this.settings?.richHitEffect;
        if (mode === 'off' || mode === false) return 'off';
        if (mode === 'standard' || mode === true) return 'standard';
        if (mode === 'wmcx') return 'wmcx';
        if (this.settings?.drawHitEffect === false) return 'off';
        return 'wmcx';
    }

    shouldDrawHitEffects() {
        return this.resolveHitEffectMode() !== 'off';
    }

    shouldDrawHanabiEffects() {
        return Boolean(this.settings.drawHanabiEffect);
    }

    shouldDrawJudgeEffects() {
        return !!(this.settings && this.settings.showJudge !== false && this.judgeEffects && this.judgeEffects.length > 0);
    }

    hasActiveSensorOverlay() {
        return false;
    }

    drawActiveSensorOverlay() {
        // 供子類（如遊玩模式）覆寫繪製即時輸入感應區高亮
    }

    /**
     * 繪製模擬遊玩虛擬手指及其擴張判定半徑
     */
    drawVirtualFingers(virtualFingers) {
        if (
            !this.settings?.simplayVirtualFinger ||
            this.settings?.simplayShowVirtualFinger === false ||
            !Array.isArray(virtualFingers) ||
            virtualFingers.length === 0
        ) return;
        const { ctx, canvas } = this;
        const wPx = canvas?.width || 0;
        const hPx = canvas?.height || 0;
        if (wPx <= 0 || hPx <= 0) return;

        const p = Math.min(wPx, hPx) / scaleBase * this.scale;
        ctx.save();
        try {
            ctx.setTransform(p, 0, 0, p, wPx * 0.5, hPx * 0.5);
            for (let i = 0; i < virtualFingers.length; i++) {
                const finger = virtualFingers[i];
                if (!finger || !Number.isFinite(finger.x) || !Number.isFinite(finger.y)) continue;
                const r = Math.max(0.8, Number.isFinite(finger.radius) ? finger.radius : 3.6);
                const isButton = Boolean(finger.isButton);
                if (!isButton) {
                    ctx.beginPath();
                    ctx.arc(finger.x, finger.y, r, 0, Math.PI * 2);
                    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
                    ctx.fill();
                    ctx.lineWidth = 0.55;
                    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
                    ctx.stroke();
                }

                const dotR = Math.min(1.1, Math.max(0.55, r * 0.3));
                ctx.beginPath();
                ctx.arc(finger.x, finger.y, dotR, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
                ctx.fill();
            }
        } finally {
            ctx.restore();
        }
    }

    /**
     * 佇列單次打擊波紋特效 (Hit Effect) - 具備同位置去重 (Deduplication)
     */
    queueHitEffect(pos, noteT, judge = null, x = null, y = null, rot = null) {
        if (!this.shouldDrawHitEffects()) return;
        if (!Number.isFinite(noteT)) return;
        if (judge && (judge.grade === 'MISS' || judge === 'MISS')) return;
        const decayTime = this.settings.effectDecayTime || 0.4;
        if (noteT / decayTime < -1 || noteT > 0.05) return;

        let px = x;
        let py = y;
        let r = rot;

        if (pos && noteRefPos[pos - 1]) {
            const posInfo = noteRefPos[pos - 1];
            if (px === null || py === null) {
                px = posInfo.x;
                py = posInfo.y;
            }
            if (r === null || r === undefined) {
                r = posInfo.rot;
            }
        } else {
            if (px === null) px = 0;
            if (py === null) py = 0;
            if (r === null || r === undefined) {
                if (px !== 0 || py !== 0) {
                    r = Math.atan2(py, px) + Math.PI / 2;
                } else {
                    r = 0;
                }
            }
        }

        // --- 同位置去重：防止同一位置重疊繪製多個光圈 ---
        if (pos && pos >= 1 && pos <= 8) {
            const existingIdx = this._hitPosMap[pos];
            if (existingIdx !== -1 && existingIdx < this._hitEffectCount) {
                const existing = this._hitEffectQueue[existingIdx];
                // 保留最新觸發（noteT 更接近 0）的特效
                if (noteT > existing.noteT) {
                    existing.x = px;
                    existing.y = py;
                    existing.rot = r;
                    existing.noteT = noteT;
                    existing.judge = judge || existing.judge;
                }
                return;
            }
        } else {
            const thresholdSq = Math.pow(this.settings.noteBaseSize * 0.5, 2);
            for (let i = 0; i < this._hitEffectCount; i++) {
                const eff = this._hitEffectQueue[i];
                if (eff.type === 'hit') {
                    const dx = eff.x - px;
                    const dy = eff.y - py;
                    if (dx * dx + dy * dy < thresholdSq) {
                        if (noteT > eff.noteT) {
                            eff.x = px;
                            eff.y = py;
                            eff.rot = r;
                            eff.noteT = noteT;
                            eff.judge = judge || eff.judge;
                        }
                        return;
                    }
                }
            }
        }

        let eff = this._hitEffectQueue[this._hitEffectCount];
        if (!eff) {
            eff = { type: 'hit', x: 0, y: 0, rot: 0, noteT: 0, judge: null, pos: 0 };
            this._hitEffectQueue[this._hitEffectCount] = eff;
        }
        eff.type = 'hit';
        eff.x = px;
        eff.y = py;
        eff.rot = r;
        eff.noteT = noteT;
        eff.judge = judge;
        eff.pos = pos || 0;

        if (pos && pos >= 1 && pos <= 8) {
            this._hitPosMap[pos] = this._hitEffectCount;
        }
        this._hitEffectCount++;
    }

    /**
     * 佇列持續按壓波紋特效 (Hold Effect) - 具備同位置去重 (Deduplication)
     */
    queueHoldEffect(pos, noteT, judge = null, x = null, y = null, rot = null) {
        if (!this.shouldDrawHitEffects()) return;
        if (!Number.isFinite(noteT)) return;
        if (judge && (judge.grade === 'MISS' || judge === 'MISS')) return;

        let px = x;
        let py = y;
        let r = rot;

        if (pos && noteRefPos[pos - 1]) {
            const posInfo = noteRefPos[pos - 1];
            if (px === null || py === null) {
                px = posInfo.x;
                py = posInfo.y;
            }
            if (r === null || r === undefined) {
                r = posInfo.rot;
            }
        } else {
            if (px === null) px = 0;
            if (py === null) py = 0;
            if (r === null || r === undefined) {
                if (px !== 0 || py !== 0) {
                    r = Math.atan2(py, px) + Math.PI / 2;
                } else {
                    r = 0;
                }
            }
        }

        // --- 同位置去重：防止同一位置重疊繪製多個波紋 ---
        if (pos && pos >= 1 && pos <= 8) {
            const existingIdx = this._holdPosMap[pos];
            if (existingIdx !== -1 && existingIdx < this._hitEffectCount) {
                const existing = this._hitEffectQueue[existingIdx];
                existing.x = px;
                existing.y = py;
                existing.rot = r;
                existing.noteT = noteT;
                existing.judge = judge || existing.judge;
                return;
            }
        } else {
            const thresholdSq = Math.pow(this.settings.noteBaseSize * 0.5, 2);
            for (let i = 0; i < this._hitEffectCount; i++) {
                const eff = this._hitEffectQueue[i];
                if (eff.type === 'hold') {
                    const dx = eff.x - px;
                    const dy = eff.y - py;
                    if (dx * dx + dy * dy < thresholdSq) {
                        eff.x = px;
                        eff.y = py;
                        eff.rot = r;
                        eff.noteT = noteT;
                        eff.judge = judge || eff.judge;
                        return;
                    }
                }
            }
        }

        let eff = this._hitEffectQueue[this._hitEffectCount];
        if (!eff) {
            eff = { type: 'hold', x: 0, y: 0, rot: 0, noteT: 0, judge: null, pos: 0 };
            this._hitEffectQueue[this._hitEffectCount] = eff;
        }
        eff.type = 'hold';
        eff.x = px;
        eff.y = py;
        eff.rot = r;
        eff.noteT = noteT;
        eff.judge = judge;
        eff.pos = pos || 0;

        if (pos && pos >= 1 && pos <= 8) {
            this._holdPosMap[pos] = this._hitEffectCount;
        }
        this._hitEffectCount++;
    }

    /**
     * 佇列 Touch 單點打擊特效 (Touch Hit Effect) - 具備同位置去重 (Deduplication)
     */
    queueTouchEffect(noteT, judge = null, x = 0, y = 0, rot = null) {
        if (!this.shouldDrawHitEffects()) return;
        if (!Number.isFinite(noteT)) return;
        if (judge && (judge.grade === 'MISS' || judge === 'MISS')) return;

        const duration = 0.25;
        if (noteT < -duration || noteT > 0.05) return;

        const px = Number.isFinite(x) ? x : 0;
        const py = Number.isFinite(y) ? y : 0;
        const thresholdSq = Math.pow((this.settings.noteBaseSize || 11) * 0.5, 2);

        for (let i = 0; i < this._hitEffectCount; i++) {
            const eff = this._hitEffectQueue[i];
            if (eff.type === 'touch') {
                const dx = eff.x - px;
                const dy = eff.y - py;
                if (dx * dx + dy * dy < thresholdSq) {
                    if (noteT > eff.noteT) {
                        eff.x = px;
                        eff.y = py;
                        eff.rot = rot;
                        eff.noteT = noteT;
                        eff.judge = judge || eff.judge;
                    }
                    return;
                }
            }
        }

        let eff = this._hitEffectQueue[this._hitEffectCount];
        if (!eff) {
            eff = { type: 'touch', x: 0, y: 0, rot: 0, noteT: 0, judge: null, pos: 0 };
            this._hitEffectQueue[this._hitEffectCount] = eff;
        }
        eff.type = 'touch';
        eff.x = px;
        eff.y = py;
        eff.rot = rot;
        eff.noteT = noteT;
        eff.judge = judge;
        eff.pos = 0;
        this._hitEffectCount++;
    }

    /**
     * 清空打擊特效佇列與位置去重映射表
     */
    clearHitEffects() {
        this._hitEffectCount = 0;
        this._hitPosMap.fill(-1);
        this._holdPosMap.fill(-1);
    }

    /**
     * 獨立分離的打擊特效渲染通道 (Batch Hit Effects Pass)
     * 在所有音符繪製完成後統一執行，整幀只切換一次混合模式
     */
    drawHitEffects() {
        const mode = this.resolveHitEffectMode();
        if (mode === 'off' || this._hitEffectCount === 0) {
            this.clearHitEffects();
            return;
        }

        const { ctx } = this;
        const count = this._hitEffectCount;
        const queue = this._hitEffectQueue;
        const isStandard = mode === 'standard';

        ctx.save();
        // iOS WebKit 在透明畫布上使用 lighter 會導致 Metal 著色器產生黑塊 (Black Artifacts)，安全回退至 source-over
        ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';

        for (let i = 0; i < count; i++) {
            const eff = queue[i];
            if (eff.type === 'hit') {
                if (isStandard) {
                    this.standardHitEffect(eff.noteT, eff.judge, eff.x, eff.y, eff.rot, true);
                } else {
                    this.simpleHitEffect(eff.noteT, eff.judge, eff.x, eff.y, true);
                }
            } else if (eff.type === 'hold') {
                if (isStandard) {
                    this.standardHoldEffect(eff.noteT, eff.judge, eff.x, eff.y, eff.rot, true);
                } else {
                    this.simpleHoldEffect(eff.noteT, eff.judge, eff.x, eff.y, true);
                }
            } else if (eff.type === 'touch') {
                if (isStandard) {
                    this.standardTouchEffect(eff.noteT, eff.judge, eff.x, eff.y, eff.rot || 0, true);
                } else {
                    this.simpleHitEffect(eff.noteT, eff.judge, eff.x, eff.y, true);
                }
            }
        }

        ctx.restore();
        this.clearHitEffects();
    }

    canSpawnJudgeEffect(note, judgeResult) {
        return !!(this.settings && this.settings.showJudge !== false && note);
    }

    resolveJudgeEffectInfo(note, judgeResult) {
        const isBreak = !!note.isBreak;
        // Script 沒有玩家判定機制，判定等級只保留 CRITICAL_PERFECT 與 PERFECT
        const showCP = (this.settings.showCriticalPerfect !== false);
        const grade = (judgeResult && judgeResult.grade)
            ? (judgeResult.grade === 'PERFECT' ? 'PERFECT' : 'CRITICAL_PERFECT')
            : (showCP ? 'CRITICAL_PERFECT' : 'PERFECT');

        let breakScoreValue = judgeResult ? judgeResult.breakScoreValue : null;
        if (isBreak && (breakScoreValue === undefined || breakScoreValue === null)) {
            if (grade === 'CRITICAL_PERFECT') {
                breakScoreValue = 2600;
            } else {
                breakScoreValue = (judgeResult && judgeResult.breakMultiplier === 0.5) ? 2500 : 2550;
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

    /**
     * 觸發單次打擊判定文字與圖片特效 (globalTime driven)
     * @param {Object} note 擊中的音符
     * @param {Object} judgeResult 判定結果物件 (grade, subGrade, isBreak, breakScoreValue 等)
     * @param {number|null} triggerTime 觸發時的譜面時間 (秒)，若為空則使用 this.globalTime
     */
    spawnJudgeEffect(note, judgeResult = null, triggerTime = null) {
        if (!this.canSpawnJudgeEffect(note, judgeResult)) return;
        let x = 0, y = 0, rot = 0;
        let posKey = null;

        const noteType = note.type;
        const slideType = note.slideType || '';
        const isWifi = !!(note.isWifi || note.slideType === 'w');
        const startPos = note.pos;
        const endPos = note.slideEnd || note.pos;
        const rawContent = note.rawContent || note.slidePath || '';
        const wPaths = note.wPaths;

        if (note.type === 'slide') {
            if (noteRefPos[endPos - 1]) {
                x = noteRefPos[endPos - 1].x;
                y = noteRefPos[endPos - 1].y;
                const rawEndTangent = typeof note.endTangent === 'function'
                    ? note.endTangent.call(note.path)
                    : note.endTangent;
                const pathEndTangent = typeof note.path?.endTangent === 'function'
                    ? note.path.endTangent()
                    : note.path?.endTangent;
                rot = Number.isFinite(rawEndTangent)
                    ? rawEndTangent
                    : (Number.isFinite(pathEndTangent) ? pathEndTangent : 0);
                posKey = endPos;
            }
        } else if (note.type === 'touch') {
            const ref = touchRefPos[note.touchPos] ? touchRefPos[note.touchPos][note.pos - 1] : { x: 0, y: 0 };
            x = ref ? ref.x : 0;
            y = ref ? ref.y : 0;
            rot = ref ? ref.rot : 0;
            posKey = null; // Touch 音符走坐標距離去重
        } else if (noteRefPos[note.pos - 1]) {
            x = noteRefPos[note.pos - 1].x;
            y = noteRefPos[note.pos - 1].y;
            rot = noteRefPos[note.pos - 1].rot;
            posKey = note.pos;
        }

        const { isBreak, grade, breakScoreValue, text } = this.resolveJudgeEffectInfo(note, judgeResult);
        const startTime = (triggerTime !== null && triggerTime !== undefined) ? triggerTime : this.globalTime;
        const duration = noteType === 'slide' ? 0.3 : 0.2; // 300, 200 ms

        const isSlide = (noteType === 'slide');

        const applyEffectFields = (target) => {
            target.note = note;
            target.isSlide = isSlide;
            target.posKey = posKey;
            target.text = text;
            target.isBreak = isBreak;
            target.breakScoreValue = breakScoreValue;
            target.subGrade = judgeResult ? judgeResult.subGrade : null;
            target.grade = grade;
            target.startTime = startTime;
            target.duration = duration;
            target.x = x;
            target.y = y;
            target.rot = rot;
            target.noteType = noteType;
            target.slideType = slideType;
            target.isWifi = isWifi;
            target.startPos = startPos;
            target.endPos = endPos;
            target.rawContent = rawContent;
            target.wPaths = wPaths;
        };

        // --- 同位置去重 (Deduplication) 機制：確保 Slide 與 Tap 互不干擾，且不同 Slide 各自獨立繪製 ---
        let existing = null;
        if (isSlide) {
            // Slide 特效去重：同一個 Slide note 實例重複觸發時覆蓋更新；
            // 不同的 Slide 音符（即使相同 endPos，例如 2-5[4:1]/8-5[4:1]）各自獨立保留並繪製，絕不覆蓋彼此，亦不與 Tap 判定文字互相覆蓋
            for (let i = 0; i < this.judgeEffects.length; i++) {
                const eff = this.judgeEffects[i];
                if (eff.isSlide && eff.note === note) {
                    existing = eff;
                    break;
                }
            }
        } else if (posKey && posKey >= 1 && posKey <= 8) {
            // 非 Slide 音符 (Tap / Hold 等)：防止連打時同一位置重疊繪製多個判定文字 (絕不覆蓋 Slide 特效)
            for (let i = 0; i < this.judgeEffects.length; i++) {
                const eff = this.judgeEffects[i];
                if (!eff.isSlide && eff.posKey === posKey) {
                    existing = eff;
                    break;
                }
            }
        } else {
            // Touch 音符或任意坐標：採用距離平方比對 (阈值設為 noteBaseSize 半徑範圍)
            const thresholdSq = Math.pow((this.settings.noteBaseSize || 11) * 0.75, 2);
            for (let i = 0; i < this.judgeEffects.length; i++) {
                const eff = this.judgeEffects[i];
                if (!eff.isSlide) {
                    const dx = eff.x - x;
                    const dy = eff.y - y;
                    if (dx * dx + dy * dy < thresholdSq) {
                        existing = eff;
                        break;
                    }
                }
            }
        }

        if (existing) {
            // 渲染桶為由後往前走訪，同一幀內較舊音符不可覆蓋較新觸發的判定特效；同一音符重複觸發則維持原進度
            if (startTime < existing.startTime || (startTime === existing.startTime && existing.note === note)) {
                return;
            }
            applyEffectFields(existing);
            return;
        }

        const newEffect = {};
        applyEffectFields(newEffect);
        this.judgeEffects.push(newEffect);

        if (this.judgeEffects.length > 25) {
            this.judgeEffects.shift();
        }
    }

    queueJudgeEffect(note, judgeResult = null, triggerTime = null) {
        if (!note) return;
        const targetT = (triggerTime !== null && triggerTime !== undefined) ? triggerTime : this.globalTime;
        const duration = (note.type === 'slide') ? 0.3 : 0.2;
        const elapsed = this.globalTime - targetT;
        // 若該音符尚未到達觸發時間 (容許 0.05 秒誤差)，或已超過動畫長度，則忽略
        if (elapsed < -0.05 || elapsed > duration) return;
        this.spawnJudgeEffect(note, judgeResult, targetT);
    }

    clearJudgeEffects() {
        if (this.judgeEffects) {
            this.judgeEffects.length = 0;
        }
    }

    /**
     * 依據 MajdataPlay 規範，根據 Slide 類型、起終點與判定等級取得 Slide 專屬 JUST / MISS 圖片 Key
     * 參考來源: MajdataPlay SlideOK.cs, CustomSkin.cs, NoteHelper.cs, NoteLoader.cs
     * @param {Object} eff 特效物件
     * @param {Object} images 圖片資源表
     * @returns {string|null}
     */
    resolveSlideJustImageKeyByGrade(eff, state, showCP, images) {
        const isCritical = (eff.grade === 'CRITICAL_PERFECT');
        return (isCritical && showCP) ? `just_${state}` : `just_${state}_p`;
    }

    getSlideJustImageKey(eff, images) {
        if (!eff || eff.noteType !== 'slide') return null;

        const startPos = Number(eff.startPos || 1);
        const endPos = Number(eff.endPos || eff.startPos || 1);
        const slideType = String(eff.slideType || '');
        const raw = String(eff.rawContent || slideType);
        const showCP = eff.isBreak
            ? ((this.settings.showBreakCriticalPerfect !== false) && (this.settings.showCriticalPerfect !== false))
            : (this.settings.showCriticalPerfect !== false);

        // 1. 判斷 Shape: 'curv', 'str', 'wifi'
        // 參照 SlideRoot.cs EndSlideType / MajdataPlay NoteHelper.GetSlideOKShapeFromSlideType
        let shape = 'str';
        const isWifi = !!(eff.isWifi || slideType === 'w');
        const isCurv = !isWifi && (
            slideType
                ? (slideType === '^' || slideType === '<' || slideType === '>' || slideType.includes('circle'))
                : (raw.includes('^') || raw.includes('<') || raw.includes('>'))
        );

        if (isWifi) {
            shape = 'wifi';
        } else if (isCurv) {
            shape = 'curv';
        } else {
            shape = 'str';
        }

        // 2. 判斷 Direction: R vs L (Wifi 為 U vs D)
        // 參照 MajdataPlay: NoteCreateHelper.DetectJustType(content, out endPos)
        // IsUpperHalf: 7, 8, 1, 2
        // IsRightHalf: 1, 2, 3, 4
        const isUpperHalf = (pos) => (pos === 7 || pos === 8 || pos === 1 || pos === 2);
        const isRightHalf = (pos) => (pos >= 1 && pos <= 4);

        let isJustR = false;
        if (isWifi) {
            isJustR = isUpperHalf(endPos);
        } else if (slideType === '>' || (!slideType && raw.includes('>'))) {
            isJustR = isUpperHalf(startPos);
        } else if (slideType === '<' || (!slideType && raw.includes('<'))) {
            isJustR = !isUpperHalf(startPos);
        } else if (slideType === '^' || (!slideType && raw.includes('^'))) {
            const diff = (endPos - startPos + 8) % 8;
            isJustR = (diff < 4);
        } else {
            // 直線與折線 (-, v, V, s, z, p, q, pp, qq 等)
            isJustR = isRightHalf(endPos);
        }

        const dir = (shape === 'wifi') ? (isJustR ? 'u' : 'd') : (isJustR ? 'r' : 'l');
        const state = `${shape}_${dir}`;

        // 3. 根據 Grade 選擇對應的圖片 Key (由子類可擴充 FAST / LATE / MISS)
        const candidateKey = this.resolveSlideJustImageKeyByGrade(eff, state, showCP, images);
        if (candidateKey && images && images[candidateKey] && !imgNotExists(images[candidateKey])) {
            return candidateKey;
        }
        if (eff.grade === 'MISS') {
            return null;
        }

        const fallbackKey = `just_${state}`;
        if (images && images[fallbackKey] && !imgNotExists(images[fallbackKey])) {
            return fallbackKey;
        }

        return null;
    }

    resolveJudgeTextImageKey(eff) {
        const res = this._tempJudgeImageInfo;
        const isCritical = (eff.grade === 'CRITICAL_PERFECT');
        if (eff.isBreak) {
            const showCP = isCritical && (this.settings.showBreakCriticalPerfect !== false) && (this.settings.showCriticalPerfect !== false);
            if (showCP) {
                res.imgKey = 'judge_text_cPerfect_break';
                res.isBreakFlashing = true;
            } else {
                res.imgKey = 'judge_text_perfect_break';
                res.isBreakFlashing = false;
            }
        } else {
            const showCP = isCritical && (this.settings.showCriticalPerfect !== false);
            res.imgKey = showCP ? 'judge_text_normal' : 'judge_text_perfect';
            res.isBreakFlashing = false;
        }
        return res;
    }

    /**
     * 獨立的打擊判定文字/圖片與閃爍特效渲染通道 (Judge Effects Pass - globalTime driven)
     * @param {number|null} currentTime 當前譜面時間 (秒)，若為空則使用 this.globalTime
     * @param {'all'|'slide'|'nonSlide'} filterMode 指定渲染哪一類判定特效 (Slide 位於音符後層，其餘位於音符前層)
     */
    drawJudgeEffects(currentTime = null, filterMode = 'all') {
        if (!this.shouldDrawJudgeEffects()) return;
        const now = (currentTime !== null && currentTime !== undefined) ? currentTime : this.globalTime;
        const ctx = this.ctx;
        const images = this.images;
        let ctxSaved = false;

        for (let i = this.judgeEffects.length - 1; i >= 0; i--) {
            const eff = this.judgeEffects[i];
            const elapsed = now - eff.startTime;
            const isSlide = eff.noteType === 'slide';
            const isWifiEff = eff.isWifi;
            // 若時間已超過持續時間，或使用者大幅快退 (超過 0.2 秒)，移除該特效
            if (elapsed > eff.duration || elapsed < -0.2) {
                this.judgeEffects.splice(i, 1);
                continue;
            }
            if (filterMode === 'slide' && !isSlide) continue;
            if (filterMode === 'nonSlide' && isSlide) continue;
            if (elapsed < 0) {
                continue; // 尚未到達觸發時間
            }

            if (!ctxSaved) {
                ctx.save();
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctxSaved = true;
            }

            // 先解析圖片 Key，再決定位置偏移與旋轉角度（避免 Slide 專屬圖缺圖退回一般判定文字時被 endTangent 轉歪）
            const slideJustKey = this.getSlideJustImageKey(eff, images);
            let imgKey = null;
            let isBreakFlashing = false;
            let isSlideJust = false;

            if (slideJustKey && images && images[slideJustKey] && !imgNotExists(images[slideJustKey])) {
                imgKey = slideJustKey;
                isSlideJust = true;
                if (eff.isBreak && eff.grade === 'CRITICAL_PERFECT') {
                    isBreakFlashing = false;
                }
            } else {
                const resolved = this.resolveJudgeTextImageKey(eff);
                imgKey = resolved.imgKey;
                isBreakFlashing = resolved.isBreakFlashing;
            }

            const progress = elapsed / eff.duration;
            const alpha = Math.max(0,
                ((progress < 0.375 && isSlide) ?
                    ((progress / 0.375)) :
                    ((1 - progress) < 0.375 ?
                        1 - (progress - 0.625) / 0.375 : 1.0)));
            const distOffset = isSlideJust ? 0 : -8;
            const angle = Math.atan2(eff.y, eff.x);
            const curX = eff.x + (eff.x === 0 && eff.y === 0 ? 0 : Math.cos(angle) * distOffset);
            const curY = eff.y + (eff.x === 0 && eff.y === 0 ? -distOffset : Math.sin(angle) * distOffset);
            const fallbackSlideRot = noteRefPos[(eff.endPos || 1) - 1]?.rot ?? 0;
            const rot = (isSlide && !isSlideJust)
                ? fallbackSlideRot
                : (Number.isFinite(eff.rot) ? eff.rot : fallbackSlideRot);

            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.translate(curX, curY);
            ctx.rotate(rot);

            // 擊中彈出縮放效果 (前 0.07 秒內從 1.25 縮至 1.0)
            const popScale = (progress < 0.375 && !isSlideJust) ? (1.25 - 0.25 * (progress / 0.375)) : 1.0;
            ctx.scale(popScale, popScale);

            const img = (images && imgKey) ? images[imgKey] : null;
            const hasValidImg = img && !imgNotExists(img);

            let judgeWidth = 20.0;
            let judgeHeight = judgeWidth * (82 / 223); // 約 7.35

            if (isSlideJust && hasValidImg) {
                // Slide 專屬素材尺寸依 MajdataPlay 規範：WiFi 寬度約 32，Curv / Str 寬度約 24
                judgeWidth = (isWifiEff ? 37.0 : 24.0) * 1.65;
                judgeHeight = judgeWidth * (img.naturalHeight / img.naturalWidth);
            }

            if (hasValidImg) {
                if (isBreakFlashing && !isSlideJust) {
                    // Break 文字/JUST 閃爍動畫：以 globalTime 驅動高頻閃爍 (約每 0.034 秒切換一次)
                    const normalImg = images ? images[this.settings.showCriticalPerfect !== false ? 'judge_text_normal' : 'judge_text_perfect'] : null;
                    const isFlash = Math.floor(elapsed / 0.03) % 3 === 0;

                    ctx.save();
                    if (isFlash) {
                        ctx.drawImage(img, -judgeWidth / 2, -judgeHeight / 2, judgeWidth, judgeHeight);
                    } else {
                        const altImg = (!isSlideJust && normalImg && !imgNotExists(normalImg)) ? normalImg : img;
                        ctx.drawImage(altImg, -judgeWidth / 2, -judgeHeight / 2, judgeWidth, judgeHeight);
                    }
                    ctx.restore();
                } else {
                    // 僅比對方向段落 (_l / _d)，避免 _late_ 誤觸 _l 導致右側或上側 LATE 圖片被翻轉 180°
                    const slideFlip = isSlideJust && isFlippedSlideJustKey(imgKey);
                    const isCruvSlide = isSlideJust && !!(imgKey && imgKey.includes('curv'));
                    const strSlideOffset = isSlideJust ? this.getSlideOffset(eff, slideFlip, isCruvSlide) : { x: 0, y: 0 };
                    const slideDrawX = isSlideJust ? (!slideFlip * -judgeWidth + (slideFlip - 0.5) * strSlideOffset.x) : -judgeWidth / 2;
                    const slideDrawY = -judgeHeight / 2 + isSlideJust * ((isCruvSlide ? -2.7 : 2) + strSlideOffset.y);
                    ctx.save();
                    ctx.rotate(isSlideJust ? Math.PI * (isWifiEff * 0.5 + slideFlip + isCruvSlide * (slideFlip ? 0.15 : -0.145)) : 0);
                    ctx.drawImage(img, slideDrawX, slideDrawY, judgeWidth, judgeHeight);
                    if (isSlideJust && typeof this.drawSlideJustBreakOverlay === 'function') {
                        this.drawSlideJustBreakOverlay(ctx, eff, img, slideDrawX, slideDrawY, judgeWidth, judgeHeight, elapsed);
                    }
                    ctx.restore();
                }
            }

            // 渲染 FAST / LATE 副標籤
            // 注意：MISS 以及 Slide 專屬 JUST 圖片 (如 just_curv_l_fast_gr，本身已印有 FAST/LATE) 均不繪製副標籤
            const showFastLate = !isSlideJust && (eff.grade !== 'MISS') && (this.settings.showFastLate !== false) && !!eff.subGrade;
            if (showFastLate) {
                const subKey = eff.subGrade === 'FAST' ? 'fast' : 'late';
                const subImg = (images && images[subKey]) ? images[subKey] : null;
                if (subImg && !imgNotExists(subImg)) {
                    const subWidth = 4.8 * 4;
                    const subHeight = subWidth * (82 / 223); // 約 1.76
                    const subY = (judgeHeight / 2) + 0.6;
                    ctx.drawImage(subImg, -subWidth / 2, subY - subHeight / 2, subWidth, subHeight);
                }
            }

            ctx.restore();
        }
        if (ctxSaved) {
            ctx.restore();
        }
    }

    getSlideOffset(eff, flip, cruv) {
        const slideType = eff.slideType;
        const ps = (eff.startPos - eff.endPos + 8) % 8;
        switch (slideType) {
            case 'w': {
                if (flip) return { x: -60, y: -7 };
                return { x: -61, y: 3 };
            }
            case '-': {
                if (ps == 3 || ps == 5) return { x: -1, y: -0.5 };
                return { x: 3, y: -0.5 };
            }
            case 'pp':
            case 'qq':
                return { x: 3, y: -0.5 };
            default:
                return { x: 0, y: 0, rot: 0 };
        }
    }

    simpleHitEffect(noteT, judge = null, x = 0, y = 0, isBatch = false) {
        if (!Number.isFinite(noteT)) return;
        const decayTime = this.settings.effectDecayTime || 0.4;
        const t = noteT / decayTime;
        if (t < -1) return;
        const decayAlpha = Math.min(1, Math.max(0, 1 - Math.max(0, -t)));
        if (decayAlpha <= 0.01) return;

        const baseSize = this.settings.noteBaseSize || 50;
        // iOS WebKit arc 半徑不可小於等於 0 或為負數，否則會拋出 IndexSizeError 或渲染黑塊
        const radius = Math.max(1.0, 0.5 * baseSize * (1 - decayAlpha));
        const lineWidth = Math.max(0.5, 0.25 * baseSize * decayAlpha);

        const safeX = Number.isFinite(x) ? x : 0;
        const safeY = Number.isFinite(y) ? y : 0;

        if (!isBatch) {
            this.ctx.save();
            this.ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
        }

        this.ctx.strokeStyle = getJudgeRgba(judge, 0.9 * decayAlpha);
        this.ctx.lineWidth = lineWidth;
        this.ctx.beginPath();
        this.ctx.arc(safeX, safeY, radius, 0, Math.PI * 2);
        this.ctx.stroke();

        if (!isBatch) {
            this.ctx.restore();
        }
    }

    standardHitEffect(noteT, judge = null, x = 0, y = 0, rot = 0, isBatch = false) {
        if (!Number.isFinite(noteT)) return;
        const decayTime = this.settings.effectDecayTime || 0.4;
        const p = -noteT / decayTime;
        if (p <= 0 || p >= 1) return;

        const alpha = p < 0.125 ? p / 0.125 : (p > 0.67 ? (1 - p) / 0.33 : 1);
        if (alpha <= 0) return;

        const isBreak = typeof judge === 'boolean'
            ? judge
            : !!(judge && (judge.isBreak || judge.grade?.includes?.('BREAK')));
        const img = (isBreak ? this.images.StarEffect : this.images.HexEffect) || this.images.HexEffect || this.images.StarEffect;
        if (!img) return;

        const titimg = this.getMemoizedTintedImage(img, 0.5, "#fffb00");

        const base = this.settings.noteBaseSize;
        const centerSize = base * 2.32598 * Math.pow(p, 0.531406);
        const s1 = base * 1.30475 * Math.pow(p, 0.537346);
        const s2 = s1 * 1.4;

        const rot5 = 5 * p;
        const dis10 = ((((-7.08291 * p + 17.28141) * p - 16.16681) * p + 5.73033) * p - 0.0163808) * 10;
        const ax = Math.cos(rot5) * dis10;
        const ay = Math.sin(rot5) * dis10;

        const ctx = this.ctx;
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = alpha;
        ctx.translate(x, y);
        ctx.rotate(rot + Math.PI * (0.5 + isBreak * 1));

        // 在旋轉後的局部坐標系中直接繪製，完全無需內部重複 save / restore / translate
        this.drawImgAtcenter(titimg, centerSize, 0, 0);
        this.drawImgAtcenter(titimg, s1, ax, ay);
        this.drawImgAtcenter(titimg, s1, -ax, -ay);
        this.drawImgAtcenter(titimg, s2, ax, -ay);
        this.drawImgAtcenter(titimg, s2, -ax, ay);

        ctx.restore();
    }

    standardHoldEffect(noteT, judge = null, x = 0, y = 0, rot = 0, isBatch = false) {
        if (!Number.isFinite(noteT)) return;

        const img = this.images.HoldEffect;
        if (!img || imgNotExists(img) || -noteT < 0.15) return; // 150 ms

        const elapsed = -noteT - 0.15;
        // 每 4 拍（約 266.7ms）發射 3 道波紋並留白 1 拍，對應實機三連光環脈衝節奏
        const stepDuration = 1 / 15;
        const waveDuration = 0.22;
        const latestSlot = Math.floor(elapsed / stepDuration);
        const earliestSlot = Math.max(0, Math.floor((elapsed - waveDuration) / stepDuration));

        const nb = this.settings.noteBaseSize || 11;
        const minSize = nb * 0.85;
        const maxSize = nb * 2.90;
        const colorHex = resolveJudgeColorHex(judge, '#fffb00');
        const titimg = this.getMemoizedTintedImage(img, 0.7, colorHex);
        if (!titimg) return;

        const safeX = Number.isFinite(x) ? x : 0;
        const safeY = Number.isFinite(y) ? y : 0;

        const ctx = this.ctx;
        ctx.save();
        if (!isBatch) {
            ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
        }
        ctx.translate(safeX, safeY);

        for (let slot = earliestSlot; slot <= latestSlot; slot++) {
            if ((slot & 3) === 3) continue;

            const u = (elapsed - slot * stepDuration) / waveDuration;
            if (u <= 0 || u >= 1) continue;

            const fadeIn = u < 0.22 ? (u / 0.22) : 1;
            const fadeOut = u < 0.22 ? 1 : (1 - Math.pow((u - 0.22) / 0.78, 1.15));
            const alpha = 0.95 * fadeIn * fadeOut;
            if (alpha <= 0.01) continue;

            const drawSize = minSize + (maxSize - minSize) * u;
            ctx.globalAlpha = alpha;
            this.drawImgAtcenter(titimg, drawSize, 0, 0);
        }

        ctx.restore();
    }

    /**
     * 繪製 Touch 單點打擊特效（中心光球 + 外環 8 星空心／實心交替 + 內環 4 小空心星）
     */
    standardTouchEffect(noteT, judge = null, x = 0, y = 0, rot = 0, isBatch = false) {
        if (!Number.isFinite(noteT)) return;
        const duration = 0.25;
        const p = Math.max(0, -noteT) / duration;
        if (!Number.isFinite(p) || p >= 1) return;

        const nb = this.settings.noteBaseSize || 11;
        const nbScale = nb / 11;
        const safeX = Number.isFinite(x) ? x : 0;
        const safeY = Number.isFinite(y) ? y : 0;
        const colorHex = resolveJudgeColorHex(judge, '#ffdc1a');
        const rgb = hexToRgb(colorHex);

        const ctx = this.ctx;
        ctx.save();
        if (!isBatch) {
            ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
        }
        ctx.translate(safeX, safeY);
        ctx.rotate(rot);

        function scaleFunction(t) {
            return -51.33921 * Math.pow(t, 4) + 108.11218 * Math.pow(t, 3) - 76.98365 * Math.pow(t, 2) + 19.39951 * t + 1.6458;
        }
        function distanceFunction(t) {
            return -0.283214 * Math.pow(t, 2) + 0.466786 * t + 0.362308;
        }
        function scaleSmallFunction(t) {
            if (t <= 0.56993) return 1.2;
            else return -6.63929 * Math.pow(t, 2) + 7.56786 * t - 0.95;
        }

        // 1. 中心發光光球（0.00 ~ 0.36 迅速擴散並淡出）
        if (p < 0.36) {
            const orbU = p / 0.36;
            const orbEase = 1 - Math.pow(1 - orbU, 2.2);
            const orbRadius = Math.max(1.0, nb * (0.14 + 0.35 * orbEase));
            const orbAlpha = 1 * Math.pow(1 - orbU, 1.2);

            if (orbAlpha > 0.01) {
                const rimR = Math.min(255, Math.round(rgb.r + (255 - rgb.r) * 0.28));
                const rimG = Math.min(255, Math.round(rgb.g + (255 - rgb.g) * 0.28));
                const rimB = Math.min(255, Math.round(rgb.b + (255 - rgb.b) * 0.28));
                const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, orbRadius);
                grad.addColorStop(1, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 1)`);
                grad.addColorStop(0, `rgba(${rimR}, ${rimG}, ${rimB}, 0)`);

                ctx.globalAlpha = orbAlpha;
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(0, 0, orbRadius, 0, TWO_PI);
                ctx.fill();
            }
        }

        // 切換回 source-over 繪製銳利四角星，避免重疊光球時色彩過曝變白
        ctx.globalCompositeOperation = 'source-over';

        const hollowKey = !imgNotExists(this.images?.TouchEffparts_01) ? 'TouchEffparts_01' : null;
        const solidKey = !imgNotExists(this.images?.TouchEffparts_02) ? 'TouchEffparts_02' : null;
        const hollowImg = hollowKey ? this.getMemoizedTintedImage(hollowKey, 0.95, colorHex) : null;
        const solidImg = solidKey ? this.getMemoizedTintedImage(solidKey, 0.95, colorHex) : null;

        const drawTouchStar = (starImg, isHollow, sx, sy, starSize, rot) => {
            if (starSize <= 0.5) return;
            if (starImg && !imgNotExists(starImg)) {
                ctx.save();
                ctx.translate(sx, sy);
                ctx.rotate(rot);
                this.drawImgAtcenter(starImg, starSize, 0, 0);
                ctx.restore();
            }
        };

        // 2. 外環 8 顆空心／實心交替四角星
        const outerDist = nb * distanceFunction(p);
        const innerDist = nb * 0.3;
        const size = scaleFunction(p) * nbScale;
        const sizesmall = scaleSmallFunction(p) * nbScale * 1.5;

        ctx.globalAlpha = 1;
        for (let i = 0; i < 8; i++) {
            const angle = i * (Math.PI * 0.25) - Math.PI / 8;
            const sx = Math.cos(angle) * outerDist;
            const sy = Math.sin(angle) * outerDist;
            const isHollow = (i & 1) === 1;
            drawTouchStar(isHollow ? hollowImg : solidImg, isHollow, sx, sy, size, angle - rot);
        }

        // 3. 內環 4 顆小型空心四角星（中後段於內側浮現並擴散）
        for (let i = 0; i < 8; i++) {
            const angle = i * (Math.PI * 0.25) - Math.PI / 8;
            const sx = Math.cos(angle) * innerDist;
            const sy = Math.sin(angle) * innerDist;
            const isHollow = (i & 1) === 0;
            drawTouchStar(isHollow ? hollowImg : solidImg, isHollow, sx, sy, sizesmall, angle - rot);
        }

        ctx.restore();
    }

    simpleHanabi(noteT, isCenter) {
        const decayTime = this.settings.hanabiEffectDecayTime || 1;
        const t = noteT / decayTime;
        if (t < -1) return;
        const decayAlpha = Math.min(1, Math.max(0, 1 - Math.max(0, -t)));
        if (decayAlpha <= 0.01) return;

        this.ctx.save();
        const ease = (x) => 1 - Math.pow(1 - x, 2);
        const baseSize = this.settings.noteBaseSize || 50;
        const radius = Math.max(1.0, (3 + (isCenter ? 1 : 0)) * baseSize * ease(1 - decayAlpha));

        const color = this.ctx.createLinearGradient(-radius, -radius, radius, radius);
        color.addColorStop(0, "#00D5FF");
        color.addColorStop(0.4, "#FF00FF");
        color.addColorStop(0.8, "#FFD823");
        color.addColorStop(1, "#FFD823");
        const white = this.ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(1.0, radius * 1.3));
        white.addColorStop(0, "#ffffff00");
        white.addColorStop(0.4, "#ffffff00");
        white.addColorStop(0.8, "#ffffff8b");
        white.addColorStop(1, "#ffffff00");

        this.ctx.globalAlpha = decayAlpha;
        this.ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
        this.ctx.fillStyle = white;
        this.ctx.globalAlpha = decayAlpha * 0.8;
        this.ctx.beginPath();
        this.ctx.arc(0, 0, Math.max(1.0, radius * 1.3), 0, Math.PI * 2);
        this.ctx.fill();
        this.ctx.beginPath();
        this.ctx.lineWidth = Math.max(0.5, 1.4 * decayAlpha * baseSize * (1 - ease(Math.max(0, -t))));
        this.ctx.strokeStyle = color;
        this.ctx.arc(0, 0, radius, 0, Math.PI * 2);
        this.ctx.stroke();
        this.ctx.fillStyle = color;
        this.ctx.globalAlpha = decayAlpha * 0.5;
        this.ctx.fill();
        this.ctx.restore();
    }

    richHanabi(noteT) {
        const decayTime = this.settings.hanabiEffectDecayTime || 1.1;
        const t = noteT / decayTime;
        if (t < -1) return;
        const invt = clamp(-t, 0, 1);

        // 整體主生命週期透明度：爆發即顯現，0.72 後隨內洞開啟平滑淡出至 1.0
        const decayAlpha = invt < 0.04
            ? clamp(invt / 0.04, 0, 1)
            : (invt < 0.72 ? 1 : clamp(1 - Math.pow((invt - 0.72) / 0.28, 1.35), 0, 1));
        if (decayAlpha <= 0.005) return;

        const fullRadius = 53;
        const ctx = this.ctx;
        ctx.save();

        const easeOutCubic = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);

        // 15 道條紋自 invt ~0.06 急促向外迸發（0.19 達滿圓），末段 0.80~1.00 內洞快速清場
        const rayProgress = clamp((invt - 0.06) / 0.13, 0, 1);
        const rayRadius = fullRadius * easeOutCubic(rayProgress);
        const rayVisibleAlpha = clamp((invt - 0.055) / 0.04, 0, 1) * decayAlpha;
        const holeProgress = clamp((invt - 0.80) / 0.20, 0, 1);
        const innerHole = 46 * Math.pow(holeProgress, 1.1);

        // --- 1. 底層煙霧盤與柔和外暈（對齊 vid_frame 暗縫中的霧氣紋理） ---
        if (rayRadius > 1 && rayVisibleAlpha > 0.01) {
            const pHole = clamp(innerHole / rayRadius, 0, 1);
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = rayVisibleAlpha * 0.56 * (1 - holeProgress * 0.85);
            const mistCanvas = getHanabiMistCanvas();
            if (mistCanvas) {
                const mistSize = rayRadius * 2;
                ctx.drawImage(mistCanvas, -rayRadius, -rayRadius, mistSize, mistSize);
            }

            ctx.globalAlpha = rayVisibleAlpha * 0.45;
            const mistHaloCanvas = pHole <= 0.02 ? getHanabiMistHaloCanvas() : null;
            if (mistHaloCanvas) {
                const mistSize = rayRadius * 2;
                ctx.drawImage(mistHaloCanvas, -rayRadius, -rayRadius, mistSize, mistSize);
            } else {
                const pMistOuter = Math.max(pHole, 0.86);
                const pMistMid = Math.min(pMistOuter, pHole + 0.18);
                const mistGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, rayRadius);
                mistGrad.addColorStop(0, 'rgba(200, 210, 225, 0)');
                if (pHole > 0.02) {
                    mistGrad.addColorStop(pHole, 'rgba(180, 190, 205, 0)');
                }
                mistGrad.addColorStop(pMistMid, 'rgba(165, 175, 190, 0.16)');
                mistGrad.addColorStop(pMistOuter, 'rgba(220, 228, 240, 0.20)');
                mistGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                ctx.fillStyle = mistGrad;
                ctx.beginPath();
                ctx.arc(0, 0, rayRadius, 0, TWO_PI);
                ctx.fill();
            }

            // --- 2. 15 道高飽和彩虹放射扇條（藍→綠→黃→橘→洋紅 順時針旋轉） ---
            const innerStart = Math.min(rayRadius, innerHole);
            const p1 = clamp(innerStart / rayRadius, 0, 0.96);
            const p2 = Math.min(0.98, Math.max(p1, (innerStart + 10) / rayRadius));
            const p3 = Math.min(0.99, Math.max(p2, 0.76));

            const slices = HANABI_SLICES;
            const tOffset = invt * 0.1;
            const halfSector = HANABI_HALF_SECTOR;

            ctx.globalAlpha = rayVisibleAlpha * 0.92;

            const colorStep = Math.floor(noteT * 6.66);
            for (let sIdx = 0; sIdx < 15; sIdx++) {
                HANABI_SECTOR_COLOR_IDX[sIdx] = (((sIdx - colorStep) % 5) + 5) % 5;
            }

            const wheelCanvas = (p1 <= 0.01 && rayRadius >= 52.99) ? getHanabiWheelCanvas() : null;
            if (wheelCanvas) {
                const wheelRot = (tOffset + colorStep / 15) * TWO_PI;
                ctx.save();
                ctx.rotate(wheelRot);
                ctx.drawImage(wheelCanvas, -rayRadius, -rayRadius, rayRadius * 2, rayRadius * 2);
                ctx.restore();
            } else {
                for (let ci = 0; ci < 5; ci++) {
                    const c = RICH_HANABI_COLOR_DATA[ci];
                    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rayRadius);
                    grad.addColorStop(0, p1 > 0.01 ? c.transparent : c.baseInner);
                    if (p1 > 0.01) {
                        grad.addColorStop(p1, c.transparent);
                    }
                    grad.addColorStop(p2, c.baseMid);
                    grad.addColorStop(p3, c.baseMid);
                    grad.addColorStop(1, c.transparent);
                    HANABI_COLOR_GRADIENTS[ci] = grad;
                    HANABI_SECTOR_COLOR_GROUPS[ci].length = 0;
                }

                for (let sIdx = 0; sIdx < 15; sIdx++) {
                    HANABI_SECTOR_COLOR_GROUPS[HANABI_SECTOR_COLOR_IDX[sIdx]].push(sIdx);
                }

                const rotOffset = tOffset * TWO_PI;
                const cosRot = Math.cos(rotOffset);
                const sinRot = Math.sin(rotOffset);
                for (let ci = 0; ci < 5; ci++) {
                    const group = HANABI_SECTOR_COLOR_GROUPS[ci];
                    if (group.length === 0) continue;
                    ctx.fillStyle = HANABI_COLOR_GRADIENTS[ci];
                    ctx.beginPath();
                    for (let gi = 0; gi < group.length; gi++) {
                        const sec = HANABI_UNIT_SECTORS[group[gi]];
                        ctx.moveTo(0, 0);
                        ctx.lineTo((sec.cos0 * cosRot - sec.sin0 * sinRot) * rayRadius, (sec.cos0 * sinRot + sec.sin0 * cosRot) * rayRadius);
                        ctx.lineTo((sec.cos1 * cosRot - sec.sin1 * sinRot) * rayRadius, (sec.cos1 * sinRot + sec.sin1 * cosRot) * rayRadius);
                        ctx.closePath();
                    }
                    ctx.fill();
                }
            }

            // --- 3. 扇瓣內部點陣波紋（保留原本直角網格 + 正弦波紋大小控制，並按 5 色分批繪製） ---
            const dotPhaseAlpha = clamp((invt - 0.08) / 0.06, 0, 1) * rayVisibleAlpha;
            if (dotPhaseAlpha > 0.01) {
                const innerFeatherEnd = Math.min(rayRadius, innerHole + 14);
                const outerFeatherStart = rayRadius * 0.68;
                const innerRange = innerFeatherEnd - innerHole;
                const outerRange = rayRadius - outerFeatherStart;
                const invInnerRange = innerRange > 0 ? (1 / innerRange) : 0;
                const invOuterRange = outerRange > 0 ? (1 / outerRange) : 0;

                const tPhase = t * Math.PI * 2.2;
                const cosT = Math.cos(tPhase);
                const sinT = Math.sin(tPhase);
                const shiftOffset = (0.5 / slices) - tOffset;

                for (let c = 0; c < 5; c++) {
                    HANABI_GRID_BUCKETS[c].length = 0;
                }

                const dots = HANABI_GRID_DOTS;
                const dotsLen = dots.length;
                for (let i = 0; i < dotsLen; i++) {
                    const dot = dots[i];
                    const dist = dot.dist;
                    if (dist < innerHole) continue;
                    if (dist > rayRadius) break;

                    // 扇瓣切片奇偶過濾：奇數切片（有扇瓣）依對應條紋色分組，偶數切片（空白）跳過
                    let u = dot.u0 + shiftOffset;
                    if (u < 0) u += 1;
                    else if (u >= 1) u -= 1;
                    else if (u < 0 || u >= 1) u = ((u % 1) + 1) % 1;
                    const sliceIdx = Math.min(slices - 1, (u * slices) | 0);
                    if ((sliceIdx & 1) === 0) continue;

                    let size = ((dot.sinD * cosT + dot.cosD * sinT) + 1.2) * 0.5;
                    if (size <= 0.05) continue;

                    if (dist < innerFeatherEnd && invInnerRange > 0) {
                        size *= (dist - innerHole) * invInnerRange; // 內部羽化微縮
                    } else if (dist > outerFeatherStart && invOuterRange > 0) {
                        size *= (rayRadius - dist) * invOuterRange; // 外部羽化微縮
                    }

                    if (size > 0.05) {
                        const cIdx = HANABI_SECTOR_COLOR_IDX[sliceIdx >> 1];
                        HANABI_GRID_BUCKETS[cIdx].push(dot.x, dot.y, size);
                    }
                }

                ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
                ctx.globalAlpha = dotPhaseAlpha * 0.35;

                for (let cIdx = 0; cIdx < 5; cIdx++) {
                    const bucket = HANABI_GRID_BUCKETS[cIdx];
                    if (bucket.length === 0) continue;

                    ctx.fillStyle = RICH_HANABI_COLOR_DATA[cIdx].dotBright;
                    ctx.beginPath();
                    for (let k = 0; k < bucket.length; k += 3) {
                        const dx = bucket[k];
                        const dy = bucket[k + 1];
                        const ds = bucket[k + 2];
                        ctx.moveTo(dx + ds, dy);
                        ctx.arc(dx, dy, ds, 0, TWO_PI);
                    }
                    ctx.fill();
                }
            }
        }

        // --- 4. 雙層同心 ColorBall 彩球與中心耀眼白金核（0.00~0.58 淡出後留小中心光點至 0.85） ---
        const ballPop = easeOutCubic(clamp(invt / 0.05, 0, 1));
        if (invt < 0.58 && !imgNotExists(this.images?.ColorBall)) {
            const outerBallFade = invt < 0.12
                ? clamp(invt / 0.04, 0, 1)
                : clamp(1 - Math.pow((invt - 0.12) / 0.46, 1.35), 0, 1);
            const ballBrightness = invt < 0.25 ? (1.35 - invt * 1.0) : 1.05;
            if (!this._hanabiColorBallFast) {
                this._hanabiColorBallFast = getFastSprite(this.images.ColorBall);
            }
            const baseBallImg = this._hanabiColorBallFast || this.images.ColorBall;
            const ballImg = this.getMemoizedBrightnessImage(baseBallImg, ballBrightness) || baseBallImg;

            if (outerBallFade > 0.01) {
                const outerBallSize = fullRadius * (1.02 + invt * 0.10) * (0.68 + 0.32 * ballPop);
                ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
                ctx.globalAlpha = outerBallFade * 0.92 * decayAlpha;
                this.drawImgAtcenter(ballImg, outerBallSize, 0, 0);
            }

            if (invt < 0.28) {
                const innerPop = easeOutCubic(clamp(invt / 0.04, 0, 1));
                const innerFade = clamp(1 - Math.pow(invt / 0.28, 1.45), 0, 1);
                if (innerFade > 0.01) {
                    const innerBallSize = fullRadius * 0.56 * (0.6 + 0.4 * innerPop);
                    ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
                    ctx.globalAlpha = innerFade * 0.88 * decayAlpha;
                    this.drawImgAtcenter(ballImg, innerBallSize, 0, 0);
                }
            }
        }

        if (invt < 0.86) {
            const coreFade = invt < 0.05
                ? clamp(invt / 0.05, 0, 1)
                : clamp(1 - Math.pow((invt - 0.05) / 0.81, 1.25), 0, 1);
            const coreRadius = invt < 0.42
                ? (16.5 - invt * 24)
                : Math.max(2.0, 6.4 - (invt - 0.42) * 10);
            if (coreFade > 0.01 && coreRadius > 0.5) {
                ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
                ctx.globalAlpha = coreFade * decayAlpha;
                const coreCanvas = getHanabiCoreCanvas();
                if (coreCanvas) {
                    const coreDiameter = coreRadius * 2;
                    ctx.drawImage(coreCanvas, -coreRadius, -coreRadius, coreDiameter, coreDiameter);
                } else {
                    const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, coreRadius);
                    coreGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
                    coreGrad.addColorStop(0.28, 'rgba(255, 246, 175, 0.92)');
                    coreGrad.addColorStop(0.62, 'rgba(255, 195, 220, 0.40)');
                    coreGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                    ctx.fillStyle = coreGrad;
                    ctx.beginPath();
                    ctx.arc(0, 0, coreRadius, 0, TWO_PI);
                    ctx.fill();
                }
            }
        }

        // --- 5. 飛散的閃耀四角星群（前中段爆發主星 + 後段外緣極細點綴） ---
        const solidStarKey = !imgNotExists(this.images?.TouchEffparts_02) ? 'TouchEffparts_02' : null;
        const hollowStarKey = !imgNotExists(this.images?.TouchEffparts_01) ? 'TouchEffparts_01' : solidStarKey;
        ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';

        let sparkleCache = this._hanabiSparkleCache;
        if (solidStarKey && !sparkleCache) {
            sparkleCache = new Map();
            this._hanabiSparkleCache = sparkleCache;
        }

        for (let i = 0; i < HANABI_SPARKLES.length; i++) {
            const sp = HANABI_SPARKLES[i];
            if (invt < sp.lifeStart || invt > sp.lifeEnd) continue;
            const localT = clamp((invt - sp.lifeStart) / (sp.lifeEnd - sp.lifeStart), 0, 1);

            const moveEase = 1 - Math.pow(1 - localT, 2.2);
            const dist = sp.minDist + (sp.maxDist - sp.minDist) * moveEase;
            if (dist > fullRadius * 0.95) continue;

            const scaleCurve = localT < 0.16
                ? (localT / 0.16)
                : clamp(1 - Math.pow((localT - 0.16) / 0.84, 1.8) * 0.55, 0.25, 1);
            const twinkle = 0.65 + 0.35 * Math.sin(localT * TWO_PI * 2.2 + sp.twinklePhase);
            const fadeOut = localT > 0.55 ? clamp(1 - (localT - 0.55) / 0.45, 0, 1) : 1;
            const starAlpha = decayAlpha * twinkle * fadeOut;
            if (starAlpha <= 0.02) continue;

            const sx = sp.cosA * dist;
            const sy = sp.sinA * dist;
            const starSize = sp.size * scaleCurve;

            const baseKey = sp.hollow ? hollowStarKey : solidStarKey;
            let starImg = null;
            if (baseKey) {
                const wantBright = twinkle > 0.9;
                const cacheKey = `${baseKey}|${sp.tint || ''}|${wantBright ? 1 : 0}`;
                starImg = sparkleCache.get(cacheKey);
                if (starImg === undefined) {
                    const tintedOrBase = sp.tint
                        ? this.getMemoizedTintedImage(baseKey, 0.72, sp.tint)
                        : getFastSprite(this.images[baseKey]);
                    if (tintedOrBase) {
                        starImg = wantBright
                            ? (this.getMemoizedBrightnessImage(tintedOrBase, 1.2) || tintedOrBase)
                            : tintedOrBase;
                        starImg = getFastSprite(starImg);
                    } else {
                        starImg = null;
                    }
                    sparkleCache.set(cacheKey, starImg);
                }
            }

            ctx.globalAlpha = starAlpha;
            if (starImg && !imgNotExists(starImg)) {
                const halfStar = starSize * 0.5;
                ctx.drawImage(starImg, sx - halfStar, sy - halfStar, starSize, starSize);
            } else {
                ctx.fillStyle = sp.tint || '#ffffff';
                drawFallbackFourPointStar(ctx, sx, sy, starSize * 0.5);
            }
        }

        ctx.restore();
    }

    simpleHoldEffect(noteT, judge = null, x = 0, y = 0, isBatch = false) {
        if (!Number.isFinite(noteT)) return;
        const t = noteT * -2;
        // 修正負數模運算問題，確保 decayAlpha 永遠在 [0, 1]
        const mod0 = ((t % 1) + 1) % 1;
        const mod1 = (((t + 0.5) % 1) + 1) % 1;
        const decayAlpha = Math.min(1, Math.max(0, 1 - mod0));
        const decayAlpha1 = Math.min(1, Math.max(0, 1 - mod1));

        const baseSize = this.settings.noteBaseSize || 50;
        // iOS WebKit arc 半徑保證大於等於 1.0，防止零半徑除零黑塊與負數拋錯
        const radius = Math.max(1.0, 0.6 * baseSize * (1 - decayAlpha));
        const radius1 = Math.max(1.0, 0.6 * baseSize * (1 - decayAlpha1));

        const safeX = Number.isFinite(x) ? x : 0;
        const safeY = Number.isFinite(y) ? y : 0;

        if (!isBatch) {
            this.ctx.save();
            this.ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
        }

        if (decayAlpha > 0.01) {
            const lineWidth = Math.max(0.5, 0.5 * baseSize * decayAlpha);
            this.ctx.strokeStyle = getJudgeRgba(judge, 0.6 * decayAlpha);
            this.ctx.lineWidth = lineWidth;
            this.ctx.beginPath();
            this.ctx.arc(safeX, safeY, radius, 0, Math.PI * 2);
            this.ctx.stroke();
        }

        if (decayAlpha1 > 0.01) {
            const lineWidth1 = Math.max(0.5, 0.5 * baseSize * decayAlpha1);
            this.ctx.strokeStyle = getJudgeRgba(judge, 0.6 * decayAlpha1);
            this.ctx.lineWidth = lineWidth1;
            this.ctx.beginPath();
            this.ctx.arc(safeX, safeY, radius1, 0, Math.PI * 2);
            this.ctx.stroke();
        }

        if (!isBatch) {
            this.ctx.restore();
        }
    }

    getNoteTransform(noteT, speedMult = 1, size) {
        const sz = this.getNoteSizeScaled(size);
        const speed = (speedMult === 1) ? this._speedFactor : calcPiecewiseSpeed((this.settings.speed ?? 1) * speedMult);
        const progress = noteT * speed;
        const t = 1 - this.timeFunction(progress);
        const displayT = Math.max(this.settings.middleDistance, t);
        const currentScale = t < this.settings.middleDistance
            ? Math.max(0, (t + 0.9) / (0.9 + this.settings.middleDistance))
            : 1;
        if (!this._tempTransform) {
            this._tempTransform = { t: 0, displayT: 0, currentScale: 0, scaleX: 1, scaleY: 1 };
        }
        this._tempTransform.t = t;
        this._tempTransform.displayT = displayT;
        this._tempTransform.currentScale = currentScale;
        this._tempTransform.scaleX = Math.abs(sz[0]);
        this._tempTransform.scaleY = Math.abs(sz[1]);
        return this._tempTransform;
    }

    // --- 渲染流程 ---

    drawFrame(state) {
        const { ctx } = this;
        const {
            globalTime,
            buckets,
            dt,
            showSensor,
            showSensorText,
            activeSensors = null,
            virtualFingers = null,
            playCombo,
            playScore,
            playScoreMinus,
            noteQuantity = {
                tap: 0,
                hold: 0,
                slide: 0,
                touch: 0,
                break: 0
            },
            playScoreRes = {
                tap: 0,
                hold: 0,
                slide: 0,
                touch: 0,
                break: 0,
                score: 0,
                breakScore: 0, invScore: 0
            },
            nowIndex,
            isPlaying,
            playing,
            auxPlayCombo,
            auxPlayScore,
            auxNoteQuantity,
        } = state;

        this.globalTime = globalTime;
        this._currentFrameBreakTint = Math.pow(Math.sin(globalTime * -6), 2) * 0.7;
        this._currentFrameBreakBrightness = 1 + (1 + Math.sin(globalTime * Math.PI * 4)) * 0.25;
        this.playCombo = playCombo;
        this.playScore = playScore;
        this.playScoreMinus = (playScoreMinus !== undefined) ? playScoreMinus : 101;
        this.isPlaying = (isPlaying !== undefined) ? !!isPlaying : (playing !== undefined ? !!playing : false);

        // 若非播放中 (如暫停、更新譜面或拖曳時間軸)，立即清空判定文字特效，避免靜態殘留
        if (!this.isPlaying) {
            this.clearJudgeEffects();
        }

        if (!this.images) return;

        this.currentTouchNotes = buckets.touch || [];
        // 重置 zoneCounts，避免每幀分配新物件
        this._zoneCounts.fill(0);
        for (let idx = 0; idx < this.currentTouchNotes.length; idx++) {
            const n = this.currentTouchNotes[idx];
            const t = n.time - this.globalTime;
            const isActive = n.holdDuration ? (-t <= n.holdDuration) : (t > 0);
            if (isActive) {
                const zoneKey = TOUCH_GROUP_TO_INDEX[n.touchPos] + (n.touchPos === 'C' ? 0 : n.pos - 1);
                this._zoneCounts[zoneKey]++;
            }
        }
        this.drawnBorders.fill(0);

        // 重置 hanabiEffect 狀態，避免每幀分配新物件
        for (let i = 0; i < 33; i++) {
            this.hanabiEffect[i].cleared = true;
            this.hanabiEffect[i].time = -99999;
        }

        // 1. 更新座標指標
        this.updateCanvasMetrics();
        const { _hw: hw, _hh: hh, canvas: { width: w, height: h } } = this;

        const isRenderingVideo = Boolean(this._isRenderingVideo);
        let overlayMetrics = null;
        const getOverlayMetrics = () => {
            if (overlayMetrics) return overlayMetrics;
            const minDim = Math.min(w, h);
            const unitPx = (minDim > 0 && this.scale > 0) ? (minDim / scaleBase * this.scale) : 1;
            const targetRatio = 16 / 9;
            const stageRect = (h > 0 && w / h > targetRatio)
                ? Object.freeze({ x: (w - h * targetRatio) * 0.5, y: 0, width: h * targetRatio, height: h })
                : Object.freeze({ x: 0, y: 0, width: w, height: h });
            overlayMetrics = { unitPx, stageRect };
            return overlayMetrics;
        };
        const runOverlay = (phase) => {
            if (!renderOverlayRegistry.hasOverlays('main', phase, isRenderingVideo)) return;
            const { unitPx, stageRect } = getOverlayMetrics();
            renderOverlayRegistry.run('main', phase, {
                ctx,
                width: w,
                height: h,
                scale: this.scale,
                scaleBase,
                unitPx,
                stageRect,
                globalTime,
                isPlaying: this.isPlaying,
                isRenderingVideo,
                target: 'main',
                phase
            });
        };

        // 2. 清除畫面 (座標系已經 transform 過的話，注意清除範圍)
        if (!state.skipClear) {
            ctx.clearRect(-hw, -hh, w, h);
        }
        runOverlay('afterClear');

        // 3. 煙火特效置於判定線 (Outline)、感應器與音符後方
        if (this.shouldDrawHanabiEffects()) {
            const touchBucket = buckets.touch;
            for (let i = 0; i < touchBucket.length; i++) this.getTouchHanabi(touchBucket[i]);
            this.drawHanabiEffects();
        }

        // 4. 繪製外框輪廓 (若啟用顯示判定線)
        if (this.settings?.showOutline !== false) {
            this.drawOutline();
        }
        runOverlay('beforeNotes');

        // 快取本幀基底變換矩陣，避免內層各音符與箭頭重複呼叫 ctx.getTransform() 配置 DOMMatrix
        const ft = this._frameTransform;
        if (typeof ctx.getTransform === 'function') {
            const m = ctx.getTransform();
            ft.a = m.a; ft.b = m.b; ft.c = m.c; ft.d = m.d; ft.e = m.e; ft.f = m.f;
        } else {
            ft.a = this._p; ft.b = 0; ft.c = 0; ft.d = this._p; ft.e = this._cx; ft.f = this._cy;
        }
        ft.active = true;

        try {
            // 5. 繪製順序優化
            const hasSensorHighlight = this.hasActiveSensorOverlay(activeSensors);
            if (showSensor || showSensorText || hasSensorHighlight) {
                this.drawSensors(showSensor, showSensorText, activeSensors);
            }
            runOverlay('afterSensors');

            // 分數與 Combo 建議改為「動態繪製」而非「快取繪製」，因為變動頻率太高
            this.drawMiddleDisplay();
            runOverlay('afterMiddleDisplay');

            const slideBucket = buckets.slide;

            if (this.settings.showSlideTrack !== false) {
                for (let i = 0; i < slideBucket.length; i++) this.drawSlideTrack(slideBucket[i]);
                for (let i = 0; i < slideBucket.length; i++) this.drawSlideStar(slideBucket[i]);
            }

            // Slide 判定特效獨立通道：先蒐集已完成 Slide 的判定，再置於 Tap/Hold 與導引弧後方繪製（含暫停拖曳時間軸）
            this.prepareSlideJudgeEffects(slideBucket);
            this.drawJudgeEffects(null, 'slide');

            if (buckets.tapnhold && buckets.tapnhold.length > 0) {
                // 先獨立繪製 Arc 與 EachLine (在 Slide 之上、Tap/Hold 之下，且 EachLine 在所有 Arc 之上)，再繪製音符本體
                this.drawTapAndHoldArcs(buckets.tapnhold);
                if (this.settings.showTapHold !== false) {
                    this.drawTapAndHoldList(buckets.tapnhold, true);
                }
            }
            const touchBucket = buckets.touch;
            if (this.settings.showTouch !== false) {
                for (let i = 0; i < touchBucket.length; i++) this.drawTouch(touchBucket[i]);
            }
            runOverlay('afterNoteObjects');

            // 獨立分離的打擊特效層與一般音符判定特效層 (Hit Effects & Non-Slide Judge Pass)
            this.drawHitEffects();
            this.drawJudgeEffects(null, 'nonSlide');
            runOverlay('afterEffects');

            if (this.settings.showBorder !== false) this.drawStaticBackground();
            runOverlay('afterBorder');

            this.drawVirtualFingers(virtualFingers);

            if (this.settings.renderSurroundingAuxiliaryText) this.drawAuxiliaryText(dt, globalTime, auxNoteQuantity ?? noteQuantity, playScoreRes, auxPlayCombo ?? playCombo, auxPlayScore ?? playScore);
            if (this.settings.showUI) this.drawUI(dt, globalTime);
            runOverlay('afterNotes');
        } finally {
            ft.active = false;
        }
    }

    /**
     * 繪製 10 秒影片載入動畫與譜面資訊卡
     */
    drawLoadingIntro({
        t = 0,
        duration = 5,
        backgroundImage = null,
        chartInfo = {},
    } = {}) {
        const levelColors = {
            1: "#248ACA",
            2: "#43C122",
            3: "#FFBA01",
            4: "#FE5963",
            5: "#A356E9",
            6: "#D8D1D6",
            7: "#FF6EFC",
        }
        const levelColorsDark = {
            1: "#155279",
            2: "#287314",
            3: "#996F00",
            4: "#98353B",
            5: "#61338B",
            6: "#E5E5E5",
            7: "#994297",
        }
        const levels = {
            1: 'EASY',
            2: 'BASIC',
            3: 'ADVANCED',
            4: 'EXPERT',
            5: 'MASTER',
            6: 'Re:MASTER',
            7: 'U•TA•GE'
        }
        function getAnimation(t = 0, duration = 1, callback = (progress) => { }) {
            const progress = Math.min(Math.max(t / duration, 0), 1);
            callback(progress);
        }
        function outlineText(ctx, text, x, y) {
            ctx.strokeText(text, x, y);
            ctx.fillText(text, x, y);
        }
        function darkenHexColor(hex, percent) {
            // 移除可能帶有的 # 號
            let cleanHex = hex.replace(/^#/, '');

            // 如果是 3 位數的簡寫 (如 #f00)，擴充成 6 位數 (#ff0000)
            if (cleanHex.length === 3) {
                cleanHex = cleanHex.split('').map(char => char + char).join('');
            }

            // 將 R, G, B 分別轉成十進位數值
            let num = parseInt(cleanHex, 16);
            let r = (num >> 16);
            let g = (num >> 8) & 0x00FF;
            let b = num & 0x0000FF;

            // 計算調暗後的數值，並確保不會小於 0
            const factor = 1 - (percent / 100);
            r = Math.max(0, Math.floor(r * factor));
            g = Math.max(0, Math.floor(g * factor));
            b = Math.max(0, Math.floor(b * factor));

            // 轉回 16 進位字串並補足兩位數
            const toHex = (val) => val.toString(16).padStart(2, '0');

            return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
        }

        const ctx = this.ctx;
        ctx.save();
        this.updateCanvasMetrics();
        this.resetBaseTransform();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.letterSpacing = '0px';
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        ctx.textBaseline = 'alphabetic';
        const { _hw: hw, _hh: hh, canvas: { width: w, height: h } } = this;
        const dur = (duration - t);
        const durInv = duration - dur;

        let img = null;
        if (backgroundImage) {
            if (backgroundImage instanceof HTMLImageElement) {
                if (backgroundImage.complete && backgroundImage.naturalWidth > 0) {
                    img = backgroundImage;
                }
            } else if (backgroundImage instanceof HTMLCanvasElement || (window.ImageBitmap && backgroundImage instanceof ImageBitmap)) {
                img = backgroundImage;
            } else if (backgroundImage instanceof Blob || backgroundImage instanceof File) {
                if (!this._introBlobImgCache || this._introBlobImgCache._blob !== backgroundImage) {
                    if (this._introBlobImgCache && this._introBlobImgCache._url) {
                        URL.revokeObjectURL(this._introBlobImgCache._url);
                    }
                    const url = URL.createObjectURL(backgroundImage);
                    const imgEl = new Image();
                    imgEl._blob = backgroundImage;
                    imgEl._url = url;
                    imgEl.src = url;
                    this._introBlobImgCache = imgEl;
                }
                if (this._introBlobImgCache.complete && this._introBlobImgCache.naturalWidth > 0) {
                    img = this._introBlobImgCache;
                }
            } else if (typeof backgroundImage === 'string') {
                if (!this._introStrImgCache || this._introStrImgCache.src !== backgroundImage) {
                    const imgEl = new Image();
                    imgEl.src = backgroundImage;
                    this._introStrImgCache = imgEl;
                }
                if (this._introStrImgCache.complete && this._introStrImgCache.naturalWidth > 0) {
                    img = this._introStrImgCache;
                }
            }
        }

        if (!img && this.images && this.images['no_image']) {
            img = this.images['no_image'];
        }

        const diffVal = Number(chartInfo.difficulty ?? chartInfo.diff ?? 5);
        let rawChartType = String(chartInfo.chartType || 'custom').toLowerCase();
        if (rawChartType === 'std') rawChartType = 'standard';
        const validChartTypes = new Set(['custom', 'standard', 'dx', 'custom_text', 'none']);
        const chartType = validChartTypes.has(rawChartType) ? rawChartType : 'custom';
        const utagePropText = (diffVal === 7 && chartType !== 'none') ? String(chartInfo.utageProp || '').trim() : '';
        const isNone = chartType === 'none';
        const isCustomText = chartType === 'custom_text';
        const isStandardTop = chartType === 'standard';
        const isFlatTop = isNone || isCustomText;
        const hideDesigner = Boolean(chartInfo.hideDesigner);
        const cardBottomY = hideDesigner ? 18 : 25;

        const cardPath = new Path2D();
        if (isFlatTop) {
            cardPath.arc(16, cardBottomY, 2, 0, Math.PI * 0.5);
            cardPath.arc(-16, cardBottomY, 2, Math.PI * 0.5, Math.PI);
            cardPath.arc(-16, -28, 2, Math.PI, Math.PI * 1.5);
            cardPath.arc(16, -28, 2, Math.PI * 1.5, Math.PI * 2);
            cardPath.closePath();
        } else if (isStandardTop) {
            cardPath.arc(16, cardBottomY, 2, 0, Math.PI * 0.5);
            cardPath.arc(-16, cardBottomY, 2, Math.PI * 0.5, Math.PI);
            cardPath.arc(-16, -28, 2, Math.PI, Math.PI * 1.5);
            cardPath.arc(-2, -32, 2, Math.PI * 0.5, 0, true);
            cardPath.arc(2, -33.5, 2, Math.PI, Math.PI * 1.5);
            cardPath.arc(16, -33.5, 2, Math.PI * 1.5, Math.PI * 2);
            cardPath.closePath();
        } else {
            cardPath.arc(16, cardBottomY, 2, 0, Math.PI * 0.5);
            cardPath.arc(-16, cardBottomY, 2, Math.PI * 0.5, Math.PI * 1);
            cardPath.arc(-16, -33.5, 2, Math.PI * 1, Math.PI * 1.5)
            cardPath.arc(-2, -33.5, 2, Math.PI * 1.5, Math.PI * 2);
            cardPath.arc(2, -32, 2, Math.PI * 1, Math.PI * 0.5, true);
            cardPath.arc(16, -28, 2, Math.PI * 1.5, Math.PI * 2);
            cardPath.closePath();
        }
        const lvPath = new Path2D();
        lvPath.arc(16, -0.5, 2, 0, Math.PI * 0.5);
        lvPath.arc(7.5, 3.5, 2, Math.PI * 1.5, Math.PI * 1, true);
        lvPath.arc(3.5, 5.5 - 0.2, 2, 0, Math.PI * 0.5);
        lvPath.lineTo(18, 7.5 - 0.2);
        lvPath.closePath();
        const capsulePath = new Path2D();
        capsulePath.arc(-2.5, -33, 2, Math.PI * 1.5, Math.PI * 0.5);
        capsulePath.arc(-15.5, -33, 2, Math.PI * 0.5, Math.PI * 1.5);
        capsulePath.closePath();

        ctx.beginPath();
        ctx.arc(0, 0, scaleBase / 2, 0, Math.PI * 2);
        ctx.clip('evenodd');

        if (dur > 0.6) {

            ctx.save();
            ctx.filter = 'blur(10px) brightness(0.8)';
            this.drawImgAtcenter(img, 110);
            ctx.restore();

            ctx.save();
            getAnimation(t, 0.5, (s) => {
                const p = 1 - easeOutQuad(s);
                ctx.globalAlpha = 1 - p;
                ctx.scale(p * 0.3 + 1, p * 0.3 + 1);
            });
            if (hideDesigner) ctx.translate(0, 5);
            const levelColor = levelColors[diffVal] || levelColors[5];
            const levelColorDark = levelColorsDark[diffVal] || levelColorsDark[5];
            const rawLv = String(chartInfo.lv ?? '');
            const lvText = rawLv.replace(/[+?]/g, '');
            const havePlus = rawLv.includes('+');
            const haveQue = rawLv.includes('?');
            const difficultyText = levels[diffVal] || levels[5];
            const isReMaster = diffVal === 6;
            const cardStroke = isReMaster ? '#8C699D' : levelColorDark;
            ctx.strokeStyle = cardStroke;
            ctx.lineWidth = 0.25;
            ctx.stroke(cardPath);

            ctx.save();
            ctx.clip(cardPath);
            ctx.fillStyle = levelColor;
            ctx.fillRect(-20, -50, 40, 100);

            ctx.strokeStyle = isReMaster ? '#CEA3EB' : "rgba(255,255,255,0.3)";
            //ctx.strokeStyle = '#0f0';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(0, -12.5, 17, Math.PI * 0.25, Math.PI * 0.75, true);
            ctx.closePath();
            ctx.stroke();

            ctx.strokeStyle = isReMaster ? '#DAC6EC' : "rgba(255,255,255,0.15)";
            //ctx.strokeStyle = 'red';
            ctx.beginPath();
            ctx.arc(0, -12.5, 15.35, Math.PI * 0.25, Math.PI * 0.75, true);
            ctx.closePath();
            ctx.stroke();

            ctx.fillStyle = "black";
            ctx.fillRect(-15, -27.5, 30, 30);
            ctx.fillStyle = "#093F80";
            ctx.fillRect(-20, 7.5, 40, 5);
            ctx.fillStyle = "#052E5B";
            ctx.fillRect(-20, 12.5, 40, 3.5);
            ctx.fillStyle = hideDesigner ? (isReMaster ? levelColorsDark[6] : levelColor) : "white";
            ctx.fillRect(-20, 16, 40, 15);

            if (isFlatTop) {
                // 平整頂框不佔用卡片內部頂部標籤空間
            } else if (isStandardTop) {
                const stdCapsule = new Path2D();
                stdCapsule.arc(15.5, -33, 2, Math.PI * 1.5, Math.PI * 0.5);
                stdCapsule.arc(2.5, -33, 2, Math.PI * 0.5, Math.PI * 1.5);
                stdCapsule.closePath();

                const grad = ctx.createLinearGradient(0, -35, 0, -31);
                grad.addColorStop(0, '#4ab9ff');
                grad.addColorStop(1, '#269bf3');
                ctx.fillStyle = grad;
                ctx.fill(stdCapsule);

                ctx.save();
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 2.3px title, "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.letterSpacing = '0px';
                ctx.fillText('スタンダード', 9, -32.9);
                ctx.restore();
            } else {
                ctx.fillStyle = "white";
                ctx.fill(capsulePath);
                if (chartType === 'dx') {
                    const dxChars = [
                        { ch: 'で', color: '#FF4B4B' },
                        { ch: 'ら', color: '#FF9E2C' },
                        { ch: 'っ', color: '#FFE000' },
                        { ch: 'く', color: '#8BC34A' },
                        { ch: 'す', color: '#00B4EE' },
                    ];
                    ctx.save();
                    ctx.font = 'bold 2.55px title, "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
                    ctx.textBaseline = 'middle';
                    ctx.textAlign = 'left';
                    ctx.letterSpacing = '0px';
                    const totalW = dxChars.reduce((sum, item) => sum + ctx.measureText(item.ch).width, 0);
                    let cursorX = -9 - totalW / 2;
                    for (const item of dxChars) {
                        ctx.fillStyle = item.color;
                        ctx.strokeStyle = item.color;
                        ctx.lineWidth = 0.3;
                        ctx.fillText(item.ch, cursorX, -32.9);
                        ctx.strokeText(item.ch, cursorX, -32.9);
                        cursorX += ctx.measureText(item.ch).width + 0.05;
                    }
                    ctx.restore();
                } else {
                    ctx.save();
                    ctx.fillStyle = "#093F80";
                    ctx.font = "bold 2.5px title";
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText("CUSTOM", -9, -33);
                    ctx.restore();
                }
            }

            ctx.fillStyle = "white";
            ctx.textBaseline = "alphabetic";
            ctx.font = "normal 1.9px title";
            ctx.textAlign = "center";
            ctx.fillText(chartInfo.title ?? '', 0, 11);
            ctx.font = '1.8px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
            ctx.fillText(chartInfo.artist ?? '', 0, 14.8);
            if (!hideDesigner) {
                ctx.fillStyle = "#093F80";
                ctx.textAlign = "left";
                ctx.font = "1.2px title";
                ctx.fillText("NOTES DESIGNER", -17, 23.5);
                ctx.font = '1.8px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
                ctx.fillText(chartInfo.des ?? chartInfo.designer ?? '', -17, 25.5);
            }

            getAnimation(t, 0.5, (s) => {
                const p = 1 - easeOutQuad(s);
                ctx.globalAlpha = 1 - p;
                if (img && (img instanceof HTMLImageElement || img instanceof HTMLCanvasElement || (window.ImageBitmap && img instanceof ImageBitmap))) {
                    this.drawImgAtcenter(img, 29.8 - p * 10, 0, -12.5);
                }
                ctx.scale(p * 0.3 + 1, p * 0.3 + 1);
            });
            ctx.lineWidth = 0.3;
            ctx.strokeStyle = isReMaster ? '#BB71E4' : levelColor;
            ctx.stroke(lvPath);
            const lvGr = ctx.createLinearGradient(0, 6.5, 0, 1.5);
            lvGr.addColorStop(1, isReMaster ? "#dad4eb8a" : "rgba(255,255,255,0.8)");
            lvGr.addColorStop(0, isReMaster ? "#CEB2E8" : "rgba(255,255,255,0.2)");
            ctx.fillStyle = lvGr;
            ctx.fill(lvPath);
            ctx.textAlign = "center";
            ctx.lineJoin = 'round';
            ctx.font = 'bold 3px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
            ctx.shadowColor = "#000c";
            ctx.lineWidth = 1.1;
            ctx.letterSpacing = "0.2px"
            ctx.shadowBlur = 3;
            ctx.strokeStyle = isReMaster ? 'white' : levelColor;
            ctx.strokeText(difficultyText, -6.4, 6);
            ctx.shadowColor = "transparent";
            ctx.shadowBlur = 0;
            ctx.fillStyle = isReMaster ? "#BB84D0" : "white";
            ctx.strokeStyle = isReMaster ? '#BB84D0' : "white";
            ctx.lineWidth = 0.2;
            outlineText(ctx, difficultyText, -6.4, 6);

            ctx.fillStyle = isReMaster ? "#6A289C" : "white";
            ctx.strokeStyle = isReMaster ? "white" : levelColorDark;
            ctx.letterSpacing = "0px"
            ctx.strokeStyle = levelColorDark;
            ctx.textAlign = "left";
            ctx.lineWidth = 0.4;
            ctx.font = 'bold 2.5px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
            outlineText(ctx, "LV", 6.6, 6.5);
            ctx.textAlign = "center";
            ctx.font = 'bold 5px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
            ctx.letterSpacing = "-0.2px"
            ctx.lineWidth = 0.5;
            outlineText(ctx, lvText, 12, 6.5);
            ctx.font = 'bold 3.6px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
            ctx.textAlign = "left";
            outlineText(ctx, havePlus ? "+" : "", 13.6 + (lvText.length - 1), 3.7);
            outlineText(ctx, haveQue ? "?" : "", 14.8 + (lvText.length - 1), 6.5);
            //outlineText(ctx, chartInfo.lv, 9.5, 6.8);
            ctx.restore(); // 結束卡片內部裁切

            const drawFloatingCapsule = ({
                leftCenterX,
                rightCenterX,
                textCenterX,
                text,
                fillStyle = '#002844',
                strokeStyle = '#38bdf8',
            }) => {
                const extCapsule = new Path2D();
                extCapsule.arc(rightCenterX, -32.75, 2.75, Math.PI * 1.5, Math.PI * 0.5);
                extCapsule.arc(leftCenterX, -32.75, 2.75, Math.PI * 0.5, Math.PI * 1.5);
                extCapsule.closePath();

                ctx.save();
                ctx.fillStyle = fillStyle;
                ctx.fill(extCapsule);
                ctx.strokeStyle = strokeStyle;
                ctx.lineWidth = 0.55;
                ctx.stroke(extCapsule);

                const label = text.trim();
                const fontSize = Math.min(2.8, 14 / Math.max(label.length, 1));
                ctx.fillStyle = '#ffffff';
                ctx.font = `700 ${fontSize}px "Noto Sans TC", "Plus Jakarta Sans", title, sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.letterSpacing = '0px';
                ctx.fillText(label, textCenterX, -32.75);
                ctx.restore();
            };

            if (isCustomText) {
                if (chartInfo.customSubTagEnabled) {
                    const subLabel = (chartInfo.customSubTagText || '').trim() || 'バディ';
                    // 先繪製延伸至右側邊界的子標籤，使左側主膠囊疊壓於其上
                    drawFloatingCapsule({
                        leftCenterX: -3,
                        rightCenterX: 15.25,
                        textCenterX: 9,
                        text: subLabel,
                        fillStyle: '#421307',
                        strokeStyle: '#facc15',
                    });
                }

                const label = (chartInfo.customText || '').trim() || utagePropText || '宴';
                if (label) {
                    drawFloatingCapsule({
                        leftCenterX: -15.25,
                        rightCenterX: -2.75,
                        textCenterX: -9,
                        text: label,
                    });
                }
            }

            ctx.restore();
        }
        function aniCurve1(t) {
            return Math.pow(1 - 2 * t, 4);
        }
        ctx.save();
        if (t < 0.2) {
            getAnimation(t, 0.2, (s) => {
                ctx.rotate(Math.PI * 0.25);
                ctx.fillStyle = "#FFF";
                ctx.fillRect(easeInBack(s) * 50, -50, 50, 100);
                ctx.fillStyle = "#84FEED";
                ctx.fillRect(easeInBack(s) * 20 + 31, -50, 50, 100);
                ctx.fillStyle = "#2DD4ED";
                ctx.fillRect(easeInBack(s) * 10 + 41, -50, 50, 100);
                ctx.rotate(Math.PI);
                ctx.fillStyle = "#FFF";
                ctx.fillRect(easeInBack(s) * 50, -50, 50, 100);
                ctx.fillStyle = "#84FEED";
                ctx.fillRect(easeInBack(s) * 20 + 31, -50, 50, 100);
                ctx.fillStyle = "#2DD4ED";
                ctx.fillRect(easeInBack(s) * 10 + 41, -50, 50, 100);
            });
        }
        ctx.restore();
        if (dur < 0.8 && t < duration) {
            ctx.save();
            getAnimation(0.8 - dur, 0.4, (s) => {
                ctx.rotate(Math.PI * 0.25);
                ctx.fillStyle = "#FFF";
                ctx.fillRect(aniCurve1(s) * 50, -50, 50, 100);
                ctx.fillStyle = "#84FEED";
                ctx.fillRect(aniCurve1(s) * 20 + 31, -50, 50, 100);
                ctx.fillStyle = "#2DD4ED";
                ctx.fillRect(aniCurve1(s) * 10 + 41, -50, 50, 100);
                ctx.rotate(Math.PI);
                ctx.fillStyle = "#FFF";
                ctx.fillRect(aniCurve1(s) * 50, -50, 50, 100);
                ctx.fillStyle = "#84FEED";
                ctx.fillRect(aniCurve1(s) * 20 + 31, -50, 50, 100);
                ctx.fillStyle = "#2DD4ED";
                ctx.fillRect(aniCurve1(s) * 10 + 41, -50, 50, 100);
            });
            ctx.restore();
        }
        ctx.restore();
    }

    drawUI(dt, globalTime) {
        const { ctx } = this;
        const { width: w, height: h } = this.getCanvasWH();

        if (!this._frameHistory) {
            this._frameHistory = new Float32Array(300);
            this._samplesBuffer = new Float32Array(300);
            this._frameIndex = 0;
            this._frameCount = 0;
            this._lastStatsCalcTime = 0;
            this._cachedAvgVal = '---';
            this._cachedLow1Val = '---';
            this._cachedLow01Val = '---';
            this._cachedFpsVal = '---';
        }

        if (dt > 0) {
            this._frameHistory[this._frameIndex] = 1 / dt;
            this._frameIndex = (this._frameIndex + 1) % this._frameHistory.length;
            if (this._frameCount < this._frameHistory.length) {
                this._frameCount++;
            }
        }

        const now = performance.now();
        const needsInitialStats = this._frameCount > 0 && this._cachedAvgVal === '---';
        if (dt === 0) {
            this._cachedFpsVal = 'PAUSE';
        } else if (this._cachedFpsVal === 'PAUSE' || this._cachedFpsVal === '---') {
            this._cachedFpsVal = (1 / dt).toFixed(2);
        }

        // 降低統計重算頻率：每 500ms 計算一次平均與百分位數，其餘幀沿用快取，省去每幀 300 元素陣列複製與排序的昂貴負擔
        if ((now - this._lastStatsCalcTime > 500 || needsInitialStats) && this._frameCount > 0) {
            this._lastStatsCalcTime = now;
            let sum = 0;
            for (let i = 0; i < this._frameCount; i++) {
                sum += this._frameHistory[i];
            }
            this._cachedAvgVal = (sum / this._frameCount).toFixed(2);
            if (dt > 0) {
                this._cachedFpsVal = (1 / dt).toFixed(2);
            }

            // 原地複製到已有緩衝區進行排序，不產生記憶體垃圾
            this._samplesBuffer.set(this._frameHistory.subarray(0, this._frameCount));
            const activeSamples = this._samplesBuffer.subarray(0, this._frameCount);
            activeSamples.sort(); // TypedArray 的原地排序速度極快

            const idx1 = Math.floor(this._frameCount * 0.01);
            const idx01 = Math.floor(this._frameCount * 0.001);
            this._cachedLow1Val = activeSamples[idx1].toFixed(2);
            this._cachedLow01Val = activeSamples[idx01].toFixed(2);
        } else if (dt > 0 && now - this._lastUiTextUpdateTime >= 100) {
            this._cachedFpsVal = (1 / dt).toFixed(2);
        }

        const uiPos = this.settings.showUIPosition || 'top-left';
        const horizPos = uiPos.endsWith('right') ? 'right' : 'left';
        const vertPos = uiPos.startsWith('bottom') ? 'bottom' : 'top';
        const textAlign = horizPos === 'right' ? 'right' : 'left';

        if (!this._uiCacheCanvas) {
            this._uiCacheCanvas = (typeof OffscreenCanvas !== 'undefined')
                ? new OffscreenCanvas(200, 110)
                : document.createElement('canvas');
            this._uiCacheCanvas.width = 200;
            this._uiCacheCanvas.height = 110;
            this._uiCacheCtx = this._uiCacheCanvas.getContext('2d');
            this._lastUiTextUpdateTime = -Infinity;
            this._lastUiTextAlign = textAlign;
        }

        if (this._lastUiTextAlign !== textAlign) {
            this._lastUiTextAlign = textAlign;
            this._lastUiTextUpdateTime = -Infinity;
        }

        if (now - this._lastUiTextUpdateTime >= 100) {
            this._lastUiTextUpdateTime = now;
            const uctx = this._uiCacheCtx;
            if (uctx) {
                uctx.clearRect(0, 0, 200, 110);
                uctx.font = "14px mono, monospace";
                uctx.fillStyle = "rgba(255, 255, 255, 0.85)";
                uctx.textAlign = textAlign;
                uctx.textBaseline = "top";
                const textX = textAlign === 'right' ? 196 : 4;

                const fpsText = `FPS: ${this._cachedFpsVal}`;
                const avgFpsText = `Avg FPS: ${this._cachedAvgVal}`;
                const low1Text = `1% Low: ${this._cachedLow1Val}`;
                const low01Text = `0.1% Low: ${this._cachedLow01Val}`;
                const timeText = `Time: ${globalTime < 0 ? '-' + Math.abs(Math.ceil(globalTime / 60)) : Math.floor(globalTime / 60)}:${Math.abs(globalTime % 60).toFixed(2).padStart(5, '0')}`;

                uctx.fillText(fpsText, textX, 4);
                uctx.fillText(avgFpsText, textX, 24);
                uctx.fillText(low1Text, textX, 44);
                uctx.fillText(low01Text, textX, 64);
                uctx.fillText(timeText, textX, 84);
            }
        }

        const uiWidth = 40;
        const uiHeight = 22;
        const margin = 2;
        const startX = horizPos === 'right' ? (w / 2 - uiWidth - margin) : (-w / 2 + margin);
        const startY = vertPos === 'bottom' ? (h / 2 - uiHeight - margin) : (-h / 2 + margin);
        // 離屏畫布尺寸為 200x110，在邏輯坐標系中以 40x22 比例繪製 (5:1 縮放，高 DPI 銳利清晰)
        ctx.drawImage(this._uiCacheCanvas, startX, startY, uiWidth, uiHeight);
    }

    drawAuxiliaryCredit(x, bottom, align, targetCtx = this.ctx) {
        const ctx = targetCtx;
        ctx.textAlign = align;
        ctx.textBaseline = "bottom";
        ctx.letterSpacing = "0px";
        ctx.font = '2.5px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
        ctx.fillText('Created with', x, bottom - 7);
        ctx.font = '700 4px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
        ctx.fillText('Web mai Chart X', x, bottom - 2);
    }

    drawAuxiliaryCount(count, x, baseline, maxWidth, centered = false, targetCtx = this.ctx) {
        const ctx = targetCtx;
        ctx.font = "5px mono";
        const slash = count.indexOf('/');
        const current = count.slice(0, slash);
        const total = count.slice(slash);
        const currentWidth = ctx.measureText(current).width;
        ctx.font = "2.5px mono";
        const totalWidth = ctx.measureText(total).width;
        const fit = Math.min(1, maxWidth / (currentWidth + totalWidth));
        const left = centered ? x - (currentWidth + totalWidth) * fit / 2 : x;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        ctx.fillText(total, left + currentWidth * fit, baseline, totalWidth * fit);
        ctx.font = "5px mono";
        ctx.fillText(current, left, baseline, currentWidth * fit);
    }

    drawAuxiliaryText(dt, globalTime, noteQuantity, playScoreRes, playCombo, playScore) {
        const { width, height } = this.getCanvasWH();
        const canvasRatio = width / height;
        const aspectRatio = this._isRenderingVideo
            ? canvasRatio
            : (parseCanvasAspectRatio(this.settings.canvasAspectRatio) ?? canvasRatio);
        if (aspectRatio === 1) return;
        const vertical = aspectRatio < 1;
        // 以置中的固定比例版面定位資訊，由畫布裁去超出可視區的內容。
        const w = vertical ? width : height * 16 / 9;
        const h = vertical ? width * 16 / 9 : height;
        const { ctx } = this;
        const allRes = playScoreRes.tap + playScoreRes.hold + playScoreRes.slide + playScoreRes.touch + playScoreRes.break;

        const timeKey = (globalTime < 0 ? -1 : 1) * (Math.round(Math.abs(globalTime) * 100) + 1);
        if (this._lastAuxTimeKey !== timeKey || !this._lastAuxTimeStr) {
            this._lastAuxTimeKey = timeKey;
            this._lastAuxTimeStr = `${globalTime < 0 ? '-' + Math.abs(Math.ceil(globalTime / 60)) : Math.floor(globalTime / 60)}:${Math.abs(globalTime % 60).toFixed(2).padStart(5, '0')}`;
        }

        const radius = scaleBase / 2;
        const top = vertical ? Math.max(-radius - 3 - 15, -h / 2 + 2) : 0;

        const drawStaticPanelTo = (pctx) => {
            pctx.fillStyle = "white";
            this._auxTextList[0] = `${playCombo}/${allRes}`;
            this._auxTextList[1] = "ALL";
            this._auxTextList[2] = `${noteQuantity.break}/${playScoreRes.break}`;
            this._auxTextList[3] = vertical ? "BRK" : "BREAK";
            this._auxTextList[4] = `${noteQuantity.touch}/${playScoreRes.touch}`;
            this._auxTextList[5] = vertical ? "TOH" : "TOUCH";
            this._auxTextList[6] = `${noteQuantity.slide}/${playScoreRes.slide}`;
            this._auxTextList[7] = vertical ? "SLD" : "SLIDE";
            this._auxTextList[8] = `${noteQuantity.hold}/${playScoreRes.hold}`;
            this._auxTextList[9] = vertical ? "HOD" : "HOLD";
            this._auxTextList[10] = `${noteQuantity.tap}/${playScoreRes.tap}`;
            this._auxTextList[11] = "TAP";

            if (vertical) {
                const bottom = Math.min(radius + 3, h / 2 - 23);
                pctx.textAlign = "center";
                pctx.textBaseline = "top";
                pctx.letterSpacing = "0px";
                pctx.font = "4px mono";
                pctx.fillText(`DELUXE Rate: ${playScore.toFixed(4)}%`, 0, top + 10, w - 4);

                const columnWidth = Math.min(w / 6, 24);
                for (let column = 0; column < 6; column++) {
                    const index = 10 - column * 2;
                    const x = (column - 2.5) * columnWidth;
                    pctx.textAlign = "center";
                    pctx.textBaseline = "top";
                    pctx.font = "4px mono";
                    pctx.fillText(this._auxTextList[index + 1], x, bottom, columnWidth - 1);

                    this.drawAuxiliaryCount(this._auxTextList[index], x, bottom + 10, columnWidth - 1, true, pctx);
                }
                this.drawAuxiliaryCredit(0, h / 2, "center", pctx);
                return;
            }

            this.drawAuxiliaryCredit(scaleBase / -2 - 3, h / 2, "right", pctx);

            pctx.textAlign = "left";
            const sp = 6;
            const lil = (this._auxTextList.length * sp - Math.floor(this._auxTextList.length / 2)) / 2 + sp;
            // 分組批次繪製，減少每幀 12 次 ctx.font 切換重解析的開銷
            pctx.font = "bold 4px mono";
            for (let i = 1; i < this._auxTextList.length; i += 2) {
                pctx.fillText(this._auxTextList[i], scaleBase / 2 + 3, lil - i * sp);
            }
            const counterX = scaleBase / 2 + 3;
            const availableWidth = Math.max(1, w / 2 - counterX);
            for (let i = 0; i < this._auxTextList.length; i += 2) {
                this.drawAuxiliaryCount(this._auxTextList[i], counterX, lil - i * sp - 2, availableWidth, false, pctx);
            }
            pctx.textBaseline = "top";
            pctx.textAlign = "right";

            pctx.font = "bold 4px mono";
            pctx.fillText('DX Rate:', scaleBase / -2 - 3, 1);
            pctx.font = "7px mono";
            pctx.fillText(playScore.toFixed(4) + "%", scaleBase / -2 - 3, 8);
        };

        ctx.save();
        ctx.beginPath();
        ctx.rect(-w / 2, -h / 2, w, h);
        ctx.clip();
        if (this._isRenderingVideo && 'textRendering' in ctx) {
            try { ctx.textRendering = 'geometricPrecision'; } catch (_) { }
        }
        ctx.fillStyle = "white";
        ctx.font = "bold 9px mono";
        if (vertical) {
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.letterSpacing = "0px";
            ctx.fillText(this._lastAuxTimeStr, 0, top, w - 4);
        } else {
            ctx.textAlign = "right";
            ctx.textBaseline = "bottom";
            ctx.letterSpacing = "-1px";
            ctx.fillText(this._lastAuxTimeStr, scaleBase / -2 - 5, -1);
        }

        const wPx = this.canvas ? this.canvas.width : 0;
        const hPx = this.canvas ? this.canvas.height : 0;
        const scoreInt = Math.round((playScore ?? 0) * 10000);
        const canUsePanelCache = !this._isRenderingVideo && wPx > 0 && hPx > 0 && typeof document !== 'undefined';

        if (canUsePanelCache) {
            const p = Math.min(wPx, hPx) / scaleBase * this.scale;
            const ap = this._auxPanelParams;
            const panelDirty = !this._auxPanelCanvas || !ap ||
                ap.w !== wPx || ap.h !== hPx || ap.scale !== this.scale ||
                ap.vertical !== vertical || ap.layW !== w || ap.layH !== h ||
                ap.playCombo !== playCombo || ap.allRes !== allRes ||
                ap.tap !== noteQuantity.tap || ap.hold !== noteQuantity.hold ||
                ap.slide !== noteQuantity.slide || ap.touch !== noteQuantity.touch ||
                ap.brk !== noteQuantity.break || ap.scoreInt !== scoreInt ||
                ap.rTap !== playScoreRes.tap || ap.rHold !== playScoreRes.hold ||
                ap.rSlide !== playScoreRes.slide || ap.rTouch !== playScoreRes.touch ||
                ap.rBrk !== playScoreRes.break;

            if (panelDirty) {
                if (!this._auxPanelCanvas) {
                    this._auxPanelCanvas = document.createElement('canvas');
                    this._auxPanelCtx = this._auxPanelCanvas.getContext('2d');
                }
                if (this._auxPanelCanvas.width !== wPx || this._auxPanelCanvas.height !== hPx) {
                    this._auxPanelCanvas.width = wPx;
                    this._auxPanelCanvas.height = hPx;
                }
                const pctx = this._auxPanelCtx;
                if (pctx) {
                    pctx.setTransform(1, 0, 0, 1, 0, 0);
                    pctx.clearRect(0, 0, wPx, hPx);
                    pctx.save();
                    pctx.setTransform(p, 0, 0, p, wPx / 2, hPx / 2);
                    drawStaticPanelTo(pctx);
                    pctx.restore();
                }
                this._auxPanelParams = {
                    w: wPx, h: hPx, scale: this.scale,
                    vertical, layW: w, layH: h,
                    playCombo, allRes,
                    tap: noteQuantity.tap, hold: noteQuantity.hold,
                    slide: noteQuantity.slide, touch: noteQuantity.touch, brk: noteQuantity.break,
                    scoreInt,
                    rTap: playScoreRes.tap, rHold: playScoreRes.hold,
                    rSlide: playScoreRes.slide, rTouch: playScoreRes.touch, rBrk: playScoreRes.break,
                };
            }
            if (this._auxPanelCanvas && this._auxPanelCanvas.width > 0 && this._auxPanelCanvas.height > 0) {
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.drawImage(this._auxPanelCanvas, 0, 0);
            }
        } else {
            drawStaticPanelTo(ctx);
        }

        ctx.restore();
    }

    ensureStaticBackgroundCache() {
        const wPx = this.canvas.width;
        const hPx = this.canvas.height;
        const scale = this.scale;
        if (!wPx || !hPx) return;

        const params = this._staticBackgroundCacheParams;
        if (this._staticBackgroundCache && params && params.w === wPx && params.h === hPx && params.scale === scale) {
            return;
        }

        const cache = this._staticBackgroundCache || document.createElement('canvas');
        if (cache.width !== wPx || cache.height !== hPx) {
            cache.width = wPx;
            cache.height = hPx;
        }
        const cctx = cache.getContext('2d');
        if (cctx) {
            cctx.setTransform(1, 0, 0, 1, 0, 0);
            cctx.clearRect(0, 0, wPx, hPx);
            cctx.imageSmoothingEnabled = true;
            cctx.imageSmoothingQuality = this.getSmoothingQuality();
        }
        const p = Math.min(wPx, hPx) / scaleBase * scale;
        cctx.setTransform(p, 0, 0, p, wPx / 2, hPx / 2);

        cctx.save();
        cctx.beginPath();
        cctx.rect(-wPx, -hPx, wPx * 2, hPx * 2);
        cctx.arc(0, 0, scaleBase / 2, 0, Math.PI * 2);
        cctx.fill('evenodd');
        cctx.restore();

        this._staticBackgroundCache = cache;
        this._staticBackgroundCacheParams = { w: wPx, h: hPx, scale };
    }

    drawStaticBackground() {
        this.ensureStaticBackgroundCache();
        if (!this._staticBackgroundCache) return;

        const { ctx } = this;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = this.getSmoothingQuality();
        ctx.drawImage(this._staticBackgroundCache, 0, 0);
        ctx.restore();
    }

    setOutlineImage(img) {
        this._outlineImage = img;
    }

    getOutlineImage() {
        if (this.images?.outline && !imgNotExists(this.images.outline)) {
            return this.images.outline;
        }
        if (this._outlineImage && !imgNotExists(this._outlineImage)) {
            return this._outlineImage;
        }
        if (this._cachedDomOutline && this._cachedDomOutline.complete && this._cachedDomOutline.naturalWidth > 0) {
            return this._cachedDomOutline;
        }
        if (typeof document !== 'undefined') {
            const domOutline = document.getElementById('canvasOutline');
            if (domOutline && domOutline.complete && domOutline.naturalWidth > 0) {
                this._cachedDomOutline = domOutline;
                return domOutline;
            }
        }
        return null;
    }

    drawOutline() {
        if (this.settings?.showOutline === false) return;
        const img = this.getOutlineImage();
        if (!img) return;

        const { ctx } = this;
        ctx.save();
        this.resetBaseTransform();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = this.getSmoothingQuality();
        const size = scaleBase * 0.905;
        ctx.drawImage(img, -size * 0.5, -size * 0.5, size, size);
        ctx.restore();
    }

    drawMiddleDisplay() {
        const mode = this.settings.middleDisplay;
        if (!mode) return;

        if (!this.canvas || this.canvas.width <= 0 || this.canvas.height <= 0 || !this.scale || this.scale <= 0) {
            return;
        }

        const p = Math.min(this.canvas.width, this.canvas.height) / scaleBase * this.scale;
        if (p <= 0 || !isFinite(p)) return;

        const boxWUnits = 46;
        const boxHUnits = 26;
        const pxW = Math.ceil(boxWUnits * p);
        const pxH = Math.ceil(boxHUnits * p);
        if (pxW <= 0 || pxH <= 0) return;

        const combo = this.playCombo;
        const scoreValue = (mode === 3)
            ? (this.playScoreMinus !== undefined ? this.playScoreMinus : 101)
            : (this.playScore ?? 0);
        const scoreInt = Math.round(scoreValue * 10000);

        const valueChanged = (mode === 1)
            ? (this._lastMiddleCombo !== combo)
            : (this._lastMiddleScoreInt !== scoreInt);

        const isDirty = !this._middleDisplayCanvas ||
            this._lastMiddleMode !== mode ||
            valueChanged ||
            this._lastMiddlePxW !== pxW ||
            this._lastMiddlePxH !== pxH;

        if (isDirty) {
            this._lastMiddleMode = mode;
            this._lastMiddleCombo = combo;
            this._lastMiddleScoreInt = scoreInt;
            this._lastMiddlePxW = pxW;
            this._lastMiddlePxH = pxH;

            if (!this._middleDisplayCanvas) {
                this._middleDisplayCanvas = document.createElement('canvas');
                this._middleDisplayCtx = this._middleDisplayCanvas.getContext('2d');
            }

            if (this._middleDisplayCanvas.width !== pxW || this._middleDisplayCanvas.height !== pxH) {
                this._middleDisplayCanvas.width = pxW;
                this._middleDisplayCanvas.height = pxH;
            }

            const mctx = this._middleDisplayCtx;
            if (mctx) {
                mctx.imageSmoothingEnabled = true;
                mctx.imageSmoothingQuality = this.getSmoothingQuality();
            }
            mctx.clearRect(0, 0, pxW, pxH);
            mctx.save();
            mctx.setTransform(p, 0, 0, p, pxW / 2, pxH / 2);
            this.renderMiddleDisplayToContext(mctx);
            mctx.restore();

            this._middleBoxWUnits = boxWUnits;
            this._middleBoxHUnits = boxHUnits;
        }

        if (!this._middleDisplayCanvas || this._middleDisplayCanvas.width === 0 || this._middleDisplayCanvas.height === 0) {
            return;
        }

        const hw = (this._middleBoxWUnits || boxWUnits) / 2;
        const hh = (this._middleBoxHUnits || boxHUnits) / 2;
        this.ctx.drawImage(this._middleDisplayCanvas, -hw, -hh, this._middleBoxWUnits || boxWUnits, this._middleBoxHUnits || boxHUnits);
    }

    _getMiddleGlyph(text, fontSize, config, cellWidth, p) {
        if (!this._middleGlyphCache) this._middleGlyphCache = new Map();
        const fillStyle = config?.fillStyle || '#FFFFFF';
        const strokeStyle = config?.strokeStyle || '#000000';
        const fontWeight = config?.fontWeight || 'bold';
        const fontFamily = config?.fontFamily || 'combo';
        const fontLoaded = (typeof document !== 'undefined' && document.fonts && document.fonts.status === 'loaded') ? 1 : 0;
        const pQuant = Math.round(p * 10);
        const cwQuant = Math.round(cellWidth * 100);
        const key = `${text}|${fontSize}|${fillStyle}|${strokeStyle}|${fontWeight}|${fontFamily}|${cwQuant}|${pQuant}|${fontLoaded}`;

        let cached = this._middleGlyphCache.get(key);
        if (cached) return cached;

        const wUnits = text.length > 1
            ? (text.length * cellWidth + fontSize * 1.2)
            : Math.max(fontSize * 1.4, cellWidth + 2);
        const hUnits = fontSize * 1.7;
        const pxW = Math.max(1, Math.ceil(wUnits * p));
        const pxH = Math.max(1, Math.ceil(hUnits * p));
        const realWUnits = pxW / p;
        const realHUnits = pxH / p;

        let canvas = null;
        if (typeof OffscreenCanvas !== 'undefined') {
            canvas = new OffscreenCanvas(pxW, pxH);
        } else if (typeof document !== 'undefined') {
            canvas = document.createElement('canvas');
            canvas.width = pxW;
            canvas.height = pxH;
        }
        if (!canvas) return null;

        const gctx = canvas.getContext('2d');
        if (!gctx) return null;
        gctx.setTransform(p, 0, 0, p, pxW / 2, pxH / 2);
        outlineText(gctx, text, 0, 0, fontSize, 0.5, {
            fillStyle,
            strokeStyle,
            fontWeight,
            fontFamily,
            textAlign: 'center',
            textBaseline: 'middle',
            letterSpacing: '0px',
            cellWidth,
        });

        if (this._middleGlyphCache.size >= 128) {
            const oldestKey = this._middleGlyphCache.keys().next().value;
            this._middleGlyphCache.delete(oldestKey);
        }
        cached = { canvas, wUnits: realWUnits, hUnits: realHUnits };
        this._middleGlyphCache.set(key, cached);
        return cached;
    }

    _drawMiddleStringWithSprites(ctx, text, x, y, fontSize, config, p) {
        if (!text) return false;
        const ls = config?.letterSpacing ?? '0px';
        let cellWidth = fontSize * 0.8 + (ls ? fontSize * parseFloat(ls) : 0);
        cellWidth = Math.max(cellWidth, 0);

        if (text === 'COMBO') {
            const sprite = this._getMiddleGlyph('COMBO', fontSize, config, cellWidth, p);
            if (!sprite) return false;
            ctx.drawImage(sprite.canvas, x - sprite.wUnits * 0.5, y - sprite.hUnits * 0.5, sprite.wUnits, sprite.hUnits);
            return true;
        }

        const textAlign = config?.textAlign || 'center';
        let calX = x;
        if (textAlign === 'center') {
            calX = x - ((text.length * cellWidth) / 2);
        } else if (textAlign === 'right') {
            calX = x - (text.length * cellWidth);
        }

        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            const sprite = this._getMiddleGlyph(ch, fontSize, config, cellWidth, p);
            if (!sprite) return false;
            const centerX = calX + (i + 0.5) * cellWidth;
            ctx.drawImage(sprite.canvas, centerX - sprite.wUnits * 0.5, y - sprite.hUnits * 0.5, sprite.wUnits, sprite.hUnits);
        }
        return true;
    }

    renderMiddleDisplayToContext(ctx) {
        const useSprites = !this._isRenderingVideo && this._p > 0 && (typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined');
        const p = this._p;
        ctx.save();
        switch (this.settings.middleDisplay) {
            case 1:
                if (this.playCombo != 0) {
                    const comboStr = `${this.playCombo}`;
                    if (!useSprites || !this._drawMiddleStringWithSprites(ctx, 'COMBO', 0, -7, 4.4, this._middleDisplayConfig1, p)) {
                        outlineText(ctx, 'COMBO', 0, -7, 4.4, 0.5, this._middleDisplayConfig1);
                    }
                    if (!useSprites || !this._drawMiddleStringWithSprites(ctx, comboStr, 0, 0, 7.4, this._middleDisplayConfig2, p)) {
                        outlineText(ctx, comboStr, 0, 0, 7.4, 0.5, this._middleDisplayConfig2);
                    }
                }
                break;
            case 2: // 分數 (101%+)
            case 3: // 分數 (101%-)
                const scoreValue = (this.settings.middleDisplay === 3)
                    ? (this.playScoreMinus !== undefined ? this.playScoreMinus : 101)
                    : (this.playScore ?? 0);
                const trueScore = Math.max(scoreValue, 0).toFixed(4);
                const dotIdx = trueScore.indexOf('.');
                const part0 = dotIdx === -1 ? trueScore : trueScore.substring(0, dotIdx);
                const part1 = dotIdx === -1 ? '' : trueScore.substring(dotIdx + 1);

                let scoreColor = '#4061A8';
                if (trueScore > 80) {
                    scoreColor = '#9E3D2E';
                }
                if (trueScore > 100) {
                    scoreColor = '#99853A';
                }
                this._middleDisplayConfigScore.fillStyle = scoreColor;
                this._middleDisplayConfigDot.fillStyle = scoreColor;
                this._middleDisplayConfigFrac.fillStyle = scoreColor;
                this._middleDisplayConfigPercent.fillStyle = scoreColor;

                if (!useSprites || !this._drawMiddleStringWithSprites(ctx, part0, -1.8, 0, 7.4, this._middleDisplayConfigScore, p)) {
                    outlineText(ctx, part0, -1.8, 0, 7.4, 0.5, this._middleDisplayConfigScore);
                }
                if (!useSprites || !this._drawMiddleStringWithSprites(ctx, '.', -2.3, 0.6, 5, this._middleDisplayConfigDot, p)) {
                    outlineText(ctx, '.', -2.3, 0.6, 5, 0.5, this._middleDisplayConfigDot);
                }
                if (!useSprites || !this._drawMiddleStringWithSprites(ctx, part1, 0, 0.5, 5, this._middleDisplayConfigFrac, p)) {
                    outlineText(ctx, part1, 0, 0.5, 5, 0.5, this._middleDisplayConfigFrac);
                }
                if (!useSprites || !this._drawMiddleStringWithSprites(ctx, '%', 14.4, 1.2, 3, this._middleDisplayConfigPercent, p)) {
                    outlineText(ctx, '%', 14.4, 1.2, 3, 0.5, this._middleDisplayConfigPercent);
                }
                break;
            default:
                break;
        }
        ctx.restore();
    }
    // 建立或確認靜態快取（在最小邊尺寸或 scale 變動時才重建，避免水平伸縮無謂重繪）
    ensureSensorCaches() {
        const wPx = this.canvas.width;
        const hPx = this.canvas.height;
        const scale = this.scale;
        if (!wPx || !hPx) return;
        const dimPx = Math.min(wPx, hPx);
        const p = dimPx / scaleBase * scale;

        const params = this._sensorCacheParams || {};
        if (
            this._sensorShapeCache &&
            params.dim === dimPx &&
            params.scale === scale
        ) {
            return; // 快取仍有效
        }

        // 建立或重用 shapes 快取
        try {
            const shapes = this._sensorShapeCache || document.createElement('canvas');
            if (shapes.width !== dimPx || shapes.height !== dimPx) {
                shapes.width = dimPx;
                shapes.height = dimPx;
            }
            const sctx = shapes.getContext('2d');
            if (sctx) {
                sctx.setTransform(1, 0, 0, 1, 0, 0);
                sctx.clearRect(0, 0, dimPx, dimPx);
                sctx.imageSmoothingEnabled = true;
                sctx.imageSmoothingQuality = this.getSmoothingQuality();
            }
            sctx.setTransform(p, 0, 0, p, dimPx / 2, dimPx / 2);
            sctx.save();
            sctx.beginPath();
            sctx.arc(0, 0, innerCirleBase, 0, Math.PI * 2);
            sctx.closePath();
            sctx.clip();
            sctx.fillStyle = '#80808025';
            sctx.strokeStyle = '#ffffff80';
            touchPaths.forEach(shape => {
                if (shape.type === 'D' || shape.type === 'C1' || shape.type === 'C2') return;
                sctx.lineWidth = 0.3;
                if (shape.type === 'A') {
                    sctx.lineWidth = 0.3;
                    sctx.setLineDash([0.2, 0.6]);
                    sctx.stroke(shape.path);
                } else {
                    sctx.setLineDash([]);
                    sctx.fill(shape.path);
                    sctx.stroke(shape.path);
                }
            });

            sctx.restore();

            // 建立或重用文字快取
            const texts = this._sensorTextCache || document.createElement('canvas');
            if (texts.width !== dimPx || texts.height !== dimPx) {
                texts.width = dimPx;
                texts.height = dimPx;
            }
            const tctx = texts.getContext('2d');
            if (tctx) {
                tctx.setTransform(1, 0, 0, 1, 0, 0);
                tctx.clearRect(0, 0, dimPx, dimPx);
                tctx.imageSmoothingEnabled = true;
                tctx.imageSmoothingQuality = this.getSmoothingQuality();
                if ('textRendering' in tctx) {
                    try { tctx.textRendering = 'geometricPrecision'; } catch (_) { }
                }
            }
            tctx.setTransform(p, 0, 0, p, dimPx / 2, dimPx / 2);
            tctx.save();
            tctx.fillStyle = '#ffffff30';
            tctx.textAlign = "center";
            tctx.textBaseline = "middle";
            ['A', 'B', 'D', 'E'].forEach(type => {
                const positions = touchRefPos[type];
                if (type === 'A') {
                    tctx.font = "bold 5px combo";
                } else {
                    tctx.font = "4px combo";
                }
                for (let i = 0; i < positions.length; i++) {
                    const pos = positions[i];
                    tctx.fillText(`${type}${i + 1}`, pos.x, pos.y);
                }
            });
            tctx.fillText('C', 0, 0);
            tctx.restore();

            this._sensorShapeCache = shapes;
            this._sensorTextCache = texts;
            this._sensorCacheParams = { dim: dimPx, scale };
        } catch (e) {
            console.error('建立傳感器靜態快取失敗:', e);
            this._sensorShapeCache = null;
            this._sensorTextCache = null;
            this._sensorCacheParams = { dim: 0, scale };
        }
    }

    drawSensors(showSensor, showSensorText, activeSensors = null) {
        this.ensureSensorCaches();
        const hasOverlay = this.hasActiveSensorOverlay(activeSensors);
        if (!this._sensorShapeCache && !this._sensorTextCache && !hasOverlay) return;

        const { ctx } = this;
        const dimPx = Math.min(this.canvas.width, this.canvas.height);
        const offsetX = (this.canvas.width - dimPx) * 0.5;
        const offsetY = (this.canvas.height - dimPx) * 0.5;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        try {
            if (showSensor && this._sensorShapeCache) ctx.drawImage(this._sensorShapeCache, offsetX, offsetY);
            if (showSensorText && this._sensorTextCache) ctx.drawImage(this._sensorTextCache, offsetX, offsetY);
            if (hasOverlay) this.drawActiveSensorOverlay(activeSensors);
        } finally {
            ctx.restore();
        }
    }

    /**
     * 高性能融合渲染 (Merged High-Performance Renderer)
     * 1. 單次遍歷 (Single Pass)：零重複計算時間多項式，運算開銷降至最低
     * 2. 極速原生變換：採用 baseTransform + ctx.rotate + ctx.translate
     * 3. Hold 音符優化：徹底消除內部的 4 次 save/restore
     * 4. 特效集中批次：整幀混合模式只切換 1 次 'lighter'
     */
    handleHoldCompletedOrTriggered(s, noteT, posInfo, drawHitEffect) {
        if (-noteT > s.holdDuration) {
            if (drawHitEffect) {
                this.queueHitEffect(s.pos, s.holdDuration + noteT, s);
            }
            if (this.settings.showJudge !== false) {
                this.queueJudgeEffect(s, null, s.time + s.holdDuration);
            }
            return true;
        }
        return false;
    }

    resolveHoldVisualState(s, noteT) {
        const isOn = noteT <= -0.15 && !s.isMine; // 150ms
        const state = this._tempHoldState;
        state.img = this.getHoldImage(s.isMine, s.isBreak, s.isDouble, isOn);
        state.isOn = isOn;
        state.holdJudge = null;
        return state;
    }

    handleTapOrStarCompletedOrTriggered(s, noteT, posInfo, drawHitEffect) {
        if (noteT <= 0) {
            if (drawHitEffect) {
                this.queueHitEffect(s.pos, noteT, s, posInfo.x, posInfo.y);
            }
            if (this.settings.showJudge !== false) {
                this.queueJudgeEffect(s, null, s.time);
            }
            return true;
        }
        return false;
    }

    _prepareTapAndHoldItems(notes) {
        if (!this._tapHoldRenderItems) {
            this._tapHoldRenderItems = [];
        }
        if (!this._eachLineItems) {
            this._eachLineItems = [];
        }
        this._tapHoldRenderItemCount = 0;
        this._eachLineItemCount = 0;
        if (!notes || notes.length === 0) return;

        const globalTime = this.globalTime;
        const md = this.settings.middleDistance;
        const baseSize = this.settings.noteBaseSize;
        const drawHitEffect = this.shouldDrawHitEffects();

        let eachTimeGroups = null;
        if (this.settings.showEachLine !== false && notes.length > 1) {
            eachTimeGroups = this._eachGroupMap || (this._eachGroupMap = new Map());
            eachTimeGroups.clear();
            const pool = this._eachGroupPool || (this._eachGroupPool = []);
            let poolUsed = 0;
            for (let i = 0; i < notes.length; i++) {
                const n = notes[i];
                if (n.isMine) continue;
                const nt = n.time - globalTime;
                if (this.isNoteHiddenForEachGuide(n, nt)) continue;
                const p = n.pos | 0;
                if (p < 1 || p > 8) continue;

                const timeKey = Math.round(n.time * 1000);
                let entry = eachTimeGroups.get(timeKey);
                if (!entry) {
                    entry = pool[poolUsed];
                    if (!entry) {
                        entry = {
                            posMask: 0,
                            rawPositions: new Int8Array(8),
                            rawCount: 0,
                            drawn: false,
                            resolved: false,
                            hasSpec: false,
                            spec: { startPos: 1, steps: 1 }
                        };
                        pool[poolUsed] = entry;
                    }
                    poolUsed++;
                    entry.posMask = 1 << p;
                    entry.rawPositions[0] = p;
                    entry.rawCount = 1;
                    entry.drawn = false;
                    entry.resolved = false;
                    entry.hasSpec = false;
                    eachTimeGroups.set(timeKey, entry);
                } else if (!(entry.posMask & (1 << p))) {
                    entry.posMask |= (1 << p);
                    if (entry.rawCount < 8) {
                        entry.rawPositions[entry.rawCount++] = p;
                    }
                }
            }
            this._eachGroupPoolUsed = poolUsed;
        }

        const pushEachLineForGroup = (s, displayT, currentScale) => {
            if (!eachTimeGroups || s.isMine) return;
            const timeKey = Math.round(s.time * 1000);
            const entry = eachTimeGroups.get(timeKey);
            if (!entry || entry.drawn || entry.rawCount < 2) return;
            entry.drawn = true;
            if (!entry.resolved) {
                entry.resolved = true;
                const resolvedSpec = this._resolveEachLineSpecFromPositions(
                    entry.posMask,
                    entry.rawPositions,
                    entry.rawCount,
                    entry.spec
                );
                entry.hasSpec = Boolean(resolvedSpec);
            }
            if (!entry.hasSpec) return;

            const eachLineImg = this.getEachLineImage(entry.spec.steps);
            if (imgNotExists(eachLineImg)) return;

            const eIdx = this._eachLineItemCount++;
            let eItem = this._eachLineItems[eIdx];
            if (!eItem) {
                eItem = {};
                this._eachLineItems[eIdx] = eItem;
            }
            eItem.img = eachLineImg;
            eItem.steps = entry.spec.steps;
            eItem.startPos = entry.spec.startPos;
            eItem.displayT = displayT;
            eItem.currentScale = currentScale;
        };

        const items = this._tapHoldRenderItems;
        for (let i = 0; i < notes.length; i++) {
            const s = notes[i];
            const isHold = s.type === "hold";
            const noteT = s.time - globalTime;
            const posInfo = noteRefPos[s.pos - 1];

            if (isHold) {
                if (this.handleHoldCompletedOrTriggered(s, noteT, posInfo, drawHitEffect)) {
                    continue;
                }

                const hs = s.hispeed ?? 1;
                const speed = (hs === 1) ? this._speedFactor : calcPiecewiseSpeed((this.settings.speed ?? 1) * hs);
                const t = 1 - this.timeFunction(noteT * speed);

                const t1 = 1 - this.timeFunction((noteT + s.holdDuration) * speed);
                const displayT = Math.min(1, Math.max(md, t));
                const currentScale = t < md ? Math.max(0, (t + 0.9) / (0.9 + md)) : 1;
                const size = baseSize * currentScale;
                const sizeOffset = (t < md) ? 0 :
                    Math.max(0, Math.min(1 - md, (t - t1), (1 - t1), (t - md)) / (1 - md) * ((27.15 * (1 - md)) / baseSize)); // 20.35
                const holdState = this.resolveHoldVisualState(s, noteT);
                if (!holdState.img) continue;

                const idx = this._tapHoldRenderItemCount++;
                let item = items[idx];
                if (!item) {
                    item = {};
                    items[idx] = item;
                }
                item.s = s;
                item.isHold = true;
                item.noteT = noteT;
                item.posInfo = posInfo;
                item.displayT = displayT;
                item.currentScale = currentScale;
                item.t1 = t1;
                item.size = size;
                item.sizeOffset = sizeOffset;
                item.img = holdState.img;
                item.isOn = holdState.isOn;
                item.holdJudge = holdState.holdJudge;
                item.arcimg = this.getArcImage(s.isMine, s.isBreak, s.isDouble, false);
                item.endimg = this.getHoldEndImage(s.isMine, s.isBreak, s.isDouble);
                pushEachLineForGroup(s, displayT, currentScale);
            } else {
                if (this.handleTapOrStarCompletedOrTriggered(s, noteT, posInfo, drawHitEffect)) {
                    continue;
                }

                const tr = this.getNoteTransform(noteT, s.hispeed, s.size);
                const isStar = !!s.isStar;
                const idx = this._tapHoldRenderItemCount++;
                let item = items[idx];
                if (!item) {
                    item = {};
                    items[idx] = item;
                }
                item.s = s;
                item.isHold = false;
                item.noteT = noteT;
                item.posInfo = posInfo;
                item.displayT = tr.displayT;
                item.currentScale = tr.currentScale;
                item.size = baseSize * tr.currentScale;
                item.scaleX = tr.scaleX;
                item.scaleY = tr.scaleY;
                item.isStar = isStar;
                item.arcimg = this.getArcImage(s.isMine, s.isBreak, s.isDouble, isStar);
                pushEachLineForGroup(s, tr.displayT, tr.currentScale);
            }
        }
    }

    drawTapAndHoldArcs(notes) {
        const showNoteArc = this.settings?.showNoteArc !== false;
        const showTapHold = this.settings?.showTapHold !== false;
        if (!showNoteArc && !showTapHold) {
            this._tapHoldRenderItemCount = 0;
            this._eachLineItemCount = 0;
            return;
        }
        this._prepareTapAndHoldItems(notes);
        const count = this._tapHoldRenderItemCount || 0;
        const eachCount = this._eachLineItemCount || 0;
        if (count === 0 && eachCount === 0) return;

        const ctx = this.ctx;
        const items = this._tapHoldRenderItems;
        const ft = this._frameTransform;
        let a, b, c, d, e, f;
        if (ft && ft.active) {
            a = ft.a; b = ft.b; c = ft.c; d = ft.d; e = ft.e; f = ft.f;
        } else {
            const m = ctx.getTransform();
            a = m.a; b = m.b; c = m.c; d = m.d; e = m.e; f = m.f;
        }

        let lastAlpha = 1;
        // Pass 1: 先繪製所有 Arc（依設定決定是否顯示引導線）
        if (showNoteArc) {
            for (let i = 0; i < count; i++) {
                const item = items[i];
                const arcimg = item.arcimg;
                if (!arcimg) continue;

                const currentScale = item.currentScale;
                if (currentScale !== lastAlpha) {
                    ctx.globalAlpha = currentScale;
                    lastAlpha = currentScale;
                }
                ctx.rotate(item.posInfo.rot);
                this.drawImgAtcenter(arcimg, item.displayT * innerCirleBase * 2.25);
                ctx.setTransform(a, b, c, d, e, f);
            }
        }

        // Pass 2: 再繪製所有 EachLine，確保全部 EachLine 位於所有 Arc 之上、Tap/Hold 之下
        if (showTapHold) {
            const eachItems = this._eachLineItems;
            for (let i = 0; i < eachCount; i++) {
                const eItem = eachItems[i];
                const currentScale = eItem.currentScale;
                if (currentScale !== lastAlpha) {
                    ctx.globalAlpha = currentScale;
                    lastAlpha = currentScale;
                }
                const rotAngle = (eItem.steps === 4) ? 0 : ((eItem.startPos - 1) * (Math.PI / 4));
                if (rotAngle !== 0) ctx.rotate(rotAngle);
                // EachLine1~4.png 為 980x980 紋理且圓環半徑約 479.5px，以 980/479.5 倍縮放對齊 innerCirleBase
                this.drawImgAtcenter(eItem.img, eItem.displayT * innerCirleBase * (980 / 479.5));
                ctx.setTransform(a, b, c, d, e, f);
            }
        }

        if (lastAlpha !== 1) {
            ctx.globalAlpha = 1;
        }
    }

    drawTapAndHoldList(notes, usePrepared = false) {
        if (!notes || notes.length === 0 || this.settings?.showTapHold === false) return;

        if (!usePrepared) {
            this.drawTapAndHoldArcs(notes);
        }

        const count = this._tapHoldRenderItemCount || 0;
        if (count === 0) return;

        const ctx = this.ctx;
        const globalTime = this.globalTime;
        const md = this.settings.middleDistance;
        const drawHitEffect = this.shouldDrawHitEffects();
        const rotateStars = this.settings.rotateStars;
        const pinkStars = this.settings.pinkStars;
        const frameBreakBri = this._currentFrameBreakBrightness !== undefined
            ? this._currentFrameBreakBrightness
            : (1 + (1 + Math.sin(globalTime * Math.PI * 4)) * 0.25);
        const items = this._tapHoldRenderItems;
        const ft = this._frameTransform;
        let a, b, c, d, e, f;
        if (ft && ft.active) {
            a = ft.a; b = ft.b; c = ft.c; d = ft.d; e = ft.e; f = ft.f;
        } else {
            const m = ctx.getTransform();
            a = m.a; b = m.b; c = m.c; d = m.d; e = m.e; f = m.f;
        }

        for (let i = 0; i < count; i++) {
            const item = items[i];
            const s = item.s;
            const noteT = item.noteT;
            const posInfo = item.posInfo;
            const displayT = item.displayT;
            const size = item.size;

            if (item.isHold) {
                const { t1, sizeOffset, img, isOn, holdJudge, endimg } = item;
                const breakAddon = (s.isBreak && !s.isMine && noteT > 0) ? (frameBreakBri - 1) : 0;
                const onAddon = isOn ? (0.25 * (1 + Math.sin((-0.15 - noteT) * 8 * Math.PI - 0.5 * Math.PI))) : 0;
                const bri = breakAddon + onAddon;
                const brImg = bri > 0 ? getBrightenedImage(img, 1 + bri) : img;

                // Hold 尾端
                if (t1 > md && endimg) {
                    ctx.translate(posInfo.x * t1, posInfo.y * t1);
                    this.drawImgAtcenter(endimg, size * 0.65);
                    ctx.setTransform(a, b, c, d, e, f);
                }

                // Hold 本體
                ctx.translate(posInfo.x * displayT, posInfo.y * displayT);
                ctx.rotate(posInfo.rot);

                ctx.drawImage(brImg, 0, 0, 122, 55, -size * 0.5, -size * 1.64 * 0.35, size, size * 1.64 * 0.275);
                ctx.drawImage(brImg, 0, 55, 122, 90, -size * 0.5, -size * 1.64 * 0.0785, size, size * 1.64 * (0.18 + sizeOffset));
                ctx.drawImage(brImg, 0, 145, 122, 55, -size * 0.5, size * 1.64 * (0.09 + sizeOffset), size, size * 1.64 * 0.275);

                if (s.isEx) {
                    this._tempColorConfig.colorCode = this.getEXColor(s.isBreak, s.isDouble, "tap");
                    const ex = this.getMemoizedTintedImage("hold_ex", 0.6, this._tempColorConfig);
                    if (ex) {
                        ctx.drawImage(ex, 0, 0, 122, 55, -size * 0.5, -size * 1.64 * 0.35, size, size * 1.64 * 0.275);
                        ctx.drawImage(ex, 0, 55, 122, 90, -size * 0.5, -size * 1.64 * 0.0785, size, size * 1.64 * (0.17 + sizeOffset));
                        ctx.drawImage(ex, 0, 145, 122, 55, -size * 0.5, size * 1.64 * (0.09 + sizeOffset), size, size * 1.64 * 0.275);
                    }
                }

                if (drawHitEffect && isOn) {
                    this.queueHoldEffect(s.pos, noteT, holdJudge, posInfo.x * displayT, posInfo.y * displayT);
                }

                ctx.setTransform(a, b, c, d, e, f);
            } else {
                const { scaleX, scaleY, isStar } = item;
                const img = isStar
                    ? this.getStarImage(s.isMine, s.isBreak, s.isDouble, s.isMultiple)
                    : this.getTapImage(s.isMine, s.isBreak, s.isDouble);
                const brimg = (s.isBreak && !s.isMine) ? getBrightenedImage(img, frameBreakBri) : img;

                // Tap / Star 本體
                ctx.translate(posInfo.x * displayT, posInfo.y * displayT);

                let rot = posInfo.rot;
                if (isStar && rotateStars) {
                    let speed = 0;
                    if (s.slideDuration && s.slideDuration > 0) {
                        speed = clamp(1.5 / s.slideDuration, 0.5, 6);
                    }
                    rot += globalTime * 2 * Math.PI * speed;
                }
                ctx.rotate(rot);
                this.drawImgAtcenter(brimg, size, 0, 0, scaleX, scaleY);

                if (s.isEx) {
                    const exType = isStar ? "star" : "tap";
                    this._tempColorConfig.colorCode = this.getEXColor(s.isBreak, s.isDouble, exType, isStar ? pinkStars : false);
                    const exKey = isStar
                        ? (s.isMultiple ? "star_ex_double" : "star_ex")
                        : "tap_ex";
                    const exImg = this.getMemoizedTintedImage(exKey, 0.6, this._tempColorConfig);
                    if (exImg) {
                        this.drawImgAtcenter(exImg, size, 0, 0, scaleX, scaleY);
                    }
                }

                ctx.setTransform(a, b, c, d, e, f);
            }
        }
    }

    getTouchHanabiTiming(s) {
        const noteT = s.time - this.globalTime;
        if (noteT > 0) return null;
        const out = this._tempTouchHanabi;
        out.effT = s.holdDuration ? (s.holdDuration + noteT) : noteT;
        out.clearIfNotHanabi = true;
        return out;
    }

    getTouchHanabi(s) {
        const timing = this.getTouchHanabiTiming(s);
        if (!timing) return;

        const { time: noteTime, pos, touchPos } = s;
        const key = TOUCH_GROUP_TO_INDEX[touchPos] + (touchPos === 'C' ? 0 : pos - 1);
        const existing = this.hanabiEffect[key];
        if (existing.cleared === false && existing.time > noteTime) {
            return;
        }

        if (s.isHanabi) {
            const posInfo = touchRefPos[touchPos][touchPos === "C" ? 0 : pos - 1];
            const effT = timing.effT;
            existing.time = noteTime;
            existing.x = posInfo.x;
            existing.y = posInfo.y;
            existing.noteT = (existing.cleared === false ? Math.max(existing.noteT, effT) : effT);
            existing.isCenter = touchPos === "C";
            existing.cleared = false;
        } else if (timing.clearIfNotHanabi) {
            existing.time = noteTime;
            existing.cleared = true;
        }
    }

    handleTouchHoldCompletedOrTriggered(s, noteT, posInfo) {
        if (-noteT > s.holdDuration) {
            if (this.shouldDrawHitEffects()) {
                this.queueHitEffect(null, s.holdDuration + noteT, s, posInfo.x, posInfo.y);
            }
            if (this.settings.showJudge !== false) {
                this.queueJudgeEffect(s, null, s.time + s.holdDuration);
            }
            return true;
        }
        return false;
    }

    resolveTouchHoldVisualState(s, noteT) {
        const isOn = noteT <= -0.15; // 150ms
        const state = this._tempTouchHoldState;
        state.borderKey = s.isMine ? "touchhold_border_mine" : (s.isBreak ? "touchhold_break_border" : "touchhold_border");
        state.isOn = isOn;
        state.holdJudge = null;
        return state;
    }

    handleTouchTapCompletedOrTriggered(s, noteT, posInfo) {
        if (noteT <= 0) {
            if (this.shouldDrawHitEffects()) {
                this.queueTouchEffect(noteT, s, posInfo.x, posInfo.y, posInfo.rot);
            }
            if (this.settings.showJudge !== false) {
                this.queueJudgeEffect(s, null, s.time);
            }
            return true;
        }
        return false;
    }

    shouldQueueTouchHoldHeadHitEffect(s, noteT) {
        return noteT <= 0 && noteT >= -0.2 && !s.triggered;
    }

    drawTouchExtraOverlay() {
        // 供子類（如遊玩模式）繪製額外疊加圖層（例如 JUST 提示）
    }

    drawTouch(s) {
        if (this.settings?.showTouch === false) return;
        const { time: noteTime, pos, touchPos, isBreak, isDouble, isMine, holdDuration, hispeed } = s;
        const zoneKey = TOUCH_GROUP_TO_INDEX[touchPos] + (touchPos === 'C' ? 0 : pos - 1);

        const count = this._zoneCounts[zoneKey];

        const noteT = (noteTime - this.globalTime);
        const hs = hispeed ?? 1;
        const touchSpeed = (hs === 1) ? this._touchSpeedFactor : calcPiecewiseSpeed((this.settings.touchSpeed ?? 1) * hs);
        const t = 1 - this.timeFunction(noteT * touchSpeed);
        const posInfo = touchRefPos[touchPos][touchPos === "C" ? 0 : pos - 1];

        const { borderImg, borderImg3, touchPoint, touchImg } = this.getTouchBorderImages(isMine, isDouble, isBreak);

        if (holdDuration) {
            if (this.handleTouchHoldCompletedOrTriggered(s, noteT, posInfo)) {
                return;
            }

            const { borderKey, isOn, holdJudge } = this.resolveTouchHoldVisualState(s, noteT);
            const touchBorder = this.images[borderKey];

            const size = this.settings.noteBaseSize * 0.7;
            const holdP = Math.max(0, Math.min(1, -noteT / holdDuration));
            const a = this.touchTimeFunction(18 * (1 - Math.min(1, t)) / 1.5) * 1.6;
            const thBri = (isBreak && !isMine && noteT > 0)
                ? ((this._currentFrameBreakBrightness !== undefined ? this._currentFrameBreakBrightness : (1 + (1 + Math.sin(this.globalTime * Math.PI * 4)) * 0.25)))
                : 1;

            this.ctx.save();
            this.ctx.translate(posInfo.x, posInfo.y);
            this.ctx.save();
            this.ctx.beginPath();
            this.ctx.moveTo(0, 0);
            this.ctx.arc(0, 0, size * 1.3, -Math.PI * 0.5, Math.PI * holdP * 2 - Math.PI * 0.5);
            this.ctx.closePath();
            this.ctx.clip();
            this.drawImgAtcenter(touchBorder, size * 2.6);
            this.ctx.restore();

            this.ctx.globalAlpha = Math.max(0, 1 - (1 - Math.min(1, t)) * 0.5);
            this.ctx.rotate(Math.PI * -0.75);
            for (let i = 0; i < 4; i++) {
                const thKey = isMine ? ("touchhold_" + i + "_mine") : (isBreak ? ("touchhold_break_" + i) : ("touchhold_" + i));
                const thImg = thBri !== 1 ? getBrightenedImage(this.images[thKey], thBri) : this.images[thKey];
                this.ctx.drawImage(thImg, -size * 1.365 * 0.5, size * 0.15 * (a - 1.5), size * 1.365, size);
                this.ctx.rotate(Math.PI / 2);
            }
            this.ctx.globalAlpha = 1;
            this.drawImgAtcenter(touchPoint, size * 0.4);
            this.ctx.restore();

            if (this.shouldDrawHitEffects()) {
                /*if (this.shouldQueueTouchHoldHeadHitEffect(s, noteT)) {
                    this.queueHitEffect(null, noteT, s.judgeResult || s, posInfo.x, posInfo.y);
                }*/
                if (isOn) this.queueHoldEffect(null, noteT, holdJudge, posInfo.x, posInfo.y);
            }
            return;
        }

        if (this.handleTouchTapCompletedOrTriggered(s, noteT, posInfo)) {
            return;
        }

        const touchDrawImg = (isBreak && !isMine)
            ? getBrightenedImage(touchImg, this._currentFrameBreakBrightness !== undefined ? this._currentFrameBreakBrightness : (1 + (1 + Math.sin(this.globalTime * Math.PI * 4)) * 0.25))
            : touchImg;

        this.ctx.save();
        const size = this.settings.noteBaseSize * 0.7;
        const a = this.touchTimeFunction(18 * Math.max(1 - t, 0) / 1.5) * 1.6;
        this.ctx.translate(posInfo.x, posInfo.y);
        this.ctx.globalAlpha = 1;

        if (count >= 2 && this.drawnBorders[zoneKey] === 0) {
            this.drawnBorders[zoneKey] = 1;
            this.drawImgAtcenter(borderImg, size * 2.65);
            if (count > 2) {
                this.drawImgAtcenter(borderImg3, size * 2.65);
            }
        }
        this.ctx.globalAlpha = Math.max(0, 1 - (1 - t) * 0.5);
        for (let i = 0; i < 4; i++) {
            this.ctx.drawImage(touchDrawImg, -size * 1.365 * 0.5, size * 0.15 * (a - 1.5), size * 1.365, size);
            this.ctx.rotate(Math.PI * 0.5);
        }
        this.ctx.globalAlpha = 1;
        this.drawImgAtcenter(touchPoint, size * 0.4);
        this.drawTouchExtraOverlay(s, noteT, size);
        this.ctx.restore();
    }

    shouldSkipSlideTrack(s, noteT, displaySlideProgress) {
        const c = s.slideDelay + (s.cullSkipExtend ?? 0) + s.slideDuration;
        return (displaySlideProgress >= 1 && (s.lastSlide || s.slideFinish)) || (s.isMine && -noteT > c);
    }

    getSlideTrackProgress(s, noteT, displaySlideProgress) {
        return s.isMine ? 0 : Math.min(1, displaySlideProgress);
    }

    drawSlideTrack(s) {
        if (this.settings?.showSlideTrack === false) return;
        const { time: noteTime, pos, slideEnd, slideDelay, slideDuration, path, hispeed } = s;
        const noteT = noteTime - this.globalTime;

        let displaySlideProgress = 0;
        if (-noteT > slideDelay) {
            displaySlideProgress = (-noteT - slideDelay) / slideDuration;
        }

        if (this.shouldSkipSlideTrack(s, noteT, displaySlideProgress)) {
            return;
        }

        const size = this.settings.noteBaseSize;
        const isIllegalRed = s.isIllegal && this.settings.slideIllegalRed;
        const prefix = isIllegalRed ? "wifi_" : (s.isMine ? "wifi_mine_" : (s.isBreak ? "wifi_break_" : (s.isDouble ? "wifi_each_" : "wifi_")));
        const standardKey = isIllegalRed ? "slide" : (s.isMine ? (s.isBreak ? "slide_break_mine" : "slide_mine") : (s.isBreak ? "slide_break" : (s.isDouble ? "slide_each" : "slide")));

        const hs = hispeed ?? 1;
        const speedMult = (hs === 1) ? this._speedFactor : calcPiecewiseSpeed((this.settings.speed ?? 1) * hs);
        const t = 1 - this.timeFunction(noteT * speedMult);
        const p = path || generatePath(pos, slideEnd);
        if (p.totalLength < 1e-4) return;

        this.ctx.save();
        const isTaped = -noteT > 0;
        this.ctx.globalAlpha = isTaped ? 1 : 0.75 * clamp(((t - this.settings.middleDistance) / (1 - this.settings.middleDistance)) + this.settings.slideSpeed, 0, 1);

        const isWiFi = s.slideType === "w";
        const prefixOrKey = isWiFi ? prefix : standardKey;
        const trackProgress = this.getSlideTrackProgress(s, noteT, displaySlideProgress);
        const br = (isTaped && s.isBreak && !s.isMine && !isIllegalRed)
            ? ((this._currentFrameBreakBrightness !== undefined ? this._currentFrameBreakBrightness - 1 : (1 + Math.sin(this.globalTime * Math.PI * 4)) * 0.25))
            : 0;
        this.drawPathWithArrows(p, trackProgress, prefixOrKey, isWiFi, br, isIllegalRed, 0.3963 * size);
        this.ctx.restore();
    }

    prepareSlideJudgeEffects(slideBucket) {
        if (!slideBucket || slideBucket.length === 0 || this.settings.showJudge === false) return;
        for (let i = 0; i < slideBucket.length; i++) {
            const s = slideBucket[i];
            if (!s.lastSlide && !s.slideFinish && s.nextSlide) continue;
            const noteT = s.time - this.globalTime;
            const displaySlideProgress = (-noteT > s.slideDelay)
                ? (s.slideDuration > 0 ? (-noteT - s.slideDelay) / s.slideDuration : Infinity)
                : 0;
            if (displaySlideProgress >= 1 || s.slideFinish) {
                const p = s.path || generatePath(s.pos, s.slideEnd);
                if (s.endTangent === undefined && p) {
                    s.endTangent = typeof p.endTangent === 'function' ? p.endTangent() : p.endTangent;
                }
                if (s.lastSlide) this.queueJudgeEffect(s, null, s.time + s.slideDelay + s.slideDuration);
            }
        }
    }

    shouldSkipSlideStar(s, noteT, displaySlideProgress, path) {
        const c = s.slideDelay + (s.cullSkipExtend ?? 0) + s.slideDuration;
        return (displaySlideProgress >= 1 && (s.lastSlide || s.slideFinish)) || (s.isMine && -noteT > c);
    }

    drawSlideStar(s) {
        const { time: noteTime, pos, slideEnd, slideDelay, slideDuration, path, wPaths } = s;
        const noteT = noteTime - this.globalTime;

        let displaySlideProgress = 0;
        if (-noteT > slideDelay) {
            displaySlideProgress = (-noteT - slideDelay) / slideDuration;
        }

        if (this.shouldSkipSlideStar(s, noteT, displaySlideProgress, path)) {
            return;
        }

        const p = path || generatePath(pos, slideEnd);
        if (p.totalLength < 1e-4) return;

        const sz = Math.min(1, 1 - (noteT + slideDelay) / slideDelay);
        if (noteT <= 0 && (!s.hideHead || sz >= 1) && (displaySlideProgress < 1 || (s.lastSlide && !s.slideFinish))) {
            const { x, y, rot } = p.getPointAt(Math.min(1, displaySlideProgress));
            this.ctx.save();
            this.ctx.globalAlpha = slideDelay < 1e-4 ? 1 : sz;
            const starImg = this.getStarImage(s.isMine, s.isBreak, s.isDouble, false, true);
            const starSize = this.settings.noteBaseSize * sz * 1.45;
            const isWiFi = s.slideType === "w";

            if (isWiFi && wPaths) {
                const ft = this._frameTransform;
                let a, b, c, d, e, f;
                if (ft && ft.active) {
                    a = ft.a; b = ft.b; c = ft.c; d = ft.d; e = ft.e; f = ft.f;
                } else {
                    const m = this.ctx.getTransform();
                    a = m.a; b = m.b; c = m.c; d = m.d; e = m.e; f = m.f;
                }

                const w1Point = wPaths.w1.getPointAt(Math.min(1, displaySlideProgress));
                this.ctx.translate(w1Point.x, w1Point.y);
                this.ctx.rotate(w1Point.rot + Math.PI * 0.5);
                this.drawImgAtcenter(starImg, starSize);

                this.ctx.setTransform(a, b, c, d, e, f);

                const w2Point = wPaths.w2.getPointAt(Math.min(1, displaySlideProgress));
                this.ctx.translate(w2Point.x, w2Point.y);
                this.ctx.rotate(w2Point.rot + Math.PI * 0.5);
                this.drawImgAtcenter(starImg, starSize);

                this.ctx.setTransform(a, b, c, d, e, f);
            }
            this.ctx.translate(x, y);
            this.ctx.rotate(rot + Math.PI * 0.5);
            this.drawImgAtcenter(starImg, starSize);

            this.ctx.restore();
        }
    }

    drawSlide(s) {
        this.drawSlideTrack(s);
        this.drawSlideStar(s);
    }

    getOuterSensorPrefix() {
        return 'A';
    }

    shouldHideSlideArrowsBySensor() {
        return this.settings.slideArrowHideBySensor !== false;
    }

    _resolveSensorIdAtPoint(x, y, ignoreD = false, outerPrefix = 'A') {
        const ix = Math.round(x * 2);
        const iy = Math.round(y * 2);
        const isK = outerPrefix === 'K';
        const cacheKey = ((ix + 4096) * 32768) + ((iy + 4096) * 4) + (ignoreD ? 2 : 0) + (isK ? 1 : 0);
        if (!this._sensorPointCache) this._sensorPointCache = new Map();
        if (this._sensorPointCache.has(cacheKey)) {
            return this._sensorPointCache.get(cacheKey);
        }

        const r = Math.hypot(x, y);

        // 1. A 區外延伸（外鍵 1~8 區域）：
        // 當半徑超出主圓盤外邊界時，依據極座標角度判定為 1~8 號外鍵
        if (r >= innerCirleBase * 1.05 && r <= innerCirleBase * 2.8) {
            let normAngle = Math.atan2(y, x) + Math.PI / 2;
            if (normAngle < 0) normAngle += Math.PI * 2;
            const keyNum = Math.floor(normAngle / (Math.PI / 4)) + 1;
            if (keyNum >= 1 && keyNum <= 8) {
                const outerKeyId = outerPrefix + keyNum;
                if (this._sensorPointCache.size > 4096) this._sensorPointCache.clear();
                this._sensorPointCache.set(cacheKey, outerKeyId);
                return outerKeyId;
            }
        }

        if (!this._dummyCtx) {
            const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : (typeof document !== 'undefined' ? document.createElement('canvas') : null);
            this._dummyCtx = c ? c.getContext('2d') : null;
        }
        if (!this._dummyCtx || typeof this._dummyCtx.isPointInPath !== 'function') return null;
        this._dummyCtx.setTransform(1, 0, 0, 1, 0, 0);

        let insideId = null;
        let strokeId = null;

        // Pass 1: 優先檢查 isPointInPath，命中即跳出，徹底略過昂貴的 isPointInStroke
        for (let j = 0; j < touchPaths.length; j++) {
            const shape = touchPaths[j];
            if (ignoreD && shape.id.startsWith('D')) continue;
            if (this._dummyCtx.isPointInPath(shape.path, x, y)) {
                insideId = (shape.id === 'C1' || shape.id === 'C2') ? 'C' : shape.id;
                break;
            }
        }

        // Pass 2: 僅在所有內部皆未命中時，才檢查邊線命中
        if (!insideId) {
            for (let j = 0; j < touchPaths.length; j++) {
                const shape = touchPaths[j];
                if (ignoreD && shape.id.startsWith('D')) continue;
                const isA = shape.id.startsWith('A');
                this._dummyCtx.lineWidth = isA ? 15 : 3;
                if (this._dummyCtx.isPointInStroke(shape.path, x, y)) {
                    strokeId = (shape.id === 'C1' || shape.id === 'C2') ? 'C' : shape.id;
                    break;
                }
            }
        }

        let resultId = insideId || strokeId;

        // 2. 若未落在內圈多邊形內，但半徑已靠近外圈（r >= innerCirleBase * 0.95），回退判定為外圈感應區
        if (!resultId && r >= innerCirleBase * 0.95 && r <= innerCirleBase * 2.8) {
            let normAngle = Math.atan2(y, x) + Math.PI / 2;
            if (normAngle < 0) normAngle += Math.PI * 2;
            const keyNum = Math.floor(normAngle / (Math.PI / 4)) + 1;
            if (keyNum >= 1 && keyNum <= 8) {
                resultId = (r >= innerCirleBase * 1.05) ? (outerPrefix + keyNum) : ('A' + keyNum);
            }
        }

        if (this._sensorPointCache.size > 4096) {
            this._sensorPointCache.clear();
        }
        this._sensorPointCache.set(cacheKey, resultId);
        return resultId;
    }

    getSensorIdAtPoint(x, y, ignoreD = false) {
        return this._resolveSensorIdAtPoint(x, y, ignoreD, this.getOuterSensorPrefix());
    }

    /**
     * 取得觸控螢幕感應區代號（一律將外圈回傳為 A1~A8，供 Slide 路徑與箭頭蒐集使用）
     */
    getTouchSensorIdAtPoint(x, y, ignoreD = true) {
        return this._resolveSensorIdAtPoint(x, y, ignoreD, 'A');
    }

    _collectSensorsAtPointWithRadius(x, y, radius, ignoreD, lookupFn) {
        const sensors = new Set();
        const centerId = lookupFn(x, y, ignoreD);
        if (centerId) sensors.add(centerId);

        if (!(radius > 0)) return sensors;

        const outerR = radius;
        const innerR = radius * 0.55;

        const angles8 = [0, 0.785398, 1.570796, 2.356194, 3.141593, 3.926991, 4.712389, 5.497787];
        for (let i = 0; i < 8; i++) {
            const a = angles8[i];
            const sid = lookupFn(x + Math.cos(a) * outerR, y + Math.sin(a) * outerR, ignoreD);
            if (sid) sensors.add(sid);
        }

        const angles4 = [0.392699, 1.963495, 3.534292, 5.105088];
        for (let i = 0; i < 4; i++) {
            const a = angles4[i];
            const sid = lookupFn(x + Math.cos(a) * innerR, y + Math.sin(a) * innerR, ignoreD);
            if (sid) sensors.add(sid);
        }

        return sensors;
    }

    /**
     * 肥手指 / 虛擬手指區域擴張採樣（包含外鍵前綴）：
     * 以 (x, y) 為中心在半徑 radius 範圍內進行多點圓形取樣
     */
    getSensorsAtPointWithRadius(x, y, radius = 4.2, ignoreD = false) {
        return this._collectSensorsAtPointWithRadius(x, y, radius, ignoreD, (px, py, igD) => this.getSensorIdAtPoint(px, py, igD));
    }

    /**
     * 觸控螢幕區域擴張採樣（外圈一律返回 A1~A8，供 Slide 與內框模擬判定使用）
     */
    getTouchSensorsAtPointWithRadius(x, y, radius = 3.6, ignoreD = false) {
        return this._collectSensorsAtPointWithRadius(x, y, radius, ignoreD, (px, py, igD) => this.getTouchSensorIdAtPoint(px, py, igD));
    }

    ensurePathSensorMap(recorder) {
        if (recorder._sensorMap) return recorder._sensorMap;

        const totalLen = recorder.totalLength;
        const numSamples = Math.max(20, Math.ceil(totalLen * 0.5));
        const samples = new Array(numSamples + 1);

        for (let i = 0; i <= numSamples; i++) {
            const ratio = i / numSamples;
            const pt = recorder.getPointAt(ratio);
            const dist = ratio * totalLen;
            const sensorId = this.getTouchSensorIdAtPoint(pt.x, pt.y, true);
            samples[i] = { dist, sensorId };
        }
        recorder._sensorMap = samples;
        return samples;
    }

    ensureArrowCache(recorder, typew, spacing = 4.36) {
        const key = typew ? '_wArrowCache' : '_stdArrowCache';
        const spacingKey = key + '_spacing';
        const hideBySensorKey = key + '_hideBySensor';
        const hideBySensor = this.shouldHideSlideArrowsBySensor();
        if (
            recorder[key] &&
            Math.abs((recorder[spacingKey] ?? -1) - spacing) < 1e-5 &&
            recorder[hideBySensorKey] === hideBySensor
        ) {
            return recorder[key];
        }

        const totalLen = recorder.totalLength;
        const arrowCount = typew ? 11 : Math.floor((totalLen - 2) / spacing);
        const actualSpacing = typew ? 7 : spacing;
        const arrows = [];

        for (let i = arrowCount; i > 0; i--) {
            const imgIndex = Math.min(i - 1, typew ? 10 : 0);
            const wOffset = typew ? imgIndex * 4 : 0;
            const dist = i * actualSpacing + (typew ? wSlideRatio[wOffset + 2] : 0);
            const pt = recorder.getPointAt(dist / totalLen);

            let rad, dw, dh;
            if (typew) {
                rad = pt.rot - 1.176522; // Math.PI * -0.3745
                const scaleFactor = 0.096 + wSlideRatio[wOffset + 3];
                dw = wSlideRatio[wOffset] * scaleFactor;
                dh = wSlideRatio[wOffset + 1] * scaleFactor;
            } else {
                rad = pt.rot + Math.PI;
                dw = 6.3;
                dh = 8.46;
            }

            const sensorId = hideBySensor ? this.getTouchSensorIdAtPoint(pt.x, pt.y, true) : null;

            arrows.push({
                dist,
                x: pt.x,
                y: pt.y,
                rad,
                cos: Math.cos(rad),
                sin: Math.sin(rad),
                dw,
                dh,
                imgIndex,
                sensorId
            });
        }

        recorder[key] = arrows;
        recorder[spacingKey] = spacing;
        recorder[hideBySensorKey] = hideBySensor;
        return arrows;
    }

    drawPathWithArrows(recorder, starProgress, prefixOrKey, typew, br, isIllegal, spacing = 4.36) {
        if (starProgress >= 1) return;

        const arrows = this.ensureArrowCache(recorder, typew, spacing);
        if (!arrows || arrows.length === 0) return;

        const size = this.settings.noteBaseSize * 0.0909;
        const totalLen = recorder.totalLength;
        const starDist = starProgress * totalLen;
        const hideBySensor = this.shouldHideSlideArrowsBySensor();
        let currentStarSensorId = null;

        if (starProgress > 0 && hideBySensor) {
            let bestDiff = Infinity;
            let bestSensorId = null;
            for (let i = 0; i < arrows.length; i++) {
                const arr = arrows[i];
                if (arr.sensorId == null) continue;
                const d = Math.abs(arr.dist - starDist);
                if (d < bestDiff) {
                    bestDiff = d;
                    bestSensorId = arr.sensorId;
                }
            }
            if (bestSensorId !== null && bestDiff <= 8) {
                currentStarSensorId = bestSensorId;
            } else {
                const pt = recorder.getPointAt(starProgress);
                currentStarSensorId = this.getTouchSensorIdAtPoint(pt.x, pt.y, true);
            }
        }

        const opacity = isIllegal ? 1 : br;
        const colorCode = isIllegal ? "#ff3838" : "#fff8a6";
        const isTinted = isIllegal;

        let baseSingleImg = null;
        let singleImg = null;
        if (!typew) {
            if (isTinted) {
                this._tempColorConfig.colorCode = colorCode;
                singleImg = this.getMemoizedTintedImage(prefixOrKey, opacity, this._tempColorConfig);
            } else {
                baseSingleImg = this.images[prefixOrKey];
                singleImg = baseSingleImg;
            }
            if (!singleImg) return;
        }

        const ft = this._frameTransform;
        let a, b, c, d, e, f;
        if (ft && ft.active) {
            a = ft.a; b = ft.b; c = ft.c; d = ft.d; e = ft.e; f = ft.f;
        } else {
            const m = this.ctx.getTransform();
            a = m.a; b = m.b; c = m.c; d = m.d; e = m.e; f = m.f;
        }

        const ctx = this.ctx;

        // 靜態完整軌道快取（starProgress <= 0，含 Break 閃爍期間）：先繪製基礎烘焙軌道，再以 lighter 疊加亮度
        const canBakeStatic = starProgress <= 0 && !isIllegal && !this._isRenderingVideo
            && arrows.length >= 4 && (typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined');
        if (canBakeStatic) {
            const bakeP = this._p > 0 ? this._p : Math.hypot(a, b);
            if (bakeP > 0 && Number.isFinite(bakeP)) {
                if (!recorder._trackCacheId) recorder._trackCacheId = _nextTrackCacheId++;
                if (!this._slideTrackCache) this._slideTrackCache = new Map();
                const bakeKey = `${recorder._trackCacheId}|${prefixOrKey}|${typew ? 1 : 0}|${Math.round(size * 100)}|${Math.round(spacing * 100)}|${Math.round(bakeP * 10)}`;
                let baked = this._slideTrackCache.get(bakeKey);
                if (baked) {
                    this._slideTrackCache.delete(bakeKey);
                    this._slideTrackCache.set(bakeKey, baked);
                    ctx.drawImage(baked.canvas, baked.minX, baked.minY, baked.w, baked.h);
                    if (br > 0) {
                        ctx.save();
                        ctx.globalCompositeOperation = 'lighter';
                        ctx.globalAlpha *= Math.min(1, br);
                        ctx.drawImage(baked.canvas, baked.minX, baked.minY, baked.w, baked.h);
                        ctx.restore();
                    }
                    return;
                }

                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                for (let i = 0; i < arrows.length; i++) {
                    const arr = arrows[i];
                    const r = Math.hypot(arr.dw * size, arr.dh * size) * 0.5 + 1;
                    if (arr.x - r < minX) minX = arr.x - r;
                    if (arr.x + r > maxX) maxX = arr.x + r;
                    if (arr.y - r < minY) minY = arr.y - r;
                    if (arr.y + r > maxY) maxY = arr.y + r;
                }
                const pxW = Math.ceil((maxX - minX) * bakeP);
                const pxH = Math.ceil((maxY - minY) * bakeP);
                if (pxW > 0 && pxH > 0 && pxW <= 2048 && pxH <= 2048) {
                    const allImgsReady = typew
                        ? arrows.every(arr => {
                            const raw = this.images[prefixOrKey + arr.imgIndex];
                            return raw && typeof raw !== 'string' && raw.complete !== false && raw.naturalWidth !== 0;
                        })
                        : (baseSingleImg && typeof baseSingleImg !== 'string' && baseSingleImg.complete !== false && baseSingleImg.naturalWidth !== 0);

                    if (allImgsReady) {
                        const bakeCanvas = typeof OffscreenCanvas !== 'undefined'
                            ? new OffscreenCanvas(pxW, pxH)
                            : document.createElement('canvas');
                        if (bakeCanvas.width !== pxW || bakeCanvas.height !== pxH) {
                            bakeCanvas.width = pxW;
                            bakeCanvas.height = pxH;
                        }
                        const bctx = bakeCanvas.getContext('2d');
                        if (bctx) {
                            bctx.imageSmoothingEnabled = true;
                            bctx.imageSmoothingQuality = this.getSmoothingQuality();
                            const cachedSingle = !typew ? getFastSprite(baseSingleImg) : null;
                            for (let i = 0; i < arrows.length; i++) {
                                const arr = arrows[i];
                                const img = typew ? getFastSprite(this.images[prefixOrKey + arr.imgIndex]) : cachedSingle;
                                if (!img || typeof img === 'string') continue;
                                const cos = arr.cos;
                                const sin = arr.sin;
                                const dw = arr.dw * size;
                                const dh = arr.dh * size;
                                bctx.setTransform(
                                    bakeP * cos,
                                    bakeP * sin,
                                    -bakeP * sin,
                                    bakeP * cos,
                                    (arr.x - minX) * bakeP,
                                    (arr.y - minY) * bakeP
                                );
                                try {
                                    bctx.drawImage(img, -dw * 0.5, -dh * 0.5, dw, dh);
                                } catch (_) { }
                            }
                            if (this._slideTrackCache.size >= 48) {
                                const oldestKey = this._slideTrackCache.keys().next().value;
                                this._slideTrackCache.delete(oldestKey);
                            }
                            baked = { canvas: bakeCanvas, minX, minY, w: pxW / bakeP, h: pxH / bakeP };
                            this._slideTrackCache.set(bakeKey, baked);
                            ctx.drawImage(baked.canvas, baked.minX, baked.minY, baked.w, baked.h);
                            if (br > 0) {
                                ctx.save();
                                ctx.globalCompositeOperation = 'lighter';
                                ctx.globalAlpha *= Math.min(1, br);
                                ctx.drawImage(baked.canvas, baked.minX, baked.minY, baked.w, baked.h);
                                ctx.restore();
                            }
                            return;
                        }
                    }
                }
            }
        }

        const quantBri = br > 0 ? Math.round((1 + br) * 20) / 20 : 1;
        if (!typew && singleImg) {
            singleImg = getFastSprite(singleImg);
            if (!isTinted && br > 0) {
                singleImg = getBrightenedImage(singleImg, quantBri);
            }
        }

        let drewAny = false;
        for (let i = 0; i < arrows.length; i++) {
            const arr = arrows[i];

            if (starProgress > 0) {
                if (arr.dist <= starDist) {
                    // 非 WiFi 箭頭採嚴格距離降序排列，遇到已越過起點即可提前結束
                    if (!typew) break;
                    continue;
                }
                if (currentStarSensorId && (arr.dist - starDist <= 35) && arr.sensorId && arr.sensorId === currentStarSensorId) {
                    continue;
                }
            }

            let img;
            if (typew) {
                const imgKey = prefixOrKey + arr.imgIndex;
                if (isTinted) {
                    this._tempColorConfig.colorCode = colorCode;
                    img = this.getMemoizedTintedImage(imgKey, opacity, this._tempColorConfig);
                } else {
                    img = getFastSprite(this.images[imgKey]);
                    if (br > 0) img = getBrightenedImage(img, quantBri);
                }
            } else {
                img = singleImg;
            }

            if (!img || typeof img === 'string') continue;

            const cos = arr.cos;
            const sin = arr.sin;
            const dw = arr.dw * size;
            const dh = arr.dh * size;
            ctx.setTransform(
                a * cos + c * sin,
                b * cos + d * sin,
                c * cos - a * sin,
                d * cos - b * sin,
                a * arr.x + c * arr.y + e,
                b * arr.x + d * arr.y + f
            );
            try {
                ctx.drawImage(img, -dw * 0.5, -dh * 0.5, dw, dh);
            } catch (_) { }
            drewAny = true;
        }
        if (drewAny) {
            ctx.setTransform(a, b, c, d, e, f);
        }
    }

    drawHanabiEffects() {
        const decay = this.settings.hanabiEffectDecayTime || 0.8;
        let maxTime = -Infinity;

        for (let i = 0; i < 33; i++) {
            const eff = this.hanabiEffect[i];
            if (eff.cleared) continue;
            const t = eff.noteT / decay;
            if (t < -1 || t > 0) continue;
            if (eff.time > maxTime) {
                maxTime = eff.time;
            }
        }

        for (let i = 0; i < 33; i++) {
            const eff = this.hanabiEffect[i];
            if (eff.cleared || eff.time < maxTime) continue;
            const t = eff.noteT / decay;
            if (t < -1 || t > 0) continue;

            this.ctx.save();
            this.ctx.translate(eff.x, eff.y);
            if (this.settings?.richHanabi) {
                this.richHanabi(eff.noteT);
            } else {
                this.simpleHanabi(eff.noteT, eff.isCenter);
            }
            this.ctx.restore();
        }
    }
}


/**
 * 預計算並快取音訊緩衝區的波形峰值 (Waveform Peaks Cache)
 * 避免每幀遍歷數百萬個 Float32Array 原始音訊樣本造成的 CPU 阻塞與主線程掉幀。
 * 採樣率預設為每秒 200 個採樣點 (5ms 一個峰值)，一首 3 分鐘音訊僅需 36,000 個 float (約 144KB)，
 * 僅在音訊載入時計算一次 (約 1~2ms)，後續所有渲染幀均為 O(1) 查表。
 */
const WAVE_PEAKS_PER_SEC = 200;

export function getAudioWaveformPeaks(audioBuffer) {
    if (!audioBuffer) return null;
    if (audioBuffer._cachedWavePeaks && audioBuffer._cachedWavePeaks.rate === WAVE_PEAKS_PER_SEC) {
        return audioBuffer._cachedWavePeaks;
    }

    const channelData = audioBuffer.getChannelData
        ? audioBuffer.getChannelData(0)
        : (audioBuffer.data || audioBuffer);
    if (!channelData || channelData.length === 0) return null;

    const sampleRate = audioBuffer.sampleRate || 44100;
    const totalSamples = channelData.length;
    const duration = totalSamples / sampleRate;
    const totalBuckets = Math.ceil(duration * WAVE_PEAKS_PER_SEC);
    const peaks = new Float32Array(totalBuckets);

    const samplesPerBucket = sampleRate / WAVE_PEAKS_PER_SEC;
    // 每個 bucket 內部使用步進採樣，既能精準捕捉瞬態峰值又能在 2ms 內完成
    const step = Math.max(1, Math.floor(samplesPerBucket / 16));

    for (let b = 0; b < totalBuckets; b++) {
        const start = Math.floor(b * samplesPerBucket);
        const end = Math.min(totalSamples, Math.floor((b + 1) * samplesPerBucket));
        let maxVal = 0;
        for (let i = start; i < end; i += step) {
            const v = Math.abs(channelData[i]);
            if (v > maxVal) maxVal = v;
        }
        peaks[b] = maxVal;
    }

    const cacheObj = {
        rate: WAVE_PEAKS_PER_SEC,
        peaks,
        duration
    };
    audioBuffer._cachedWavePeaks = cacheObj;
    return cacheObj;
}

export class SimaiVisualEditor {
    constructor(canvas, settings) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.settings = settings;
        this.images = null;
        this.globalTime = 0;
        this.scaleBase = 114; // 視覺編輯器 9 軌基準寬度（適度保留左右 padding 避免截斷）
        this.dpr = 1;
        this._appliedScale = 0;
        this._bpmTimeline = [{ time: 0, bpm: 120, beatPos: 0 }];
        this._bpmTimelineTagsRef = null;
        this._bpmTimelineCount = -1;
        this._bpmTimelineFallback = 120;
        this._gtBeatPos = null;

        this.audioWaveformWidthRatio = 0.3;
        this.zoom = 200;

        this.passOpacity = 0.7;

        this.exColor = exColor;
        // marker state: 方塊表示現在游標位置（綠色），按下時變紅
        this.markerPressed = false;
        this.markerColors = { normal: '#00FF00', pressed: '#FF0000' };
        this.mouseX = 0;
        this.mouseY = 0;

        this.snappedTime = 0;

        this.editMode = settings.visualToolMode || 'edit'; // 'edit' 或 'select'
        this.selectedNotes = new Set();
        this.selectedTag = null;
        this.isSelectingBox = false;
        this.selectionStart = { x: 0, y: 0 };
        this.selectionEnd = { x: 0, y: 0 };

        this._tintCache = new Map();
        this._brightnessCache = new Map();
        this._slideTrackCache = new Map();
        this._middleGlyphCache = new Map();
        this._tempColorConfig = { colorCode: '' };

        // Callbacks & Snapping for editing
        this.onPlaceNote = null;
        this.onDeleteNote = null;
        this.onChangeNote = null;
        this.onPlaceHold = null;
        this.onUpdateHoldDuration = null;
        this.onUpdateSlideDelay = null;
        this.onMoveNotes = null;
        this.draggingHold = null;
        this.draggingNotes = null;
        this._pendingSelectionRemap = null;
        this._boxMenuAnchor = null;
        this.holdAnchor = null;
        this.placingHold = null;
        this._pendingHoldGesture = null;
        this._pendingHoldTailConfirm = null;
        this._pendingSelectGesture = null;
        this._longPressMs = 350;
        this.quantizeTime = null;
        this.hoverLane = null;
        this.onScrollTime = null;
        this.onCancelTrackScroll = null;
        this._autoScrollTimer = null;
        this._autoScrollSpeed = 0;
        this._lastPointerMoveEvent = null;

        // 綁定滑鼠事件以切換方塊顏色並更新位置
        if (this.canvas && this.canvas.addEventListener) {
            this._onPointerDown = this._onPointerDown.bind(this);
            this._onPointerUp = this._onPointerUp.bind(this);
            this._onPointerLeave = this._onPointerLeave.bind(this);
            this._onPointerCancel = this._onPointerCancel.bind(this);
            this._onPointerMove = this._onPointerMove.bind(this);
            this._onContextMenu = this._onContextMenu.bind(this);

            // use capture to ensure marker events are detected before other handlers
            this.canvas.addEventListener('pointerdown', this._onPointerDown, { capture: true, passive: false });
            this.canvas.addEventListener('pointerup', this._onPointerUp, { capture: true });
            this.canvas.addEventListener('pointercancel', this._onPointerCancel, { capture: true });
            this.canvas.addEventListener('pointerleave', this._onPointerLeave, { capture: true });
            this.canvas.addEventListener('pointermove', this._onPointerMove, { capture: true, passive: false });
            this.canvas.addEventListener('contextmenu', this._onContextMenu);
        }

        this.tb1 = 4;
        this.tb2 = 4;
        this.selectionRange = null;
        this.layerMode = 'note';
        this.onPlaceTag = null;
        this.onDeleteTag = null;
        this.onEditTag = null;
        this.onSelectTag = null;
    }

    setLayerMode(layerMode) {
        this.layerMode = layerMode;
        this.selectedNotes.clear();
        this.selectedTag = null;
        this.isSelectingBox = false;
        this.activeBoxRect = null;
        this._boxMenuAnchor = null;
        this._boxBaseSelection = null;
        this._cancelPendingSelectGesture();
        this.cancelHoldPlacement();
        this._upd();
    }

    setTagEditCallbacks(onPlaceTag, onDeleteTag, onEditTag, onSelectTag) {
        this.onPlaceTag = onPlaceTag;
        this.onDeleteTag = onDeleteTag;
        this.onEditTag = onEditTag;
        this.onSelectTag = onSelectTag;
    }

    setTimeScrollCallback(onScrollTime) {
        this.onScrollTime = onScrollTime;
    }

    setCancelTrackScrollCallback(onCancelTrackScroll) {
        this.onCancelTrackScroll = onCancelTrackScroll;
    }

    setTimebase(tb1, tb2) {
        this.tb1 = tb1;
        this.tb2 = tb2;
    }

    _cancelPendingSelectGesture() {
        if (this._pendingSelectGesture?.timerId) {
            clearTimeout(this._pendingSelectGesture.timerId);
        }
        this._pendingSelectGesture = null;
    }

    cancelHoldPlacement() {
        if (this._pendingHoldGesture?.timerId) {
            clearTimeout(this._pendingHoldGesture.timerId);
        }
        const ptrId = this.placingHold?.pointerId;
        this._pendingHoldGesture = null;
        this._pendingHoldTailConfirm = null;
        this.holdAnchor = null;
        if (this.placingHold) {
            this.placingHold = null;
            this._stopAutoScroll();
            this._lastPointerMoveEvent = null;
            if (ptrId !== undefined && this.canvas?.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(ptrId); } catch (_) { }
            }
        }
        if (this.canvas) {
            this.canvas.style.cursor = (this.editMode === 'edit' && this.hoverLane !== null) ? 'crosshair' : 'grab';
        }
        if (!this._isLoopActive()) this._upd();
    }

    setEditMode(mode) {
        this.editMode = mode;
        this.isSelectingBox = false;
        this._boxBaseSelection = null;
        this._cancelPendingSelectGesture();
        if (mode !== 'edit') {
            this.cancelHoldPlacement();
        }
        if (mode === 'edit' || mode === 'eraser' || mode === 'modifier') {
            this.selectedNotes.clear();
            this.selectedTag = null;
            this.activeBoxRect = null;
            this._boxMenuAnchor = null;
            this._notifySelectionChange();
        } else if (mode === 'select' && (this.activeBoxRect || this._boxMenuAnchor)) {
            this.activeBoxRect = null;
            this._boxMenuAnchor = null;
            this._notifySelectionChange();
        }
        if (this.canvas) {
            this.canvas.style.cursor = mode === 'select' ? 'default' : 'crosshair';
        }
        this._upd();
    }

    getSelectedNotes() {
        return Array.from(this.selectedNotes);
    }

    clearSelection() {
        this.selectedNotes.clear();
        this.selectedTag = null;
        this.isSelectingBox = false;
        this.activeBoxRect = null;
        this._boxMenuAnchor = null;
        this._boxBaseSelection = null;
        this._cancelPendingSelectGesture();
        this.cancelHoldPlacement();
        this._upd();
    }

    setSelectedTag(tag) {
        this.selectedTag = tag;
        this._upd();
    }

    clearSelectedTag() {
        this.selectedTag = null;
        this._upd();
    }

    _getBoxLogicalBounds(overrideRect = null) {
        if (!overrideRect && this.isSelectingBox && this.selectionStart && this.selectionEnd) {
            const minX = Math.min(this.selectionStart.x, this.selectionEnd.x);
            const maxX = Math.max(this.selectionStart.x, this.selectionEnd.x);
            const startY = Number.isFinite(this.selectionStart.time)
                ? this.timeToY(this.selectionStart.time)
                : this.selectionStart.y;
            const endY = Number.isFinite(this.selectionEnd.time)
                ? this.timeToY(this.selectionEnd.time)
                : this.selectionEnd.y;
            const minTime = (Number.isFinite(this.selectionStart.time) && Number.isFinite(this.selectionEnd.time))
                ? Math.min(this.selectionStart.time, this.selectionEnd.time)
                : null;
            const maxTime = (Number.isFinite(this.selectionStart.time) && Number.isFinite(this.selectionEnd.time))
                ? Math.max(this.selectionStart.time, this.selectionEnd.time)
                : null;
            return {
                minX,
                maxX,
                minY: Math.min(startY, endY),
                maxY: Math.max(startY, endY),
                minTime,
                maxTime
            };
        }
        const rect = overrideRect || this.activeBoxRect;
        if (rect) {
            const { minX, maxX, minTime, maxTime } = rect;
            const minY = Number.isFinite(maxTime) ? this.timeToY(maxTime) : rect.minY;
            const maxY = Number.isFinite(minTime) ? this.timeToY(minTime) : rect.maxY;
            return {
                minX,
                maxX,
                minY: Math.min(minY, maxY),
                maxY: Math.max(minY, maxY),
                minTime: minTime ?? null,
                maxTime: maxTime ?? null
            };
        }
        return null;
    }

    _getSlideChain(note) {
        if (!note || note.type !== 'slide') return [];
        if (Array.isArray(note.chainGroup) && note.chainGroup.length > 0) {
            return note.chainGroup;
        }
        return [note];
    }

    _getSelectionUnit(note) {
        if (!note) return [];
        if (note.type === 'slide') {
            return this._getSlideChain(note);
        }
        return [note];
    }

    _getNoteSpanTimes(note, baseTime = note?.time) {
        const isHold = (note?.type === 'hold' || (note?.holdDuration && note.holdDuration > 0));
        const isSlide = (note?.type === 'slide');
        const drag = this.draggingHold;
        const activeDrag = Boolean(drag && (drag.note === note || drag.chainSet?.has(note)));

        if (isHold) {
            const dur = activeDrag ? drag.currentDuration : (note.holdDuration || 0);
            return { kind: 'hold', startTime: baseTime, endTime: baseTime + dur, duration: dur, delay: 0 };
        }
        if (isSlide) {
            let effDelay = note.slideDelay || 0;
            let effDur = note.slideDuration || 0;
            if (activeDrag) {
                if (drag.mode === 'delay') {
                    effDelay = Math.max(0, effDelay + (drag.currentDelay - drag.originalDelay));
                } else if (drag.chainRatios && drag.chainRatios.has(note)) {
                    const ratio = drag.chainRatios.get(note);
                    effDelay = drag.originalDelay + drag.currentDuration * ratio.startFrac;
                    effDur = drag.currentDuration * ratio.durFrac;
                } else {
                    effDur = drag.currentDuration;
                }
            }
            const start = baseTime + effDelay;
            return { kind: 'slide', startTime: start, endTime: start + effDur, duration: effDur, delay: effDelay };
        }
        return { kind: 'note', startTime: baseTime, endTime: baseTime, duration: 0, delay: 0 };
    }

    _getSlideChainBounds(chain, dragMap = null) {
        if (!Array.isArray(chain) || chain.length === 0) return null;
        const size = (this.settings?.noteBaseSize || 11) * 1.1;
        let minX = Infinity;
        let maxX = -Infinity;
        for (const seg of chain) {
            const dragItem = dragMap ? dragMap.get(seg) : null;
            const lane = dragItem ? dragItem.targetLane : seg.pos;
            const lx = visualNoteRefPos[lane - 1]?.x;
            if (lx !== undefined) {
                if (lx < minX) minX = lx;
                if (lx > maxX) maxX = lx;
            }
        }
        if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;

        const first = chain[0];
        const last = chain[chain.length - 1];
        const firstDrag = dragMap ? dragMap.get(first) : null;
        const lastDrag = dragMap ? dragMap.get(last) : null;
        const headLane = firstDrag ? firstDrag.targetLane : first.pos;
        const tailLane = lastDrag ? lastDrag.targetLane : last.pos;
        const headX = visualNoteRefPos[headLane - 1]?.x;
        const tailX = visualNoteRefPos[tailLane - 1]?.x;

        const headSpan = this._getNoteSpanTimes(first, firstDrag ? firstDrag.targetTime : first.time);
        const tailSpan = this._getNoteSpanTimes(last, lastDrag ? lastDrag.targetTime : last.time);
        const startY = this.timeToY(headSpan.startTime);
        const endY = this.timeToY(tailSpan.endTime);
        const topY = Math.min(startY, endY);
        const boxH = Math.max(size, Math.abs(endY - startY));

        return {
            minX: minX - size / 2,
            maxX: maxX + size / 2,
            boxW: (maxX - minX) + size,
            topY,
            boxH,
            startY,
            endY,
            headX,
            tailX,
            headSpan,
            tailSpan,
            totalDuration: Math.max(0, tailSpan.endTime - headSpan.startTime)
        };
    }

    _updateBoxSelection() {
        if (!this._state || !this._state.visualBuckets) return;
        const box = this._getBoxLogicalBounds();
        if (!box) return;

        const { minX, maxX, minY, maxY, minTime, maxTime } = box;
        const nextSelection = this._boxBaseSelection ? new Set(this._boxBaseSelection) : new Set();

        const candidates = Array.isArray(this._state.allNotes)
            ? this._state.allNotes
            : [
                ...(this._state.visualBuckets.tapnhold || []),
                ...(this._state.visualBuckets.slide || []),
                ...(this._state.visualBuckets.touch || [])
            ];

        for (const note of candidates) {
            if (!note) continue;
            let noteX = visualNoteRefPos[note.pos - 1]?.x;
            if (note.type === 'touch' || note.touchPos) {
                noteX = visualNoteRefPos[8]?.x;
            }
            if (noteX === undefined || noteX < minX || noteX > maxX) continue;

            const span = this._getNoteSpanTimes(note);
            let inRange = false;
            if (minTime !== null && maxTime !== null) {
                inRange = (span.endTime >= minTime - 1e-5 && span.startTime <= maxTime + 1e-5);
            } else {
                const startY = this.timeToY(span.startTime);
                const endY = this.timeToY(span.endTime);
                inRange = (Math.max(startY, endY) >= minY && Math.min(startY, endY) <= maxY);
            }

            if (inRange) {
                for (const u of this._getSelectionUnit(note)) {
                    nextSelection.add(u);
                }
            }
        }

        this.selectedNotes = nextSelection;
    }

    getMemoizedTintedImage(imgKeyOrImg, opacity, config) {
        return memoizeTintedImage(this.images, this._tintCache, imgKeyOrImg, opacity, config, false);
    }

    /**
     * 取得調整亮度後的快取圖片 (採用 0.05 粒度量化 Key)
     * @param {string|HTMLImageElement|HTMLCanvasElement|OffscreenCanvas} imgKeyOrImg
     * @param {number} [brightness=1] 亮度倍率 (0 = 全黑, 1 = 原圖, > 1 = 提亮)
     */
    getMemoizedBrightnessImage(imgKeyOrImg, brightness = 1) {
        return memoizeBrightenedImage(this.images, this._brightnessCache, imgKeyOrImg, brightness);
    }

    _getCssScale(cssWidth, cssHeight) {
        const minDim = Math.min(cssWidth || 0, cssHeight || 0);
        if (minDim <= 0) return 0;
        const baseScale = minDim / this.scaleBase;
        const maxMul = Number(this.settings?.visualTrackMaxScale);
        if (Number.isFinite(maxMul) && maxMul > 0) {
            const nb = Number(this.settings?.noteBaseSize) || 11;
            return Math.min(baseScale, nb * maxMul);
        }
        return baseScale;
    }

    _getCanvasScale(physWidth, physHeight, dpr = this.dpr || 1) {
        const safeDpr = (Number.isFinite(dpr) && dpr > 0) ? dpr : 1;
        return this._getCssScale((physWidth || 0) / safeDpr, (physHeight || 0) / safeDpr) * safeDpr;
    }

    getCanvasWH() {
        const w = this.canvas.clientWidth || 0;
        const h = this.canvas.clientHeight || 0;

        if (!this._canvasWH) {
            this._canvasWH = { width: 0, height: 0 };
        }
        const cssScale = this._getCssScale(w, h);
        if (cssScale <= 0) {
            this._canvasWH.width = 0;
            this._canvasWH.height = 0;
            return this._canvasWH;
        }
        const invP = 0.5 / cssScale;
        this._canvasWH.width = w * invP;
        this._canvasWH.height = h * invP;
        return this._canvasWH;
    }

    setZoom(zoom) {
        this.zoom = zoom;
    }

    _ensureBpmTimeline() {
        const tags = this._state?.visualBuckets?.tags || this.tags || null;
        const fallback = (Number.isFinite(this._state?.clockBpm) && this._state.clockBpm > 0)
            ? this._state.clockBpm
            : 120;
        const count = Array.isArray(tags) ? tags.length : -1;
        if (this._bpmTimelineTagsRef !== tags || this._bpmTimelineCount !== count || this._bpmTimelineFallback !== fallback) {
            this._bpmTimeline = buildBpmTimeline(tags, fallback);
            this._bpmTimelineTagsRef = tags;
            this._bpmTimelineCount = count;
            this._bpmTimelineFallback = fallback;
        }
        return this._bpmTimeline;
    }

    timeToBeatPos(time) {
        return timeToBeatPos(this._ensureBpmTimeline(), time);
    }

    beatPosToTime(beatPos) {
        return beatPosToTime(this._ensureBpmTimeline(), beatPos);
    }

    timeToY(time) {
        const gtBp = (this._gtBeatPos !== null && this._gtBeatPos !== undefined)
            ? this._gtBeatPos
            : this.timeToBeatPos(this.globalTime);
        return (this.timeToBeatPos(time) - gtBp) * -(this.zoom || 1);
    }

    yToTime(y) {
        const gtBp = (this._gtBeatPos !== null && this._gtBeatPos !== undefined)
            ? this._gtBeatPos
            : this.timeToBeatPos(this.globalTime);
        return this.beatPosToTime(gtBp - y / (this.zoom || 1));
    }

    shiftTimeByVisualPixels(baseTime, deltaPx) {
        const zoom = this.zoom || 100;
        const baseBp = this.timeToBeatPos(baseTime || 0);
        return this.beatPosToTime(baseBp + deltaPx / zoom);
    }

    setImages(images) {
        this.images = images;
        this._tintCache?.clear();
        this._brightnessCache?.clear();
    }

    setContext(ctx) {
        this.ctx = ctx;
        if (ctx?.canvas) this.canvas = ctx.canvas;
    }

    resize(width, height, dpr = 1, force = false) {
        if (!this.canvas || !this.ctx) return false;
        this.dpr = dpr;
        const w = Math.round(width * dpr);
        const h = Math.round(height * dpr);
        const p = this._getCssScale(width, height) * dpr;

        const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;
        const scaleChanged = Math.abs((this._appliedScale || 0) - p) > 1e-6;
        if (!force && !sizeChanged && !scaleChanged) {
            return false;
        }

        if (sizeChanged) {
            this.canvas.width = w;
            this.canvas.height = h;
        }

        this.ctx.setTransform(p, 0, 0, p, w / 2, h / 2);
        this._appliedScale = p;
        this._canvasWH = null;
        return true;
    }

    drawImgAtcenter(img, size, offsetX = 0, offsetY = 0, imgWidthMul = 1, imgHeightMul = 1) {
        return drawImgAtcenter(this.ctx, getFastSprite(img), size, offsetX, offsetY, imgWidthMul, imgHeightMul);
    }

    drawTap(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine } = s;
        const t = (noteTime - this.globalTime);

        const img = this.images[isMine ? (isBreak ? "tap_break_mine" : "tap_mine") : (isBreak ? "tap_break" : (isDouble ? "tap_each" : "tap"))];
        if (imgNotExists(img)) return;
        const size = this.settings.noteBaseSize;
        const x = visualNoteRefPos[pos - 1].x;
        const y = this.timeToY(noteTime);

        const isPassed = t <= 0;
        if (isPassed) {
            this.ctx.globalAlpha = this.passOpacity;
        }
        this.drawImgAtcenter(img, size, x, y);
        if (s.isEx && !isMine) {
            this._tempColorConfig.colorCode = this.exColor[isBreak ? "break" : (isDouble ? "double" : "tap")];
            const ex = this.getMemoizedTintedImage("tap_ex", 0.6, this._tempColorConfig);
            this.drawImgAtcenter(ex, size, x, y);
        }
        if (isPassed) {
            this.ctx.globalAlpha = 1;
        }
    }

    drawStar(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMultiple, isMine } = s;
        const t = (noteTime - this.globalTime);

        const isPink = Boolean(this.settings.pinkStars);
        const img = this.images[isMine ?
            (isMultiple ? (isBreak ? "star_break_double_mine" : "star_mine_double") : (isBreak ? "star_break_mine" : "star_mine"))
            : (isMultiple ? (isBreak ? "star_break_double" : (isDouble ? "star_each_double" : (isPink ? "star_pink_double" : "star_double")))
                : (isBreak ? "star_break" : (isDouble ? "star_each" : (isPink ? "star_pink" : "star"))))
        ];
        if (imgNotExists(img)) return;
        const size = this.settings.noteBaseSize;
        const x = visualNoteRefPos[pos - 1].x;
        const y = this.timeToY(noteTime);

        const isPassed = t <= 0;
        if (isPassed) {
            this.ctx.globalAlpha = this.passOpacity;
        }
        this.drawImgAtcenter(img, size, x, y);
        if (s.isEx && !isMine) {
            this._tempColorConfig.colorCode = this.exColor[isBreak ? "break" : (isDouble ? "double" : "star")];
            const ex = this.getMemoizedTintedImage(isMultiple ? "star_ex_double" : "star_ex", 0.4, this._tempColorConfig);
            this.drawImgAtcenter(ex, size * 0.95, x, y);
        }
        if (isPassed) {
            this.ctx.globalAlpha = 1;
        }
    }

    drawTouch(s) {
        const { time: noteTime, pos, touchPos, isBreak, isDouble, isMine, holdDuration } = s;
        const t = (noteTime - this.globalTime);
        const touchX = visualNoteRefPos[8]?.x ?? 0;

        if (holdDuration) {
            const imgs = [];
            for (let i = 0; i < 4; i++) {
                const img = this.images[isMine ? ("touchhold_" + i + "_mine") : (isBreak ? ("touchhold_break_" + i) : ("touchhold_" + i))];
                if (imgNotExists(img)) return;
                imgs.push(img);
            }
            const touchPoint = this.images[isMine ? (isBreak ? "touch_break_point_mine" : "touch_point_mine") : (isBreak ? "touch_break_point" : (isDouble ? "touch_point_each" : "touch_point"))];

            this.ctx.save();

            const size = this.settings.noteBaseSize * 0.6;
            const startY = this.timeToY(noteTime);
            const endY = this.timeToY(noteTime + holdDuration);

            this.ctx.translate(touchX, startY);
            this.ctx.lineWidth = size * 0.6;
            let hp = (endY - startY) / 4;

            if (isMine) {
                this.ctx.globalAlpha = 0.6;
                this.ctx.globalCompositeOperation = "source-over";
                this.ctx.strokeStyle = "#737373";
                this.ctx.beginPath();
                this.ctx.moveTo(0, 0);
                this.ctx.lineTo(0, hp * 4);
                this.ctx.closePath();
                this.ctx.stroke();
            } else {
                this.ctx.globalAlpha = 0.4;
                this.ctx.globalCompositeOperation = "lighter";
                for (let i = 0; i < 4; i++) {
                    this.ctx.beginPath();
                    this.ctx.moveTo(0, hp * i);
                    this.ctx.lineTo(0, hp * (i + 1));
                    this.ctx.closePath();
                    switch (i) {
                        case 0:
                            this.ctx.strokeStyle = "#EC4402";
                            break;
                        case 1:
                            this.ctx.strokeStyle = "#F6EE01";
                            break;
                        case 2:
                            this.ctx.strokeStyle = "#0CA163";
                            break;
                        case 3:
                            this.ctx.strokeStyle = "#0197F5";
                            break;
                    }
                    this.ctx.stroke();
                }
            }
            this.ctx.globalCompositeOperation = "source-over";
            this.ctx.globalAlpha = 1;
            this.ctx.rotate(Math.PI * -0.75);
            if (t <= 0) {
                this.ctx.globalAlpha = this.passOpacity;
            }
            for (let i = 0; i < 4; i++) {
                this.ctx.drawImage(imgs[i], -size * 1.365 * 0.5, 0, size * 1.365, size);
                this.ctx.rotate(Math.PI / 2);
            }
            this.drawImgAtcenter(touchPoint, size * 0.4);
            this.ctx.restore();
            return;
        }

        const img = this.images[isMine ? (isBreak ? "touch_break_mine" : "touch_mine") : (isBreak ? "touch_break" : (isDouble ? "touch_each" : "touch"))];
        const touchPoint = this.images[isMine ? (isBreak ? "touch_break_point_mine" : "touch_point_mine") : (isBreak ? "touch_break_point" : (isDouble ? "touch_point_each" : "touch_point"))];
        if (imgNotExists(img)) return;

        this.ctx.save();

        const size = this.settings.noteBaseSize * 0.6;
        const a = 1.5;

        this.ctx.translate(touchX, this.timeToY(noteTime));
        if (t <= 0) {
            this.ctx.globalAlpha = this.passOpacity;
        }
        for (let i = 0; i < 4; i++) {
            this.ctx.drawImage(img, -size * 1.365 * 0.5, size * 0.15 * (a - 1.5), size * 1.365, size);
            this.ctx.rotate(Math.PI / 2);
        }
        this.drawImgAtcenter(touchPoint, size * 0.4);

        this.ctx.restore();
    }

    drawHold(s) {
        let { time: noteTime, pos, isBreak, isDouble, isMine, holdDuration } = s;
        if (this.draggingHold && this.draggingHold.note === s) {
            holdDuration = this.draggingHold.currentDuration;
        }
        const t = (noteTime - this.globalTime);
        const posInfo = visualNoteRefPos[pos - 1];

        const img = this.images[isMine ? (isBreak ? "hold_break_mine" : "hold_mine") : (isBreak ? "hold_break" : (isDouble ? "hold_each" : "hold"))];
        if (imgNotExists(img)) return;

        function drawHoldImage(ctx, img, size, sizeOffset) {
            ctx.drawImage(img, 0, 0, 122, 55, -size / 2, -size * 1.64 * 0.35, size, size * 1.64 * 0.275);
            ctx.drawImage(img, 0, 55, 122, 90, -size / 2, -size * 1.64 * 0.0785, size, size * 1.64 * (0.17 + sizeOffset));
            ctx.drawImage(img, 0, 145, 122, 55, -size / 2, size * 1.64 * (0.09 + sizeOffset), size, size * 1.64 * 0.275);
        }

        const size = this.settings.noteBaseSize;
        const startY = this.timeToY(noteTime);
        const beatDur = Math.max(0, this.timeToBeatPos(noteTime + holdDuration) - this.timeToBeatPos(noteTime));
        const sizeOffset = beatDur * 0.0555 * this.zoom;

        this.ctx.save();
        this.ctx.translate(posInfo.x, startY);
        this.ctx.rotate(Math.PI);
        if (t <= -holdDuration) {
            this.ctx.globalAlpha = this.passOpacity;
        }

        drawHoldImage(this.ctx, img, size, sizeOffset);

        if (s.isEx && !isMine) {
            this._tempColorConfig.colorCode = isBreak ? this.exColor.break : (isDouble ? this.exColor.double : this.exColor.tap);
            const ex = this.getMemoizedTintedImage("hold_ex", 0.6, this._tempColorConfig);
            drawHoldImage(this.ctx, ex, size, sizeOffset);
        }
        this.ctx.restore();
    }

    drawSlideChainLinks(slides) {
        if (!Array.isArray(slides) || slides.length === 0) return;
        const ctx = this.ctx;
        const visited = new Set();

        for (const s of slides) {
            const chain = this._getSlideChain(s);
            if (chain.length <= 1 || visited.has(chain[0])) continue;
            visited.add(chain[0]);

            const first = chain[0];
            const linkColor = first.isMine
                ? 'rgba(170, 170, 170, 0.78)'
                : (first.isBreak ? 'rgba(255, 100, 13, 0.85)' : (first.isDouble ? 'rgba(255, 223, 0, 0.85)' : 'rgba(0, 229, 255, 0.82)'));

            for (let k = 0; k < chain.length - 1; k++) {
                const segA = chain[k];
                const segB = chain[k + 1];
                const xA = visualNoteRefPos[segA.pos - 1]?.x;
                const xB = visualNoteRefPos[segB.pos - 1]?.x;
                if (xA === undefined || xB === undefined) continue;

                const spanA = this._getNoteSpanTimes(segA);
                const spanB = this._getNoteSpanTimes(segB);
                const yA = this.timeToY(spanA.endTime);
                const yB = this.timeToY(spanB.startTime);

                ctx.save();
                if (this.globalTime >= spanA.endTime) {
                    ctx.globalAlpha = this.passOpacity;
                }
                ctx.strokeStyle = linkColor;
                ctx.fillStyle = linkColor;
                ctx.lineWidth = 1.4;
                ctx.lineCap = 'round';
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(xA, yA);
                ctx.lineTo(xB, yB);
                ctx.stroke();

                ctx.setLineDash([]);
                const dotR = 1.6;
                for (const [dx, dy] of [[xA, yA], [xB, yB]]) {
                    ctx.beginPath();
                    if (typeof ctx.arc === 'function') {
                        ctx.arc(dx, dy, dotR, 0, Math.PI * 2);
                    } else {
                        ctx.rect(dx - dotR, dy - dotR, dotR * 2, dotR * 2);
                    }
                    ctx.fill();
                }
                ctx.restore();
            }
        }
    }

    drawSlide(s) {
        const target = this.images[s.isMine ? (s.isBreak ? "slide_break_mine" : "slide_mine") : (s.isBreak ? "slide_break" : (s.isDouble ? "slide_each" : "slide"))];
        if (imgNotExists(target)) return;

        const { time: noteTime, pos } = s;
        const span = this._getNoteSpanTimes(s);
        const slideDelay = span.delay;
        const slideDuration = span.duration;
        const t = noteTime - this.globalTime;
        const startY = this.timeToY(noteTime + slideDelay);
        const beatLen = Math.max(0, this.timeToBeatPos(noteTime + slideDelay + slideDuration) - this.timeToBeatPos(noteTime + slideDelay));

        this.drawPathWithArrows(target, visualNoteRefPos[pos - 1].x, startY, beatLen, -(t + slideDelay) / slideDuration);
    }

    drawPathWithArrows(img, x, startY, beatLen, passT, config = { spacing: 4.36 }) {
        const arrowCount = Math.floor((beatLen * this.zoom) / config.spacing);

        this.ctx.save();
        for (let i = arrowCount; i > 0; i--) {
            this.ctx.save();
            this.ctx.translate(x, startY - i * config.spacing);
            this.ctx.rotate(Math.PI / 2);
            if (passT >= i / arrowCount) {
                this.ctx.globalAlpha = this.passOpacity;
            }
            this.drawImgAtcenter(img, 1, 0, 0, 7 * 0.9, 9.4 * 0.9);
            this.ctx.restore();
        }
        this.ctx.restore();
    }

    _drawRoundRect(ctx, x, y, w, h, r) {
        if (typeof ctx.roundRect === 'function') {
            ctx.beginPath();
            ctx.roundRect(x, y, w, h, r);
        } else {
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.lineTo(x + w - r, y);
            ctx.quadraticCurveTo(x + w, y, x + w, y + r);
            ctx.lineTo(x + w, y + h - r);
            ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
            ctx.lineTo(x + r, y + h);
            ctx.quadraticCurveTo(x, y + h, x, y + h - r);
            ctx.lineTo(x, y + r);
            ctx.quadraticCurveTo(x, y, x + r, y);
            ctx.closePath();
        }
    }

    drawGlobalGrid() {
        const { ctx } = this;
        const { height: h } = this.getCanvasWH();
        if (!ctx || h <= 0) return;

        const zoom = this.zoom || 1;
        const bs = this.settings?.noteBaseSize || 11;
        const lineWidth = bs * 4.5; // 涵蓋 9 個軌道之總半寬 (中央 X=0，向左向右各 4.5 軌)
        const tb1 = Math.max(1, parseInt(this.tb1, 10) || 4);
        const tb2 = Math.max(1, parseInt(this.tb2, 10) || 4);
        const gridDiv = Math.max(1, parseInt(this.settings?.gridDivision, 10) || 4);

        const dpr = this.dpr || 1;
        const cssW = this.canvas?.clientWidth || ((this.canvas?.width || 0) / dpr);
        const cssH = this.canvas?.clientHeight || ((this.canvas?.height || 0) / dpr);
        const cssScale = this._getCssScale(cssW, cssH) || (this._appliedScale / dpr) || 1;
        const pxPerBp = zoom * cssScale;

        const beatBp = 2.0 / tb2;
        const measureBp = tb1 * beatBp;
        const subBp = 2.0 / gridDiv;

        const measurePx = measureBp * pxPerBp;
        const beatPx = beatBp * pxPerBp;
        const subPx = subBp * pxPerBp;

        const MIN_SUB_GAP_PX = 8;
        const MIN_BEAT_GAP_PX = 8;
        const MIN_MEASURE_GAP_PX = 6;

        const timeline = this._ensureBpmTimeline();
        const gtBp = (this._gtBeatPos !== null && this._gtBeatPos !== undefined)
            ? this._gtBeatPos
            : this.timeToBeatPos(this.globalTime);
        const visMinBp = Math.max(0, gtBp - h / zoom - 0.1);
        const visMaxBp = gtBp + h / zoom + 0.1;

        const drawLinesForStep = (stepBp, segStartBp, startBp, endBp, strokeStyle, lineWidthPx) => {
            const firstIdx = Math.max(0, Math.ceil((startBp - segStartBp - 1e-6) / stepBp));
            const lastIdx = Math.floor((endBp - segStartBp + 1e-6) / stepBp);
            if (lastIdx < firstIdx || (lastIdx - firstIdx) > 2000) return;

            ctx.strokeStyle = strokeStyle;
            ctx.lineWidth = lineWidthPx;
            ctx.beginPath();
            for (let k = firstIdx; k <= lastIdx; k++) {
                const bp = segStartBp + k * stepBp;
                const y = (bp - gtBp) * -zoom;
                ctx.moveTo(-lineWidth, y);
                ctx.lineTo(lineWidth, y);
            }
            ctx.stroke();
        };

        ctx.save();
        ctx.setLineDash([]);

        for (let s = 0; s < timeline.length; s++) {
            const segStartBp = Math.max(0, timeline[s].beatPos);
            const segEndBp = (s + 1 < timeline.length) ? timeline[s + 1].beatPos : Infinity;
            if (segEndBp <= visMinBp || segStartBp > visMaxBp) continue;

            const drawStartBp = Math.max(segStartBp, visMinBp);
            const drawEndBp = Math.min(segEndBp - 1e-6, visMaxBp);
            if (drawEndBp < drawStartBp) continue;

            // 1. 全域切分細線（若螢幕間距過密則不渲染）
            if (subPx >= MIN_SUB_GAP_PX) {
                drawLinesForStep(subBp, segStartBp, drawStartBp, drawEndBp, 'rgba(255, 255, 255, 0.35)', 0.5);
            }

            // 2. 拍號節拍輔助線（依 tb2 拍號分母繪製；過密則不渲染）
            if (beatPx >= MIN_BEAT_GAP_PX && (gridDiv !== tb2 || tb1 > 1)) {
                drawLinesForStep(beatBp, segStartBp, drawStartBp, drawEndBp, 'rgba(255, 232, 101, 0.55)', 0.65);
            }

            // 3. 小節線（過密則不渲染）
            if (measurePx >= MIN_MEASURE_GAP_PX) {
                drawLinesForStep(measureBp, segStartBp, drawStartBp, drawEndBp, '#ffe865', 1.0);
            }
        }

        ctx.restore();
    }

    drawTagLabel(tag) {
        if (!tag) return;
        const { ctx } = this;
        const { height: h } = this.getCanvasWH();
        if (!ctx || h <= 0) return;

        const bs = this.settings.noteBaseSize;
        const lineWidth = bs * 4.5;
        const y = this.timeToY(tag.time);
        if (Math.abs(y) > h + 20) return;

        ctx.save();
        if (tag.type === 'bpm') {
            if (this.layerMode === 'bpm') {
                const capsuleH = Math.max(10, bs * 0.7);
                const capsuleY = y - capsuleH / 2;
                const capW = lineWidth - 1;
                const capX = -lineWidth;

                ctx.fillStyle = '#2952d4';
                this._drawRoundRect(ctx, capX, capsuleY, capW, capsuleH, 3);
                ctx.fill();

                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 4.5px Arial';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(`BPM ${tag.value}`, capX + capW / 2, y);
            } else {
                ctx.fillStyle = '#bdaa40';
                ctx.font = "5px Arial";
                ctx.textAlign = "left";
                ctx.translate(bs * -4 - 1.5, y - 1);
                ctx.rotate(-Math.PI / 2);
                ctx.fillText(tag.value.toString(), 0, 0);
            }
        } else if (tag.type === 'split') {
            if (this.layerMode === 'bpm') {
                if (!tag.synthetic) {
                    const capsuleH = Math.max(10, bs * 0.7);
                    const capsuleY = y - capsuleH / 2;
                    const capW = lineWidth - 1;
                    const capX = 1;

                    ctx.fillStyle = '#8a0014';
                    this._drawRoundRect(ctx, capX, capsuleY, capW, capsuleH, 3);
                    ctx.fill();

                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 4.5px Arial';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(`{ ${tag.value}} `, capX + capW / 2, y);
                }
            } else if (!tag.nohead) {
                ctx.fillStyle = '#9c9c9c';
                ctx.font = "5px Arial";
                ctx.textAlign = "right";
                ctx.translate(bs * 4 + 1.5, y - 1);
                ctx.rotate(Math.PI / 2);
                ctx.fillText(tag.value.toString(), 0, 0);
            }
        }
        ctx.restore();
    }


    drawAudioWaveform(audioBuffer, offset = 0) {
        if (!audioBuffer) return;
        const ctx = this.ctx;
        const { width: w, height: h } = this.getCanvasWH();
        if (!ctx || w <= 0 || h <= 0) return;

        const waveCache = getAudioWaveformPeaks(audioBuffer);
        if (!waveCache) return;

        const { peaks, rate: bucketRate, duration } = waveCache;
        const totalBuckets = peaks.length;

        const zoom = this.zoom || 1;
        const timeline = this._ensureBpmTimeline();
        const gtBp = (this._gtBeatPos !== null && this._gtBeatPos !== undefined)
            ? this._gtBeatPos
            : timeToBeatPos(timeline, this.globalTime);
        const waveHalfWidth = w * this.audioWaveformWidthRatio;
        const audioAmp = this.audioAmp || 1.0;

        ctx.save();
        ctx.lineWidth = 1;
        ctx.strokeStyle = this.settings?.previewWaveformColor || '#888888';
        ctx.globalAlpha = 0.8;

        const maxY = Math.ceil(h) + 1;
        const minY = -maxY;
        const bpPerStep = 1 / zoom;

        ctx.beginPath();

        for (let drawY = minY; drawY <= maxY; drawY++) {
            const bpCenter = gtBp - drawY * bpPerStep;
            const t0 = beatPosToTime(timeline, bpCenter - 0.5 * bpPerStep) + offset;
            const t1 = beatPosToTime(timeline, bpCenter + 0.5 * bpPerStep) + offset;
            if (t1 < 0 || t0 > duration) continue;

            const clampedT0 = Math.max(0, t0);
            const clampedT1 = Math.min(duration, t1);
            const bStart = Math.max(0, Math.floor(clampedT0 * bucketRate));
            const bEnd = Math.min(totalBuckets, Math.max(bStart + 1, Math.ceil(clampedT1 * bucketRate)));

            let peak = 0;
            for (let b = bStart; b < bEnd; b++) {
                const v = peaks[b];
                if (v > peak) peak = v;
            }

            if (peak <= 0.002) continue;

            const amp = Math.min(1, peak * audioAmp);
            const pxW = amp * waveHalfWidth;
            if (pxW < 0.5) continue;

            ctx.moveTo(-pxW, drawY);
            ctx.lineTo(pxW, drawY);
        }

        ctx.stroke();
        ctx.restore();
    }

    setNoteEditCallbacks(onPlace, onDelete, onChange, onPlaceHold, onUpdateHoldDuration, onMoveNotes, onUpdateSlideDelay) {
        this.onPlaceNote = onPlace;
        this.onDeleteNote = onDelete;
        this.onChangeNote = onChange;
        this.onPlaceHold = onPlaceHold;
        if (onUpdateHoldDuration) {
            this.onUpdateHoldDuration = onUpdateHoldDuration;
        }
        if (onMoveNotes) {
            this.onMoveNotes = onMoveNotes;
        }
        if (onUpdateSlideDelay) {
            this.onUpdateSlideDelay = onUpdateSlideDelay;
        }
    }

    setPendingSelectionRemap(targets) {
        this._pendingSelectionRemap = Array.isArray(targets) && targets.length > 0 ? targets : null;
    }

    remapSelection(newNotes) {
        if (!Array.isArray(newNotes)) return;
        const targets = this._pendingSelectionRemap
            || (this.selectedNotes.size > 0
                ? Array.from(this.selectedNotes).map(n => ({
                    time: n.time,
                    pos: n.pos,
                    touchPos: n.touchPos || null,
                    type: n.type,
                    hitPart: n.hitPart,
                    slideEnd: n.slideEnd,
                    slideMid: n.slideMid,
                    slideType: n.slideType,
                    slideDelay: n.slideDelay,
                    chainIndex: n.chainIndex
                }))
                : null);

        const hadPending = Boolean(this._pendingSelectionRemap);
        this._pendingSelectionRemap = null;
        if (!targets || targets.length === 0) return;

        const nextSelection = new Set();
        for (const t of targets) {
            let best = null;
            let bestScore = Infinity;
            for (const candidate of newNotes) {
                if (!candidate || candidate.type !== t.type) continue;
                if (t.touchPos) {
                    if (candidate.touchPos !== t.touchPos || (t.touchPos !== 'C' && candidate.pos !== t.pos)) continue;
                } else {
                    if (candidate.touchPos || candidate.pos !== t.pos) continue;
                }
                const dt = Math.abs(candidate.time - t.time);
                if (dt > 0.01) continue;
                let penalty = dt;
                if (t.type === 'slide') {
                    if (t.slideEnd !== undefined && candidate.slideEnd !== t.slideEnd) penalty += 1;
                    if (t.slideMid !== undefined && candidate.slideMid !== t.slideMid) penalty += 0.5;
                    if (t.slideType !== undefined && candidate.slideType !== t.slideType) penalty += 0.5;
                    if (t.chainIndex !== undefined && candidate.chainIndex !== t.chainIndex) penalty += 0.35;
                    if (t.slideDelay !== undefined && Math.abs((candidate.slideDelay || 0) - t.slideDelay) > 0.01) penalty += 0.25;
                }
                if (penalty < bestScore) {
                    bestScore = penalty;
                    best = candidate;
                }
            }
            if (best) {
                if (t.hitPart) best.hitPart = t.hitPart;
                else if (best.type === 'slide') best.hitPart = 'track';
                for (const u of this._getSelectionUnit(best)) {
                    nextSelection.add(u);
                }
            }
        }

        if (hadPending || nextSelection.size > 0) {
            this.selectedNotes = nextSelection;
            if (hadPending) {
                this._notifySelectionChange();
            }
            if (!this._isLoopActive()) this._upd();
        }
    }

    setSelectionCallback(cb) {
        this.onSelectionChange = cb;
    }

    _notifySelectionChange() {
        if (typeof this.onSelectionChange === 'function') {
            this.onSelectionChange(this.selectedNotes);
        }
    }

    _getRectScale(rect) {
        const w = this.canvas.width;
        const h = this.canvas.height;
        const fallback = this.dpr || (this.settings?.lowRes ? 1 : (window.devicePixelRatio || 1));
        return {
            w,
            h,
            scaleX: rect && rect.width > 0 ? (w / rect.width) : fallback,
            scaleY: rect && rect.height > 0 ? (h / rect.height) : fallback
        };
    }

    getNoteScreenPos(note) {
        if (!note) return null;
        let noteX = visualNoteRefPos[note.pos - 1]?.x;
        if (note.type === 'touch' || note.touchPos) {
            noteX = visualNoteRefPos[8]?.x;
        }
        if (noteX === undefined) return null;

        let targetTime = note.time;
        if (note.type === 'slide' || note.hitPart === 'track') {
            const chain = (note.type === 'slide') ? this._getSlideChain(note) : [];
            if (chain.length > 1) {
                const bounds = this._getSlideChainBounds(chain);
                if (bounds) {
                    noteX = (bounds.minX + bounds.maxX) / 2;
                    targetTime = bounds.headSpan.startTime + bounds.totalDuration / 2;
                }
            } else {
                const span = this._getNoteSpanTimes(note);
                targetTime = span.startTime + span.duration / 2;
            }
        }
        const noteY = this.timeToY(targetTime);

        const rect = this.canvas.getBoundingClientRect();
        const { w, h, scaleX, scaleY } = this._getRectScale(rect);
        const dpr = this.dpr || (this.settings?.lowRes ? 1 : (window.devicePixelRatio || 1));
        const p = this._getCanvasScale(w, h, dpr) || 1;

        const physicalX = noteX * p + w / 2;
        const physicalY = noteY * p + h / 2;
        const clientX = rect.left + physicalX / scaleX;
        const clientY = rect.top + physicalY / scaleY;

        return { clientX, clientY };
    }

    setTimeQuantizer(quantizer) {
        this.quantizeTime = quantizer;
    }

    _hitTestLane(mouseX) {
        let closestLane = null;
        let minDiff = Infinity;
        for (let i = 0; i < 9; i++) {
            const diff = Math.abs(mouseX - visualNoteRefPos[i].x);
            if (diff < minDiff) {
                minDiff = diff;
                closestLane = (i === 8) ? 'T' : (i + 1);
            }
        }
        if (minDiff <= this.settings.noteBaseSize * 0.5) {
            return closestLane;
        }
        return null;
    }

    _hitTestNote(mouseX, mouseY) {
        if (!this._state || !this._state.visualBuckets) return null;
        const tolerance = this.settings.noteBaseSize * 0.7;
        const gridDiv = Math.max(1, parseInt(this.settings?.gridDivision, 10) || 4);
        const subStepY = (2.0 / gridDiv) * (this.zoom || 100);
        // 編輯模式下若切分線間距小於音符熱區，限縮垂直判定高度，避免鄰近切分點被現有音符吸附搶走
        const dyTolerance = (this.editMode === 'edit')
            ? Math.min(tolerance, Math.max(2.5, subStepY * 0.42))
            : tolerance;

        // Helper check for a candidate note head
        const checkCandidate = (note, noteX) => {
            const noteY = this.timeToY(note.time);
            const dx = Math.abs(mouseX - noteX);
            const dy = Math.abs(mouseY - noteY);
            return dx <= tolerance && dy <= dyTolerance;
        };

        const isTailHandleHit = (noteX, endY) => (
            Math.abs(mouseX - noteX) <= tolerance * 1.2 &&
            Math.abs(mouseY - endY) <= Math.max(tolerance * 0.7, 4)
        );

        const matchSlideHandle = (note) => {
            const noteX = visualNoteRefPos[note.pos - 1]?.x;
            if (noteX === undefined) return null;
            const span = this._getNoteSpanTimes(note);
            const startY = this.timeToY(span.startTime);
            const endY = this.timeToY(span.endTime);
            const hitTail = (note.lastSlide !== false) && isTailHandleHit(noteX, endY);
            const hitDelay = (note.firstSlide !== false) && isTailHandleHit(noteX, startY);
            if (hitTail && hitDelay) {
                return Math.abs(mouseY - endY) <= Math.abs(mouseY - startY) ? 'tail' : 'delay';
            }
            if (hitTail) return 'tail';
            if (hitDelay) return 'delay';
            return null;
        };

        // 若已選取的 Slide 起始點 / 尾端命中，優先允許抓取手把（含 delay=0 與同軌多分支重疊時）
        for (const note of this._state.visualBuckets.slide) {
            if (!this.selectedNotes.has(note)) continue;
            const part = matchSlideHandle(note);
            if (part) {
                note.hitPart = part;
                return note;
            }
        }

        // 1. 優先檢查星星頭與普通音符頭部 (tapnhold)
        for (const note of this._state.visualBuckets.tapnhold) {
            const noteX = visualNoteRefPos[note.pos - 1]?.x;
            if (noteX !== undefined) {
                // 優先檢測 Hold 尾部膠囊狀手把 (Tail handle)
                if (note.type === 'hold' && (note.holdDuration !== undefined && note.holdDuration !== null)) {
                    const span = this._getNoteSpanTimes(note);
                    const endY = this.timeToY(span.endTime);
                    if (isTailHandleHit(noteX, endY)) {
                        note.hitPart = 'tail';
                        return note;
                    }
                }
                if (checkCandidate(note, noteX)) {
                    note.hitPart = note.isStar ? 'head' : 'note';
                    return note;
                }
                if (note.type === 'hold' && note.holdDuration) {
                    const dx = Math.abs(mouseX - noteX);
                    if (dx <= tolerance) {
                        const span = this._getNoteSpanTimes(note);
                        const startY = this.timeToY(span.startTime);
                        const endY = this.timeToY(span.endTime);
                        const minY = Math.min(startY, endY) - tolerance;
                        const maxY = Math.max(startY, endY) + tolerance;
                        if (mouseY >= minY && mouseY <= maxY) {
                            note.hitPart = 'body';
                            return note;
                        }
                    }
                }
            }
        }

        // 2a. 先掃描所有 Slide 的尾端拉桿與起點延遲點，避免同頭或同軌較長軌跡遮蔽短分支手把
        for (const note of this._state.visualBuckets.slide) {
            const part = matchSlideHandle(note);
            if (part) {
                note.hitPart = part;
                return note;
            }
        }

        // 2b. 再掃描滑星星星頭與軌跡區間 (已選取者優先)
        const slideCandidates = [
            ...this._state.visualBuckets.slide.filter(n => this.selectedNotes.has(n)),
            ...this._state.visualBuckets.slide.filter(n => !this.selectedNotes.has(n))
        ];
        for (const note of slideCandidates) {
            const noteX = visualNoteRefPos[note.pos - 1]?.x;
            if (noteX === undefined) continue;

            const dx = Math.abs(mouseX - noteX);
            if (dx <= tolerance) {
                const headY = this.timeToY(note.time);
                if (Math.abs(mouseY - headY) <= dyTolerance) {
                    note.hitPart = 'head';
                    return note;
                }

                const span = this._getNoteSpanTimes(note);
                const startY = this.timeToY(span.startTime);
                const endY = this.timeToY(span.endTime);
                const minY = Math.min(startY, endY) - tolerance;
                const maxY = Math.max(startY, endY) + tolerance;
                if (mouseY >= minY && mouseY <= maxY) {
                    note.hitPart = 'track';
                    return note;
                }
            }
        }

        // 3. 檢查 touch (位於 Touch 軌道，索引 8)
        for (const note of this._state.visualBuckets.touch) {
            const noteX = visualNoteRefPos[8]?.x;
            if (noteX !== undefined && checkCandidate(note, noteX)) {
                note.hitPart = 'note';
                return note;
            }
        }

        return null;
    }

    _hitTestTag(mouseX, mouseY) {
        if (!this._state || !this._state.visualBuckets || !this._state.visualBuckets.tags) return null;
        const zoom = this.zoom;
        const gt = this.globalTime;
        const bs = this.settings?.noteBaseSize || 11;
        const lineWidth = bs * 4.5;
        const capsuleH = Math.max(10, bs * 0.7);
        const halfH = capsuleH / 2;
        const tags = this._state.visualBuckets.tags;

        // 必須點擊在 9 個軌道的寬度範圍內 [-lineWidth, lineWidth]
        if (mouseX < -lineWidth || mouseX > lineWidth) return null;

        let bestTag = null;
        let minDy = Infinity;

        for (const tag of tags) {
            const tagY = this.timeToY(tag.time);
            const dy = Math.abs(mouseY - tagY);
            if (dy <= halfH) {
                // 左側明確點中 BPM 膠囊 [-lineWidth, 0]
                if (tag.type === 'bpm' && mouseX <= 0 && mouseX >= -lineWidth) {
                    if (dy < minDy) {
                        minDy = dy;
                        bestTag = tag;
                    }
                }
                // 右側明確點中 Split 時值膠囊 (0, lineWidth] (排除內部衍生之虛擬標籤)
                else if (tag.type === 'split' && !tag.synthetic && mouseX > 0 && mouseX <= lineWidth) {
                    if (dy < minDy) {
                        minDy = dy;
                        bestTag = tag;
                    }
                }
            }
        }
        return bestTag;
    }

    drawBackground(w, h) {
        const ctx = this.ctx;
        const p = this._getCanvasScale(w, h) || 1;
        const bottomY = (h / 2) / p;

        ctx.save();
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";

        for (let i = 0; i < 9; i++) {
            const laneX = visualNoteRefPos[i].x;
            const laneW = this.settings.noteBaseSize;

            if (i === 8) {
                ctx.fillStyle = '#22202c';
                ctx.fillRect(laneX - laneW / 2, -h, laneW, h * 2);
                ctx.fillStyle = "#b0b0b0";
                ctx.font = "bold 3.8px Arial";
                ctx.fillText("TOH", laneX, bottomY - 3);
            } else {
                ctx.fillStyle = (i % 2 === 0) ? '#555' : '#333';
                ctx.fillRect(laneX - laneW / 2, -h, laneW, h * 2);
                ctx.fillStyle = "#b0b0b0";
                ctx.font = "bold 4.5px Arial";
                ctx.fillText(String(i + 1), laneX, bottomY - 3);
            }
        }
        ctx.restore();
    }

    render(isForced = false, timestamp = null, state = null) {
        if (state) {
            this._state = state;
        }
        if (!this._state) return;

        const w = this.canvas.width;
        const h = this.canvas.height;
        const ctx = this.ctx;

        const { globalTime, visualBuckets, audioBuffer, tags, offset } = this._state;
        this.globalTime = globalTime;
        this.tags = tags;
        this._gtBeatPos = this.timeToBeatPos(globalTime);

        ctx.clearRect(-w, -h, w * 2, h * 2);
        this.drawBackground(w, h);
        this.drawAudioWaveform(audioBuffer, offset);
        // 移除依附於個別 tag 的水平線，改為繪製全域目前切分線（過密時自動隱藏），僅保留 tag 標籤／膠囊
        this.drawGlobalGrid();
        const tagList = visualBuckets.tags || [];
        for (let i = 0; i < tagList.length; i++) {
            if (tagList[i].type === 'split') this.drawTagLabel(tagList[i]);
        }
        for (let i = 0; i < tagList.length; i++) {
            if (tagList[i].type !== 'split') this.drawTagLabel(tagList[i]);
        }
        ctx.strokeStyle = '#ff0000ce';
        ctx.beginPath();
        ctx.moveTo(-w, 0);
        ctx.lineTo(w, 0);
        ctx.stroke();

        const runVisualOverlay = (phase) => {
            if (!renderOverlayRegistry.hasOverlays('visual', phase)) return;
            renderOverlayRegistry.run('visual', phase, {
                ctx,
                width: w,
                height: h,
                scale: this.zoom || 1,
                scaleBase,
                unitPx: this.zoom || 1,
                globalTime,
                isPlaying: false,
                target: 'visual',
                phase
            });
        };

        runVisualOverlay('beforeNotes');
        // 僅在音符圖層繪製音符物件（BPM 圖層不繪製任何音符）
        if (this.layerMode === 'note') {
            this.drawSlideChainLinks(visualBuckets.slide);
            visualBuckets.slide.forEach(n => this.drawSlide(n));
            visualBuckets.tapnhold.forEach(n => {
                if (n.type === "hold") this.drawHold(n);
                else if (n.isStar) this.drawStar(n);
                else this.drawTap(n);
            });
            visualBuckets.touch.forEach(n => this.drawTouch(n));
        }
        runVisualOverlay('afterNoteObjects');

        // 繪製選擇高亮與拉框
        this._drawSelection();

        // 若畫面捲動或切分設定變更後游標仍停留在畫布上，即時重算目前切分吸附時間
        if (this._lastPointerClientPos && this.editMode === 'edit' && !this.draggingHold && typeof this.quantizeTime === 'function' && this.zoom > 0) {
            const rawTime = this.yToTime(this.mouseY);
            if (Number.isFinite(rawTime)) {
                this.snappedTime = this.quantizeTime(rawTime);
            }
        }

        // 繪製 Ghost Note 預覽 (僅在編輯模式下且未處於拖曳中)
        if (this.editMode === 'edit' && !this.draggingHold) {
            this._drawMarker();
        }

        // 若正處於拖曳 Hold / Slide 長度或延遲狀態，繪製拉伸外框與拉桿
        if (this.draggingHold) {
            const isDelayDrag = (this.draggingHold.mode === 'delay');
            const span = this._getNoteSpanTimes(this.draggingHold.note);
            this._drawHoldBoxAndHandle(this.draggingHold.note, span.duration, !isDelayDrag, isDelayDrag);
        }

        runVisualOverlay('afterNotes');
    }

    _upd() {
        this.render(true, null, this._state);
    }

    _updMousePos(e) {
        if (!e) return;
        this._lastPointerClientPos = { clientX: e.clientX, clientY: e.clientY };
        const rect = this.canvas.getBoundingClientRect();
        const { w, h, scaleX, scaleY } = this._getRectScale(rect);
        const dpr = this.dpr || (this.settings?.lowRes ? 1 : (window.devicePixelRatio || 1));

        // 1. 取得相對於畫布左上角的「物理像素」座標
        const physicalX = (e.clientX - rect.left) * scaleX;
        const physicalY = (e.clientY - rect.top) * scaleY;

        // 2. 計算與渲染器一致的縮放比例 p
        const p = this._getCanvasScale(w, h, dpr) || 1;

        // 3. 逆向轉換：(物理座標 - 畫布中心) / 縮放比例
        this.mouseX = (physicalX - w / 2) / p;
        this.mouseY = (physicalY - h / 2) / p;

        if (!this.zoom || isNaN(this.zoom) || this.zoom <= 0 || typeof this.quantizeTime !== 'function') {
            this.snappedTime = null;
            return;
        }

        const rawTime = this.yToTime(this.mouseY);
        if (isNaN(rawTime) || !isFinite(rawTime)) {
            this.snappedTime = null;
            return;
        }

        this.snappedTime = this.quantizeTime(rawTime);
    }

    _drawSelectionBoxRect(x, y, w, h, options = {}) {
        const ctx = this.ctx;
        const {
            radius = 3,
            fill = '#fff2',
            stroke = '#fffc',
            lineWidth = 1,
            dash = [2, 2]
        } = options;

        ctx.save();
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.setLineDash(dash);

        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, w, h, radius);
        } else {
            ctx.rect(x, y, w, h);
        }
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    _drawSelection() {
        const gt = this.globalTime;

        if (this.selectedNotes.size > 0) {
            const size = this.settings.noteBaseSize * 1.1;
            const dragMap = (this.draggingNotes && this.draggingNotes.active)
                ? new Map(this.draggingNotes.notes.map(item => [item.note, item]))
                : null;

            const drawnChains = new Set();
            for (const note of this.selectedNotes) {
                const dragItem = dragMap ? dragMap.get(note) : null;
                const dragBoxOpts = dragItem ? {
                    fill: 'rgba(0, 229, 255, 0.25)',
                    stroke: '#00E5FF'
                } : undefined;

                if (note.type === 'slide') {
                    const chain = this._getSlideChain(note);
                    const headSeg = chain[0];
                    if (drawnChains.has(headSeg)) continue;
                    drawnChains.add(headSeg);

                    const bounds = this._getSlideChainBounds(chain, dragMap);
                    if (!bounds) continue;
                    this._drawSelectionBoxRect(bounds.minX, bounds.topY, bounds.boxW, bounds.boxH, dragBoxOpts);
                    const isActiveChain = Boolean(this.draggingHold && (this.draggingHold.note === headSeg || this.draggingHold.chainSet?.has(headSeg)));
                    this._drawHoldCapsuleHandle(bounds.tailX, bounds.endY, isActiveChain && this.draggingHold.mode !== 'delay');
                    if (headSeg.firstSlide !== false) {
                        this._drawSlideDelayDotHandle(bounds.headX, bounds.startY, isActiveChain && this.draggingHold.mode === 'delay');
                    }
                    continue;
                }

                const drawLane = dragItem ? dragItem.targetLane : ((note.type === 'touch' || note.touchPos) ? 'T' : note.pos);
                const drawTime = dragItem ? dragItem.targetTime : note.time;

                const noteX = (drawLane === 'T') ? visualNoteRefPos[8]?.x : visualNoteRefPos[drawLane - 1]?.x;
                if (noteX === undefined) continue;

                let noteY = this.timeToY(drawTime);
                const boxW = size;
                let boxH = size;
                const span = this._getNoteSpanTimes(note, drawTime);
                const isSpanNote = (span.kind === 'hold');

                if (span.kind === 'hold') {
                    const startY = this.timeToY(span.startTime);
                    const endY = this.timeToY(span.endTime);
                    noteY = (startY + endY) / 2;
                    boxH = Math.max(size, Math.abs(endY - startY) + size);
                }

                this._drawSelectionBoxRect(noteX - boxW / 2, noteY - boxH / 2, boxW, boxH, dragBoxOpts);

                // 若為選取中的 Hold 音符，於尾端繪製膠囊狀手把
                if (isSpanNote) {
                    const isActiveNote = (this.draggingHold?.note === note);
                    const tailY = this.timeToY(span.endTime);
                    this._drawHoldCapsuleHandle(noteX, tailY, isActiveNote && this.draggingHold.mode !== 'delay');
                }
            }
        }

        const boxToDraw = this.isSelectingBox ? this._getBoxLogicalBounds() : null;
        if ((this.editMode === 'select' || this.editMode === 'boxSelect') && boxToDraw) {
            const { minX, maxX, minY, maxY } = boxToDraw;
            this._drawSelectionBoxRect(minX, minY, maxX - minX, maxY - minY);
        }

        // BPM 圖層：繪製選取標籤 (BPM / 時值膠囊) 的選取框
        if (this.layerMode === 'bpm' && this.selectedTag && !(this.selectedTag.type === 'split' && this.selectedTag.synthetic)) {
            const tag = this.selectedTag;
            const bs = this.settings?.noteBaseSize || 11;
            const lineWidth = bs * 4.5;
            const capsuleH = Math.max(10, bs * 0.7);
            const tagY = (tag.time - gt) * -this.zoom;
            const capX = (tag.type === 'bpm') ? -lineWidth : 1;
            const capW = lineWidth - 1;
            const pad = 2;
            this._drawSelectionBoxRect(capX - pad, tagY - capsuleH / 2 - pad, capW + pad * 2, capsuleH + pad * 2);
        }
    }

    getBoxScreenRect() {
        const anchorRect = (this._boxMenuAnchor && this.selectedNotes.size > 0)
            ? this._boxMenuAnchor
            : this.activeBoxRect;
        const box = (!this.isSelectingBox && anchorRect)
            ? this._getBoxLogicalBounds(anchorRect)
            : null;
        if (!box) return null;
        const { minX, maxX, minY, maxY } = box;
        const rect = this.canvas.getBoundingClientRect();
        const { w, h, scaleX, scaleY } = this._getRectScale(rect);
        const dpr = this.dpr || (this.settings?.lowRes ? 1 : (window.devicePixelRatio || 1));
        const p = this._getCanvasScale(w, h, dpr) || 1;

        const leftPhys = minX * p + w / 2;
        const rightPhys = maxX * p + w / 2;
        const topPhys = minY * p + h / 2;
        const bottomPhys = maxY * p + h / 2;

        return {
            left: rect.left + leftPhys / scaleX,
            right: rect.left + rightPhys / scaleX,
            top: rect.top + topPhys / scaleY,
            bottom: rect.top + bottomPhys / scaleY,
            width: (rightPhys - leftPhys) / scaleX,
            height: (bottomPhys - topPhys) / scaleY
        };
    }

    clearActiveBox() {
        this.activeBoxRect = null;
        this._boxMenuAnchor = null;
        this.selectedNotes.clear();
        this._notifySelectionChange();
        if (!this._isLoopActive()) this._upd();
    }

    _getCurrentBpmAt(time) {
        if (this._state && this._state.visualBuckets && this._state.visualBuckets.tags) {
            const bpmTag = this._state.visualBuckets.tags
                .filter(t => t.type === 'bpm' && t.time <= time + 0.001)
                .sort((a, b) => b.time - a.time)[0];
            if (bpmTag && bpmTag.value) return bpmTag.value;
        }
        return 120;
    }

    _drawHoldCapsuleHandle(noteX, endY, isHoveredTail = false) {
        const ctx = this.ctx;
        const size = this.settings?.noteBaseSize || 11;
        const boxW = size * 1.05;
        // 等比縮小膠囊，比例保持不變，且絕對不突出左右藍框 (寬度約佔藍框 62%)
        const capsuleW = Math.round(boxW * 0.62 * 10) / 10;
        const capsuleH = Math.round(capsuleW * 0.48 * 10) / 10;
        const capsuleR = capsuleH / 2;
        const capsuleX = noteX - capsuleW / 2;
        const capsuleY = endY - capsuleH / 2;

        ctx.save();
        ctx.shadowColor = isHoveredTail ? 'rgba(56, 189, 248, 0.8)' : 'rgba(0, 0, 0, 0.35)';
        ctx.shadowBlur = isHoveredTail ? 3 : 1;
        ctx.fillStyle = '#FFFFFF';

        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(capsuleX, capsuleY, capsuleW, capsuleH, capsuleR);
        } else {
            ctx.rect(capsuleX, capsuleY, capsuleW, capsuleH);
        }
        ctx.fill();
        ctx.restore();
    }

    _drawSlideDelayDotHandle(noteX, startY, isHoveredDelay = false) {
        const ctx = this.ctx;
        const size = this.settings?.noteBaseSize || 11;
        const dotR = Math.max(1.8, Math.round(size * 0.22 * 10) / 10);

        ctx.save();
        ctx.shadowColor = isHoveredDelay ? 'rgba(56, 189, 248, 0.9)' : 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = isHoveredDelay ? 3 : 1.5;
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = isHoveredDelay ? '#38BDF8' : 'rgba(0, 0, 0, 0.45)';
        ctx.lineWidth = 0.8;

        ctx.beginPath();
        if (typeof ctx.arc === 'function') {
            ctx.arc(noteX, startY, dotR, 0, Math.PI * 2);
        } else {
            ctx.rect(noteX - dotR, startY - dotR, dotR * 2, dotR * 2);
        }
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    _drawHoldBoxAndHandle(note, holdDuration, isHoveredTail = false, isHoveredDelay = false) {
        const ctx = this.ctx;
        const size = (this.settings?.noteBaseSize || 11) * 1.1;

        if (note.type === 'slide') {
            const chain = this._getSlideChain(note);
            const bounds = this._getSlideChainBounds(chain);
            if (!bounds) return;
            const headSeg = chain[0];
            ctx.save();
            this._drawSelectionBoxRect(bounds.minX, bounds.topY, bounds.boxW, bounds.boxH, { dash: [] });
            this._drawHoldCapsuleHandle(bounds.tailX, bounds.endY, isHoveredTail);
            if (headSeg.firstSlide !== false) {
                this._drawSlideDelayDotHandle(bounds.headX, bounds.startY, isHoveredDelay);
            }
            if (this.draggingHold && (this.draggingHold.note === note || this.draggingHold.chainSet?.has(note))) {
                if (this.draggingHold.mode === 'delay') {
                    const headY = this.timeToY(headSeg.time);
                    const delayLabel = `${Math.round(bounds.headSpan.delay * 1000) / 1000}s`;
                    this._drawHoldGuideAndBadge(bounds.headX, headSeg.time, headY, bounds.startY, bounds.totalDuration, size, false, delayLabel);
                } else {
                    this._drawHoldGuideAndBadge(bounds.tailX, headSeg.time, bounds.startY, bounds.endY, bounds.totalDuration, size, false);
                }
            }
            ctx.restore();
            return;
        }

        let noteX = visualNoteRefPos[note.pos - 1]?.x;
        if (note.type === 'touch' || note.touchPos) {
            noteX = visualNoteRefPos[8]?.x;
        }
        if (noteX === undefined) return;

        const span = this._getNoteSpanTimes(note);
        const effDuration = (holdDuration !== undefined && holdDuration !== null) ? holdDuration : span.duration;
        const startY = this.timeToY(note.time);
        const endY = this.timeToY(note.time + effDuration);
        const topY = Math.min(startY, endY);
        const boxH = Math.max(size, Math.abs(endY - startY) + size);

        ctx.save();
        this._drawSelectionBoxRect(noteX - size / 2, topY - size / 2, size, boxH, { dash: [] });
        this._drawHoldCapsuleHandle(noteX, endY, isHoveredTail);
        if (this.draggingHold && this.draggingHold.note === note) {
            this._drawHoldGuideAndBadge(noteX, note.time, startY, endY, effDuration, size, false);
        }

        ctx.restore();
    }

    _drawHoldGuideAndBadge(noteX, startTime, startY, endY, holdDuration, size, allowZeroTicks = false, labelOverride = null) {
        const ctx = this.ctx;
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
        ctx.lineWidth = 0.5;
        ctx.setLineDash([1, 1]);
        ctx.beginPath();
        ctx.moveTo(-this.canvas.width / 2, endY);
        ctx.lineTo(this.canvas.width / 2, endY);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-this.canvas.width / 2, startY);
        ctx.lineTo(this.canvas.width / 2, startY);
        ctx.stroke();
        ctx.restore();

        let labelText = labelOverride;
        if (!labelText) {
            const bpm = this._getCurrentBpmAt(startTime);
            const gridDiv = parseInt(this.settings?.gridDivision, 10) || 4;
            const tickPeriod = (240 / bpm) / gridDiv;
            const minTicks = allowZeroTicks ? 0 : 1;
            const numTicks = Math.max(minTicks, Math.round(holdDuration / tickPeriod));
            labelText = `${gridDiv}:${numTicks} `;
        }
        ctx.save();
        const fontSize = 6;
        ctx.font = `${fontSize}px "Plus Jakarta Sans", "Noto Sans TC", sans-serif`;
        ctx.translate(noteX, endY);
        const cltx = ctx.measureText(labelText);
        const cltxW = cltx.width;
        const boxW = Math.max(cltxW, size) + 4;
        const boxH = 10;

        ctx.fillStyle = '#000c';
        ctx.roundRect(-boxW / 2, boxH / 2 - 5, boxW, boxH, 3);
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, 0, 5);
        ctx.restore();
    }

    _drawHoldPlacementPreview(lane, startTime, endTime) {
        const ctx = this.ctx;
        const noteX = (lane === 'T') ? visualNoteRefPos[8]?.x : visualNoteRefPos[lane - 1]?.x;
        if (noteX === undefined) return;

        const safeEnd = Math.max(startTime, endTime);
        const startY = this.timeToY(startTime);
        const endY = this.timeToY(safeEnd);
        const topY = Math.min(startY, endY);
        const bodyH = Math.max(0, Math.abs(startY - endY));
        const size = (this.settings?.noteBaseSize || 11) * 1.1;

        ctx.save();
        ctx.fillStyle = 'rgba(255, 110, 179, 0.28)';
        ctx.strokeStyle = '#FF6EB3';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(noteX - size / 2, topY - size / 2, size, bodyH + size, 4);
        } else {
            ctx.rect(noteX - size / 2, topY - size / 2, size, bodyH + size);
        }
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(noteX - size / 2, startY - size / 2, size, size);
        this._drawHoldCapsuleHandle(noteX, endY, true);
        this._drawHoldGuideAndBadge(noteX, startTime, startY, endY, safeEnd - startTime, size, true);
        ctx.restore();
    }

    _drawMarker() {
        const ctx = this.ctx;
        const size = this.settings.noteBaseSize;

        if (this.layerMode === 'bpm') {
            // BPM 圖層不繪製跟隨游標之影子標籤，保持畫布乾淨並在點擊處直接放置
            return;
        }

        if (this.placingHold) {
            this._drawHoldPlacementPreview(this.placingHold.lane, this.placingHold.startTime, this.placingHold.endTime);
            return;
        }

        if (this.holdAnchor) {
            const targetEnd = (this.snappedTime !== null && this.snappedTime !== undefined)
                ? this.snappedTime
                : this.yToTime(this.mouseY);
            const previewEnd = Number.isFinite(targetEnd) ? Math.max(this.holdAnchor.startTime, targetEnd) : this.holdAnchor.startTime;
            this._drawHoldPlacementPreview(this.holdAnchor.lane, this.holdAnchor.startTime, previewEnd);
            return;
        }

        // 先檢查是否懸停在現有音符上 (_hitTestNote)
        const hoveredNote = this._hitTestNote(this.mouseX, this.mouseY);
        const isEditTrackPassThrough = (
            this.editMode === 'edit' &&
            hoveredNote &&
            hoveredNote.type === 'slide' &&
            hoveredNote.hitPart === 'track'
        );

        if (hoveredNote !== null && !isEditTrackPassThrough) {
            const span = this._getNoteSpanTimes(hoveredNote);
            const activeDrag = (this.draggingHold?.note === hoveredNote);
            const isTailHover = (hoveredNote.hitPart === 'tail' || (activeDrag && this.draggingHold.mode !== 'delay'));
            const isDelayHover = (hoveredNote.hitPart === 'delay' || (activeDrag && this.draggingHold.mode === 'delay'));
            // 若命中 Hold 或 Slide 軌跡/起點點/尾端，改為框覆與手把顯示
            if (span.kind === 'hold' || (span.kind === 'slide' && (hoveredNote.hitPart === 'track' || hoveredNote.hitPart === 'tail' || hoveredNote.hitPart === 'delay'))) {
                this._drawHoldBoxAndHandle(hoveredNote, span.duration, isTailHover, isDelayHover);
                return;
            }
            // 若命中現有音符，Marker 精確對齊該音符的位置與時間
            let noteX = visualNoteRefPos[hoveredNote.pos - 1]?.x;
            if (hoveredNote.type === 'touch' || hoveredNote.touchPos) {
                noteX = visualNoteRefPos[8]?.x;
            }

            ctx.save();
            ctx.translate(noteX, this.timeToY(hoveredNote.time));
            this._drawSelectionBoxRect(-size / 2, -size / 2, size, size, { dash: [], fill: "#f004", stroke: "#fcc" });
            ctx.restore();
        } else if (this.hoverLane !== null) {
            // 若為空白位置，顯示對齊網格的預覽標記
            const snappedTime = this.snappedTime;
            const targetX = (this.hoverLane === 'T') ? visualNoteRefPos[8]?.x : visualNoteRefPos[this.hoverLane - 1]?.x;

            if (targetX !== undefined && snappedTime !== null && snappedTime !== undefined) {
                ctx.save();
                ctx.translate(targetX, this.timeToY(snappedTime));
                this._drawSelectionBoxRect(-size / 2, -size / 2, size, size, { dash: [], stroke: (this.hoverLane === 'T') ? '#ea3' : '#FFFFFF' });
                ctx.restore();
            }
        }
    }

    _onContextMenu(e) {
        e.preventDefault();
    }

    _startBoxSelection(startX, startY, pointerId, preserveSelection, lastEvent) {
        this.isSelectingBox = true;
        this._boxMenuAnchor = null;
        this.activeBoxRect = null;
        this._boxBaseSelection = preserveSelection ? new Set(this.selectedNotes) : new Set();
        const startTime = Math.max(0, this.yToTime(startY));
        this.selectionStart = { x: startX, y: startY, time: startTime };
        this.selectionEnd = { x: startX, y: startY, time: startTime };
        this._boxPointerId = pointerId;
        this._lastPointerMoveEvent = lastEvent || null;
        if (this.canvas?.setPointerCapture && pointerId !== undefined) {
            try { this.canvas.setPointerCapture(pointerId); } catch (_) { }
        }
        if (this.canvas) this.canvas.style.cursor = 'crosshair';
        if (!this._isLoopActive()) this._upd();
    }

    _promotePendingHoldToDrag(gesture, currentEvent) {
        if (!gesture) return;
        if (gesture.timerId) clearTimeout(gesture.timerId);
        this._pendingHoldGesture = null;
        if (gesture.pointerType === 'touch' && typeof this.onCancelTrackScroll === 'function') {
            this.onCancelTrackScroll(gesture.pointerId);
        }
        const ev = currentEvent || gesture.lastEvent;
        if (ev) this._updMousePos(ev);
        const curTime = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : this.yToTime(this.mouseY);
        const endTime = Number.isFinite(curTime) ? Math.max(gesture.startTime, curTime) : gesture.startTime;
        this.placingHold = {
            lane: gesture.lane,
            startTime: gesture.startTime,
            endTime,
            pointerId: gesture.pointerId
        };
        this._lastPointerMoveEvent = ev || null;
        if (this.canvas?.setPointerCapture && gesture.pointerId !== undefined) {
            try { this.canvas.setPointerCapture(gesture.pointerId); } catch (_) { }
        }
        if (this.canvas) this.canvas.style.cursor = 'ns-resize';
        if (!this._isLoopActive()) this._upd();
    }

    _onPointerDown(e) {
        this._updMousePos(e);
        const isTouch = e.pointerType === 'touch';

        if (this.layerMode === 'bpm') {
            const clickedTag = this._hitTestTag(this.mouseX, this.mouseY);
            const screenPos = { clientX: e.clientX, clientY: e.clientY };

            if (this.editMode === 'eraser') {
                if (e.button === 0 && clickedTag !== null) {
                    e.stopPropagation();
                    if (this.onDeleteTag) {
                        this.onDeleteTag(clickedTag);
                    }
                }
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this.editMode === 'select') {
                if (e.button === 0) {
                    if (clickedTag !== null) {
                        e.stopPropagation();
                        this.selectedTag = clickedTag;
                        if (this.onSelectTag) {
                            this.onSelectTag(clickedTag, screenPos);
                        }
                    } else {
                        this.selectedTag = null;
                        if (this.onSelectTag) {
                            this.onSelectTag(null, null);
                        }
                    }
                }
                if (!this._isLoopActive()) this._upd();
                return;
            }

            // edit (placement) mode in BPM layer
            if (e.button === 0) {
                const bs = this.settings?.noteBaseSize || 11;
                const lineWidth = bs * 4.5;
                if (this.mouseX >= -lineWidth && this.mouseX <= lineWidth) {
                    const targetTime = (clickedTag ? clickedTag.time : null) ?? this.yToTime(this.mouseY);
                    if (targetTime !== null && targetTime !== undefined) {
                        const selectedTiming = this.settings?.visualSelectedTiming;
                        const tagType = (selectedTiming === 'bpm') ? 'bpm' : 'split';
                        if (isTouch) {
                            this.pendingPlace = {
                                kind: 'tag',
                                tagType,
                                time: targetTime,
                                pointerType: 'touch',
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                moved: false
                            };
                        } else {
                            e.stopPropagation();
                            if (this.onPlaceTag) {
                                this.onPlaceTag(tagType, targetTime);
                            }
                        }
                    }
                }
            } else if (e.button === 2) {
                if (clickedTag !== null) {
                    e.stopPropagation();
                    if (this.onDeleteTag) {
                        this.onDeleteTag(clickedTag);
                    }
                }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        }

        const clickedNote = this._hitTestNote(this.mouseX, this.mouseY);
        const lane = this._hitTestLane(this.mouseX);

        // 若已設定 Hold 起點錨點且處於放置模式，優先完成尾端確認或右鍵取消
        if (this.editMode === 'edit' && this.holdAnchor) {
            if (e.button === 0) {
                const targetT = clickedNote
                    ? clickedNote.time
                    : ((this.snappedTime !== null && this.snappedTime !== undefined) ? this.snappedTime : this.yToTime(this.mouseY));
                const endTime = Number.isFinite(targetT) ? Math.max(this.holdAnchor.startTime, targetT) : this.holdAnchor.startTime;
                if (isTouch) {
                    this._pendingHoldTailConfirm = {
                        pointerId: e.pointerId,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        endTime,
                        moved: false
                    };
                } else {
                    e.stopPropagation();
                    const anchor = this.holdAnchor;
                    this.holdAnchor = null;
                    this.placingHold = {
                        lane: anchor.lane,
                        startTime: anchor.startTime,
                        endTime,
                        pointerId: e.pointerId
                    };
                    this._lastPointerMoveEvent = e;
                    if (this.canvas?.setPointerCapture && e.pointerId !== undefined) {
                        try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { }
                    }
                }
                if (!this._isLoopActive()) this._upd();
                return;
            } else if (e.button === 2) {
                e.stopPropagation();
                this.cancelHoldPlacement();
                return;
            }
        }

        // 優先檢查是否點擊在 Hold / Slide 尾部膠囊狀手把，或 Slide 起始延遲圓點手把上
        if (
            e.button === 0 &&
            this.editMode !== 'eraser' &&
            this.editMode !== 'modifier' &&
            clickedNote &&
            (
                ((clickedNote.type === 'hold' || clickedNote.type === 'slide') && clickedNote.hitPart === 'tail') ||
                (clickedNote.type === 'slide' && clickedNote.hitPart === 'delay')
            )
        ) {
            e.stopPropagation();
            const isSlide = (clickedNote.type === 'slide');
            const mode = clickedNote.hitPart === 'delay' ? 'delay' : 'tail';
            const chain = isSlide ? this._getSlideChain(clickedNote) : null;
            const anchorNote = (chain && chain.length > 0) ? chain[0] : clickedNote;
            const origDur = isSlide
                ? chain.reduce((sum, s) => sum + (s.slideDuration || 0), 0)
                : (clickedNote.holdDuration || 0);
            const origDelay = isSlide ? (anchorNote.slideDelay || 0) : 0;

            let chainRatios = null;
            let chainSet = null;
            if (isSlide && chain && chain.length > 0) {
                chainSet = new Set(chain);
                chainRatios = new Map();
                const safeTotal = origDur > 1e-6 ? origDur : chain.length;
                let acc = 0;
                for (const seg of chain) {
                    const segDur = origDur > 1e-6 ? (seg.slideDuration || 0) : 1;
                    const durFrac = segDur / safeTotal;
                    chainRatios.set(seg, { startFrac: acc, durFrac });
                    acc += durFrac;
                }
            }

            this.draggingHold = {
                note: anchorNote,
                isSlide,
                mode,
                chain,
                chainSet,
                chainRatios,
                originalDuration: origDur,
                currentDuration: origDur,
                originalDelay: origDelay,
                currentDelay: origDelay,
                pointerId: e.pointerId
            };
            this._lastPointerMoveEvent = e;
            if (this.canvas.setPointerCapture) {
                try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        }

        if (this.editMode === 'eraser') {
            if (e.button === 0 && clickedNote !== null) {
                e.stopPropagation();
                if (this.onDeleteNote) {
                    this.onDeleteNote(clickedNote);
                }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        }

        const handleNoteSelectionClick = (startDragAfterMod) => {
            const unit = this._getSelectionUnit(clickedNote);
            const wasSelected = unit.some(u => this.selectedNotes.has(u));
            const hadOtherSelected = Array.from(this.selectedNotes).some(n => !unit.includes(n));
            let didNarrowClick = false;
            if (e.ctrlKey || e.shiftKey) {
                if (wasSelected) {
                    for (const u of unit) this.selectedNotes.delete(u);
                } else {
                    for (const u of unit) this.selectedNotes.add(u);
                }
                if (!startDragAfterMod) {
                    this._notifySelectionChange();
                }
            } else {
                if (!wasSelected) {
                    this.selectedNotes.clear();
                    for (const u of unit) this.selectedNotes.add(u);
                } else if (hadOtherSelected) {
                    didNarrowClick = true;
                }
            }
            if (startDragAfterMod) {
                if (this.selectedNotes.has(clickedNote)) {
                    this._beginDraggingNotes(e, clickedNote, didNarrowClick);
                } else {
                    this._notifySelectionChange();
                }
            } else if (!(e.ctrlKey || e.shiftKey)) {
                this._beginDraggingNotes(e, clickedNote, didNarrowClick);
            }
        };

        if (this.editMode === 'select') {
            if (e.button === 0) { // 左鍵在選擇模式
                this._cancelPendingSelectGesture();
                this.activeBoxRect = null;
                this._boxMenuAnchor = null;
                this.isSelectingBox = false;
                if (clickedNote !== null) {
                    e.stopPropagation(); // 點擊音符時阻斷事件，專注於選取或拖曳移動，不拖拽軌道
                    handleNoteSelectionClick(true);
                } else {
                    // 點擊空白處：不阻斷事件讓滑鼠/觸控能直接拖曳捲動；若長按未移動則啟動框選
                    const gesture = {
                        pointerId: e.pointerId,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        startMouseX: this.mouseX,
                        startMouseY: this.mouseY,
                        ctrlKey: Boolean(e.ctrlKey),
                        shiftKey: Boolean(e.shiftKey),
                        lastEvent: e,
                        moved: false,
                        timerId: null
                    };
                    gesture.timerId = setTimeout(() => {
                        if (this._pendingSelectGesture !== gesture || gesture.moved) return;
                        this._pendingSelectGesture = null;
                        if (typeof this.onCancelTrackScroll === 'function') {
                            this.onCancelTrackScroll(gesture.pointerId);
                        }
                        if (!gesture.ctrlKey && !gesture.shiftKey) {
                            this.selectedNotes.clear();
                        }
                        this._boxMenuAnchor = null;
                        this.activeBoxRect = null;
                        this._notifySelectionChange();
                        this._startBoxSelection(
                            gesture.startMouseX,
                            gesture.startMouseY,
                            gesture.pointerId,
                            gesture.ctrlKey || gesture.shiftKey,
                            gesture.lastEvent
                        );
                    }, this._longPressMs || 350);
                    this._pendingSelectGesture = gesture;
                }
            } else if (e.button === 2) { // 右鍵在選擇模式：刪除選取音符，或無選取時取消殘留框選
                if (clickedNote !== null) {
                    for (const u of this._getSelectionUnit(clickedNote)) {
                        this.selectedNotes.add(u);
                    }
                }
                if (this.selectedNotes.size > 0) {
                    e.stopPropagation();
                    if (this.onDeleteNote) {
                        this.onDeleteNote(Array.from(this.selectedNotes));
                    }
                    this.selectedNotes.clear();
                    this.activeBoxRect = null;
                    this._boxMenuAnchor = null;
                } else if (this.activeBoxRect || this._boxMenuAnchor) {
                    e.stopPropagation();
                    this.activeBoxRect = null;
                    this._boxMenuAnchor = null;
                }
                this._notifySelectionChange();
            }
            if (!this._isLoopActive()) this._upd();
            return;
        }

        if (this.editMode === 'boxSelect') {
            if (e.button === 0) { // 左鍵在框選模式
                if (clickedNote !== null) {
                    handleNoteSelectionClick(false);
                } else {
                    if (!e.ctrlKey && !e.shiftKey) {
                        this.selectedNotes.clear();
                        this.activeBoxRect = null;
                        this._boxMenuAnchor = null;
                        this._notifySelectionChange();
                    }
                    this._startBoxSelection(this.mouseX, this.mouseY, e.pointerId, e.ctrlKey || e.shiftKey, e);
                }
                e.stopPropagation();
            } else if (e.button === 2) { // 右鍵在框選模式：刪除選取音符
                if (clickedNote !== null) {
                    for (const u of this._getSelectionUnit(clickedNote)) {
                        this.selectedNotes.add(u);
                    }
                }
                if (this.selectedNotes.size > 0) {
                    e.stopPropagation();
                    if (this.onDeleteNote) {
                        this.onDeleteNote(Array.from(this.selectedNotes));
                    }
                    this.selectedNotes.clear();
                    this._boxMenuAnchor = null;
                    this._notifySelectionChange();
                }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        } else if (this.editMode === 'modifier') {
            if (e.button === 0) { // 左鍵套用效果
                if (clickedNote !== null) {
                    e.stopPropagation();
                    this.modifierClickedNote = clickedNote;
                }
            } else if (e.button === 2) { // 右鍵刪除音符
                if (clickedNote !== null) {
                    e.stopPropagation();
                    if (this.onDeleteNote) {
                        this.onDeleteNote(clickedNote);
                    }
                }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        } else { // 編輯模式 (Edit Mode)
            if (e.button === 0) { // 左鍵
                this.markerPressed = true;
                const startT = (this.snappedTime !== null && this.snappedTime !== undefined) ? this.snappedTime : this.yToTime(this.mouseY);
                const clickedLane = clickedNote
                    ? ((clickedNote.type === 'touch' || clickedNote.touchPos) ? 'T' : clickedNote.pos)
                    : null;
                const laneToUse = lane || clickedLane;
                if (laneToUse !== null) {
                    if (!isTouch) {
                        e.stopPropagation();
                    }
                    const selectedType = this.settings?.visualSelectedNoteType;
                    const clickPlaceTime = (clickedNote && clickedNote.hitPart !== 'track' && clickedNote.hitPart !== 'body')
                        ? clickedNote.time
                        : startT;
                    if (selectedType === 'hold' && laneToUse !== 'T') {
                        const anchorTime = clickPlaceTime;
                        if (this._pendingHoldGesture?.timerId) {
                            clearTimeout(this._pendingHoldGesture.timerId);
                        }
                        const holdGesture = {
                            pointerId: e.pointerId,
                            pointerType: e.pointerType || 'mouse',
                            lane: laneToUse,
                            startTime: anchorTime,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            lastEvent: e,
                            timerId: null
                        };
                        holdGesture.timerId = setTimeout(() => {
                            if (this._pendingHoldGesture !== holdGesture) return;
                            this._promotePendingHoldToDrag(holdGesture, holdGesture.lastEvent);
                        }, this._longPressMs || 350);
                        this._pendingHoldGesture = holdGesture;
                    } else {
                        this.pendingPlace = {
                            kind: 'note',
                            lane: laneToUse,
                            time: clickPlaceTime,
                            pointerType: e.pointerType || 'mouse',
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            moved: false
                        };
                    }
                }
            } else if (e.button === 2) { // 右鍵
                if (clickedNote !== null) {
                    e.stopPropagation();
                    if (this.onDeleteNote) {
                        this.onDeleteNote(clickedNote);
                    }
                } else if (lane !== null) {
                    e.stopPropagation();
                }
            }
        }

        if (!this._isLoopActive()) {
            this._upd();
        }
    }

    _onPointerUp(e) {
        if (e.button === 0) {
            this.markerPressed = false;

            if (this.placingHold) {
                e.stopPropagation();
                this._stopAutoScroll();
                const { lane, startTime, endTime, pointerId } = this.placingHold;
                this.placingHold = null;
                this._lastPointerMoveEvent = null;
                if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                    try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
                }
                if (this.onPlaceHold) {
                    this.onPlaceHold(lane, startTime, Math.max(0, endTime - startTime));
                }
                this.canvas.style.cursor = this.hoverLane !== null ? 'crosshair' : 'grab';
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this._pendingHoldTailConfirm) {
                const tc = this._pendingHoldTailConfirm;
                this._pendingHoldTailConfirm = null;
                if (!tc.moved && this.holdAnchor) {
                    e.stopPropagation();
                    if (typeof this.onCancelTrackScroll === 'function') {
                        this.onCancelTrackScroll(e.pointerId);
                    }
                    const anchor = this.holdAnchor;
                    this.holdAnchor = null;
                    if (this.onPlaceHold) {
                        this.onPlaceHold(anchor.lane, anchor.startTime, Math.max(0, tc.endTime - anchor.startTime));
                    }
                    if (!this._isLoopActive()) this._upd();
                    return;
                }
            }

            if (this._pendingHoldGesture) {
                const hg = this._pendingHoldGesture;
                this._pendingHoldGesture = null;
                if (hg.timerId) clearTimeout(hg.timerId);
                e.stopPropagation();
                if (hg.pointerType === 'touch' && typeof this.onCancelTrackScroll === 'function') {
                    this.onCancelTrackScroll(e.pointerId);
                }
                this.holdAnchor = { lane: hg.lane, startTime: hg.startTime };
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this._pendingSelectGesture) {
                const sg = this._pendingSelectGesture;
                this._pendingSelectGesture = null;
                if (sg.timerId) clearTimeout(sg.timerId);
                if (!sg.moved && !sg.ctrlKey && !sg.shiftKey && !this.isSelectingBox) {
                    this.selectedNotes.clear();
                    this._boxMenuAnchor = null;
                    this.activeBoxRect = null;
                    this._notifySelectionChange();
                }
            }

            if (this.draggingHold) {
                e.stopPropagation();
                this._stopAutoScroll();
                const { note, isSlide, mode, chain, chainRatios, currentDuration, originalDuration, currentDelay, originalDelay, pointerId } = this.draggingHold;
                this.draggingHold = null;
                this._lastPointerMoveEvent = null;
                if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                    try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
                }
                const isDelayDrag = (mode === 'delay');
                const changed = isDelayDrag
                    ? (Math.abs(currentDelay - originalDelay) > 1e-4)
                    : (Math.abs(currentDuration - originalDuration) > 1e-4);
                if (changed) {
                    const affected = (isSlide && Array.isArray(chain) && chain.length > 0) ? chain : [note];
                    if (isDelayDrag) {
                        const deltaDelay = currentDelay - originalDelay;
                        for (const s of affected) {
                            s.slideDelay = Math.max(0, (s.slideDelay || 0) + deltaDelay);
                        }
                    } else if (isSlide || note.type === 'slide') {
                        for (const s of affected) {
                            const ratio = chainRatios?.get(s);
                            if (ratio) {
                                s.slideDelay = originalDelay + currentDuration * ratio.startFrac;
                                s.slideDuration = currentDuration * ratio.durFrac;
                            } else {
                                s.slideDuration = currentDuration;
                            }
                        }
                    } else {
                        note.holdDuration = currentDuration;
                    }
                    const selectedAffected = affected.filter(n => this.selectedNotes.has(n));
                    if (selectedAffected.length > 0) {
                        this.setPendingSelectionRemap(selectedAffected.map(n => ({
                            time: n.time,
                            pos: n.pos,
                            touchPos: n.touchPos || null,
                            type: n.type,
                            hitPart: n.hitPart,
                            slideEnd: n.slideEnd,
                            slideMid: n.slideMid,
                            slideType: n.slideType,
                            chainIndex: n.chainIndex,
                            slideDelay: n.slideDelay
                        })));
                        this._notifySelectionChange();
                    }
                    if (isDelayDrag) {
                        this.onUpdateSlideDelay?.(note, currentDelay);
                    } else {
                        this.onUpdateHoldDuration?.(note, currentDuration);
                    }
                }
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this.draggingNotes) {
                e.stopPropagation();
                this._stopAutoScroll();
                const dragState = this.draggingNotes;
                this.draggingNotes = null;
                this._lastPointerMoveEvent = null;
                if (dragState.pointerId !== undefined && this.canvas.releasePointerCapture) {
                    try { this.canvas.releasePointerCapture(dragState.pointerId); } catch (_) { }
                }
                if (dragState.active) {
                    const anyChanged = dragState.notes.some(item =>
                        Math.abs(item.targetTime - item.origTime) > 1e-4 || item.targetLane !== item.origLane
                    );
                    if (anyChanged && typeof this.onMoveNotes === 'function') {
                        const targets = dragState.notes.map(item => {
                            const laneShift = item.isTouch ? 0 : (item.targetLane - item.origLane);
                            const rotLane = (l) => (l !== undefined && l !== null && !item.isTouch && laneShift !== 0)
                                ? (((Number(l) - 1 + laneShift) % 8 + 8) % 8 + 1)
                                : l;
                            return {
                                time: item.targetTime,
                                pos: item.isTouch ? item.note.pos : item.targetLane,
                                touchPos: item.note.touchPos || null,
                                type: item.note.type,
                                hitPart: item.note.hitPart,
                                slideEnd: rotLane(item.note.slideEnd),
                                slideMid: rotLane(item.note.slideMid),
                                slideType: item.note.slideType,
                                chainIndex: item.note.chainIndex,
                                slideDelay: item.note.slideDelay
                            };
                        });
                        this.setPendingSelectionRemap(targets);
                        this.onMoveNotes(dragState.notes.map(item => ({
                            note: item.note,
                            targetLane: item.targetLane,
                            targetTime: item.targetTime
                        })));
                    } else {
                        this._notifySelectionChange();
                    }
                } else {
                    if (dragState.didNarrowClick && dragState.anchorNote) {
                        this.selectedNotes.clear();
                        for (const u of this._getSelectionUnit(dragState.anchorNote)) {
                            this.selectedNotes.add(u);
                        }
                    }
                    this._notifySelectionChange();
                }
                this.canvas.style.cursor = 'pointer';
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this.isSelectingBox) {
                this._stopAutoScroll();
                if (this._boxPointerId !== undefined && this.canvas.releasePointerCapture) {
                    try { this.canvas.releasePointerCapture(this._boxPointerId); } catch (_) { }
                }
                this._boxPointerId = undefined;
                this._lastPointerMoveEvent = null;

                const box = this._getBoxLogicalBounds();
                this.isSelectingBox = false;
                this._boxBaseSelection = null;
                this.activeBoxRect = null;
                if (box && (box.maxX - box.minX) > 8 && (box.maxY - box.minY) > 8 && this.selectedNotes.size > 0) {
                    this._boxMenuAnchor = {
                        minX: box.minX,
                        maxX: box.maxX,
                        minTime: box.minTime ?? 0,
                        maxTime: box.maxTime ?? 0,
                        minY: box.minY,
                        maxY: box.maxY
                    };
                } else {
                    this._boxMenuAnchor = null;
                }
                this._notifySelectionChange();
            }

            if (this.editMode === 'modifier') {
                if (this.modifierClickedNote) {
                    if (this.onChangeNote) {
                        this.onChangeNote(this.modifierClickedNote);
                    }
                    this.modifierClickedNote = null;
                }
                if (!this._isLoopActive()) {
                    this._upd();
                }
                return;
            }

            if (this.pendingPlace) {
                const pp = this.pendingPlace;
                this.pendingPlace = null;
                if (!pp.moved) {
                    if (pp.pointerType === 'touch' && typeof this.onCancelTrackScroll === 'function') {
                        this.onCancelTrackScroll(e.pointerId);
                    }
                    if (pp.kind === 'tag') {
                        if (this.onPlaceTag) {
                            this.onPlaceTag(pp.tagType, pp.time);
                        }
                    } else if (this.onPlaceNote) {
                        this.onPlaceNote(pp.lane, pp.time);
                    }
                }
            }
        }

        if (!this._isLoopActive()) {
            this._upd();
        }
    }

    _onPointerLeave(e) {
        this.markerPressed = false;
        this._lastPointerClientPos = null;
        this._cancelPendingSelectGesture();
        if (this._pendingHoldGesture?.timerId) {
            clearTimeout(this._pendingHoldGesture.timerId);
        }
        this._pendingHoldGesture = null;
        if (!this.draggingHold && !this.draggingNotes && !this.placingHold && !this.isSelectingBox) {
            this.hoverLane = null;
            this.isSelectingBox = false;
            this.canvas.style.cursor = (this.editMode === 'boxSelect') ? 'crosshair' : ((this.editMode === 'eraser' || this.editMode === 'modifier') ? 'default' : 'grab');
            if (!this._isLoopActive()) {
                this._upd();
            }
        }
    }

    _onPointerCancel(e) {
        this._stopAutoScroll();
        this._cancelPendingSelectGesture();
        if (this._pendingHoldGesture?.timerId) {
            clearTimeout(this._pendingHoldGesture.timerId);
        }
        this._pendingHoldGesture = null;
        this._pendingHoldTailConfirm = null;
        this.pendingPlace = null;
        if (this.placingHold) {
            const { pointerId } = this.placingHold;
            this.placingHold = null;
            this._lastPointerMoveEvent = null;
            if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
            }
        }
        if (this.draggingHold) {
            const { pointerId } = this.draggingHold;
            this.draggingHold = null;
            this._lastPointerMoveEvent = null;
            if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
            }
        }
        if (this.draggingNotes) {
            const { pointerId } = this.draggingNotes;
            this.draggingNotes = null;
            this._lastPointerMoveEvent = null;
            if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
            }
        }
        if (this.isSelectingBox) {
            this.isSelectingBox = false;
            this._boxBaseSelection = null;
            if (this._boxPointerId !== undefined && this.canvas.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(this._boxPointerId); } catch (_) { }
            }
            this._boxPointerId = undefined;
            this._lastPointerMoveEvent = null;
        }
        this._onPointerLeave(e);
    }

    _hitTestButtonLaneClosest(mouseX) {
        let best = 1;
        let minDiff = Infinity;
        for (let i = 0; i < 8; i++) {
            const diff = Math.abs(mouseX - visualNoteRefPos[i].x);
            if (diff < minDiff) {
                minDiff = diff;
                best = i + 1;
            }
        }
        return best;
    }

    _beginDraggingNotes(e, anchorNote, didNarrowClick = false) {
        if (!anchorNote || this.selectedNotes.size === 0) return;
        const dragList = Array.from(this.selectedNotes);
        const anchorIsTouch = (anchorNote.type === 'touch' || Boolean(anchorNote.touchPos));
        const isSpanGrab = (anchorNote.hitPart === 'body' || anchorNote.hitPart === 'track');
        const pointerGrabTime = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : Math.max(0, this.yToTime(this.mouseY));
        const anchorGrabTime = (isSpanGrab && Number.isFinite(pointerGrabTime))
            ? pointerGrabTime
            : anchorNote.time;
        this.draggingNotes = {
            anchorNote,
            anchorTime: anchorNote.time,
            anchorBeatPos: this.timeToBeatPos(anchorGrabTime),
            anchorLane: anchorIsTouch ? 'T' : anchorNote.pos,
            startClientX: e.clientX,
            startClientY: e.clientY,
            active: false,
            didNarrowClick,
            pointerId: e.pointerId,
            notes: dragList.map(n => {
                const isTouch = (n.type === 'touch' || Boolean(n.touchPos));
                const origLane = isTouch ? 'T' : n.pos;
                return {
                    note: n,
                    isTouch,
                    origTime: n.time,
                    origBeatPos: this.timeToBeatPos(n.time),
                    origLane,
                    targetTime: n.time,
                    targetLane: origLane
                };
            })
        };
        this._lastPointerMoveEvent = e;
        if (this.canvas.setPointerCapture && e.pointerId !== undefined) {
            try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { }
        }
    }

    _updateDraggingNotes(e) {
        if (!this.draggingNotes) return;
        if (e) {
            this._updMousePos(e);
            if (!this.draggingNotes.active) {
                const dist = Math.hypot(e.clientX - this.draggingNotes.startClientX, e.clientY - this.draggingNotes.startClientY);
                if (dist < 4) return;
                this.draggingNotes.active = true;
                this.activeBoxRect = null;
                this._boxMenuAnchor = null;
                if (typeof this.onSelectionChange === 'function') {
                    this.onSelectionChange(new Set());
                }
            }
        }
        if (!this.draggingNotes.active) return;

        const targetAnchorTime = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : Math.max(0, this.yToTime(this.mouseY));
        const targetAnchorBp = this.timeToBeatPos(targetAnchorTime);
        const deltaBp = targetAnchorBp - this.draggingNotes.anchorBeatPos;

        let clampedLaneDelta = 0;
        if (this.draggingNotes.anchorLane !== 'T') {
            const targetAnchorLane = this._hitTestButtonLaneClosest(this.mouseX);
            const rawDelta = targetAnchorLane - this.draggingNotes.anchorLane;
            let minDelta = -7;
            let maxDelta = 7;
            for (const item of this.draggingNotes.notes) {
                if (item.isTouch) continue;
                minDelta = Math.max(minDelta, 1 - item.origLane);
                maxDelta = Math.min(maxDelta, 8 - item.origLane);
            }
            clampedLaneDelta = Math.max(minDelta, Math.min(maxDelta, rawDelta));
        }

        for (const item of this.draggingNotes.notes) {
            item.targetLane = item.isTouch ? 'T' : (item.origLane + clampedLaneDelta);
            const rawT = Math.max(0, this.beatPosToTime(item.origBeatPos + deltaBp));
            item.targetTime = (typeof this.quantizeTime === 'function') ? (this.quantizeTime(rawT) ?? rawT) : rawT;
        }

        this.canvas.style.cursor = 'grabbing';
        if (!this._isLoopActive()) this._upd();
    }

    _getMinResizeEndTime(note) {
        const { startTime } = this._getNoteSpanTimes(note);
        const currentBpm = this._getCurrentBpmAt(note.time);
        const gridDiv = parseInt(this.settings?.gridDivision, 10) || 4;
        const tickPeriod = (240 / currentBpm) / gridDiv;

        // 計算離起點最近的第一個吸附點作為最小值下限
        let minEndTime = startTime + tickPeriod;
        if (typeof this.quantizeTime === 'function') {
            const candidate = this.quantizeTime(startTime + tickPeriod * 0.6);
            if (candidate !== null && candidate > startTime + 1e-4) {
                minEndTime = candidate;
            }
        }
        return {
            startTime,
            minEndTime: Math.max(minEndTime, startTime + 0.001)
        };
    }

    _updateDraggingHoldDuration(e) {
        if (!this.draggingHold) return;
        if (e) {
            this._updMousePos(e);
        }
        const note = this.draggingHold.note;
        const mouseTime = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : this.yToTime(this.mouseY);

        if (this.draggingHold.mode === 'delay') {
            this.draggingHold.currentDelay = Math.max(0, mouseTime - note.time);
        } else {
            const { startTime, minEndTime: safeMinEndTime } = this._getMinResizeEndTime(note);
            const targetEndTime = Math.max(safeMinEndTime, mouseTime);
            const newDuration = Math.max(safeMinEndTime - startTime, targetEndTime - startTime);
            this.draggingHold.currentDuration = newDuration;
        }
        this.canvas.style.cursor = 'ns-resize';
        if (!this._isLoopActive()) this._upd();
    }

    _updateDraggingBox(e) {
        if (!this.isSelectingBox) return;
        if (e) {
            this._updMousePos(e);
        }
        this.selectionEnd = {
            x: this.mouseX,
            y: this.mouseY,
            time: Math.max(0, this.yToTime(this.mouseY))
        };
        this._updateBoxSelection();
        if (!this._isLoopActive()) this._upd();
    }

    _updatePlacingHold(e) {
        if (!this.placingHold) return;
        if (e) {
            this._updMousePos(e);
        }
        const rawEnd = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : this.yToTime(this.mouseY);
        if (Number.isFinite(rawEnd)) {
            this.placingHold.endTime = Math.max(this.placingHold.startTime, rawEnd);
        }
        if (this.canvas) this.canvas.style.cursor = 'ns-resize';
        if (!this._isLoopActive()) this._upd();
    }

    _checkAutoScroll(e) {
        const isMovingNotes = Boolean(this.draggingNotes && this.draggingNotes.active);
        const isBoxSelecting = Boolean(this.isSelectingBox);
        const isPlacingHold = Boolean(this.placingHold);
        if ((!this.draggingHold && !isPlacingHold && !isMovingNotes && !isBoxSelecting) || !this.onScrollTime) {
            this._stopAutoScroll();
            return;
        }
        const rect = this.canvas.getBoundingClientRect();
        const topEdge = rect.top + 45;
        const bottomEdge = rect.bottom - 45;

        let speed = 0;
        if (e.clientY < topEdge) {
            // 向上拖曳超出或靠近頂端：時間往前推進 (未來方向，deltaSec > 0)
            const dist = topEdge - e.clientY;
            const pxPerSec = Math.min(800, dist * 8 + 40);
            const curBpm = this._getCurrentBpmAt(this.globalTime);
            speed = (pxPerSec / (this.zoom || 100)) * (120 / curBpm);
        } else if (e.clientY > bottomEdge) {
            // 向下拖曳超出或靠近底端：時間往回倒退 (過去方向，deltaSec < 0)
            let stopReverse = false;
            if (this.draggingHold) {
                const mouseTime = this.yToTime(this.mouseY);
                if (this.draggingHold.mode === 'delay') {
                    if (this.draggingHold.currentDelay <= 1e-4 && mouseTime <= this.draggingHold.note.time) {
                        stopReverse = true;
                    }
                } else {
                    const { startTime, minEndTime: safeMinEndTime } = this._getMinResizeEndTime(this.draggingHold.note);
                    if (this.draggingHold.currentDuration <= (safeMinEndTime - startTime) + 1e-4 && mouseTime <= safeMinEndTime) {
                        stopReverse = true;
                    }
                }
            } else if (this.placingHold) {
                const mouseTime = this.yToTime(this.mouseY);
                if (this.placingHold.endTime <= this.placingHold.startTime + 1e-4 && mouseTime <= this.placingHold.startTime) {
                    stopReverse = true;
                }
            }
            if (!stopReverse && this.globalTime > 0) {
                const dist = e.clientY - bottomEdge;
                const pxPerSec = Math.min(800, dist * 8 + 40);
                const curBpm = this._getCurrentBpmAt(this.globalTime);
                speed = -(pxPerSec / (this.zoom || 100)) * (120 / curBpm);
            }
        }

        if (speed !== 0) {
            this._autoScrollSpeed = speed;
            if (!this._autoScrollTimer) {
                this._startAutoScroll();
            }
        } else {
            this._stopAutoScroll();
        }
    }

    _startAutoScroll() {
        if (this._autoScrollTimer) return;
        let lastTime = performance.now();
        const step = (now) => {
            const isMovingNotes = Boolean(this.draggingNotes && this.draggingNotes.active);
            const isBoxSelecting = Boolean(this.isSelectingBox);
            const isPlacingHold = Boolean(this.placingHold);
            if ((!this.draggingHold && !isPlacingHold && !isMovingNotes && !isBoxSelecting) || !this._autoScrollSpeed) {
                this._stopAutoScroll();
                return;
            }
            const dt = (now - lastTime) / 1000;
            lastTime = now;
            const deltaSec = this._autoScrollSpeed * Math.min(0.1, dt);
            if (this.onScrollTime) {
                this.onScrollTime(deltaSec);
            }
            if (this.draggingHold && this._lastPointerMoveEvent) {
                this._updateDraggingHoldDuration(this._lastPointerMoveEvent);
                this._checkAutoScroll(this._lastPointerMoveEvent);
            } else if (isPlacingHold && this._lastPointerMoveEvent) {
                this._updatePlacingHold(this._lastPointerMoveEvent);
                this._checkAutoScroll(this._lastPointerMoveEvent);
            } else if (isMovingNotes && this._lastPointerMoveEvent) {
                this._updateDraggingNotes(this._lastPointerMoveEvent);
                this._checkAutoScroll(this._lastPointerMoveEvent);
            } else if (isBoxSelecting && this._lastPointerMoveEvent) {
                this._updateDraggingBox(this._lastPointerMoveEvent);
                this._checkAutoScroll(this._lastPointerMoveEvent);
            }
            this._autoScrollTimer = requestAnimationFrame(step);
        };
        this._autoScrollTimer = requestAnimationFrame(step);
    }

    _stopAutoScroll() {
        if (this._autoScrollTimer) {
            cancelAnimationFrame(this._autoScrollTimer);
            this._autoScrollTimer = null;
        }
        this._autoScrollSpeed = 0;
    }

    _onPointerMove(e) {
        this._updMousePos(e);
        this._lastPointerMoveEvent = e;

        if (this.placingHold) {
            e.stopPropagation();
            this._updatePlacingHold(e);
            this._checkAutoScroll(e);
            return;
        }

        if (this.draggingHold) {
            e.stopPropagation();
            this._updateDraggingHoldDuration(e);
            this._checkAutoScroll(e);
            return;
        }

        if (this.draggingNotes) {
            e.stopPropagation();
            this._updateDraggingNotes(e);
            if (this.draggingNotes.active) {
                this._checkAutoScroll(e);
            }
            return;
        }

        if ((this.editMode === 'select' || this.editMode === 'boxSelect') && this.isSelectingBox) {
            e.stopPropagation();
            this._updateDraggingBox(e);
            this._checkAutoScroll(e);
            return;
        }

        if (this._pendingHoldGesture) {
            const g = this._pendingHoldGesture;
            g.lastEvent = e;
            const dist = Math.hypot(e.clientX - g.startClientX, e.clientY - g.startClientY);
            if (dist > 6) {
                if (g.pointerType === 'touch') {
                    if (g.timerId) clearTimeout(g.timerId);
                    this._pendingHoldGesture = null;
                    this.markerPressed = false;
                } else {
                    e.stopPropagation();
                    this._promotePendingHoldToDrag(g, e);
                    this._checkAutoScroll(e);
                    return;
                }
            }
        }

        if (this._pendingHoldTailConfirm && !this._pendingHoldTailConfirm.moved) {
            const dist = Math.hypot(
                e.clientX - this._pendingHoldTailConfirm.startClientX,
                e.clientY - this._pendingHoldTailConfirm.startClientY
            );
            if (dist > 6) {
                this._pendingHoldTailConfirm.moved = true;
                this.markerPressed = false;
            }
        }

        if (this.pendingPlace && !this.pendingPlace.moved) {
            const dist = Math.hypot(e.clientX - this.pendingPlace.startClientX, e.clientY - this.pendingPlace.startClientY);
            if (dist > 6) {
                this.pendingPlace.moved = true;
                this.markerPressed = false;
            }
        }

        if (this._pendingSelectGesture) {
            const sg = this._pendingSelectGesture;
            sg.lastEvent = e;
            if (!sg.moved && Math.hypot(e.clientX - sg.startClientX, e.clientY - sg.startClientY) > 6) {
                sg.moved = true;
                if (sg.timerId) {
                    clearTimeout(sg.timerId);
                    sg.timerId = null;
                }
            }
        }

        this.hoverLane = this._hitTestLane(this.mouseX);

        if (this.layerMode === 'bpm') {
            const hoveredTag = this._hitTestTag(this.mouseX, this.mouseY);
            if (this.editMode === 'eraser') {
                this.canvas.style.cursor = hoveredTag !== null ? 'pointer' : 'not-allowed';
            } else if (this.editMode === 'select') {
                this.canvas.style.cursor = hoveredTag !== null ? 'pointer' : 'grab';
            } else {
                this.canvas.style.cursor = 'crosshair';
            }
        } else {
            const hoveredNote = this._hitTestNote(this.mouseX, this.mouseY);
            if (hoveredNote && (
                ((hoveredNote.type === 'hold' || hoveredNote.type === 'slide') && hoveredNote.hitPart === 'tail') ||
                (hoveredNote.type === 'slide' && hoveredNote.hitPart === 'delay')
            )) {
                this.canvas.style.cursor = 'ns-resize';
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this.editMode === 'boxSelect') {
                this.canvas.style.cursor = hoveredNote !== null
                    ? (this.selectedNotes.has(hoveredNote) ? 'move' : 'pointer')
                    : 'crosshair';
            } else if (this.editMode === 'select') {
                this.canvas.style.cursor = hoveredNote !== null ? 'move' : 'grab';
            } else if (this.editMode === 'eraser') {
                this.canvas.style.cursor = hoveredNote !== null ? 'pointer' : 'not-allowed';
            } else if (this.editMode === 'modifier') {
                this.canvas.style.cursor = hoveredNote !== null ? 'pointer' : 'default';
            } else {
                if (this.hoverLane !== null) {
                    this.canvas.style.cursor = 'crosshair';
                } else {
                    this.canvas.style.cursor = 'grab';
                }
            }
        }

        if (!this._isLoopActive()) {
            this._upd();
        }
    }

    /**
     * 輔助方法：檢查 main_4.js 的渲染循環是否正在執行
     */
    _isLoopActive() {
        // 檢查播放按鈕狀態
        const playButton = document.querySelector('[data-buttonAction="play/pause"]');
        const isPlaying = playButton && playButton.dataset.playing === 'true';

        // 檢查是否開啟了暫停時持續渲染 (假設此變數在 window 或 settings 中)
        const isKeepRendering = window.keepRenderingWhilePause || false;

        return isPlaying || isKeepRendering;
    }
}

const STAR_GEOMETRY = [];
for (let i = 0; i < 10; i++) {
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    const rRatio = (i % 2 === 0) ? 1.0 : 0.4;
    STAR_GEOMETRY.push({
        cos: Math.cos(angle) * rRatio,
        sin: Math.sin(angle) * rRatio
    });
}

const HEXAGON_GEOMETRY = [];
for (let i = 0; i < 6; i++) {
    const angle = i * (Math.PI / 3);
    HEXAGON_GEOMETRY.push({
        cos: Math.cos(angle),
        sin: Math.sin(angle),
        isRightSide: !(i < 5 && i > 1)
    });
}

export class SimaiPreviewRenderer {
    constructor(canvas, settings) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.settings = settings;
        this.globalTime = 0;

        this.zoom = 200;

        this.noteBaseSize = 0.1;

        this.color = {
            tap: '#EE5393',
            star: '#00B9F7',
            double: '#FFDF00',
            break: '#FF640D',
            slide: '#00FBFC',
            mine: '#737373',
        };
        this.RENDER_LIMET = 1000;

        this.tb1 = 4;
        this.tb2 = 4;
        this.selectionRange = null;

        this._slideDash = [0, 0];
        this._slideBatch = [[], [], [], []];
        this._tapBatch = [[], [], [], []];
        this._starBatch = [[], [], [], []];
        this._holdBatch = [[], [], [], []];
    }

    setZoom(zoom) {
        this.zoom = zoom;
    }

    resize(width, height, dpr = 1, force = false) {
        if (!this.canvas) return false;
        this.dpr = dpr;
        const w = Math.round(width * dpr);
        const h = Math.round(height * dpr);

        const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;
        if (!force && !sizeChanged) {
            return false;
        }

        if (sizeChanged) {
            this.canvas.width = w;
            this.canvas.height = h;
        }
        this._canvasWH = null;
        return true;
    }

    getCanvasWH() {
        const w = this.canvas.width || 0;
        const h = this.canvas.height || 0;
        if (!this._canvasWH) {
            this._canvasWH = { width: 0, height: 0, halfWidth: 0, halfHeight: 0 };
        }
        this._canvasWH.width = w;
        this._canvasWH.height = h;
        this._canvasWH.halfWidth = w * 0.5;
        this._canvasWH.halfHeight = h * 0.5;
        return this._canvasWH;
    }

    setTimebase(tb1, tb2) {
        this.tb1 = tb1;
        this.tb2 = tb2;
    }

    drawLine(x1, y1, x2, y2, color = '#fff', width = 1) {
        this.ctx.save();
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = width;
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x2, y2);
        this.ctx.stroke();
        this.ctx.restore();
    }

    drawTag(tag) {
        const { ctx } = this;
        const { width: w, height: h, halfWidth: hw, halfHeight: hh } = this.getCanvasWH();
        const zoom = this.zoom || 1;

        const period = (tag.type === 'bpm') ? ((60 * this.tb1) / tag.value) : ((240 / tag.bpm) * (1 / tag.value));
        const beatPeriod = (tag.type === 'bpm') ? ((240 / tag.value) / this.tb2) : 0;
        const delta = tag.time - this.globalTime;

        if (period <= 0) return;

        let minI = Math.ceil((-hw / zoom - delta) / period) - 1;
        let maxI = Math.floor((hw / zoom - delta) / period);
        minI = Math.max(0, minI);

        if (tag.type === 'bpm') {
            if (tag.nextTime) {
                const duration = tag.nextTime - tag.time;
                const maxLines = Math.floor((duration - 0.001) / period);
                maxI = Math.min(maxI, maxLines);
            }
        } else {
            maxI = Math.min(Math.floor(tag.renderTimes || 1) - 1, maxI);
        }
        maxI = minI + Math.min(maxI - minI, this.RENDER_LIMET);

        if (minI > maxI) return;

        const opacity = tag.type === 'bpm'
            ? clamp(this.settings?.previewBpmLineOpacity ?? 1, 0, 1)
            : clamp(this.settings?.previewTagOpacity ?? 1, 0, 1);
        if (opacity <= 0) return;

        const useAlpha = opacity < 0.999;
        if (useAlpha) {
            ctx.save();
            ctx.globalAlpha *= opacity;
        }

        if (tag.type === 'bpm') {
            const parts = (this.tb1 * this.tb2) / 4;

            if (parts > 1) {
                ctx.strokeStyle = '#ffe865';
                ctx.lineWidth = 1;
                ctx.beginPath();
                const midY1 = h / 3;
                const midY2 = (2 * h) / 3;
                for (let i = minI; i <= maxI; i++) {
                    for (let b = 1; b < parts; b++) {
                        const subTime = tag.time + i * period + b * beatPeriod;
                        if (tag.nextTime && subTime >= tag.nextTime - 0.001) continue;
                        const subPosX = (delta + i * period + b * beatPeriod) * zoom + hw;
                        ctx.moveTo(subPosX, midY1);
                        ctx.lineTo(subPosX, midY2);
                    }
                }
                ctx.stroke();
            }

            ctx.strokeStyle = 'rgb(255, 217, 0)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let i = minI; i <= maxI; i++) {
                const posx = (delta + i * period) * zoom + hw;
                ctx.moveTo(posx, 0);
                ctx.lineTo(posx, h);
            }
            ctx.stroke();
        } else {
            ctx.lineWidth = 1;
            ctx.strokeStyle = 'rgb(128, 128, 128)';
            ctx.beginPath();
            for (let i = minI; i <= maxI; i++) {
                if (i === 0) continue;
                const posx = (delta + i * period) * zoom + hw;
                ctx.moveTo(posx, 0);
                ctx.lineTo(posx, h);
            }
            ctx.stroke();

            if (minI <= 0 && maxI >= 0 && !tag.nohead) {
                ctx.strokeStyle = '#ffffff';
                ctx.beginPath();
                const posx = delta * zoom + hw;
                ctx.moveTo(posx, 0);
                ctx.lineTo(posx, h);
                ctx.stroke();
            }
        }

        if (useAlpha) {
            ctx.restore();
        }
    }

    drawTap(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine } = s;
        const t = (noteTime - this.globalTime);
        const ctx = this.ctx;

        const size = this.noteBaseSize * this.h;
        const y = (pos - 0.5) / 8 * this.h;
        const cx = this.hw + t * this.zoom;

        ctx.beginPath();
        ctx.arc(cx, y, size * 0.5, 0, Math.PI * 2);
        ctx.lineWidth = size * 0.35;
        ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.tap));
        ctx.stroke();
    }

    drawStar(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine } = s;
        const t = (noteTime - this.globalTime);
        const ctx = this.ctx;

        const size = this.noteBaseSize * this.h * 0.9;
        const y = (pos - 0.5) / 8 * this.h;
        const cx = this.hw + t * this.zoom;

        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
            const geom = STAR_GEOMETRY[i];
            const px = cx + geom.cos * size;
            const py = y + geom.sin * size;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.lineWidth = size * 0.35;
        ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.star));
        ctx.stroke();
    }

    drawHold(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine, holdDuration } = s;
        const ctx = this.ctx;
        const t = (noteTime - this.globalTime);

        const size = this.noteBaseSize * this.h * 0.01;
        const y = (pos - 0.5) / 8 * this.h;
        const cx = this.hw + t * this.zoom;
        const r = size * 0.5;
        const holdWidth = holdDuration * this.zoom;

        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const geom = HEXAGON_GEOMETRY[i];
            const of = geom.isRightSide ? holdWidth : 0;
            const px = cx + geom.cos * r + of;
            const py = y + geom.sin * r;

            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.lineWidth = size * 0.35;
        ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.tap));
        ctx.stroke();
    }

    drawSlide(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine, slideDelay, slideDuration } = s;
        if (slideDuration * this.zoom < 1e-4) return;
        const t = (noteTime + slideDelay - this.globalTime);
        const ctx = this.ctx;

        const size = this.noteBaseSize * this.h;
        const y = (pos - 0.5) / 8 * this.h;

        ctx.save();
        ctx.lineWidth = size;
        ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.slide));
        ctx.setLineDash([size * 0.4, size * 0.3]);
        ctx.translate(this.hw + t * this.zoom, y);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(slideDuration * this.zoom, 0);
        ctx.stroke();
        ctx.restore();
    }

    drawTouch(s) {
        const { time: noteTime, pos, touchPos, isBreak, isDouble, isMine, holdDuration, isHanabi } = s;
        const t = (noteTime - this.globalTime);
        const ctx = this.ctx;

        const size = this.noteBaseSize * this.h;
        const y = touchPos === "C" ? this.hh : ((pos - 0.5 * !(touchPos === "E" || touchPos === "D")) / 8 * this.h);

        ctx.save();
        ctx.translate(this.hw + t * this.zoom, y);
        ctx.beginPath();
        if (isHanabi) {
            const h = holdDuration ?? 0;
            const color = this.ctx.createLinearGradient((h * this.zoom), -y, (h * this.zoom) + size * 4, this.h - y);
            color.addColorStop(0, "#00D5FF");
            color.addColorStop(0.4, "#FF00FF");
            color.addColorStop(0.8, "#FFD823");
            color.addColorStop(1, "#FFD823");

            const width = Math.round(size * 4);
            const height = this.h + y;

            this.ctx.save();
            this.ctx.fillStyle = color;

            for (let x = 0; x < width; x += 4) {
                this.ctx.globalAlpha = 1 - (x / width);
                this.ctx.fillRect((h * this.zoom) + x, -y, 4, height);
            }

            this.ctx.restore();
        }
        if (holdDuration) {
            ctx.lineWidth = size * 0.8;
            if (isMine) {
                ctx.globalAlpha = 1;
                ctx.globalCompositeOperation = "source-over";
                const hp = Math.max(4, holdDuration * this.zoom);
                this.ctx.beginPath();
                this.ctx.moveTo(0, 0);
                this.ctx.lineTo(hp, 0);
                this.ctx.closePath();
                this.ctx.stroke();
            } else {
                ctx.globalCompositeOperation = "lighter";
                ctx.globalAlpha = 0.8;
                const hp = Math.max(4, holdDuration * this.zoom) / 4;
                for (let i = 0; i < 4; i++) {
                    this.ctx.beginPath();
                    this.ctx.moveTo(hp * i, 0);
                    this.ctx.lineTo(hp * (i + 1), 0);
                    this.ctx.closePath();
                    switch (i) {
                        case 0:
                            this.ctx.strokeStyle = "#EC4402";
                            break;
                        case 1:
                            this.ctx.strokeStyle = "#F6EE01";
                            break;
                        case 2:
                            this.ctx.strokeStyle = "#0CA163";
                            break;
                        case 3:
                            this.ctx.strokeStyle = "#0197F5";
                            break;
                    }
                    this.ctx.stroke();
                }
            }
        } else {
            ctx.lineWidth = size * 0.35;
            ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.star));
            ctx.strokeRect(-size * 0.5, -size * 0.5, size, size);
        }
        ctx.restore();
    }

    drawAudioWaveform(audioBuffer, offset = 0) {
        if (!audioBuffer) return;
        const ctx = this.ctx;
        const { width: w, height: h, halfWidth: hw, halfHeight: hh } = this.getCanvasWH();
        if (!ctx || w <= 0 || h <= 0) return;

        const waveCache = getAudioWaveformPeaks(audioBuffer);
        if (!waveCache) return;

        const { peaks, rate: bucketRate, duration } = waveCache;
        const totalBuckets = peaks.length;

        const zoom = this.zoom || 200;
        const gt = this.globalTime + offset;
        const heightRatio = this.settings.audioWaveformHeightRatio || 0.4;
        const waveMaxHeight = h * heightRatio;
        const audioAmp = this.settings.audioAmp || 1.0;
        const strokeColor = this.settings?.previewWaveformColor || '#888888';

        const leftTime = gt - (hw / zoom);
        const rightTime = gt + (hw / zoom);
        if (rightTime < 0 || leftTime > duration) return;

        const stepX = 2;
        const timePerStep = stepX / zoom;
        const bucketsPerStep = timePerStep * bucketRate;

        const canUseTiles = typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined';
        if (canUseTiles) {
            const chunkSec = zoom * 4 <= 2048 ? 4 : Math.max(0.5, Math.floor((2048 / zoom) * 4) / 4);
            const tileParams = this._waveformTileParams;
            const cacheInvalid = !this._waveformTiles || !tileParams ||
                tileParams.audioBuffer !== audioBuffer ||
                tileParams.zoom !== zoom ||
                tileParams.h !== h ||
                tileParams.heightRatio !== heightRatio ||
                tileParams.audioAmp !== audioAmp ||
                tileParams.strokeColor !== strokeColor ||
                tileParams.chunkSec !== chunkSec;

            if (cacheInvalid) {
                this._waveformTiles = new Map();
                this._waveformTileParams = { audioBuffer, zoom, h, heightRatio, audioAmp, strokeColor, chunkSec };
            }

            const startChunk = Math.max(0, Math.floor(Math.max(0, leftTime) / chunkSec));
            const endChunk = Math.min(Math.floor(duration / chunkSec), Math.floor(Math.min(duration, rightTime) / chunkSec));

            ctx.save();
            ctx.globalAlpha *= 0.32;
            for (let cIdx = startChunk; cIdx <= endChunk; cIdx++) {
                const chunkStart = cIdx * chunkSec;
                let tile = this._waveformTiles.get(cIdx);
                if (tile !== undefined) {
                    // LRU refresh
                    this._waveformTiles.delete(cIdx);
                    this._waveformTiles.set(cIdx, tile);
                } else {
                    const chunkEnd = Math.min(duration, chunkStart + chunkSec);
                    const rawTileW = Math.max(stepX, Math.ceil((chunkEnd - chunkStart) * zoom));
                    const tileCanvas = typeof document !== 'undefined'
                        ? document.createElement('canvas')
                        : new OffscreenCanvas(rawTileW, h);
                    if (tileCanvas.width !== rawTileW || tileCanvas.height !== h) {
                        tileCanvas.width = rawTileW;
                        tileCanvas.height = h;
                    }
                    const tctx = tileCanvas.getContext('2d');
                    if (tctx) {
                        tctx.lineWidth = 2;
                        tctx.strokeStyle = strokeColor;
                        tctx.beginPath();
                        for (let x = 0; x <= rawTileW; x += stepX) {
                            const t = chunkStart + (x / zoom);
                            if (t < 0 || t > duration) continue;
                            const bStart = Math.floor(t * bucketRate);
                            let peak = 0;
                            if (bucketsPerStep <= 1) {
                                if (bStart >= 0 && bStart < totalBuckets) {
                                    peak = peaks[bStart];
                                }
                            } else {
                                const bEnd = Math.min(totalBuckets, Math.floor((t + timePerStep) * bucketRate) + 1);
                                for (let b = Math.max(0, bStart); b < bEnd; b++) {
                                    const v = peaks[b];
                                    if (v > peak) peak = v;
                                }
                            }
                            if (peak <= 0.002) continue;
                            const amp = Math.min(1, peak * audioAmp);
                            const pxH = amp * waveMaxHeight;
                            if (pxH < 0.5) continue;
                            tctx.moveTo(x, hh - pxH);
                            tctx.lineTo(x, hh + pxH);
                        }
                        tctx.stroke();
                    }
                    tile = tileCanvas;
                    if (this._waveformTiles.size >= 24) {
                        const oldestKey = this._waveformTiles.keys().next().value;
                        this._waveformTiles.delete(oldestKey);
                    }
                    this._waveformTiles.set(cIdx, tile);
                }
                if (tile && tile.width > 0 && tile.height > 0) {
                    ctx.drawImage(tile, (chunkStart - leftTime) * zoom, 0);
                }
            }
            ctx.restore();
            return;
        }

        ctx.save();
        ctx.lineWidth = 2;
        ctx.strokeStyle = strokeColor;
        ctx.globalAlpha *= 0.32;
        ctx.beginPath();

        for (let x = 0; x <= w; x += stepX) {
            const t = leftTime + (x / zoom);
            if (t < 0 || t > duration) continue;

            const bStart = Math.floor(t * bucketRate);
            let peak = 0;

            if (bucketsPerStep <= 1) {
                if (bStart >= 0 && bStart < totalBuckets) {
                    peak = peaks[bStart];
                }
            } else {
                const bEnd = Math.min(totalBuckets, Math.floor((t + timePerStep) * bucketRate) + 1);
                for (let b = Math.max(0, bStart); b < bEnd; b++) {
                    const v = peaks[b];
                    if (v > peak) peak = v;
                }
            }

            if (peak <= 0.002) continue;

            const amp = Math.min(1, peak * audioAmp);
            const pxH = amp * waveMaxHeight;
            if (pxH < 0.5) continue;

            ctx.moveTo(x, hh - pxH);
            ctx.lineTo(x, hh + pxH);
        }

        ctx.stroke();
        ctx.restore();
    }

    drawAudioSpectrogram(audioBuffer, offset = 0) {
        if (!audioBuffer) return;
        const ctx = this.ctx;
        const { width: w, height: h, halfWidth: hw } = this.getCanvasWH();
        if (!ctx || w <= 0 || h <= 0) return;

        const zoom = this.zoom || 200;
        const gt = this.globalTime + offset;
        const leftTime = gt - (hw / zoom);
        const rightTime = gt + (hw / zoom);

        const brightness = clamp(this.settings?.previewSpectrogramBrightness ?? 1, 0, 2);
        if (brightness <= 0) return;

        const minFreq = this.settings?.previewSpectrogramMinFreq ?? 20;
        const maxFreq = this.settings?.previewSpectrogramMaxFreq ?? 16000;
        const audioAmp = this.settings?.audioAmp || 1.0;

        const tiles = getSpectrogramChunkTiles(audioBuffer, leftTime, rightTime, {
            minFreq,
            maxFreq,
            audioAmp,
            brightnessGain: brightness > 1 ? brightness : 1
        });
        if (!tiles || tiles.length === 0) return;

        ctx.save();
        ctx.globalAlpha *= Math.min(1, brightness);
        ctx.imageSmoothingEnabled = true;
        for (let i = 0; i < tiles.length; i++) {
            const tile = tiles[i];
            const visStart = Math.max(tile.chunkStartTime, leftTime);
            const visEnd = Math.min(tile.chunkEndTime, rightTime);
            if (visEnd <= visStart || tile.chunkDuration <= 0) continue;

            const srcX = ((visStart - tile.chunkStartTime) / tile.chunkDuration) * tile.tileWidth;
            const srcW = ((visEnd - visStart) / tile.chunkDuration) * tile.tileWidth;
            const dstX = (visStart - leftTime) * zoom;
            const dstW = (visEnd - visStart) * zoom;
            if (srcW <= 0 || dstW <= 0) continue;

            ctx.drawImage(
                tile.canvas,
                srcX, 0, srcW, tile.tileHeight,
                dstX, 0, dstW, h
            );
        }
        ctx.restore();
    }

    drawTriangle(x0, y0, x1, y1, x2, y2, color = '#fff', width = 1) {
        const ctx = this.ctx;
        ctx.save();
        ctx.lineWidth = width;
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }


    setSelectionRange(range) {
        this.selectionRange = range;
    }

    getSelectionRange() {
        return this.selectionRange;
    }

    drawSelectionRange() {
        if (!this.selectionRange) return;
        const { start, end } = this.selectionRange;
        if (typeof start !== 'number' || typeof end !== 'number') return;
        const startTime = Math.min(start, end);
        const endTime = Math.max(start, end);
        const duration = endTime - startTime;
        if (duration <= 0.001) return;

        const { width: w, height: h, halfWidth: hw } = this.getCanvasWH();
        const zoom = this.zoom || 1;
        const ctx = this.ctx;

        const x1 = hw + (startTime - this.globalTime) * zoom;
        const x2 = hw + (endTime - this.globalTime) * zoom;

        if (x2 < 0 || x1 > w) return;

        const drawLeft = Math.max(0, x1);
        const drawRight = Math.min(w, x2);
        const drawWidth = drawRight - drawLeft;

        ctx.save();

        // 1. 半透明選取底色 (Cyberpunk / Modern Neon 藍綠漸層)
        const grad = ctx.createLinearGradient(x1, 0, x2, 0);
        grad.addColorStop(0, 'rgba(0, 185, 247, 0.35)');
        grad.addColorStop(0.5, 'rgba(0, 229, 255, 0.22)');
        grad.addColorStop(1, 'rgba(0, 185, 247, 0.35)');
        ctx.fillStyle = grad;
        ctx.fillRect(drawLeft, 0, drawWidth, h);

        // 2. 邊界線
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#00e5ff';
        if (x1 >= 0 && x1 <= w) {
            ctx.beginPath();
            ctx.moveTo(x1, 0);
            ctx.lineTo(x1, h);
            ctx.stroke();
        }
        if (x2 >= 0 && x2 <= w) {
            ctx.beginPath();
            ctx.moveTo(x2, 0);
            ctx.lineTo(x2, h);
            ctx.stroke();
        }

        // 3. 頂部選取資訊標籤
        const labelText = startTime.toFixed(2) + 's ~ ' + endTime.toFixed(2) + 's (' + duration.toFixed(2) + 's)';
        ctx.font = 'bold 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        const textMetrics = ctx.measureText(labelText);
        const paddingX = 8;
        const textW = textMetrics.width + paddingX * 2;
        const textH = 20;
        let textX = (x1 + x2) * 0.5 - textW * 0.5;
        textX = Math.max(4, Math.min(w - textW - 4, textX));
        const textY = 4;

        ctx.fillStyle = 'rgba(10, 20, 35, 0.88)';
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(textX, textY, textW, textH, 4);
        } else {
            ctx.rect(textX, textY, textW, textH);
        }
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#00e5ff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, textX + textW * 0.5, textY + textH * 0.5);

        ctx.restore();
    }

    drawSlidesBatched(slides) {
        if (!slides || slides.length === 0) return;
        const ctx = this.ctx;
        const size = this.noteBaseSize * this.h;
        const zoom = this.zoom;
        const hw = this.hw;
        const h = this.h;
        const gt = this.globalTime;

        const batches = this._slideBatch;
        for (let b = 0; b < 4; b++) batches[b].length = 0;

        for (let i = 0; i < slides.length; i++) {
            const s = slides[i];
            if (s.slideDuration * zoom < 1e-4) continue;
            const bucketIdx = s.isMine ? 0 : (s.isBreak ? 1 : (s.isDouble ? 2 : 3));
            batches[bucketIdx].push(s);
        }

        const colors = [this.color.mine, this.color.break, this.color.double, this.color.slide];
        let didSave = false;
        for (let b = 0; b < 4; b++) {
            const list = batches[b];
            if (list.length === 0) continue;
            if (!didSave) {
                ctx.save();
                ctx.lineWidth = size;
                this._slideDash[0] = size * 0.4;
                this._slideDash[1] = size * 0.3;
                ctx.setLineDash(this._slideDash);
                didSave = true;
            }
            ctx.strokeStyle = colors[b];
            ctx.beginPath();
            for (let i = 0; i < list.length; i++) {
                const s = list[i];
                const x1 = hw + (s.time + s.slideDelay - gt) * zoom;
                const y = (s.pos - 0.5) / 8 * h;
                ctx.moveTo(x1, y);
                ctx.lineTo(x1 + s.slideDuration * zoom, y);
            }
            ctx.stroke();
            list.length = 0;
        }
        if (didSave) {
            ctx.restore();
        }
    }

    drawTapHoldBatched(notes) {
        if (!notes || notes.length === 0) return;
        const ctx = this.ctx;
        const h = this.h;
        const hw = this.hw;
        const gt = this.globalTime;
        const zoom = this.zoom;

        const tapBatches = this._tapBatch;
        const starBatches = this._starBatch;
        const holdBatches = this._holdBatch;
        for (let b = 0; b < 4; b++) {
            tapBatches[b].length = 0;
            starBatches[b].length = 0;
            holdBatches[b].length = 0;
        }

        for (let i = 0; i < notes.length; i++) {
            const n = notes[i];
            const bucketIdx = n.isMine ? 0 : (n.isBreak ? 1 : (n.isDouble ? 2 : 3));
            if (n.type === 'hold') {
                holdBatches[bucketIdx].push(n);
            } else if (n.isStar) {
                starBatches[bucketIdx].push(n);
            } else {
                tapBatches[bucketIdx].push(n);
            }
        }

        // 1. Batched Holds
        const holdSize = this.settings.noteBaseSize * h * 0.01;
        const holdR = holdSize * 0.5;
        const holdColors = [this.color.mine, this.color.break, this.color.double, this.color.tap];
        let hasHold = false;
        for (let b = 0; b < 4; b++) {
            const list = holdBatches[b];
            if (list.length === 0) continue;
            if (!hasHold) {
                ctx.lineWidth = holdSize * 0.35;
                hasHold = true;
            }
            ctx.strokeStyle = holdColors[b];
            ctx.beginPath();
            for (let i = 0; i < list.length; i++) {
                const n = list[i];
                const y = (n.pos - 0.5) / 8 * h;
                const cx = hw + (n.time - gt) * zoom;
                const holdWidth = n.holdDuration * zoom;
                for (let j = 0; j < 6; j++) {
                    const geom = HEXAGON_GEOMETRY[j];
                    const of = geom.isRightSide ? holdWidth : 0;
                    const px = cx + geom.cos * holdR + of;
                    const py = y + geom.sin * holdR;
                    if (j === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
            }
            ctx.stroke();
            list.length = 0;
        }

        // 2. Batched Stars
        const starSize = this.noteBaseSize * h * 0.9;
        const starColors = [this.color.mine, this.color.break, this.color.double, this.color.star];
        let hasStar = false;
        for (let b = 0; b < 4; b++) {
            const list = starBatches[b];
            if (list.length === 0) continue;
            if (!hasStar) {
                ctx.lineWidth = starSize * 0.35;
                hasStar = true;
            }
            ctx.strokeStyle = starColors[b];
            ctx.beginPath();
            for (let i = 0; i < list.length; i++) {
                const n = list[i];
                const y = (n.pos - 0.5) / 8 * h;
                const cx = hw + (n.time - gt) * zoom;
                for (let j = 0; j < 10; j++) {
                    const geom = STAR_GEOMETRY[j];
                    const px = cx + geom.cos * starSize;
                    const py = y + geom.sin * starSize;
                    if (j === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
            }
            ctx.stroke();
            list.length = 0;
        }

        // 3. Batched Taps
        const tapSize = this.noteBaseSize * h;
        const tapR = tapSize * 0.5;
        const tapColors = [this.color.mine, this.color.break, this.color.double, this.color.tap];
        let hasTap = false;
        for (let b = 0; b < 4; b++) {
            const list = tapBatches[b];
            if (list.length === 0) continue;
            if (!hasTap) {
                ctx.lineWidth = tapSize * 0.35;
                hasTap = true;
            }
            ctx.strokeStyle = tapColors[b];
            ctx.beginPath();
            for (let i = 0; i < list.length; i++) {
                const n = list[i];
                const y = (n.pos - 0.5) / 8 * h;
                const cx = hw + (n.time - gt) * zoom;
                ctx.moveTo(cx + tapR, y);
                ctx.arc(cx, y, tapR, 0, Math.PI * 2);
            }
            ctx.stroke();
            list.length = 0;
        }
    }

    drawFrame(state) {
        const { width: w, height: h, halfWidth: hw, halfHeight: hh } = this.getCanvasWH();
        this.w = w;
        this.h = h;
        this.hw = hw;
        this.hh = hh;

        this.ctx.clearRect(0, 0, w, h);
        this.ctx.lineJoin = 'bevel';

        const { globalTime, visualBuckets, audioBuffer, offset, indexTime, cursorIndexTime, isPlaying } = state;
        this.globalTime = globalTime;
        this.indexTime = indexTime ?? 0;

        const runPreviewOverlay = (phase) => {
            if (!renderOverlayRegistry.hasOverlays('preview', phase)) return;
            renderOverlayRegistry.run('preview', phase, {
                ctx: this.ctx,
                width: w,
                height: h,
                scale: this.zoom || 1,
                scaleBase: h,
                unitPx: this.zoom || 1,
                globalTime,
                isPlaying: Boolean(isPlaying),
                target: 'preview',
                phase
            });
        };

        const audioVisualMode = this.settings.previewAudioVisualMode
            ?? (this.settings.enablePreviewWaveform === false ? 'off' : 'waveform');
        if (audioVisualMode === 'spectrogram') {
            this.drawAudioSpectrogram(audioBuffer, offset);
        } else if (audioVisualMode === 'waveform') {
            this.drawAudioWaveform(audioBuffer, offset);
        }
        // 先繪製譜面切分線 (split tags)，再繪製 BPM 與黃節拍線 (bpm tags，疊在切分線之上)
        const tags = visualBuckets.tags || [];
        for (let i = 0; i < tags.length; i++) {
            if (tags[i].type === 'split') this.drawTag(tags[i]);
        }
        for (let i = 0; i < tags.length; i++) {
            if (tags[i].type !== 'split') this.drawTag(tags[i]);
        }
        runPreviewOverlay('beforeNotes');
        this.drawSlidesBatched(visualBuckets.slide);
        this.drawTapHoldBatched(visualBuckets.tapnhold);
        const touchList = visualBuckets.touch;
        for (let i = 0; i < touchList.length; i++) {
            this.drawTouch(touchList[i]);
        }
        runPreviewOverlay('afterNoteObjects');
        const ct = hw + (cursorIndexTime - globalTime) * this.zoom;
        this.drawTriangle(
            ct - h * 0.1, 0,
            ct, h * 0.1,
            ct + h * 0.1, 0,
            '#ffd11b', 1);
        const t = hw + (this.indexTime - globalTime) * this.zoom;
        this.drawTriangle(
            t - h * 0.1, 0,
            t, h * 0.1,
            t + h * 0.1, 0,
            '#ff0000ce', 1);
        this.drawLine(hw, 0, hw, h, '#ff0000ce', 1);
        this.drawSelectionRange();
        runPreviewOverlay('afterNotes');
    }
}
