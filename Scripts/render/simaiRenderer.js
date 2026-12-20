import {
    scaleBase,
    innerCirleBase,
    noteRefPos,
    touchRefPos,
} from '../core/chartGeometry.js';
import { parseCanvasAspectRatio } from '../core/panelLayout.js';
import { isSimplayVirtualFingerEnabled } from '../core/settingNormalizers.js';
import {
    imgNotExists,
    parseNoteColor,
    getColoredImage,
    getTintedImage,
    getBrightenedImage,
    getTintedAndBrightenedImage,
    generatePath,
    getTouchPaths,
    wSlideRatio,
    clamp,
    drawImgAtcenter,
    exColor,
    easeOutQuad,
    easeInBack,
    createWorkCanvas,
    clearPrimitiveCanvasCaches,
} from './renderPrimitives.js';
import { DEFAULT_RENDER_SETTINGS, classifyRenderSettingsPatch } from './defaultRenderSettings.js';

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
export const IS_IOS_OR_SAFARI = typeof navigator !== 'undefined' && (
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
let _fastSpriteCache = new WeakMap();
let _trimmedSpriteCache = new WeakMap();
let _mipPyramidCache = new WeakMap();

/**
 * 清除所有模組級離屏精靈／Mipmap／著色畫布快取。
 * 行動裝置切換分頁返回後，OS／GPU 可能靜默清空離屏 Canvas 像素緩衝，清除後可自動由原圖安全重建。
 */
export function clearGlobalSpriteCaches() {
    _fastSpriteCache = new WeakMap();
    _trimmedSpriteCache = new WeakMap();
    _mipPyramidCache = new WeakMap();
    clearPrimitiveCanvasCaches();
}

const NOTE_REF_COS = Float64Array.from(noteRefPos, p => Math.cos(p.rot));
const NOTE_REF_SIN = Float64Array.from(noteRefPos, p => Math.sin(p.rot));
const EACH_LINE_COS = Float64Array.from({ length: 8 }, (_, i) => Math.cos(i * (Math.PI / 4)));
const EACH_LINE_SIN = Float64Array.from({ length: 8 }, (_, i) => Math.sin(i * (Math.PI / 4)));
const EACH_LINE_START_ANGLES = Float64Array.from({ length: 8 }, (_, i) => (i - 1.5) * (Math.PI / 4));
const DEFAULT_EACH_LINE_COLOR = '#fdfd33';
const DEFAULT_EACH_LINE_WIDTH_RATIO = 5 / 479.5;
const DEFAULT_EACH_LINE_SRC_RE = /(?:^|\/)Skin\/Shared\/NoteGuideSkins\/EachLine[1-4]\.png(?:$|[?#])/i;

/**
 * 針對大型貼圖（>= 256px，例如 1080×1080 Arc 或高解析自訂皮膚）建立 2× 逐層降採樣 Mipmap 金字塔，
 * 避免 HTML5 Canvas2D 在每幀對 600+ 顆音符執行 >4× 單步降採樣造成 GPU 填充率與著色器瓶頸。
 */
function getMipSprite(src, targetPx, createCanvas = null, minRatio = 0.92) {
    if (!src || !Number.isFinite(targetPx) || targetPx <= 0) return src;
    const w = src.width || src.naturalWidth || 0;
    const h = src.height || src.naturalHeight || 0;
    const maxDim = w > h ? w : h;
    if (maxDim < 256 || targetPx >= maxDim * 0.55) return src;

    let levels = _mipPyramidCache.get(src);
    if (!levels) {
        levels = [src];
        let prev = src;
        let pw = w;
        let ph = h;
        // 最多生成 3 層（1/2, 1/4, 1/8），每層皆 >= 96px 確保畫質銳利無鋸齒
        for (let lv = 0; lv < 3; lv++) {
            const nw = Math.max(1, pw >> 1);
            const nh = Math.max(1, ph >> 1);
            if (Math.max(nw, nh) < 96) break;
            const c = createWorkCanvas(nw, nh, createCanvas);
            const cctx = c ? c.getContext('2d') : null;
            if (!c || !cctx) break;
            cctx.imageSmoothingEnabled = true;
            cctx.imageSmoothingQuality = 'high';
            cctx.drawImage(prev, 0, 0, nw, nh);
            levels.push(c);
            prev = c;
            pw = nw;
            ph = nh;
        }
        _mipPyramidCache.set(src, levels);
    }

    // 選擇不小於 targetPx * minRatio 的最小層級，維持清晰度同時將紋理取樣量降低 4×~64×
    const threshold = targetPx * minRatio;
    let chosen = levels[0];
    for (let i = 1; i < levels.length; i++) {
        const cand = levels[i];
        const candDim = Math.max(cand.width || 0, cand.height || 0);
        if (candDim >= threshold) {
            chosen = cand;
        } else {
            break;
        }
    }
    return chosen;
}

function getPathGeomKey(p) {
    if (!p) return '';
    if (p._geomKey) return p._geomKey;
    const segs = p.segments;
    if (!segs || segs.length === 0) return '';
    let k = '';
    for (let i = 0; i < segs.length; i++) {
        const g = segs[i];
        if (g.type === 'line') {
            k += `L${Math.round(g.start.x * 10)},${Math.round(g.start.y * 10)},${Math.round(g.end.x * 10)},${Math.round(g.end.y * 10)};`;
        } else {
            k += `A${Math.round(g.cx * 10)},${Math.round(g.cy * 10)},${Math.round(g.r * 10)},${Math.round(g.startAngle * 1000)},${Math.round(g.diff * 1000)};`;
        }
    }
    p._geomKey = k;
    return k;
}

function isDefaultEachLineImage(img) {
    if (!img) return false;
    const src = img.currentSrc || img.src || '';
    if (!src) return true;
    return DEFAULT_EACH_LINE_SRC_RE.test(src);
}

/**
 * 將已載入完成的瀏覽器 HTMLImageElement 預先解碼至同尺寸離屏 Canvas，
 * 避免 Skia/Chrome 每幀對數百個箭頭與音符觸發 LazyPixelRef 重複檢查與同步解碼。
 */
export function getFastSprite(img, createCanvas = null) {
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
    const canvas = createWorkCanvas(w, h, createCanvas);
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

/**
 * 針對大型含大量透明留白的貼圖（如 1080×1080 Arc、980×980 EachLine1~3）自動計算非透明邊界並裁切快取，
 * 將每顆音符引導弧的 GPU 像素填充面積縮小約 5~15 倍且視覺 100% 一致。
 */
function getTrimmedSprite(img, createCanvas = null) {
    if (!img) return null;
    const fast = getFastSprite(img, createCanvas);
    if (!fast || typeof fast === 'string') return null;

    if (_trimmedSpriteCache.has(fast)) {
        return _trimmedSpriteCache.get(fast);
    }

    const w = fast.width || fast.naturalWidth || 0;
    const h = fast.height || fast.naturalHeight || 0;
    if (w < 256 || h < 256 || typeof fast.getContext !== 'function') {
        _trimmedSpriteCache.set(fast, null);
        return null;
    }

    try {
        const ctx = fast.getContext('2d');
        if (!ctx || typeof ctx.getImageData !== 'function') {
            _trimmedSpriteCache.set(fast, null);
            return null;
        }
        const data = ctx.getImageData(0, 0, w, h).data;
        let minX = w, minY = h, maxX = -1, maxY = -1;
        // 以 2px 步進粗掃描邊界並擴充 2px 安全餘量，1080×1080 僅耗時 < 1ms（每張貼圖僅執行一次）
        for (let y = 0; y < h; y += 2) {
            const rowOff = y * w * 4;
            for (let x = 0; x < w; x += 2) {
                if (data[rowOff + x * 4 + 3] > 2) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (maxX < minX || maxY < minY) {
            _trimmedSpriteCache.set(fast, null);
            return null;
        }
        minX = Math.max(0, minX - 2);
        minY = Math.max(0, minY - 2);
        maxX = Math.min(w - 1, maxX + 2);
        maxY = Math.min(h - 1, maxY + 2);
        const trimW = maxX - minX + 1;
        const trimH = maxY - minY + 1;
        // 若不透明面積佔比已 >= 72%，不額外裁切
        if (trimW * trimH >= w * h * 0.72) {
            _trimmedSpriteCache.set(fast, null);
            return null;
        }
        const trimmed = createWorkCanvas(trimW, trimH, createCanvas);
        const tctx = trimmed ? trimmed.getContext('2d') : null;
        if (!trimmed || !tctx) {
            _trimmedSpriteCache.set(fast, null);
            return null;
        }
        tctx.drawImage(fast, minX, minY, trimW, trimH, 0, 0, trimW, trimH);
        const entry = {
            canvas: trimmed,
            rx: minX / w,
            ry: minY / h,
            rw: trimW / w,
            rh: trimH / h,
            aspect: h / w,
        };
        _trimmedSpriteCache.set(fast, entry);
        return entry;
    } catch (_) {
        _trimmedSpriteCache.set(fast, null);
        return null;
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

export function memoizeTintedImage(images, cache, imgKeyOrImg, opacity, config, snapOpacity = false, createCanvas = null) {
    const { imgKey, img } = resolveImageInput(images, imgKeyOrImg);
    if (!img) return null;

    const conf = typeof config === 'string' ? { colorCode: config } : (config || { colorCode: '#ffffff' });
    const quantizedOpacity = snapOpacity ? Math.round((opacity || 0) * 20) / 20 : (opacity || 0).toFixed(2);
    const cacheKey = `${imgKey}_${quantizedOpacity}_${conf.colorCode}`;
    const tintOptions = createCanvas ? { ...conf, createCanvas } : conf;
    return getOrSetMemoizedImage(cache, cacheKey, () => getTintedImage(img, opacity, tintOptions));
}

export function memoizeBrightenedImage(images, cache, imgKeyOrImg, brightness = 1, createCanvas = null) {
    const { imgKey, img } = resolveImageInput(images, imgKeyOrImg);
    if (!img) return null;

    const safeBrightness = Number.isFinite(brightness) ? Math.max(0, brightness) : 1;
    const snappedBrightness = Math.round(safeBrightness * 10) / 10;
    if (snappedBrightness === 1) return getFastSprite(img, createCanvas);

    const cacheKey = `${imgKey}_${snappedBrightness.toFixed(1)}`;
    return getOrSetMemoizedImage(cache, cacheKey, () => getBrightenedImage(getFastSprite(img, createCanvas), snappedBrightness, createCanvas));
}

export function memoizeColoredImage(images, cache, imgKeyOrImg, colorHex, createCanvas = null) {
    const { imgKey, img } = resolveImageInput(images, imgKeyOrImg);
    if (!img || !colorHex) return img ? getFastSprite(img, createCanvas) : null;

    const cacheKey = `${imgKey}_${colorHex}`;
    return getOrSetMemoizedImage(cache, cacheKey, () => getColoredImage(getFastSprite(img, createCanvas), colorHex, createCanvas));
}

const EMPTY_NOTE_QUANTITY = Object.freeze({ tap: 0, hold: 0, slide: 0, touch: 0, break: 0 });
const EMPTY_PLAY_SCORE_RES = Object.freeze({
    tap: 0, hold: 0, slide: 0, touch: 0, break: 0, score: 0, breakScore: 0, invScore: 0
});

const TOUCHHOLD_KEYS_NORMAL = Object.freeze(['touchhold_0', 'touchhold_1', 'touchhold_2', 'touchhold_3']);
const TOUCHHOLD_KEYS_BREAK = Object.freeze(['touchhold_break_0', 'touchhold_break_1', 'touchhold_break_2', 'touchhold_break_3']);
const TOUCHHOLD_KEYS_MINE = Object.freeze(['touchhold_0_mine', 'touchhold_1_mine', 'touchhold_2_mine', 'touchhold_3_mine']);

// 預先計算 standardTouchEffect 8 方向單位向量，避免每次打擊重複 Math.cos/sin
const TOUCH_EFF_DIRS = Array.from({ length: 8 }, (_, i) => {
    const angle = i * (Math.PI * 0.25) - Math.PI / 8;
    return Object.freeze({ angle, cos: Math.cos(angle), sin: Math.sin(angle) });
});

function touchEffScaleFn(t) {
    const t2 = t * t;
    return -51.33921 * t2 * t2 + 108.11218 * t2 * t - 76.98365 * t2 + 19.39951 * t + 1.6458;
}
function touchEffDistFn(t) {
    return -0.283214 * t * t + 0.466786 * t + 0.362308;
}
function touchEffSmallScaleFn(t) {
    if (t <= 0.56993) return 1.2;
    return -6.63929 * t * t + 7.56786 * t - 0.95;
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

let _hanabiDotSprites = null;
function getHanabiDotSprites(createCanvas = null) {
    if (_hanabiDotSprites) return _hanabiDotSprites;
    const size = 48;
    const r = size * 0.5;
    _hanabiDotSprites = RICH_HANABI_COLOR_DATA.map((col) => {
        const c = createHanabiCacheCanvas(size, createCanvas);
        if (!c) return null;
        const g = c.getContext('2d');
        g.fillStyle = col.dotBright;
        g.beginPath();
        g.arc(r, r, r - 0.5, 0, TWO_PI);
        g.fill();
        return c;
    });
    return _hanabiDotSprites;
}

function createHanabiCacheCanvas(size, createCanvas = null) {
    return createWorkCanvas(size, size, createCanvas);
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
function getHanabiMistCanvas(createCanvas = null) {
    if (_hanabiMistCanvas) return _hanabiMistCanvas;
    const size = 256;
    const c = createHanabiCacheCanvas(size, createCanvas);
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
function getHanabiMistHaloCanvas(createCanvas = null) {
    if (_hanabiMistHaloCanvas) return _hanabiMistHaloCanvas;
    const size = 256;
    const c = createHanabiCacheCanvas(size, createCanvas);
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
function getHanabiWheelCanvas(createCanvas = null) {
    if (_hanabiWheelCanvas) return _hanabiWheelCanvas;
    const size = 256;
    const c = createHanabiCacheCanvas(size, createCanvas);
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
function getHanabiCoreCanvas(createCanvas = null) {
    if (_hanabiCoreCanvas) return _hanabiCoreCanvas;
    const size = 128;
    const c = createHanabiCacheCanvas(size, createCanvas);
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
            angle,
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
    constructor(canvas, settings = {}, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas ? canvas.getContext('2d') : null;
        // 若呼叫端傳入設定物件，保留其參照（以維持即時響應）；未傳時使用獨立預設設定副本
        this.settings = (settings && typeof settings === 'object') ? settings : { ...DEFAULT_RENDER_SETTINGS };
        this._overlayRegistry = options?.overlayRegistry || null;
        this._createCanvas = typeof options?.createCanvas === 'function' ? options.createCanvas : null;
        this._outlineElementId = options?.outlineElementId ?? null;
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
        this._colorCache = new Map();
        this._touchOrbCache = new Map();
        this._slideTrackCache = new Map();
        this._middleGlyphCache = new Map();
        this._auxPanelStripA = null;
        this._auxPanelStripACtx = null;
        this._auxPanelStripB = null;
        this._auxPanelStripBCtx = null;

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

        // 打擊判定文字特效佇列 (Judge Text / Break Effect Queue) 與物件池
        this.judgeEffects = [];
        this._judgeEffectPool = [];

        // drawFrame Overlay 重用物件，避免每幀閉包與指標配置
        this._overlayMetrics = { unitPx: 1, stageRect: { x: 0, y: 0, width: 0, height: 0 } };
        this._overlayContext = {
            ctx: null, width: 0, height: 0, scale: 1, scaleBase,
            unitPx: 1, stageRect: null, globalTime: 0,
            isPlaying: false, isRenderingVideo: false, target: 'main', phase: ''
        };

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
        this._frameTapVisSet = new Set();
        this._frameArcVisSet = new Set();
        this._frameTouchVisSet = new Set();
        this._frameSlideTrackVisSet = new Set();
        this._frameSlideStarVisSet = new Set();
        this._slideTrackCachePixels = 0;
        this._frameSlideTrackBakes = 0;
        this._skipPerTrackBake = false;
        this._staticSlideLayerCanvas = null;
        this._staticSlideLayerCtx = null;
        this._staticSlideLayerMeta = null;
        this._staticSlideLayerKeys = null;
        this._staticSlideBatchScratch = [];
        this._sharedArrowGeomCache = new Map();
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

        const speed = this.settings.speed ?? DEFAULT_RENDER_SETTINGS.speed;
        const touchSpeed = this.settings.touchSpeed ?? DEFAULT_RENDER_SETTINGS.touchSpeed;
        this._speedFactor = calcPiecewiseSpeed(speed);
        this._touchSpeedFactor = calcPiecewiseSpeed(touchSpeed);
    }

    createOffscreenCanvas(w, h) {
        return createWorkCanvas(w, h, this._createCanvas);
    }

    createLayerCanvas(w, h) {
        return createWorkCanvas(w, h, this._createCanvas, { preferDomCanvas: true });
    }

    canCreateOffscreenCanvas() {
        return Boolean(this._createCanvas || typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined');
    }

    destroy() {
        this.invalidateCaches();
        this._tintCache?.clear();
        this._brightnessCache?.clear();
        this._colorCache?.clear();
        this._touchOrbCache?.clear();
        this._hanabiSparkleCache?.clear();
        this._hanabiDotLayer = null;
        this._hanabiDotLayerCtx = null;
        this._sensorPointCache?.clear();
        if (this._introBlobImgCache?._url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
            try { URL.revokeObjectURL(this._introBlobImgCache._url); } catch (_) { }
        }
        this._introBlobImgCache = null;
        this._introStrImgCache = null;
        this._uiCacheCanvas = null;
        this._uiCacheCtx = null;
        this._staticSlideLayerCanvas = null;
        this._staticSlideLayerCtx = null;
        this._staticSlideLayerMeta = null;
        this._staticSlideLayerKeys = null;
        this._staticSlideBatchScratch.length = 0;
        this._sharedArrowGeomCache?.clear();
        this._dummyCtx = null;
        if (this.judgeEffects) this.judgeEffects.length = 0;
        if (this._judgeEffectPool) this._judgeEffectPool.length = 0;
        if (this._hitEffectQueue) this._hitEffectQueue.length = 0;
        this._hitEffectCount = 0;
    }

    resetBaseTransform() {
        this.ctx.setTransform(this._p, 0, 0, this._p, this._cx, this._cy);
    }

    setImages(images) {
        this.images = images;
        this._touchBorderCache = null;
        this._tintCache?.clear();
        this._brightnessCache?.clear();
        this._colorCache?.clear();
        this._slideTrackCache?.clear();
        this._slideTrackCachePixels = 0;
        this._staticSlideLayerMeta = null;
        this._staticSlideLayerKeys = null;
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
        return memoizeTintedImage(this.images, this._tintCache, imgKeyOrImg, opacity, config, true, this._createCanvas);
    }

    /**
     * 取得調整亮度後的快取圖片，採用 0.10 粒度量化 Key 避免動畫期間重複重繪
     * @param {string|HTMLImageElement|HTMLCanvasElement|OffscreenCanvas} imgKeyOrImg
     * @param {number} [brightness=1] 亮度倍率 (0 = 全黑, 1 = 原圖, > 1 = 提亮)
     */
    getMemoizedBrightnessImage(imgKeyOrImg, brightness = 1) {
        return memoizeBrightenedImage(this.images, this._brightnessCache, imgKeyOrImg, brightness, this._createCanvas);
    }

    /**
     * 取得套用 <COLOR> 屬性換色後的快取圖片
     */
    getMemoizedColoredImage(imgKeyOrImg, colorHex) {
        return memoizeColoredImage(this.images, this._colorCache, imgKeyOrImg, colorHex, this._createCanvas);
    }

    /**
     * 取得 Break 音符（單層融合染色 + 提亮）或自訂 <COLOR> 音符的最終快速精靈（零配置參數版）
     */
    _resolveStyledSpriteFast(img, isBreak = false, isMine = false, breakTint = 0, brightness = 1, colorInfo = null) {
        if (!img) return null;
        let out = getFastSprite(img, this._createCanvas);
        if (colorInfo) {
            out = getColoredImage(out, colorInfo, this._createCanvas) || out;
            if (brightness !== 1) {
                out = getBrightenedImage(out, brightness, this._createCanvas) || out;
            }
            return out;
        }
        if (isBreak && !isMine && (breakTint > 0 || brightness !== 1)) {
            return getTintedAndBrightenedImage(out, breakTint, '#fff8a6', brightness, this._createCanvas) || out;
        }
        if (brightness !== 1) {
            return getBrightenedImage(out, brightness, this._createCanvas) || out;
        }
        return out;
    }

    /**
     * 取得 Break 音符（單層融合染色 + 提亮）或自訂 <COLOR> 音符的最終快速精靈
     */
    resolveStyledSprite(img, { isBreak = false, isMine = false, breakTint = 0, brightness = 1, colorInfo = null } = {}) {
        return this._resolveStyledSpriteFast(img, isBreak, isMine, breakTint, brightness, colorInfo);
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
        if (isBreak) return this.images["tap_break"];
        if (isDouble) return this.images["tap_each"];
        return this.images["tap"];
    }

    getStarImage(isMine, isBreak, isDouble, isMultiple, forceblue = false) {
        const isPink = this.settings.pinkStars && !forceblue;
        const imgKey = isMultiple ?
            (isMine ? (isBreak ? "star_break_double_mine" : "star_mine_double") : (isBreak ? "star_break_double" : (isDouble ? "star_each_double" : (isPink ? "star_pink_double" : "star_double")))) :
            (isMine ? (isBreak ? "star_break_mine" : "star_mine") : (isBreak ? "star_break" : (isDouble ? "star_each" : (isPink ? "star_pink" : "star"))));
        return this.images[imgKey];
    }

    getHoldImage(isMine, isBreak, isDouble, isOn) {
        const holdImgKey = isOn ?
            (isMine ? (isBreak ? "hold_break_mine_on" : "hold_mine_on") : (isBreak ? "hold_break_on" : (isDouble ? "hold_each_on" : "hold_on"))) :
            (isMine ? (isBreak ? "hold_break_mine" : "hold_mine") : (isBreak ? "hold_break" : (isDouble ? "hold_each" : "hold")));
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
        this._middleDisplayCtx = null;
        this._middleDisplayCacheParams = null;
        this._auxPanelCanvas = null;
        this._auxPanelStripA = null;
        this._auxPanelStripACtx = null;
        this._auxPanelStripB = null;
        this._auxPanelStripBCtx = null;
        this._auxPanelParams = null;
        this._tintCache?.clear();
        this._brightnessCache?.clear();
        this._colorCache?.clear();
        this._touchOrbCache?.clear();
        this._hanabiSparkleCache?.clear();
        this._touchBorderCache = null;
        this._uiCacheCanvas = null;
        this._uiCacheCtx = null;
        this._slideTrackCache?.clear();
        this._slideTrackCachePixels = 0;
        this._staticSlideLayerCanvas = null;
        this._staticSlideLayerCtx = null;
        this._staticSlideLayerMeta = null;
        this._staticSlideLayerKeys = null;
        this._middleGlyphCache?.clear();
        this._dummyCtx = null;
        this._canvasWH = null;
        this._cachedDomOutline = null;
    }

    /**
     * 套用局部渲染設定更新並自動維護內部指標、平滑品質與離屏快取。
     * @param {Object} [patch={}]
     * @returns {{
     *   changedKeys: string[],
     *   renderKeys: string[],
     *   hasRenderChange: boolean,
     *   needsResize: boolean,
     *   needsSkinReload: boolean,
     *   needsRedraw: boolean,
     * }}
     */
    updateSettings(patch = {}) {
        if (!patch || typeof patch !== 'object') {
            return {
                changedKeys: [],
                renderKeys: [],
                hasRenderChange: false,
                needsResize: false,
                needsSkinReload: false,
                needsRedraw: false,
            };
        }

        if (!this.settings || typeof this.settings !== 'object') {
            this.settings = { ...DEFAULT_RENDER_SETTINGS };
        }

        for (const [key, value] of Object.entries(patch)) {
            if (value === undefined) continue;
            this.settings[key] = value;
        }

        const effects = classifyRenderSettingsPatch(patch);
        if (effects.needsMetrics) {
            this.updateCanvasMetrics();
        }
        if (effects.needsSmoothingQuality && this.ctx) {
            this.ctx.imageSmoothingQuality = this.getSmoothingQuality();
        }
        if (effects.needsInvalidateCaches) {
            this.invalidateCaches();
        }

        return {
            changedKeys: effects.changedKeys,
            renderKeys: effects.renderKeys,
            hasRenderChange: effects.hasRenderChange,
            needsResize: effects.needsResize,
            needsSkinReload: effects.needsSkinReload,
            needsRedraw: effects.needsRedraw,
        };
    }

    // --- 核心工具函式 ---

    drawImgAtcenter(img, size, offsetX = 0, offsetY = 0, imgWidthMul = 1, imgHeightMul = 1) {
        return drawImgAtcenter(this.ctx, getFastSprite(img, this._createCanvas), size, offsetX, offsetY, imgWidthMul, imgHeightMul);
    }

    /**
     * 使用自動裁切透明留白 + 依螢幕像素挑選 Mipmap 的緊湊貼圖置中繪製（專供大型 Arc / EachLine 使用）
     */
    drawTrimmedImgAtcenter(img, size, offsetX = 0, offsetY = 0, colorInfo = null) {
        if (!img || size <= 0) return;
        const pxScale = this._p > 0 ? this._p : 6;
        const mipRatio = this._isRenderingVideo ? 0.92 : 0.70;
        const trimmed = getTrimmedSprite(img, this._createCanvas);
        if (trimmed) {
            const fullW = size;
            const fullH = size * trimmed.aspect;
            const drawW = trimmed.rw * fullW;
            const drawH = trimmed.rh * fullH;
            const mipBase = getMipSprite(trimmed.canvas, Math.max(drawW, drawH) * pxScale, this._createCanvas, mipRatio);
            const drawSrc = colorInfo
                ? (getColoredImage(mipBase, colorInfo, this._createCanvas) || mipBase)
                : mipBase;
            this.ctx.drawImage(
                drawSrc,
                offsetX - fullW * 0.5 + trimmed.rx * fullW,
                offsetY - fullH * 0.5 + trimmed.ry * fullH,
                drawW,
                drawH
            );
            return;
        }
        const fast = getFastSprite(img, this._createCanvas);
        const mipBase = getMipSprite(fast, size * pxScale, this._createCanvas, mipRatio);
        const finalImg = colorInfo
            ? (getColoredImage(mipBase, colorInfo, this._createCanvas) || mipBase)
            : mipBase;
        drawImgAtcenter(this.ctx, finalImg, size, offsetX, offsetY);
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
            !isSimplayVirtualFingerEnabled(this.settings?.simplayVirtualFinger) ||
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
            // 清除快取標記，於首次繪製或設定變動時解析並快取
            target._cacheVer = -1;
            target._cacheImages = null;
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

        const newEffect = (this._judgeEffectPool && this._judgeEffectPool.length > 0)
            ? this._judgeEffectPool.pop()
            : {};
        applyEffectFields(newEffect);
        this.judgeEffects.push(newEffect);

        if (this.judgeEffects.length > 25) {
            const evicted = this.judgeEffects.shift();
            if (evicted && this._judgeEffectPool && this._judgeEffectPool.length < 32) {
                evicted.note = null;
                evicted.wPaths = null;
                evicted._cacheImages = null;
                this._judgeEffectPool.push(evicted);
            }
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
        if (this.judgeEffects && this.judgeEffects.length > 0) {
            const pool = this._judgeEffectPool;
            if (pool) {
                for (let i = 0; i < this.judgeEffects.length && pool.length < 32; i++) {
                    const eff = this.judgeEffects[i];
                    eff.note = null;
                    eff.wPaths = null;
                    eff._cacheImages = null;
                    pool.push(eff);
                }
            }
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
        const effects = this.judgeEffects;
        const len = effects.length;
        if (len === 0) return;

        const now = (currentTime !== null && currentTime !== undefined) ? currentTime : this.globalTime;
        const ctx = this.ctx;
        const images = this.images;
        const showCPBit = this.settings.showCriticalPerfect !== false ? 1 : 0;
        const showBreakCPBit = this.settings.showBreakCriticalPerfect !== false ? 2 : 0;
        const cacheVer = showCPBit | showBreakCPBit;
        const showFastLateSetting = this.settings.showFastLate !== false;
        const hasSlideBreakOverlay = typeof this.drawSlideJustBreakOverlay === 'function';
        let ctxSaved = false;
        let hasExpired = false;

        for (let i = len - 1; i >= 0; i--) {
            const eff = effects[i];
            const elapsed = now - eff.startTime;
            const isSlide = eff.noteType === 'slide';
            // 若時間已超過持續時間，或使用者大幅快退 (超過 0.2 秒)，標記待回收
            if (elapsed > eff.duration || elapsed < -0.2) {
                eff._expired = true;
                hasExpired = true;
                continue;
            }
            if (filterMode === 'slide' && !isSlide) continue;
            if (filterMode === 'nonSlide' && isSlide) continue;
            if (elapsed < 0) continue; // 尚未到達觸發時間

            if (!ctxSaved) {
                ctx.save();
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctxSaved = true;
            }

            // 每個特效只解析一次圖片 Key、方向翻轉、座標偏移與旋轉角，消除每幀重複正則與物件配置
            if (eff._cacheVer !== cacheVer || eff._cacheImages !== images) {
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

                const distOffset = isSlideJust ? 0 : -8;
                const angle = (eff.x === 0 && eff.y === 0) ? 0 : Math.atan2(eff.y, eff.x);
                const curX = eff.x + (eff.x === 0 && eff.y === 0 ? 0 : Math.cos(angle) * distOffset);
                const curY = eff.y + (eff.x === 0 && eff.y === 0 ? -distOffset : Math.sin(angle) * distOffset);
                const fallbackSlideRot = noteRefPos[(eff.endPos || 1) - 1]?.rot ?? 0;
                const rot = (isSlide && !isSlideJust)
                    ? fallbackSlideRot
                    : (Number.isFinite(eff.rot) ? eff.rot : fallbackSlideRot);

                const rawImg = (images && imgKey) ? images[imgKey] : null;
                const hasValidImg = !!(rawImg && !imgNotExists(rawImg));
                let judgeWidth = 20.0;
                let judgeHeight = judgeWidth * (82 / 223);
                if (isSlideJust && hasValidImg) {
                    judgeWidth = (eff.isWifi ? 37.0 : 24.0) * 1.65;
                    judgeHeight = judgeWidth * (rawImg.naturalHeight / rawImg.naturalWidth);
                }

                const slideFlip = isSlideJust && isFlippedSlideJustKey(imgKey);
                const isCurvSlide = isSlideJust && !!(imgKey && imgKey.includes('curv'));
                const strSlideOffset = isSlideJust ? this.getSlideOffset(eff, slideFlip, isCurvSlide) : null;
                const slideDrawX = isSlideJust
                    ? (!slideFlip * -judgeWidth + (slideFlip - 0.5) * (strSlideOffset ? strSlideOffset.x : 0))
                    : -judgeWidth * 0.5;
                const slideDrawY = -judgeHeight * 0.5 + (isSlideJust ? ((isCurvSlide ? -2.7 : 2) + (strSlideOffset ? strSlideOffset.y : 0)) : 0);
                const slideExtraRot = isSlideJust
                    ? Math.PI * (eff.isWifi * 0.5 + slideFlip + isCurvSlide * (slideFlip ? 0.15 : -0.145))
                    : 0;

                eff._cacheVer = cacheVer;
                eff._cacheImages = images;
                eff._imgKey = imgKey;
                eff._isSlideJust = isSlideJust;
                eff._isBreakFlashing = isBreakFlashing;
                eff._curX = curX;
                eff._curY = curY;
                eff._rot = rot;
                eff._judgeW = judgeWidth;
                eff._judgeH = judgeHeight;
                eff._slideDrawX = slideDrawX;
                eff._slideDrawY = slideDrawY;
                eff._slideExtraRot = slideExtraRot;
            }

            const isSlideJust = eff._isSlideJust;
            const isBreakFlashing = eff._isBreakFlashing;
            const imgKey = eff._imgKey;
            const judgeWidth = eff._judgeW;
            const judgeHeight = eff._judgeH;

            const progress = elapsed / eff.duration;
            const alpha = Math.max(0,
                ((progress < 0.375 && isSlide) ?
                    (progress / 0.375) :
                    ((1 - progress) < 0.375 ?
                        1 - (progress - 0.625) / 0.375 : 1.0)));

            const rawImg = (images && imgKey) ? images[imgKey] : null;
            const hasValidImg = !!(rawImg && !imgNotExists(rawImg));

            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.translate(eff._curX, eff._curY);
            ctx.rotate(eff._rot);

            // 擊中彈出縮放效果 (前 0.07 秒內從 1.25 縮至 1.0)
            if (progress < 0.375 && !isSlideJust) {
                const popScale = 1.25 - 0.25 * (progress / 0.375);
                ctx.scale(popScale, popScale);
            }

            if (hasValidImg) {
                if (isBreakFlashing && !isSlideJust) {
                    const normalImg = images ? images[showCPBit ? 'judge_text_normal' : 'judge_text_perfect'] : null;
                    const isFlash = Math.floor(elapsed / 0.03) % 3 === 0;
                    const chosenImg = isFlash
                        ? rawImg
                        : ((normalImg && !imgNotExists(normalImg)) ? normalImg : rawImg);
                    ctx.drawImage(getFastSprite(chosenImg, this._createCanvas), -judgeWidth * 0.5, -judgeHeight * 0.5, judgeWidth, judgeHeight);
                } else {
                    const slideExtraRot = eff._slideExtraRot;
                    if (slideExtraRot !== 0) ctx.rotate(slideExtraRot);
                    const fastImg = getFastSprite(rawImg, this._createCanvas);
                    ctx.drawImage(fastImg, eff._slideDrawX, eff._slideDrawY, judgeWidth, judgeHeight);
                    if (isSlideJust && hasSlideBreakOverlay) {
                        this.drawSlideJustBreakOverlay(ctx, eff, fastImg, eff._slideDrawX, eff._slideDrawY, judgeWidth, judgeHeight, elapsed);
                    }
                    if (slideExtraRot !== 0) ctx.rotate(-slideExtraRot);
                }
            }

            // 渲染 FAST / LATE 副標籤
            if (!isSlideJust && (eff.grade !== 'MISS') && showFastLateSetting && eff.subGrade) {
                const subKey = eff.subGrade === 'FAST' ? 'fast' : 'late';
                const subImg = (images && images[subKey]) ? images[subKey] : null;
                if (subImg && !imgNotExists(subImg)) {
                    const subWidth = 19.2;
                    const subHeight = subWidth * (82 / 223);
                    const subY = (judgeHeight * 0.5) + 0.6;
                    ctx.drawImage(getFastSprite(subImg, this._createCanvas), -subWidth * 0.5, subY - subHeight * 0.5, subWidth, subHeight);
                }
            }

            ctx.restore();
        }
        if (ctxSaved) {
            ctx.restore();
        }

        // 單次線性壓縮移除過期特效並回收至物件池，消除每幀 splice 陣列搬移
        if (hasExpired) {
            const pool = this._judgeEffectPool;
            let writeIdx = 0;
            for (let i = 0; i < effects.length; i++) {
                const eff = effects[i];
                if (eff._expired) {
                    eff._expired = false;
                    eff.note = null;
                    eff.wPaths = null;
                    eff._cacheImages = null;
                    if (pool && pool.length < 32) pool.push(eff);
                } else {
                    effects[writeIdx++] = eff;
                }
            }
            effects.length = writeIdx;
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

        const colorHex = resolveJudgeColorHex(judge, '#fffb00');
        const titimg = this.getMemoizedTintedImage(img, 1, colorHex);
        if (!titimg) return;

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

    _getTouchOrbCanvas(colorHex, rgb) {
        let cache = this._touchOrbCache;
        if (!cache) {
            cache = new Map();
            this._touchOrbCache = cache;
        }
        let canvas = cache.get(colorHex);
        if (canvas !== undefined) return canvas;

        if (!this.canCreateOffscreenCanvas()) {
            cache.set(colorHex, null);
            return null;
        }
        const sz = 64;
        const half = sz * 0.5;
        canvas = createWorkCanvas(sz, sz, this._createCanvas);
        const octx = canvas ? canvas.getContext('2d') : null;
        if (!canvas || !octx) {
            cache.set(colorHex, null);
            return null;
        }
        const rimR = Math.min(255, Math.round(rgb.r + (255 - rgb.r) * 0.28));
        const rimG = Math.min(255, Math.round(rgb.g + (255 - rgb.g) * 0.28));
        const rimB = Math.min(255, Math.round(rgb.b + (255 - rgb.b) * 0.28));
        const grad = octx.createRadialGradient(half, half, 0, half, half, half);
        grad.addColorStop(0, `rgba(${rimR}, ${rimG}, ${rimB}, 0)`);
        grad.addColorStop(1, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 1)`);
        octx.fillStyle = grad;
        octx.beginPath();
        octx.arc(half, half, half, 0, TWO_PI);
        octx.fill();
        if (cache.size >= 32) {
            cache.delete(cache.keys().next().value);
        }
        cache.set(colorHex, canvas);
        return canvas;
    }

    /**
     * 繪製 Touch 單點打擊特效（中心光球 + 外環 8 星空心／實心交替 + 內環 8 小四角星）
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
        if (rot !== 0) ctx.rotate(rot);

        // 1. 中心發光光球（使用快取光球貼圖取代每幀 createRadialGradient）
        if (p < 0.36) {
            const orbU = p / 0.36;
            const orbEase = 1 - Math.pow(1 - orbU, 2.2);
            const orbRadius = Math.max(1.0, nb * (0.14 + 0.35 * orbEase));
            const orbAlpha = Math.pow(1 - orbU, 1.2);

            if (orbAlpha > 0.01) {
                ctx.globalAlpha = orbAlpha;
                const orbCanvas = this._getTouchOrbCanvas(colorHex, rgb);
                if (orbCanvas) {
                    const orbDiam = orbRadius * 2;
                    ctx.drawImage(orbCanvas, -orbRadius, -orbRadius, orbDiam, orbDiam);
                } else {
                    const rimR = Math.min(255, Math.round(rgb.r + (255 - rgb.r) * 0.28));
                    const rimG = Math.min(255, Math.round(rgb.g + (255 - rgb.g) * 0.28));
                    const rimB = Math.min(255, Math.round(rgb.b + (255 - rgb.b) * 0.28));
                    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, orbRadius);
                    grad.addColorStop(1, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 1)`);
                    grad.addColorStop(0, `rgba(${rimR}, ${rimG}, ${rimB}, 0)`);
                    ctx.fillStyle = grad;
                    ctx.beginPath();
                    ctx.arc(0, 0, orbRadius, 0, TWO_PI);
                    ctx.fill();
                }
            }
        }

        // 切換回 source-over 繪製銳利四角星，避免重疊光球時色彩過曝變白
        ctx.globalCompositeOperation = 'source-over';

        const hollowKey = !imgNotExists(this.images?.TouchEffparts_01) ? 'TouchEffparts_01' : null;
        const solidKey = !imgNotExists(this.images?.TouchEffparts_02) ? 'TouchEffparts_02' : null;
        const hollowImg = hollowKey ? getFastSprite(this.getMemoizedTintedImage(hollowKey, 0.95, colorHex), this._createCanvas) : null;
        const solidImg = solidKey ? getFastSprite(this.getMemoizedTintedImage(solidKey, 0.95, colorHex), this._createCanvas) : null;

        const outerDist = nb * touchEffDistFn(p);
        const innerDist = nb * 0.3;
        const size = touchEffScaleFn(p) * nbScale;
        const sizeSmall = touchEffSmallScaleFn(p) * nbScale * 1.5;

        // 計算當前原點在畫布基底變換下的矩陣，直接以 setTransform 畫完 16 顆星（零巢狀 save/restore）
        const ft = this._frameTransform;
        let ba, bb, bc, bd, be, bf;
        if (ft && ft.active) {
            const cosR = Math.cos(rot);
            const sinR = Math.sin(rot);
            ba = ft.a * cosR + ft.c * sinR;
            bb = ft.b * cosR + ft.d * sinR;
            bc = ft.c * cosR - ft.a * sinR;
            bd = ft.d * cosR - ft.b * sinR;
            be = ft.a * safeX + ft.c * safeY + ft.e;
            bf = ft.b * safeX + ft.d * safeY + ft.f;
        } else {
            const m = ctx.getTransform();
            ba = m.a; bb = m.b; bc = m.c; bd = m.d; be = m.e; bf = m.f;
        }

        ctx.globalAlpha = 1;
        const cosNegRot = Math.cos(-rot);
        const sinNegRot = Math.sin(-rot);

        // 2. 外環 8 顆空心／實心交替四角星 + 3. 內環 8 顆小型四角星
        if (size > 0.5 || sizeSmall > 0.5) {
            for (let i = 0; i < 8; i++) {
                const dir = TOUCH_EFF_DIRS[i];
                // 角度 (dir.angle - rot) 的 cos / sin
                const cA = dir.cos * cosNegRot - dir.sin * sinNegRot;
                const sA = dir.sin * cosNegRot + dir.cos * sinNegRot;
                const ma = ba * cA + bc * sA;
                const mb = bb * cA + bd * sA;
                const mc = bc * cA - ba * sA;
                const md = bd * cA - bb * sA;

                if (size > 0.5) {
                    const starImg = ((i & 1) === 1) ? hollowImg : solidImg;
                    if (starImg && !imgNotExists(starImg)) {
                        const sx = dir.cos * outerDist;
                        const sy = dir.sin * outerDist;
                        ctx.setTransform(ma, mb, mc, md, ba * sx + bc * sy + be, bb * sx + bd * sy + bf);
                        drawImgAtcenter(ctx, starImg, size, 0, 0);
                    }
                }
                if (sizeSmall > 0.5) {
                    const smallImg = ((i & 1) === 0) ? hollowImg : solidImg;
                    if (smallImg && !imgNotExists(smallImg)) {
                        const sx = dir.cos * innerDist;
                        const sy = dir.sin * innerDist;
                        ctx.setTransform(ma, mb, mc, md, ba * sx + bc * sy + be, bb * sx + bd * sy + bf);
                        drawImgAtcenter(ctx, smallImg, sizeSmall, 0, 0);
                    }
                }
            }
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
            const mistCanvas = getHanabiMistCanvas(this._createCanvas);
            if (mistCanvas) {
                const mistSize = rayRadius * 2;
                ctx.drawImage(mistCanvas, -rayRadius, -rayRadius, mistSize, mistSize);
            }

            ctx.globalAlpha = rayVisibleAlpha * 0.45;
            const mistHaloCanvas = pHole <= 0.02 ? getHanabiMistHaloCanvas(this._createCanvas) : null;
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

            const wheelCanvas = (p1 <= 0.01) ? getHanabiWheelCanvas(this._createCanvas) : null;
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

                const dotSprites = getHanabiDotSprites(this._createCanvas);
                const layerExtent = 110;
                const layerHalfExtent = layerExtent * 0.5;
                const unitPx = Math.max(2, this._p || 2);
                const desiredSize = Math.min(1024, Math.max(256, Math.ceil(layerExtent * unitPx)));
                let dotLayer = this._hanabiDotLayer;
                let lctx = this._hanabiDotLayerCtx;
                if (!dotLayer) {
                    dotLayer = createHanabiCacheCanvas(desiredSize, this._createCanvas);
                    lctx = dotLayer ? dotLayer.getContext('2d') : null;
                    this._hanabiDotLayer = dotLayer;
                    this._hanabiDotLayerCtx = lctx;
                } else if (dotLayer.width < desiredSize || dotLayer.width > desiredSize + 128) {
                    dotLayer.width = desiredSize;
                    dotLayer.height = desiredSize;
                }
                const layerSize = dotLayer ? dotLayer.width : desiredSize;

                ctx.globalCompositeOperation = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';
                ctx.globalAlpha = dotPhaseAlpha * 0.35;

                if (dotLayer && lctx) {
                    const layerScale = layerSize / layerExtent;
                    const layerCenter = layerSize * 0.5;
                    lctx.setTransform(1, 0, 0, 1, 0, 0);
                    lctx.clearRect(0, 0, layerSize, layerSize);
                    lctx.setTransform(layerScale, 0, 0, layerScale, layerCenter, layerCenter);
                    lctx.globalCompositeOperation = 'source-over';
                    lctx.globalAlpha = 1;

                    // 先以不透明繪製圓點至離屏層，避免同色圓點重疊區域雙重疊加變亮
                    for (let cIdx = 0; cIdx < 5; cIdx++) {
                        const bucket = HANABI_GRID_BUCKETS[cIdx];
                        if (bucket.length === 0) continue;

                        const sprite = dotSprites[cIdx];
                        if (sprite) {
                            for (let k = 0; k < bucket.length; k += 3) {
                                const dx = bucket[k];
                                const dy = bucket[k + 1];
                                const ds = bucket[k + 2];
                                const d2 = ds * 2;
                                lctx.drawImage(sprite, dx - ds, dy - ds, d2, d2);
                            }
                        } else {
                            lctx.fillStyle = RICH_HANABI_COLOR_DATA[cIdx].dotBright;
                            lctx.beginPath();
                            for (let k = 0; k < bucket.length; k += 3) {
                                const dx = bucket[k];
                                const dy = bucket[k + 1];
                                const ds = bucket[k + 2];
                                const d2 = ds * 2;
                                lctx.rect(dx - ds, dy - ds, d2, d2);
                            }
                            lctx.fill();
                        }
                    }

                    // 依與背景扇形完全一致的旋轉角度與三角扇瓣裁切點陣層
                    const rotOffset = tOffset * TWO_PI;
                    const cosRot = Math.cos(rotOffset);
                    const sinRot = Math.sin(rotOffset);
                    lctx.globalCompositeOperation = 'destination-in';
                    lctx.fillStyle = '#000';
                    lctx.beginPath();
                    for (let sIdx = 0; sIdx < 15; sIdx++) {
                        const sec = HANABI_UNIT_SECTORS[sIdx];
                        lctx.moveTo(0, 0);
                        lctx.lineTo((sec.cos0 * cosRot - sec.sin0 * sinRot) * rayRadius, (sec.cos0 * sinRot + sec.sin0 * cosRot) * rayRadius);
                        lctx.lineTo((sec.cos1 * cosRot - sec.sin1 * sinRot) * rayRadius, (sec.cos1 * sinRot + sec.sin1 * cosRot) * rayRadius);
                        lctx.closePath();
                    }
                    lctx.fill();

                    if (innerHole > 0.5) {
                        lctx.globalCompositeOperation = 'destination-out';
                        lctx.beginPath();
                        lctx.arc(0, 0, innerHole, 0, TWO_PI);
                        lctx.fill();
                    }

                    ctx.drawImage(dotLayer, -layerHalfExtent, -layerHalfExtent, layerExtent, layerExtent);
                } else {
                    for (let cIdx = 0; cIdx < 5; cIdx++) {
                        const bucket = HANABI_GRID_BUCKETS[cIdx];
                        if (bucket.length === 0) continue;

                        const sprite = dotSprites[cIdx];
                        if (sprite) {
                            for (let k = 0; k < bucket.length; k += 3) {
                                const dx = bucket[k];
                                const dy = bucket[k + 1];
                                const ds = bucket[k + 2];
                                const d2 = ds * 2;
                                ctx.drawImage(sprite, dx - ds, dy - ds, d2, d2);
                            }
                        } else {
                            ctx.fillStyle = RICH_HANABI_COLOR_DATA[cIdx].dotBright;
                            ctx.beginPath();
                            for (let k = 0; k < bucket.length; k += 3) {
                                const dx = bucket[k];
                                const dy = bucket[k + 1];
                                const ds = bucket[k + 2];
                                const d2 = ds * 2;
                                ctx.rect(dx - ds, dy - ds, d2, d2);
                            }
                            ctx.fill();
                        }
                    }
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
                const coreCanvas = getHanabiCoreCanvas(this._createCanvas);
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
        const baseSpeed = this.settings.speed ?? DEFAULT_RENDER_SETTINGS.speed;
        const md = this.settings.middleDistance ?? DEFAULT_RENDER_SETTINGS.middleDistance;
        const speed = (speedMult === 1) ? this._speedFactor : calcPiecewiseSpeed(baseSpeed * speedMult);
        const progress = noteT * speed;
        const t = 1 - this.timeFunction(progress);
        const displayT = Math.max(md, t);
        const currentScale = t < md
            ? Math.max(0, (t + 0.9) / (0.9 + md))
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

    _runFrameOverlay(phase, w, h, globalTime, isRenderingVideo) {
        if (!this._overlayRegistry || !this._overlayRegistry.hasOverlays('main', phase, isRenderingVideo)) return false;
        const minDim = Math.min(w, h);
        const unitPx = (minDim > 0 && this.scale > 0) ? (minDim / scaleBase * this.scale) : 1;
        const targetRatio = 16 / 9;
        const stageRect = this._overlayMetrics.stageRect;
        if (h > 0 && w / h > targetRatio) {
            stageRect.x = (w - h * targetRatio) * 0.5;
            stageRect.y = 0;
            stageRect.width = h * targetRatio;
            stageRect.height = h;
        } else {
            stageRect.x = 0;
            stageRect.y = 0;
            stageRect.width = w;
            stageRect.height = h;
        }
        const oc = this._overlayContext;
        oc.ctx = this.ctx;
        oc.width = w;
        oc.height = h;
        oc.scale = this.scale;
        oc.unitPx = unitPx;
        oc.stageRect = stageRect;
        oc.globalTime = globalTime;
        oc.isPlaying = this.isPlaying;
        oc.isRenderingVideo = isRenderingVideo;
        oc.phase = phase;
        this._overlayRegistry.run('main', phase, oc);
        return true;
    }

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
            noteQuantity = EMPTY_NOTE_QUANTITY,
            playScoreRes = EMPTY_PLAY_SCORE_RES,
            nowIndex,
            isPlaying,
            playing,
            preserveJudgeEffectsWhenPaused,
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
        this.judgeGradeQuantity = state.judgeGradeQuantity || null;
        this.judgeOffsetStats = state.judgeOffsetStats || null;
        this.isPlaying = (isPlaying !== undefined) ? !!isPlaying : (playing !== undefined ? !!playing : false);
        if (preserveJudgeEffectsWhenPaused !== undefined) {
            this.preserveJudgeEffectsWhenPaused = !!preserveJudgeEffectsWhenPaused;
        }

        // 若非播放中 (如暫停、更新譜面或拖曳時間軸)，除非處於模擬定格／拖動判定模式，否則立即清空判定文字特效
        if (!this.isPlaying && !this.preserveJudgeEffectsWhenPaused) {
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
                this._zoneCounts[zoneKey] += (n._renderDupCount || 1);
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
        const hasOverlayReg = Boolean(this._overlayRegistry);

        // 2. 清除畫面 (座標系已經 transform 過的話，注意清除範圍)
        if (!state.skipClear) {
            ctx.clearRect(-hw, -hh, w, h);
        }
        const ranAfterClear = hasOverlayReg && this._runFrameOverlay('afterClear', w, h, globalTime, isRenderingVideo);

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
        const ranBeforeNotes = hasOverlayReg && this._runFrameOverlay('beforeNotes', w, h, globalTime, isRenderingVideo);

        // 快取本幀基底變換矩陣：未執行外部 overlay 時直接使用已知 _p/_cx/_cy，避免每幀 getTransform() 配置 DOMMatrix
        const ft = this._frameTransform;
        if ((ranAfterClear || ranBeforeNotes || state.skipClear) && typeof ctx.getTransform === 'function') {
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
            if (hasOverlayReg) this._runFrameOverlay('afterSensors', w, h, globalTime, isRenderingVideo);

            // 分數與 Combo 建議改為「動態繪製」而非「快取繪製」，因為變動頻率太高
            this.drawMiddleDisplay();
            if (hasOverlayReg) this._runFrameOverlay('afterMiddleDisplay', w, h, globalTime, isRenderingVideo);

            const slideBucket = buckets.slide;
            const culledSlideStars = slideBucket?._culledStars;

            if (this.settings.showSlideTrack !== false) {
                this._frameSlideTrackBakes = 0;
                this._drawSlideTracksPass(slideBucket, isRenderingVideo);

                if (slideBucket.length > 16 && !isRenderingVideo) {
                    const starSet = this._frameStaticSlideStarSet || (this._frameStaticSlideStarSet = new Set());
                    starSet.clear();
                    this._activeStaticSlideStarSet = starSet;
                } else {
                    this._activeStaticSlideStarSet = null;
                }
                if (culledSlideStars && culledSlideStars.length > 0) {
                    for (let i = 0; i < culledSlideStars.length; i++) this.drawSlideStar(culledSlideStars[i]);
                }
                for (let i = 0; i < slideBucket.length; i++) this.drawSlideStar(slideBucket[i]);
                this._activeStaticSlideStarSet = null;
            }

            // Slide 判定特效獨立通道：先蒐集已完成 Slide 的判定，再置於 Tap/Hold 與導引弧後方繪製（含暫停拖曳時間軸）
            this.prepareSlideJudgeEffects(slideBucket);
            if (culledSlideStars && culledSlideStars.length > 0) {
                this.prepareSlideJudgeEffects(culledSlideStars);
            }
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
                if (touchBucket.length > 16) {
                    this._frameTouchVisSet.clear();
                    this._activeTouchVisSet = this._frameTouchVisSet;
                } else {
                    this._activeTouchVisSet = null;
                }
                for (let i = 0; i < touchBucket.length; i++) this.drawTouch(touchBucket[i]);
                this._activeTouchVisSet = null;
            }
            if (hasOverlayReg) this._runFrameOverlay('afterNoteObjects', w, h, globalTime, isRenderingVideo);

            // 獨立分離的打擊特效層與一般音符判定特效層 (Hit Effects & Non-Slide Judge Pass)
            this.drawHitEffects();
            this.drawJudgeEffects(null, 'nonSlide');
            if (hasOverlayReg) this._runFrameOverlay('afterEffects', w, h, globalTime, isRenderingVideo);

            if (this.settings.showBorder !== false) this.drawStaticBackground();
            if (hasOverlayReg) this._runFrameOverlay('afterBorder', w, h, globalTime, isRenderingVideo);

            this.drawVirtualFingers(virtualFingers);

            if (this.settings.renderSurroundingAuxiliaryText) this.drawAuxiliaryText(dt, globalTime, auxNoteQuantity ?? noteQuantity, playScoreRes, auxPlayCombo ?? playCombo, auxPlayScore ?? playScore);
            if (this.settings.showUI) this.drawUI(dt, globalTime);
            if (hasOverlayReg) this._runFrameOverlay('afterNotes', w, h, globalTime, isRenderingVideo);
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
        const hasHtmlImgCtor = typeof HTMLImageElement !== 'undefined';
        const hasHtmlCanvasCtor = typeof HTMLCanvasElement !== 'undefined';
        const hasBitmapCtor = typeof ImageBitmap !== 'undefined';
        const hasBlobCtor = typeof Blob !== 'undefined';
        const hasFileCtor = typeof File !== 'undefined';
        const hasImageCtor = typeof Image !== 'undefined';
        const hasUrlObjApi = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
        if (backgroundImage) {
            if (hasHtmlImgCtor && backgroundImage instanceof HTMLImageElement) {
                if (backgroundImage.complete && backgroundImage.naturalWidth > 0) {
                    img = backgroundImage;
                }
            } else if ((hasHtmlCanvasCtor && backgroundImage instanceof HTMLCanvasElement) || (hasBitmapCtor && backgroundImage instanceof ImageBitmap)) {
                img = backgroundImage;
            } else if ((hasBlobCtor && backgroundImage instanceof Blob) || (hasFileCtor && backgroundImage instanceof File)) {
                if (hasImageCtor && hasUrlObjApi) {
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
                }
            } else if (typeof backgroundImage === 'string' && hasImageCtor) {
                if (!this._introStrImgCache || this._introStrImgCache.src !== backgroundImage) {
                    const imgEl = new Image();
                    imgEl.src = backgroundImage;
                    this._introStrImgCache = imgEl;
                }
                if (this._introStrImgCache.complete && this._introStrImgCache.naturalWidth > 0) {
                    img = this._introStrImgCache;
                }
            } else if (typeof backgroundImage === 'object' && (backgroundImage.width > 0 || backgroundImage.naturalWidth > 0)) {
                img = backgroundImage;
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

        if (typeof Path2D === 'undefined') {
            ctx.restore();
            return;
        }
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
                if (img && !imgNotExists(img)) {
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

    /**
     * 繪製 ALL PERFECT 動畫（文字 placeholder 版本，供外部／影片共用）。
     * 預設時間軸（秒）：
     * - 0.0 ~ 2.5s：主文字「ALL PERFECT」進場動畫，之後維持靜止
     * - 1.5 ~ 3.0s：「PLUS」動畫於起播 1.5s 後開始、歷時 1.5s，之後維持靜止
     * - 5.5 ~ 6.5s：整體於 5.5s 後進行 1.0s 淡出
     * @param {Object} [options]
     * @param {number} [options.t=0] 動畫經過時間（秒）
     * @param {number} [options.duration=6.5] 動畫總長度（秒）
     * @param {boolean} [options.isPlus=true] 是否顯示 AP+ 標記
     * @param {boolean} [options.plus] isPlus 的別名
     * @param {string} [options.text='ALL PERFECT'] 主文字內容
     * @param {string} [options.plusText='PLUS'] Plus 標記文字
     * @param {boolean} [options.clipToCircle=true] 是否裁切在圓盤範圍內
     */
    drawAllPerfect({
        t = 0, duration = 6.5, isPlus = true, plus,
        text = 'ALL', text1 = 'PERFECT', clipToCircle = true
    } = {}) {
        const ctx = this.ctx;
        const totalDuration = Number.isFinite(duration) && duration > 0 ? duration : 6.5;
        if (!ctx || !Number.isFinite(t) || t < 0 || t >= totalDuration) return;

        const fadeProgress = clamp((t - Math.max(0, totalDuration - 1)) / 1, 0, 1);
        const globalAlpha = 1 - fadeProgress;
        if (globalAlpha <= 0.001) return;

        const quartOut = (a, b, p) => a + (b - a) * (1 - (1 - p) ** 4);
        const smooth = (a, b, p) => a + (b - a) * (p * p * (3 - 2 * p));
        const getAnimValue = (p) => p <= 0 ? 0
            : p <= 0.2 ? quartOut(0, 1, p / 0.2)
                : p <= 1.2 ? smooth(1, 0.75, (p - 0.2) / 1)
                    : p <= 1.35 ? smooth(0.85, -0.5, (p - 1.2) / 0.15)
                        : p <= 1.5 ? quartOut(-0.5, 0, (p - 1.35) / 0.15) : 0;

        ctx.save();
        this.updateCanvasMetrics();
        this.resetBaseTransform();
        Object.assign(ctx, {
            globalAlpha, globalCompositeOperation: 'source-over', letterSpacing: '0px',
            shadowColor: 'transparent', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
            textAlign: 'center', textBaseline: 'middle'
        });

        if (clipToCircle) {
            ctx.beginPath();
            ctx.arc(0, 0, scaleBase / 2, 0, TWO_PI);
            ctx.clip();
        }

        // 0.0 ~ 2.5s：文字後方幾何圓環、雙層錯落旋轉扇形區塊與浮動光點動畫
        const bgEnd = 2.5;
        if (t < bgEnd) {
            const bgProg = clamp(t / bgEnd, 0, 1);
            const popIn = easeOutQuad(clamp(t / 0.2, 0, 1));
            const bgFadeIn = 0.25 + 0.75 * clamp(t / 0.14, 0, 1);
            const fadeOutT = clamp((t - 1.25) / (bgEnd - 1.25), 0, 1);
            const bgFadeOut = 1 - smooth(0, 1, fadeOutT);
            const bgAlpha = globalAlpha * bgFadeIn * bgFadeOut;

            if (bgAlpha > 0.002) {
                const ringScale = (0.58 + 0.42 * popIn) * (0.94 + 0.22 * easeOutQuad(bgProg));

                ctx.save();

                // 1. 中心柔和暖色光暈 + 細旋轉放射光束
                const glowRadius = 46 * (0.85 + 0.2 * easeOutQuad(bgProg));
                const glowGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, glowRadius);
                glowGrad.addColorStop(0, `rgba(255, 175, 65, ${(0.32 * bgAlpha).toFixed(4)})`);
                glowGrad.addColorStop(0.55, `rgba(235, 100, 38, ${(0.16 * bgAlpha).toFixed(4)})`);
                glowGrad.addColorStop(1, 'rgba(235, 100, 38, 0)');
                ctx.fillStyle = glowGrad;
                ctx.beginPath();
                ctx.arc(0, 0, glowRadius, 0, TWO_PI);
                ctx.fill();

                ctx.save();
                ctx.rotate(t * 0.22);
                const rayCount = 8;
                const rayLen = 48 * ringScale;
                for (let i = 0; i < rayCount; i++) {
                    const a = (i * TWO_PI) / rayCount;
                    const halfSpan = i % 2 === 0 ? 0.095 : 0.055;
                    ctx.fillStyle = i % 2 === 0
                        ? `rgba(255, 195, 85, ${(0.08 * bgAlpha).toFixed(4)})`
                        : `rgba(255, 130, 65, ${(0.06 * bgAlpha).toFixed(4)})`;
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    ctx.arc(0, 0, rayLen, a - halfSpan, a + halfSpan);
                    ctx.closePath();
                    ctx.fill();
                }
                ctx.restore();

                // 2. 精密幾何同心圓環網格與放射分隔線
                const ringSpecs = [
                    { r: 14.5, lw: 0.2, dash: null, alpha: 0.34, rot: 0 },
                    { r: 21.0, lw: 0.24, dash: [3.4, 2.2], alpha: 0.38, rot: t * 0.16 },
                    { r: 27.5, lw: 0.18, dash: null, alpha: 0.28, rot: 0 },
                    { r: 33.5, lw: 0.26, dash: [5.5, 2.6, 1.4, 2.6], alpha: 0.36, rot: -t * 0.12 },
                    { r: 39.5, lw: 0.22, dash: [2.2, 2.0], alpha: 0.32, rot: t * 0.1 },
                    { r: 44.8, lw: 0.24, dash: null, alpha: 0.3, rot: 0 }
                ];
                for (const ring of ringSpecs) {
                    const rScaled = ring.r * ringScale;
                    if (rScaled <= 0.5) continue;
                    ctx.save();
                    if (ring.rot) ctx.rotate(ring.rot);
                    ctx.strokeStyle = `rgba(244, 166, 118, ${(ring.alpha * bgAlpha).toFixed(4)})`;
                    ctx.lineWidth = ring.lw;
                    ctx.setLineDash(ring.dash || []);
                    ctx.beginPath();
                    ctx.arc(0, 0, rScaled, 0, TWO_PI);
                    ctx.stroke();
                    ctx.restore();
                }

                // 放射狀分隔線與節點小圓
                ctx.save();
                ctx.rotate(t * 0.1);
                ctx.strokeStyle = `rgba(244, 166, 118, ${(0.28 * bgAlpha).toFixed(4)})`;
                ctx.lineWidth = 0.18;
                const spokeInner = 13 * ringScale;
                const spokeOuter = 45.5 * ringScale;
                const nodeRadius = 33.5 * ringScale;
                ctx.beginPath();
                for (let i = 0; i < 16; i++) {
                    const a = (i * TWO_PI) / 16;
                    const cosA = Math.cos(a), sinA = Math.sin(a);
                    const r0 = i % 2 === 0 ? spokeInner : 21 * ringScale;
                    ctx.moveTo(cosA * r0, sinA * r0);
                    ctx.lineTo(cosA * spokeOuter, sinA * spokeOuter);
                }
                ctx.stroke();

                ctx.fillStyle = `rgba(255, 210, 130, ${(0.45 * bgAlpha).toFixed(4)})`;
                for (let i = 0; i < 8; i++) {
                    const a = (i * TWO_PI) / 8 + 0.18;
                    ctx.beginPath();
                    ctx.arc(Math.cos(a) * nodeRadius, Math.sin(a) * nodeRadius, 0.52, 0, TWO_PI);
                    ctx.fill();
                }
                ctx.restore();

                // 3. 雙層錯落旋轉半透明彩色扇形區塊（紅橙 / 琥珀橙 / 金黃，附銳利亮邊框）
                const wedgeLayers = [
                    // 內中層（順時針緩轉）
                    {
                        speed: 0.26,
                        expandRate: 1.0,
                        wedges: [
                            { a0: -0.95, span: 0.56, rIn: 11.5, rOut: 30.0, fill: [232, 93, 53], stroke: [255, 160, 110], fa: 0.42 },
                            { a0: 0.18, span: 0.46, rIn: 14.0, rOut: 34.0, fill: [244, 154, 46], stroke: [255, 206, 118], fa: 0.38 },
                            { a0: 1.15, span: 0.62, rIn: 12.5, rOut: 32.5, fill: [218, 198, 42], stroke: [248, 236, 112], fa: 0.40 },
                            { a0: 2.35, span: 0.52, rIn: 13.0, rOut: 29.5, fill: [232, 93, 53], stroke: [255, 160, 110], fa: 0.40 },
                            { a0: 3.45, span: 0.48, rIn: 15.0, rOut: 33.5, fill: [244, 154, 46], stroke: [255, 206, 118], fa: 0.36 },
                            { a0: 4.35, span: 0.44, rIn: 13.5, rOut: 28.5, fill: [218, 198, 42], stroke: [248, 236, 112], fa: 0.38 }
                        ]
                    },
                    // 中外層（逆時針交錯旋轉）
                    {
                        speed: -0.22,
                        expandRate: 1.06,
                        wedges: [
                            { a0: -0.55, span: 0.72, rIn: 21.0, rOut: 43.0, fill: [244, 154, 46], stroke: [255, 210, 125], fa: 0.34 },
                            { a0: 0.75, span: 0.64, rIn: 23.0, rOut: 45.0, fill: [230, 102, 54], stroke: [255, 168, 115], fa: 0.38 },
                            { a0: 1.92, span: 0.58, rIn: 20.0, rOut: 41.5, fill: [218, 198, 42], stroke: [248, 236, 112], fa: 0.35 },
                            { a0: 3.02, span: 0.70, rIn: 22.5, rOut: 44.5, fill: [230, 102, 54], stroke: [255, 168, 115], fa: 0.36 },
                            { a0: 4.22, span: 0.56, rIn: 19.5, rOut: 40.5, fill: [244, 154, 46], stroke: [255, 210, 125], fa: 0.34 },
                            { a0: 5.08, span: 0.48, rIn: 24.0, rOut: 43.5, fill: [218, 198, 42], stroke: [248, 236, 112], fa: 0.34 }
                        ]
                    },
                    // 外緣細條亮片（快速順轉增添層次）
                    {
                        speed: 0.36,
                        expandRate: 1.1,
                        wedges: [
                            { a0: -1.35, span: 0.38, rIn: 32.0, rOut: 42.5, fill: [255, 196, 72], stroke: [255, 232, 150], fa: 0.28 },
                            { a0: 0.48, span: 0.34, rIn: 34.0, rOut: 44.0, fill: [238, 112, 58], stroke: [255, 178, 130], fa: 0.30 },
                            { a0: 2.15, span: 0.40, rIn: 31.5, rOut: 41.5, fill: [228, 208, 56], stroke: [255, 244, 145], fa: 0.28 },
                            { a0: 3.85, span: 0.36, rIn: 33.0, rOut: 43.5, fill: [255, 196, 72], stroke: [255, 232, 150], fa: 0.26 }
                        ]
                    }
                ];

                ctx.lineWidth = 0.24;
                for (const layer of wedgeLayers) {
                    const rot = layer.speed * t;
                    const layerScale = ringScale * (1 + (layer.expandRate - 1) * bgProg);
                    for (const w of layer.wedges) {
                        const rIn = w.rIn * layerScale;
                        const rOut = w.rOut * layerScale;
                        const a0 = w.a0 + rot;
                        const a1 = a0 + w.span;

                        ctx.beginPath();
                        ctx.arc(0, 0, rOut, a0, a1);
                        ctx.arc(0, 0, rIn, a1, a0, true);
                        ctx.closePath();

                        const [fr, fg, fb] = w.fill;
                        ctx.fillStyle = `rgba(${fr}, ${fg}, ${fb}, ${(w.fa * bgAlpha).toFixed(4)})`;
                        ctx.fill();

                        const [sr, sg, sb] = w.stroke;
                        ctx.strokeStyle = `rgba(${sr}, ${sg}, ${sb}, ${(Math.min(0.85, w.fa * 1.9) * bgAlpha).toFixed(4)})`;
                        ctx.stroke();
                    }
                }

                // 4. 漂浮金橙光斑圓點與小圓環
                const bokehDots = [
                    { a: 0.32, r: 22, dr: 6.5, size: 2.3, color: [255, 214, 90], alpha: 0.44, ring: false },
                    { a: 0.88, r: 34, dr: 8.0, size: 1.5, color: [255, 172, 72], alpha: 0.40, ring: true },
                    { a: 1.45, r: 26, dr: 7.0, size: 3.1, color: [255, 224, 118], alpha: 0.34, ring: false },
                    { a: 1.98, r: 37, dr: 5.5, size: 1.2, color: [255, 190, 92], alpha: 0.48, ring: false },
                    { a: 2.52, r: 20, dr: 8.5, size: 2.6, color: [248, 148, 66], alpha: 0.36, ring: false },
                    { a: 3.12, r: 32, dr: 6.0, size: 1.8, color: [255, 232, 138], alpha: 0.42, ring: true },
                    { a: 3.68, r: 25, dr: 7.5, size: 3.4, color: [255, 202, 84], alpha: 0.32, ring: false },
                    { a: 4.24, r: 38, dr: 5.0, size: 1.4, color: [255, 162, 78], alpha: 0.45, ring: false },
                    { a: 4.86, r: 28, dr: 6.8, size: 2.1, color: [255, 228, 128], alpha: 0.38, ring: false },
                    { a: 5.42, r: 19, dr: 9.0, size: 2.8, color: [245, 168, 64], alpha: 0.36, ring: false },
                    { a: 5.95, r: 35, dr: 6.2, size: 1.6, color: [255, 212, 108], alpha: 0.44, ring: true },
                    { a: 0.58, r: 15, dr: 7.8, size: 1.3, color: [255, 240, 175], alpha: 0.46, ring: false }
                ];
                for (let i = 0; i < bokehDots.length; i++) {
                    const d = bokehDots[i];
                    const a = d.a + (i % 2 === 0 ? 0.14 : -0.11) * t;
                    const r = (d.r + d.dr * easeOutQuad(bgProg)) * (0.65 + 0.35 * popIn);
                    const x = Math.cos(a) * r;
                    const y = Math.sin(a) * r;
                    const [cr, cg, cb] = d.color;
                    ctx.beginPath();
                    ctx.arc(x, y, d.size * (0.7 + 0.3 * popIn), 0, TWO_PI);
                    if (d.ring) {
                        ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${(d.alpha * bgAlpha).toFixed(4)})`;
                        ctx.lineWidth = 0.24;
                        ctx.stroke();
                    } else {
                        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${(d.alpha * bgAlpha).toFixed(4)})`;
                        ctx.fill();
                    }
                }

                ctx.restore();
            }
        }

        const drawStyledText = (label, fontSize, y) => {
            ctx.lineJoin = 'round';
            ctx.font = `${fontSize}px "ending", sans-serif`;

            [
                [0.16, '#E63', y + fontSize * 0.07],
                [0.16, '#DA8', y],
                [0.08, '#E63', y]
            ].forEach(([w, strokeStyle, sy]) => {
                ctx.lineWidth = fontSize * w;
                ctx.strokeStyle = strokeStyle;
                ctx.strokeText(label, 0, sy);
            });

            let x = -ctx.measureText(label).width / 2;
            const y0 = y - fontSize * 0.55, y1 = y + fontSize * 0.55, h = y1 - y0;

            ctx.save();
            ctx.textAlign = 'left';
            for (const char of label) {
                const cw = ctx.measureText(char).width;
                const cx = x + cw / 2;
                const grad = ctx.createLinearGradient(cx - h / 2, y0, cx + h / 2, y1);
                [[0, '#FFF'], [0.25, '#FFF'], [0.251, '#FA5'], [0.45, '#FA5'],
                [0.451, '#FD0'], [0.65, '#FD0'], [0.651, '#FFF'], [1, '#FFF']]
                    .forEach(([s, c]) => grad.addColorStop(s, c));

                ctx.fillStyle = grad;
                ctx.fillText(char, x, y);
                x += cw;
            }
            ctx.restore();
        };

        const tpr = clamp(t, 0, 2.5);
        const scale = 1.25 + getAnimValue(tpr) * 0.7;
        const textY = tpr <= 0 ? 1 : tpr <= 1.2 ? smooth(1, 0, (tpr - 0.2) / 1) : 0;

        ctx.save();
        ctx.globalAlpha = globalAlpha * clamp(tpr / 0.5, 0, 1);
        ctx.scale(scale, scale);
        ctx.letterSpacing = `${(tpr <= 0.3 ? quartOut(-6, 1, tpr / 0.3) : 1).toFixed(2)}px`;
        drawStyledText(text, 8.2, -4.1);
        drawStyledText(text1, 8.2, 4.1 + textY);
        ctx.restore();

        const plusProgress = clamp((t - 1.5) / 1.5, 0, 1);
        if ((plus ?? isPlus) && plusProgress > 0) {
            const pe = easeOutQuad(plusProgress);
            const ps = 1.45 - 0.45 * pe;
            ctx.save();
            ctx.globalAlpha = globalAlpha * clamp(plusProgress / 0.25, 0, 1);
            ctx.translate(30, 6.8 + (1 - pe) * 2.5);
            ctx.scale(ps, ps);
            ctx.letterSpacing = `${(0.35 + (1 - pe) * 0.6).toFixed(2)}px`;
            drawStyledText('+', 5.4, 0);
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

        const now = (typeof performance !== 'undefined' && typeof performance.now === 'function')
            ? performance.now()
            : Date.now();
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
            this._uiCacheCanvas = this.createOffscreenCanvas(200, 110);
            if (!this._uiCacheCanvas) return;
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
                uctx.fillStyle = "rgba(0, 0, 0, 0.45)";
                uctx.fillRect(0, 0, 200, 110);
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
        const canUsePanelCache = !this._isRenderingVideo && wPx > 0 && hPx > 0 && this.canCreateOffscreenCanvas();

        if (canUsePanelCache) {
            const p = Math.min(wPx, hPx) / scaleBase * this.scale;
            const ap = this._auxPanelParams;
            const panelDirty = (!this._auxPanelStripA && !this._auxPanelStripB) || !ap ||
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
                // 僅快取實際含文字的兩條邊緣區域（橫向：左／右條帶；直向：上／下條帶），避免每幀全螢幕透明 Overdraw
                let ax = 0, ay = 0, aw = 0, ah = 0;
                let bx = 0, by = 0, bw = 0, bh = 0;
                if (vertical) {
                    const bottom = Math.min(radius + 3, h / 2 - 23);
                    const topEnd = Math.max(0, Math.min(hPx, Math.ceil(hPx * 0.5 + (top + 18) * p)));
                    const botStart = Math.max(topEnd, Math.min(hPx, Math.floor(hPx * 0.5 + (bottom - 2) * p)));
                    ax = 0; ay = 0; aw = wPx; ah = topEnd;
                    bx = 0; by = botStart; bw = wPx; bh = hPx - botStart;
                } else {
                    const leftEnd = Math.max(0, Math.min(wPx, Math.ceil(wPx * 0.5 - (scaleBase * 0.5) * p)));
                    const rightStart = Math.max(leftEnd, Math.min(wPx, Math.floor(wPx * 0.5 + (scaleBase * 0.5) * p)));
                    ax = 0; ay = 0; aw = leftEnd; ah = hPx;
                    bx = rightStart; by = 0; bw = wPx - rightStart; bh = hPx;
                }

                const renderStrip = (slotName, sx, sy, sw, sh) => {
                    const canvasKey = `_auxPanelStrip${slotName}`;
                    const ctxKey = `_auxPanelStrip${slotName}Ctx`;
                    if (sw <= 0 || sh <= 0) {
                        this[canvasKey] = null;
                        this[ctxKey] = null;
                        return null;
                    }
                    if (!this[canvasKey]) {
                        this[canvasKey] = this.createLayerCanvas(sw, sh);
                        this[ctxKey] = this[canvasKey] ? this[canvasKey].getContext('2d') : null;
                    }
                    const sc = this[canvasKey];
                    const sctx = this[ctxKey];
                    if (!sc || !sctx) {
                        this[canvasKey] = null;
                        this[ctxKey] = null;
                        return null;
                    }
                    if (sc.width !== sw || sc.height !== sh) {
                        sc.width = sw;
                        sc.height = sh;
                    }
                    sctx.setTransform(1, 0, 0, 1, 0, 0);
                    sctx.clearRect(0, 0, sw, sh);
                    sctx.save();
                    sctx.setTransform(p, 0, 0, p, wPx * 0.5 - sx, hPx * 0.5 - sy);
                    drawStaticPanelTo(sctx);
                    sctx.restore();
                    return { x: sx, y: sy, w: sw, h: sh };
                };

                const rectA = renderStrip('A', ax, ay, aw, ah);
                const rectB = renderStrip('B', bx, by, bw, bh);

                this._auxPanelParams = {
                    w: wPx, h: hPx, scale: this.scale,
                    vertical, layW: w, layH: h,
                    playCombo, allRes,
                    tap: noteQuantity.tap, hold: noteQuantity.hold,
                    slide: noteQuantity.slide, touch: noteQuantity.touch, brk: noteQuantity.break,
                    scoreInt,
                    rTap: playScoreRes.tap, rHold: playScoreRes.hold,
                    rSlide: playScoreRes.slide, rTouch: playScoreRes.touch, rBrk: playScoreRes.break,
                    rectA, rectB,
                };
            }

            const curAp = this._auxPanelParams;
            const hasA = !!(this._auxPanelStripA && curAp?.rectA);
            const hasB = !!(this._auxPanelStripB && curAp?.rectB);
            if (hasA || hasB) {
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                if (hasA) ctx.drawImage(this._auxPanelStripA, curAp.rectA.x, curAp.rectA.y);
                if (hasB) ctx.drawImage(this._auxPanelStripB, curAp.rectB.x, curAp.rectB.y);
            } else {
                drawStaticPanelTo(ctx);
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

        const cache = this._staticBackgroundCache || this.createLayerCanvas(wPx, hPx);
        if (!cache) {
            this._staticBackgroundCache = null;
            this._staticBackgroundCacheParams = null;
            return;
        }
        if (cache.width !== wPx || cache.height !== hPx) {
            cache.width = wPx;
            cache.height = hPx;
        }
        const cctx = cache.getContext('2d');
        if (!cctx) {
            this._staticBackgroundCache = null;
            this._staticBackgroundCacheParams = null;
            return;
        }
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.clearRect(0, 0, wPx, hPx);
        cctx.imageSmoothingEnabled = true;
        cctx.imageSmoothingQuality = this.getSmoothingQuality();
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
        const { ctx } = this;
        if (!this._staticBackgroundCache) {
            const wPx = this.canvas ? this.canvas.width : 0;
            const hPx = this.canvas ? this.canvas.height : 0;
            if (!wPx || !hPx) return;
            const p = Math.min(wPx, hPx) / scaleBase * this.scale;
            ctx.save();
            ctx.setTransform(p, 0, 0, p, wPx / 2, hPx / 2);
            ctx.beginPath();
            ctx.rect(-wPx, -hPx, wPx * 2, hPx * 2);
            ctx.arc(0, 0, scaleBase / 2, 0, Math.PI * 2);
            ctx.fill('evenodd');
            ctx.restore();
            return;
        }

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
        if (this._outlineElementId && typeof document !== 'undefined') {
            const domOutline = document.getElementById(this._outlineElementId);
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
        ctx.drawImage(getFastSprite(img, this._createCanvas), -size * 0.5, -size * 0.5, size, size);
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
                this._middleDisplayCanvas = this.createLayerCanvas(pxW, pxH);
                this._middleDisplayCtx = this._middleDisplayCanvas ? this._middleDisplayCanvas.getContext('2d') : null;
            }

            if (!this._middleDisplayCanvas || !this._middleDisplayCtx) {
                this._middleDisplayCanvas = null;
                this.renderMiddleDisplayToContext(this.ctx);
                return;
            }

            if (this._middleDisplayCanvas.width !== pxW || this._middleDisplayCanvas.height !== pxH) {
                this._middleDisplayCanvas.width = pxW;
                this._middleDisplayCanvas.height = pxH;
            }

            const mctx = this._middleDisplayCtx;
            mctx.imageSmoothingEnabled = true;
            mctx.imageSmoothingQuality = this.getSmoothingQuality();
            mctx.clearRect(0, 0, pxW, pxH);
            mctx.save();
            mctx.setTransform(p, 0, 0, p, pxW / 2, pxH / 2);
            this.renderMiddleDisplayToContext(mctx);
            mctx.restore();

            this._middleBoxWUnits = boxWUnits;
            this._middleBoxHUnits = boxHUnits;
        }

        if (!this._middleDisplayCanvas || this._middleDisplayCanvas.width === 0 || this._middleDisplayCanvas.height === 0) {
            this.renderMiddleDisplayToContext(this.ctx);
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

        const canvas = this.createOffscreenCanvas(pxW, pxH);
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
        const useSprites = !this._isRenderingVideo && this._p > 0 && this.canCreateOffscreenCanvas();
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
            const paths = getTouchPaths();
            const shapes = this._sensorShapeCache || this.createLayerCanvas(dimPx, dimPx);
            if (!shapes) {
                this._sensorShapeCache = null;
                this._sensorTextCache = null;
                return;
            }
            if (shapes.width !== dimPx || shapes.height !== dimPx) {
                shapes.width = dimPx;
                shapes.height = dimPx;
            }
            const sctx = shapes.getContext('2d');
            if (!sctx) {
                this._sensorShapeCache = null;
                this._sensorTextCache = null;
                return;
            }
            sctx.setTransform(1, 0, 0, 1, 0, 0);
            sctx.clearRect(0, 0, dimPx, dimPx);
            sctx.imageSmoothingEnabled = true;
            sctx.imageSmoothingQuality = this.getSmoothingQuality();
            sctx.setTransform(p, 0, 0, p, dimPx / 2, dimPx / 2);
            sctx.save();
            sctx.beginPath();
            sctx.arc(0, 0, innerCirleBase, 0, Math.PI * 2);
            sctx.closePath();
            sctx.clip();
            sctx.fillStyle = '#80808025';
            sctx.strokeStyle = '#ffffff80';
            paths.forEach(shape => {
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
            const texts = this._sensorTextCache || this.createLayerCanvas(dimPx, dimPx);
            if (!texts) {
                this._sensorShapeCache = shapes;
                this._sensorTextCache = null;
                this._sensorCacheParams = { dim: dimPx, scale };
                return;
            }
            if (texts.width !== dimPx || texts.height !== dimPx) {
                texts.width = dimPx;
                texts.height = dimPx;
            }
            const tctx = texts.getContext('2d');
            if (!tctx) {
                this._sensorShapeCache = shapes;
                this._sensorTextCache = null;
                this._sensorCacheParams = { dim: dimPx, scale };
                return;
            }
            tctx.setTransform(1, 0, 0, 1, 0, 0);
            tctx.clearRect(0, 0, dimPx, dimPx);
            tctx.imageSmoothingEnabled = true;
            tctx.imageSmoothingQuality = this.getSmoothingQuality();
            if ('textRendering' in tctx) {
                try { tctx.textRendering = 'geometricPrecision'; } catch (_) { }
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
        const md = this.settings.middleDistance ?? DEFAULT_RENDER_SETTINGS.middleDistance;
        const baseSize = this.settings.noteBaseSize ?? DEFAULT_RENDER_SETTINGS.noteBaseSize;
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
        const noteCount = notes.length;
        const enableDedup = noteCount > 16;
        const tapVisSet = enableDedup ? this._frameTapVisSet : null;
        if (tapVisSet) tapVisSet.clear();
        // 高密度極端譜面（如 830 BPM {240}/{69420}）在即時預覽下自適應放寬次像素重合量化粒度，避免百顆完全重疊的音符重複繪製；離線匯出影片維持最高精度
        const tapQuant = (!this._isRenderingVideo && noteCount > 600)
            ? 90
            : ((!this._isRenderingVideo && noteCount > 180)
                ? 140
                : ((!this._isRenderingVideo && noteCount > 64) ? 200 : 400));
        const isBaseTapHandler = this.handleTapOrStarCompletedOrTriggered === SimaiRenderer.prototype.handleTapOrStarCompletedOrTriggered;
        let completedTapMask = 0;

        for (let i = 0; i < notes.length; i++) {
            const s = notes[i];
            const isHold = s.type === "hold";
            const noteT = s.time - globalTime;
            const posIdx = s.pos - 1;
            const posInfo = noteRefPos[posIdx];

            if (isHold) {
                if (this.handleHoldCompletedOrTriggered(s, noteT, posInfo, drawHitEffect)) {
                    continue;
                }

                const hs = s.hispeed ?? 1;
                const speed = (hs === 1) ? this._speedFactor : calcPiecewiseSpeed((this.settings.speed ?? DEFAULT_RENDER_SETTINGS.speed) * hs);
                const t = 1 - this.timeFunction(noteT * speed);

                const t1 = 1 - this.timeFunction((noteT + s.holdDuration) * speed);
                const displayT = Math.min(1, Math.max(md, t));
                const currentScale = t < md ? Math.max(0, (t + 0.9) / (0.9 + md)) : 1;
                const size = baseSize * currentScale;
                const sizeOffset = (t < md) ? 0 :
                    Math.max(0, Math.min(1 - md, (t - t1), (1 - t1), (t - md)) / (1 - md) * ((27.15 * (1 - md)) / baseSize)); // 20.35
                const holdState = this.resolveHoldVisualState(s, noteT);
                if (!holdState.img) continue;

                const colorInfo = s.color ? parseNoteColor(s.color) : null;
                if (colorInfo && colorInfo.alpha <= 0) {
                    if (drawHitEffect && holdState.isOn) {
                        this.queueHoldEffect(s.pos, noteT, holdState.holdJudge, posInfo.x * displayT, posInfo.y * displayT);
                    }
                    continue;
                }

                // 高密度重疊去重：不透明且像素座標、縮放與外觀一致的 Hold 只保留最前層繪製
                // 注意：t < md 區間 displayT 皆固定在 md，必須將 currentScale 納入 key，避免後方尚未長大的音符誤把前方正在放大出現的音符消去
                if (tapVisSet && (!colorInfo || colorInfo.alpha >= 1)) {
                    const styleBits = (s.isMine ? 1 : 0) | (s.isBreak ? 2 : 0) | (s.isDouble ? 4 : 0) | (s.isEx ? 8 : 0) | (holdState.isOn ? 16 : 0);
                    const scaleKey = currentScale < 1 ? Math.round(currentScale * 60) : 60;
                    const dedupKey = `h|${s.pos}|${Math.round(displayT * tapQuant)}|${scaleKey}|${Math.round(t1 * tapQuant)}|${styleBits}|${colorInfo ? colorInfo.hex : ''}`;
                    if (tapVisSet.has(dedupKey)) {
                        if (drawHitEffect && holdState.isOn) {
                            this.queueHoldEffect(s.pos, noteT, holdState.holdJudge, posInfo.x * displayT, posInfo.y * displayT);
                        }
                        pushEachLineForGroup(s, displayT, currentScale);
                        continue;
                    }
                    tapVisSet.add(dedupKey);
                }

                const idx = this._tapHoldRenderItemCount++;
                let item = items[idx];
                if (!item) {
                    item = {};
                    items[idx] = item;
                }
                item.s = s;
                item.isHold = true;
                item.noteT = noteT;
                item.posIdx = posIdx;
                item.posInfo = posInfo;
                item.displayT = displayT;
                item.currentScale = currentScale;
                item.t1 = t1;
                item.size = size;
                item.sizeOffset = sizeOffset;
                item.img = holdState.img;
                item.isOn = holdState.isOn;
                item.holdJudge = holdState.holdJudge;
                item.colorInfo = colorInfo;
                item.arcimg = this.getArcImage(s.isMine, s.isBreak, s.isDouble, false);
                item.endimg = this.getHoldEndImage(s.isMine, s.isBreak, s.isDouble);
                pushEachLineForGroup(s, displayT, currentScale);
            } else {
                // 非遊玩模式下，同軌道已處理過更新的已完成 Tap/Star 時，後續更舊的已完成項直接跳過，避免千次重複呼叫 queueHit/spawnJudge
                if (isBaseTapHandler && noteT <= 0) {
                    const bit = 1 << posIdx;
                    if (completedTapMask & bit) {
                        continue;
                    }
                    completedTapMask |= bit;
                    this.handleTapOrStarCompletedOrTriggered(s, noteT, posInfo, drawHitEffect);
                    continue;
                }
                if (this.handleTapOrStarCompletedOrTriggered(s, noteT, posInfo, drawHitEffect)) {
                    continue;
                }

                const colorInfo = s.color ? parseNoteColor(s.color) : null;
                if (colorInfo && colorInfo.alpha <= 0) {
                    continue;
                }

                const tr = this.getNoteTransform(noteT, s.hispeed, s.size);
                const isStar = !!s.isStar;

                // 高密度重疊去重：不透明且次像素重合與縮放一致的 Tap / Star 跳過被完全遮蔽的重複繪製
                // 注意：t < md 區間 displayT 皆固定在 md，必須將 currentScale 納入 key，避免後方極小音符誤把前方正在放大浮現的音符消去而造成「突然出現」
                if (tapVisSet && (!colorInfo || colorInfo.alpha >= 1)) {
                    const styleBits = (isStar ? 1 : 0) | (s.isMultiple ? 2 : 0) | (s.isMine ? 4 : 0) | (s.isBreak ? 8 : 0) | (s.isDouble ? 16 : 0) | (s.isEx ? 32 : 0);
                    const starDurKey = (isStar && s.slideDuration > 0) ? Math.round(s.slideDuration * 100) : 0;
                    const szKey = (tr.scaleX === 1 && tr.scaleY === 1) ? '' : `${Math.round(tr.scaleX * 100)}x${Math.round(tr.scaleY * 100)}`;
                    const scaleKey = tr.currentScale < 1 ? Math.round(tr.currentScale * 60) : 60;
                    const dedupKey = `t|${s.pos}|${Math.round(tr.displayT * tapQuant)}|${scaleKey}|${styleBits}|${starDurKey}|${szKey}|${colorInfo ? colorInfo.hex : ''}`;
                    if (tapVisSet.has(dedupKey)) {
                        pushEachLineForGroup(s, tr.displayT, tr.currentScale);
                        continue;
                    }
                    tapVisSet.add(dedupKey);
                }

                const idx = this._tapHoldRenderItemCount++;
                let item = items[idx];
                if (!item) {
                    item = {};
                    items[idx] = item;
                }
                item.s = s;
                item.isHold = false;
                item.noteT = noteT;
                item.posIdx = posIdx;
                item.posInfo = posInfo;
                item.displayT = tr.displayT;
                item.currentScale = tr.currentScale;
                item.size = baseSize * tr.currentScale;
                item.scaleX = tr.scaleX;
                item.scaleY = tr.scaleY;
                item.isStar = isStar;
                item.colorInfo = colorInfo;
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
        let transformDirty = false;
        const burstLowSmooth = !this._isRenderingVideo && count > 64;
        const prevQuality = burstLowSmooth ? ctx.imageSmoothingQuality : null;
        if (burstLowSmooth && prevQuality !== 'low') {
            ctx.imageSmoothingQuality = 'low';
        }

        // Pass 1: 先繪製所有 Arc（採用自動裁切 + Mipmap 緊湊貼圖 + 單次 setTransform）
        if (showNoteArc) {
            const arcVisSet = count > 16 ? this._frameArcVisSet : null;
            if (arcVisSet) arcVisSet.clear();
            const arcQuant = (!this._isRenderingVideo && count > 240)
                ? 60
                : ((!this._isRenderingVideo && count > 160)
                    ? 100
                    : ((!this._isRenderingVideo && count > 64) ? 140 : 400));
            for (let i = 0; i < count; i++) {
                const item = items[i];
                const arcimg = item.arcimg;
                if (!arcimg) continue;

                const colorInfo = item.colorInfo;
                const targetAlpha = colorInfo ? (item.currentScale * colorInfo.alpha) : item.currentScale;
                if (targetAlpha <= 0) continue;

                if (arcVisSet && (!colorInfo || colorInfo.alpha >= 1)) {
                    const s = item.s;
                    const arcBits = (s.isMine ? 1 : 0) | (s.isBreak ? 2 : 0) | (s.isDouble ? 4 : 0) | (item.isStar ? 8 : 0);
                    const scaleKey = item.currentScale < 1 ? Math.round(item.currentScale * 40) : 40;
                    const arcKey = `${item.posIdx}|${Math.round(item.displayT * arcQuant)}|${scaleKey}|${arcBits}|${colorInfo ? colorInfo.hex : ''}`;
                    if (arcVisSet.has(arcKey)) continue;
                    arcVisSet.add(arcKey);
                }

                if (targetAlpha !== lastAlpha) {
                    ctx.globalAlpha = targetAlpha;
                    lastAlpha = targetAlpha;
                }
                const cos = NOTE_REF_COS[item.posIdx];
                const sin = NOTE_REF_SIN[item.posIdx];
                ctx.setTransform(a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin, e, f);
                transformDirty = true;
                this.drawTrimmedImgAtcenter(arcimg, item.displayT * innerCirleBase * 2.25, 0, 0, colorInfo);
            }
        }

        // Pass 2: 再繪製所有 EachLine，確保全部 EachLine 位於所有 Arc 之上、Tap/Hold 之下
        if (showTapHold && eachCount > 0) {
            const eachItems = this._eachLineItems;
            const eachVisSet = eachCount > 12 ? (this._frameEachVisSet || (this._frameEachVisSet = new Set())) : null;
            if (eachVisSet) eachVisSet.clear();
            const eachQuant = (!this._isRenderingVideo && eachCount > 24) ? 120 : 300;
            const useVectorEach = isDefaultEachLineImage(eachItems[0]?.img);

            if (useVectorEach) {
                // 預設 EachLine1~4.png 為純黃色細圓弧（980×980 內含 99% 透明區域），改以向量批次 stroke 消除數千萬像素過度繪製
                if (transformDirty) {
                    ctx.setTransform(a, b, c, d, e, f);
                    transformDirty = false;
                }
                const tiers = this._eachVectorTiers || (this._eachVectorTiers = [[], [], []]);
                tiers[0].length = 0;
                tiers[1].length = 0;
                tiers[2].length = 0;
                const fading = this._eachVectorFading || (this._eachVectorFading = []);
                fading.length = 0;

                const fadingMap = this._eachFadingBestMap || (this._eachFadingBestMap = new Map());
                fadingMap.clear();

                for (let i = 0; i < eachCount; i++) {
                    const eItem = eachItems[i];
                    if (eItem.currentScale <= 0) continue;
                    if (eItem.currentScale < 0.999) {
                        // 全部浮現中的 EachLine 皆位於內圈 md 同半徑，同 (steps, startPos) 僅保留最大透明度項，避免 20+ 層重疊 stroke
                        const fKey = (eItem.steps << 4) | (eItem.steps === 4 ? 0 : eItem.startPos);
                        const prev = fadingMap.get(fKey);
                        if (!prev || eItem.currentScale > prev.currentScale) {
                            fadingMap.set(fKey, eItem);
                        }
                        continue;
                    }
                    if (eachVisSet) {
                        const key = `${eItem.steps}|${eItem.steps === 4 ? 0 : eItem.startPos}|${Math.round(eItem.displayT * eachQuant)}`;
                        if (eachVisSet.has(key)) continue;
                        eachVisSet.add(key);
                    }
                    const r = eItem.displayT * innerCirleBase;
                    if (r < 20) tiers[0].push(eItem);
                    else if (r < 34) tiers[1].push(eItem);
                    else tiers[2].push(eItem);
                }
                if (fadingMap.size > 0) {
                    fadingMap.forEach((v) => fading.push(v));
                }

                const prevStroke = ctx.strokeStyle;
                const prevLineWidth = ctx.lineWidth;
                const prevLineCap = ctx.lineCap;
                ctx.strokeStyle = DEFAULT_EACH_LINE_COLOR;
                ctx.lineCap = 'butt';

                const addEachArcToPath = (eItem) => {
                    const r = eItem.displayT * innerCirleBase;
                    if (eItem.steps === 4) {
                        ctx.moveTo(r, 0);
                        ctx.arc(0, 0, r, 0, TWO_PI);
                    } else {
                        const startAngle = EACH_LINE_START_ANGLES[(eItem.startPos - 1) & 7];
                        const endAngle = startAngle + eItem.steps * (Math.PI / 4);
                        ctx.moveTo(Math.cos(startAngle) * r, Math.sin(startAngle) * r);
                        ctx.arc(0, 0, r, startAngle, endAngle);
                    }
                };

                // 先繪製半透明浮現中的 EachLine（位於內圈起點）
                for (let i = 0; i < fading.length; i++) {
                    const eItem = fading[i];
                    if (eItem.currentScale !== lastAlpha) {
                        ctx.globalAlpha = eItem.currentScale;
                        lastAlpha = eItem.currentScale;
                    }
                    const r = eItem.displayT * innerCirleBase;
                    ctx.lineWidth = r * DEFAULT_EACH_LINE_WIDTH_RATIO;
                    ctx.beginPath();
                    addEachArcToPath(eItem);
                    ctx.stroke();
                }

                // 再以 3 個線寬分層批次繪製全部不透明 EachLine（50+ 環合併為最多 3 次 stroke）
                const tierLineWidths = [
                    15 * DEFAULT_EACH_LINE_WIDTH_RATIO,
                    27 * DEFAULT_EACH_LINE_WIDTH_RATIO,
                    40 * DEFAULT_EACH_LINE_WIDTH_RATIO,
                ];
                for (let tIdx = 0; tIdx < 3; tIdx++) {
                    const list = tiers[tIdx];
                    if (list.length === 0) continue;
                    if (lastAlpha !== 1) {
                        ctx.globalAlpha = 1;
                        lastAlpha = 1;
                    }
                    ctx.lineWidth = tierLineWidths[tIdx];
                    ctx.beginPath();
                    for (let i = 0; i < list.length; i++) {
                        addEachArcToPath(list[i]);
                    }
                    ctx.stroke();
                    list.length = 0;
                }
                fading.length = 0;

                ctx.strokeStyle = prevStroke;
                ctx.lineWidth = prevLineWidth;
                ctx.lineCap = prevLineCap;
            } else {
                for (let i = 0; i < eachCount; i++) {
                    const eItem = eachItems[i];
                    if (eachVisSet) {
                        const key = `${eItem.steps}|${eItem.steps === 4 ? 0 : eItem.startPos}|${Math.round(eItem.displayT * eachQuant)}|${Math.round(eItem.currentScale * 20)}`;
                        if (eachVisSet.has(key)) continue;
                        eachVisSet.add(key);
                    }
                    const currentScale = eItem.currentScale;
                    if (currentScale !== lastAlpha) {
                        ctx.globalAlpha = currentScale;
                        lastAlpha = currentScale;
                    }
                    if (eItem.steps === 4) {
                        ctx.setTransform(a, b, c, d, e, f);
                    } else {
                        const idx = (eItem.startPos - 1) & 7;
                        const cos = EACH_LINE_COS[idx];
                        const sin = EACH_LINE_SIN[idx];
                        ctx.setTransform(a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin, e, f);
                    }
                    transformDirty = true;
                    // EachLine1~4.png 為 980x980 紋理且圓環半徑約 479.5px，以 980/479.5 倍縮放對齊 innerCirleBase
                    this.drawTrimmedImgAtcenter(eItem.img, eItem.displayT * innerCirleBase * (980 / 479.5));
                }
            }
        }

        if (transformDirty) {
            ctx.setTransform(a, b, c, d, e, f);
        }
        if (lastAlpha !== 1) {
            ctx.globalAlpha = 1;
        }
        if (burstLowSmooth && prevQuality && prevQuality !== 'low') {
            ctx.imageSmoothingQuality = prevQuality;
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
        const frameBreakTint = this._currentFrameBreakTint !== undefined
            ? this._currentFrameBreakTint
            : Math.pow(Math.sin(globalTime * -6), 2) * 0.7;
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

        let lastAlpha = 1;
        const holdOffImg = this.images?.hold_off;
        const pxScale = this._p > 0 ? this._p : 6;
        const burstLowSmooth = !this._isRenderingVideo && count > 64;
        const prevQuality = burstLowSmooth ? ctx.imageSmoothingQuality : null;
        if (burstLowSmooth && prevQuality !== 'low') {
            ctx.imageSmoothingQuality = 'low';
        }
        // 本幀 Break Tap / Star 精靈快取（同幀內所有同類型 Break 音符共用相同 tint 與 brightness，避免 600 次重複查表）
        const frameBreakMap = count > 8 ? (this._frameBreakSpriteMap || (this._frameBreakSpriteMap = new Map())) : null;
        if (frameBreakMap) frameBreakMap.clear();
        const createCanvas = this._createCanvas;

        for (let i = 0; i < count; i++) {
            const item = items[i];
            const s = item.s;
            const noteT = item.noteT;
            const posInfo = item.posInfo;
            const displayT = item.displayT;
            const size = item.size;
            const colorInfo = item.colorInfo;
            const noteAlpha = colorInfo ? colorInfo.alpha : 1;

            if (noteAlpha !== lastAlpha) {
                ctx.globalAlpha = noteAlpha;
                lastAlpha = noteAlpha;
            }

            if (item.isHold) {
                const { t1, sizeOffset, img, isOn, holdJudge, endimg } = item;
                const isHoldOff = img === holdOffImg;
                const breakAddon = (s.isBreak && !s.isMine && !isHoldOff && noteT > 0) ? (frameBreakBri - 1) : 0;
                const onAddon = isOn ? (0.25 * (1 + Math.sin((-0.15 - noteT) * 8 * Math.PI - 0.5 * Math.PI))) : 0;
                const bri = 1 + breakAddon + onAddon;
                const breakTint = (s.isBreak && !s.isMine && !isHoldOff) ? frameBreakTint : 0;
                const brImg = this._resolveStyledSpriteFast(
                    img,
                    s.isBreak && !isHoldOff,
                    s.isMine,
                    breakTint,
                    bri,
                    colorInfo
                );

                // Hold 尾端
                if (t1 > md && endimg) {
                    const styledEnd = colorInfo
                        ? (this.getMemoizedColoredImage(endimg, colorInfo.hex) || endimg)
                        : getFastSprite(endimg, createCanvas);
                    const ex = posInfo.x * t1;
                    const ey = posInfo.y * t1;
                    ctx.setTransform(a, b, c, d, a * ex + c * ey + e, b * ex + d * ey + f);
                    drawImgAtcenter(ctx, styledEnd, size * 0.65);
                }

                // Hold 本體（單次 setTransform，消除 translate + rotate + reset）
                const hx = posInfo.x * displayT;
                const hy = posInfo.y * displayT;
                const hCos = NOTE_REF_COS[item.posIdx];
                const hSin = NOTE_REF_SIN[item.posIdx];
                ctx.setTransform(
                    a * hCos + c * hSin, b * hCos + d * hSin,
                    c * hCos - a * hSin, d * hCos - b * hSin,
                    a * hx + c * hy + e, b * hx + d * hy + f
                );

                ctx.drawImage(brImg, 0, 0, 122, 55, -size * 0.5, -size * 1.64 * 0.35, size, size * 1.64 * 0.275);
                ctx.drawImage(brImg, 0, 55, 122, 90, -size * 0.5, -size * 1.64 * 0.0785, size, size * 1.64 * (0.18 + sizeOffset));
                ctx.drawImage(brImg, 0, 145, 122, 55, -size * 0.5, size * 1.64 * (0.09 + sizeOffset), size, size * 1.64 * 0.275);

                if (s.isEx) {
                    this._tempColorConfig.colorCode = colorInfo ? colorInfo.hex : this.getEXColor(s.isBreak, s.isDouble, "tap");
                    const ex = getFastSprite(this.getMemoizedTintedImage("hold_ex", 0.6, this._tempColorConfig), createCanvas);
                    if (ex) {
                        ctx.drawImage(ex, 0, 0, 122, 55, -size * 0.5, -size * 1.64 * 0.35, size, size * 1.64 * 0.275);
                        ctx.drawImage(ex, 0, 55, 122, 90, -size * 0.5, -size * 1.64 * 0.0785, size, size * 1.64 * (0.17 + sizeOffset));
                        ctx.drawImage(ex, 0, 145, 122, 55, -size * 0.5, size * 1.64 * (0.09 + sizeOffset), size, size * 1.64 * 0.275);
                    }
                }

                if (drawHitEffect && isOn) {
                    this.queueHoldEffect(s.pos, noteT, holdJudge, hx, hy);
                }
            } else {
                const { scaleX, scaleY, isStar } = item;
                const img = isStar
                    ? this.getStarImage(s.isMine, s.isBreak, s.isDouble, s.isMultiple)
                    : this.getTapImage(s.isMine, s.isBreak, s.isDouble);
                let brimg;
                if (!colorInfo && s.isBreak && !s.isMine && frameBreakMap) {
                    brimg = frameBreakMap.get(img);
                    if (!brimg) {
                        brimg = this._resolveStyledSpriteFast(img, true, false, frameBreakTint, frameBreakBri, null);
                        if (brimg) frameBreakMap.set(img, brimg);
                    }
                } else if (!colorInfo && (!s.isBreak || s.isMine)) {
                    brimg = getFastSprite(img, createCanvas);
                } else {
                    brimg = this._resolveStyledSpriteFast(
                        img,
                        s.isBreak,
                        s.isMine,
                        (s.isBreak && !s.isMine) ? frameBreakTint : 0,
                        (s.isBreak && !s.isMine) ? frameBreakBri : 1,
                        colorInfo
                    );
                }
                const drawImg = getMipSprite(brimg, size * Math.max(scaleX, scaleY) * pxScale, createCanvas);

                // Tap / Star 本體（單次 setTransform，消除逐音符 translate + rotate + reset）
                const tx = posInfo.x * displayT;
                const ty = posInfo.y * displayT;
                let cos, sin;
                if (isStar && rotateStars && s.slideDuration && s.slideDuration > 0) {
                    const speed = clamp(1.5 / s.slideDuration, 0.5, 6);
                    const rot = posInfo.rot + globalTime * TWO_PI * speed;
                    cos = Math.cos(rot);
                    sin = Math.sin(rot);
                } else {
                    cos = NOTE_REF_COS[item.posIdx];
                    sin = NOTE_REF_SIN[item.posIdx];
                }
                ctx.setTransform(
                    a * cos + c * sin, b * cos + d * sin,
                    c * cos - a * sin, d * cos - b * sin,
                    a * tx + c * ty + e, b * tx + d * ty + f
                );
                drawImgAtcenter(ctx, drawImg, size, 0, 0, scaleX, scaleY);

                if (s.isEx) {
                    const exType = isStar ? "star" : "tap";
                    this._tempColorConfig.colorCode = colorInfo ? colorInfo.hex : this.getEXColor(s.isBreak, s.isDouble, exType, isStar ? pinkStars : false);
                    const exKey = isStar
                        ? (s.isMultiple ? "star_ex_double" : "star_ex")
                        : "tap_ex";
                    const exImg = getFastSprite(this.getMemoizedTintedImage(exKey, 0.6, this._tempColorConfig), createCanvas);
                    if (exImg) {
                        drawImgAtcenter(ctx, exImg, size, 0, 0, scaleX, scaleY);
                    }
                }
            }
        }
        ctx.setTransform(a, b, c, d, e, f);
        if (lastAlpha !== 1) {
            ctx.globalAlpha = 1;
        }
        if (burstLowSmooth && prevQuality && prevQuality !== 'low') {
            ctx.imageSmoothingQuality = prevQuality;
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
        const touchSpeed = (hs === 1) ? this._touchSpeedFactor : calcPiecewiseSpeed((this.settings.touchSpeed ?? DEFAULT_RENDER_SETTINGS.touchSpeed) * hs);
        const t = 1 - this.timeFunction(noteT * touchSpeed);
        const posInfo = touchRefPos[touchPos][touchPos === "C" ? 0 : pos - 1];

        const { borderImg, borderImg3, touchPoint, touchImg } = this.getTouchBorderImages(isMine, isDouble, isBreak);
        const baseSize = this.settings.noteBaseSize ?? DEFAULT_RENDER_SETTINGS.noteBaseSize;
        const colorInfo = s.color ? parseNoteColor(s.color) : null;
        const colorAlpha = colorInfo ? colorInfo.alpha : 1;
        const touchVisSet = this._activeTouchVisSet;

        if (holdDuration) {
            if (this.handleTouchHoldCompletedOrTriggered(s, noteT, posInfo)) {
                return;
            }

            const { borderKey, isOn, holdJudge } = this.resolveTouchHoldVisualState(s, noteT);
            if (colorAlpha <= 0) {
                if (this.shouldDrawHitEffects() && isOn) {
                    this.queueHoldEffect(null, noteT, holdJudge, posInfo.x, posInfo.y);
                }
                return;
            }

            const holdP = Math.max(0, Math.min(1, -noteT / holdDuration));
            if (touchVisSet && colorAlpha >= 1) {
                const thDedupKey = `th|${zoneKey}|${Math.round(t * 200)}|${Math.round(holdP * 200)}|${borderKey}|${isMine ? 1 : 0}|${isBreak ? 2 : 0}|${isDouble ? 4 : 0}|${colorInfo ? colorInfo.hex : ''}`;
                if (touchVisSet.has(thDedupKey)) {
                    if (this.shouldDrawHitEffects() && isOn) {
                        this.queueHoldEffect(null, noteT, holdJudge, posInfo.x, posInfo.y);
                    }
                    return;
                }
                touchVisSet.add(thDedupKey);
            }

            const rawTouchBorder = this.images[borderKey];
            const touchBorder = colorInfo ? (this.getMemoizedColoredImage(rawTouchBorder, colorInfo.hex) || rawTouchBorder) : rawTouchBorder;
            const styledPoint = colorInfo ? (this.getMemoizedColoredImage(touchPoint, colorInfo.hex) || touchPoint) : touchPoint;
            const thKeys = isMine ? TOUCHHOLD_KEYS_MINE : (isBreak ? TOUCHHOLD_KEYS_BREAK : TOUCHHOLD_KEYS_NORMAL);

            const size = baseSize * 0.7;
            const a = this.touchTimeFunction(18 * (1 - Math.min(1, t)) / 1.5) * 1.6;
            const thBri = (isBreak && !isMine && noteT > 0)
                ? ((this._currentFrameBreakBrightness !== undefined ? this._currentFrameBreakBrightness : (1 + (1 + Math.sin(this.globalTime * Math.PI * 4)) * 0.25)))
                : 1;

            const ctx = this.ctx;
            ctx.save();
            ctx.translate(posInfo.x, posInfo.y);
            if (colorAlpha !== 1) ctx.globalAlpha = colorAlpha;
            if (holdP > 0) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.arc(0, 0, size * 1.3, -Math.PI * 0.5, Math.PI * holdP * 2 - Math.PI * 0.5);
                ctx.closePath();
                ctx.clip();
                this.drawImgAtcenter(touchBorder, size * 2.6);
                ctx.restore();
            }

            ctx.globalAlpha = Math.max(0, 1 - (1 - Math.min(1, t)) * 0.5) * colorAlpha;
            ctx.rotate(Math.PI * -0.75);
            const petalW = size * 1.365;
            const petalX = -petalW * 0.5;
            const petalY = size * 0.15 * (a - 1.5);
            for (let i = 0; i < 4; i++) {
                const baseImg = this.images[thKeys[i]];
                if (baseImg) {
                    const thImg = this.resolveStyledSprite(baseImg, {
                        isBreak: false,
                        isMine,
                        brightness: thBri,
                        colorInfo,
                    });
                    ctx.drawImage(thImg, petalX, petalY, petalW, size);
                }
                ctx.rotate(Math.PI * 0.5);
            }
            ctx.globalAlpha = colorAlpha;
            this.drawImgAtcenter(styledPoint, size * 0.4);
            ctx.restore();

            if (this.shouldDrawHitEffects()) {
                if (isOn) this.queueHoldEffect(null, noteT, holdJudge, posInfo.x, posInfo.y);
            }
            return;
        }

        if (this.handleTouchTapCompletedOrTriggered(s, noteT, posInfo)) {
            return;
        }
        if (colorAlpha <= 0) {
            return;
        }

        if (touchVisSet && colorAlpha >= 1) {
            const tDedupKey = `t|${zoneKey}|${Math.round(t * 200)}|${isMine ? 1 : 0}|${isBreak ? 2 : 0}|${isDouble ? 4 : 0}|${colorInfo ? colorInfo.hex : ''}`;
            if (touchVisSet.has(tDedupKey)) {
                return;
            }
            touchVisSet.add(tDedupKey);
        }

        const touchBri = (isBreak && !isMine)
            ? (this._currentFrameBreakBrightness !== undefined ? this._currentFrameBreakBrightness : (1 + (1 + Math.sin(this.globalTime * Math.PI * 4)) * 0.25))
            : 1;
        const touchDrawImg = this.resolveStyledSprite(touchImg, {
            isBreak: false,
            isMine,
            brightness: touchBri,
            colorInfo,
        });
        const styledPoint = colorInfo ? (this.getMemoizedColoredImage(touchPoint, colorInfo.hex) || touchPoint) : touchPoint;

        const ctx = this.ctx;
        ctx.save();
        const size = baseSize * 0.7;
        const a = this.touchTimeFunction(18 * Math.max(1 - t, 0) / 1.5) * 1.6;
        ctx.translate(posInfo.x, posInfo.y);
        ctx.globalAlpha = colorAlpha;

        if (count >= 2 && this.drawnBorders[zoneKey] === 0) {
            this.drawnBorders[zoneKey] = 1;
            const styledBorder = colorInfo ? (this.getMemoizedColoredImage(borderImg, colorInfo.hex) || borderImg) : borderImg;
            this.drawImgAtcenter(styledBorder, size * 2.65);
            if (count > 2) {
                const styledBorder3 = colorInfo ? (this.getMemoizedColoredImage(borderImg3, colorInfo.hex) || borderImg3) : borderImg3;
                this.drawImgAtcenter(styledBorder3, size * 2.65);
            }
        }
        ctx.globalAlpha = Math.max(0, 1 - (1 - t) * 0.5) * colorAlpha;
        const petalW = size * 1.365;
        const petalX = -petalW * 0.5;
        const petalY = size * 0.15 * (a - 1.5);
        for (let i = 0; i < 4; i++) {
            ctx.drawImage(touchDrawImg, petalX, petalY, petalW, size);
            ctx.rotate(Math.PI * 0.5);
        }
        ctx.globalAlpha = colorAlpha;
        this.drawImgAtcenter(styledPoint, size * 0.4);
        this.drawTouchExtraOverlay(s, noteT, size);
        ctx.restore();
    }

    shouldSkipSlideTrack(s, noteT, displaySlideProgress) {
        if (s.isMine && this.settings?.majdataMineSlide) {
            return displaySlideProgress >= 1;
        }
        const c = s.slideDelay + (s.cullSkipExtend ?? 0) + s.slideDuration;
        return (displaySlideProgress >= 1 && (s.lastSlide || s.slideFinish)) || (s.isMine && -noteT > c);
    }

    getSlideTrackProgress(s, noteT, displaySlideProgress) {
        if (s.isMine && !this.settings?.majdataMineSlide) return 0;
        return Math.min(1, Math.max(0, displaySlideProgress));
    }

    _isSlideSpriteReady(prefixOrKey, isWiFi) {
        if (!this.images) return false;
        if (isWiFi) {
            for (let i = 0; i <= 10; i++) {
                const raw = this.images[prefixOrKey + i];
                if (!raw || typeof raw === 'string' || raw.complete === false || raw.naturalWidth === 0) {
                    return false;
                }
            }
            return true;
        }
        const raw = this.images[prefixOrKey];
        return Boolean(raw && typeof raw !== 'string' && raw.complete !== false && raw.naturalWidth !== 0);
    }

    _drawSlideTracksPass(slideBucket, isRenderingVideo = false) {
        if (!slideBucket || slideBucket.length === 0) return;
        const len = slideBucket.length;

        if (len <= 16 || isRenderingVideo) {
            this._activeStaticSlideSet = null;
            for (let i = 0; i < len; i++) this.drawSlideTrack(slideBucket[i]);
            return;
        }

        // 由頂層往底層 (len - 1 -> 0) 掃描建立嚴格等價的遮蔽去重遮罩：
        // 只有「較高圖層存在完全相同且 100% 不透明的靜態軌道」時，才略過較低圖層的重複繪製。
        // 這樣保證頂層（較早）的 Mine／一般 Slide 永遠維持在正確圖層上方，絕不會因底層先去重而被夾在中間的其他 Slide 蓋過。
        if (!this._slideSkipMask || this._slideSkipMask.length < len) {
            this._slideSkipMask = new Uint8Array(Math.max(len, 512));
        }
        const skipMask = this._slideSkipMask;
        skipMask.fill(0, 0, len);

        const size = this.settings.noteBaseSize ?? DEFAULT_RENDER_SETTINGS.noteBaseSize;
        const spacing = 0.3963 * size;
        const md = this.settings.middleDistance ?? DEFAULT_RENDER_SETTINGS.middleDistance;
        const slideSpeedOffset = this.settings.slideSpeed ?? DEFAULT_RENDER_SETTINGS.slideSpeed;
        const seenOpaqueTop = this._frameStaticSlideSet || (this._frameStaticSlideSet = new Set());
        seenOpaqueTop.clear();

        const wPx = this.canvas ? this.canvas.width : 0;
        const hPx = this.canvas ? this.canvas.height : 0;
        let canComposite = Boolean(
            this.canCreateOffscreenCanvas() &&
            wPx > 0 && hPx > 0 && wPx <= 4096 && hPx <= 4096
        );
        const entries = this._staticSlideBatchScratch;
        let entryCount = 0;

        for (let i = len - 1; i >= 0; i--) {
            const s = slideBucket[i];
            const noteT = s.time - this.globalTime;
            const slideDelay = s.slideDelay;
            const slideDuration = s.slideDuration;

            let displaySlideProgress = 0;
            if (-noteT > slideDelay) {
                displaySlideProgress = (-noteT - slideDelay) / slideDuration;
            }
            if (this.shouldSkipSlideTrack(s, noteT, displaySlideProgress)) {
                skipMask[i] = 1;
                continue;
            }

            const colorInfo = s.color ? parseNoteColor(s.color) : null;
            if (colorInfo && colorInfo.alpha <= 0) {
                skipMask[i] = 1;
                continue;
            }

            const isTaped = -noteT > 0;
            let baseAlpha = 1;
            if (!isTaped) {
                const hs = s.hispeed ?? 1;
                const speedMult = (hs === 1) ? this._speedFactor : calcPiecewiseSpeed((this.settings.speed ?? DEFAULT_RENDER_SETTINGS.speed) * hs);
                const t = 1 - this.timeFunction(noteT * speedMult);
                baseAlpha = 0.75 * clamp(((t - md) / (1 - md)) + slideSpeedOffset, 0, 1);
            }
            const finalAlpha = colorInfo ? (baseAlpha * colorInfo.alpha) : baseAlpha;
            if (finalAlpha <= 0) {
                skipMask[i] = 1;
                continue;
            }

            const trackProgress = this.getSlideTrackProgress(s, noteT, displaySlideProgress);
            const br = (isTaped && s.isBreak && !s.isMine)
                ? ((this._currentFrameBreakBrightness !== undefined ? this._currentFrameBreakBrightness - 1 : (1 + Math.sin(this.globalTime * Math.PI * 4)) * 0.25))
                : 0;

            const isStaticOpaque = trackProgress <= 0 && br === 0 && finalAlpha >= 0.999 && (!colorInfo || colorInfo.alpha >= 1);
            if (!isStaticOpaque) {
                canComposite = false;
                continue;
            }

            const p = s.path || generatePath(s.pos, s.slideEnd);
            if (p.totalLength < 1e-4) {
                skipMask[i] = 1;
                continue;
            }

            const isWiFi = s.slideType === "w";
            const prefixOrKey = isWiFi
                ? (s.isMine ? "wifi_mine_" : (s.isBreak ? "wifi_break_" : (s.isDouble ? "wifi_each_" : "wifi_")))
                : (s.isMine ? (s.isBreak ? "slide_break_mine" : "slide_mine") : (s.isBreak ? "slide_break" : (s.isDouble ? "slide_each" : "slide")));

            const sKey = `${prefixOrKey}|${isWiFi ? 1 : 0}|${colorInfo ? colorInfo.hex : ''}|${getPathGeomKey(p)}`;
            if (seenOpaqueTop.has(sKey)) {
                skipMask[i] = 1;
                continue;
            }
            seenOpaqueTop.add(sKey);

            if (canComposite) {
                if (!this._isSlideSpriteReady(prefixOrKey, isWiFi)) {
                    canComposite = false;
                } else {
                    let item = entries[entryCount];
                    if (!item) {
                        item = { p: null, prefixOrKey: '', isWiFi: false, colorInfo: null, sKey: '' };
                        entries[entryCount] = item;
                    }
                    item.p = p;
                    item.prefixOrKey = prefixOrKey;
                    item.isWiFi = isWiFi;
                    item.colorInfo = colorInfo;
                    item.sKey = sKey;
                    entryCount++;
                }
            }
        }

        // 整層靜態不透明 Slide 合成快取（按 entryCount - 1 -> 0 嚴格由底層往頂層繪製）
        if (canComposite && entryCount >= 12) {
            const ft = this._frameTransform;
            let a, b, c, d, e, f;
            if (ft && ft.active) {
                a = ft.a; b = ft.b; c = ft.c; d = ft.d; e = ft.e; f = ft.f;
            } else {
                const m = this.ctx.getTransform();
                a = m.a; b = m.b; c = m.c; d = m.d; e = m.e; f = m.f;
            }

            const meta = this._staticSlideLayerMeta;
            const prevKeys = this._staticSlideLayerKeys;
            let isHit = Boolean(
                this._staticSlideLayerCanvas &&
                meta &&
                prevKeys &&
                meta.wPx === wPx &&
                meta.hPx === hPx &&
                meta.a === a && meta.b === b && meta.c === c &&
                meta.d === d && meta.e === e && meta.f === f &&
                meta.size === size &&
                prevKeys.length === entryCount
            );
            if (isHit) {
                for (let k = 0; k < entryCount; k++) {
                    if (prevKeys[k] !== entries[k].sKey) {
                        isHit = false;
                        break;
                    }
                }
            }

            if (!isHit) {
                if (!this._staticSlideLayerCanvas || this._staticSlideLayerCanvas.width !== wPx || this._staticSlideLayerCanvas.height !== hPx) {
                    this._staticSlideLayerCanvas = this.createOffscreenCanvas(wPx, hPx);
                    this._staticSlideLayerCtx = this._staticSlideLayerCanvas ? this._staticSlideLayerCanvas.getContext('2d') : null;
                }
                const lctx = this._staticSlideLayerCtx;
                if (this._staticSlideLayerCanvas && lctx) {
                    lctx.setTransform(1, 0, 0, 1, 0, 0);
                    lctx.clearRect(0, 0, wPx, hPx);
                    lctx.setTransform(a, b, c, d, e, f);
                    lctx.globalAlpha = 1;
                    lctx.globalCompositeOperation = 'source-over';
                    lctx.imageSmoothingEnabled = true;
                    lctx.imageSmoothingQuality = this.getSmoothingQuality();

                    const origCtx = this.ctx;
                    this.ctx = lctx;
                    this._skipPerTrackBake = true;
                    try {
                        for (let k = entryCount - 1; k >= 0; k--) {
                            const it = entries[k];
                            this.drawPathWithArrows(it.p, 0, it.prefixOrKey, it.isWiFi, 0, spacing, it.colorInfo);
                        }
                    } finally {
                        this.ctx = origCtx;
                        this._skipPerTrackBake = false;
                    }

                    this._staticSlideLayerMeta = { wPx, hPx, a, b, c, d, e, f, size };
                    const nextKeys = prevKeys || [];
                    nextKeys.length = entryCount;
                    for (let k = 0; k < entryCount; k++) {
                        nextKeys[k] = entries[k].sKey;
                    }
                    this._staticSlideLayerKeys = nextKeys;
                    isHit = true;
                }
            }

            if (isHit && this._staticSlideLayerCanvas) {
                const ctx = this.ctx;
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.drawImage(this._staticSlideLayerCanvas, 0, 0);
                ctx.setTransform(a, b, c, d, e, f);
                return;
            }
        }

        // 混合動態／漸顯／Break 閃爍幀：依 skipMask 跳過已被頂層完全遮蔽的重複項，嚴格維持由底層往頂層繪製
        this._activeStaticSlideSet = null;
        for (let i = 0; i < len; i++) {
            if (!skipMask[i]) this.drawSlideTrack(slideBucket[i]);
        }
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

        const size = this.settings.noteBaseSize ?? DEFAULT_RENDER_SETTINGS.noteBaseSize;
        const prefix = s.isMine ? "wifi_mine_" : (s.isBreak ? "wifi_break_" : (s.isDouble ? "wifi_each_" : "wifi_"));
        const standardKey = s.isMine ? (s.isBreak ? "slide_break_mine" : "slide_mine") : (s.isBreak ? "slide_break" : (s.isDouble ? "slide_each" : "slide"));

        const hs = hispeed ?? 1;
        const speedMult = (hs === 1) ? this._speedFactor : calcPiecewiseSpeed((this.settings.speed ?? DEFAULT_RENDER_SETTINGS.speed) * hs);
        const t = 1 - this.timeFunction(noteT * speedMult);
        const p = path || generatePath(pos, slideEnd);
        if (p.totalLength < 1e-4) return;

        const md = this.settings.middleDistance ?? DEFAULT_RENDER_SETTINGS.middleDistance;
        const slideSpeedOffset = this.settings.slideSpeed ?? DEFAULT_RENDER_SETTINGS.slideSpeed;
        const colorInfo = s.color ? parseNoteColor(s.color) : null;
        if (colorInfo && colorInfo.alpha <= 0) return;

        const isTaped = -noteT > 0;
        const baseAlpha = isTaped ? 1 : 0.75 * clamp(((t - md) / (1 - md)) + slideSpeedOffset, 0, 1);
        const finalAlpha = colorInfo ? (baseAlpha * colorInfo.alpha) : baseAlpha;
        if (finalAlpha <= 0) return;

        const isWiFi = s.slideType === "w";
        const prefixOrKey = isWiFi ? prefix : standardKey;
        const trackProgress = this.getSlideTrackProgress(s, noteT, displaySlideProgress);

        // 極密堆疊循環 Slide 去重（如 7>7*... 數十條完全重合的未啟動靜態軌跡）：僅在同幀超過 16 條 Slide 時啟用
        if (this._activeStaticSlideSet && trackProgress <= 0 && finalAlpha >= 0.99 && (!colorInfo || colorInfo.alpha >= 1)) {
            const sKey = `${prefixOrKey}|${isWiFi ? 1 : 0}|${colorInfo ? colorInfo.hex : ''}|${getPathGeomKey(p)}`;
            if (this._activeStaticSlideSet.has(sKey)) {
                return;
            }
            this._activeStaticSlideSet.add(sKey);
        }

        const br = (isTaped && s.isBreak && !s.isMine)
            ? ((this._currentFrameBreakBrightness !== undefined ? this._currentFrameBreakBrightness - 1 : (1 + Math.sin(this.globalTime * Math.PI * 4)) * 0.25))
            : 0;
        const prevAlpha = this.ctx.globalAlpha;
        if (finalAlpha !== prevAlpha) this.ctx.globalAlpha = finalAlpha;
        this.drawPathWithArrows(p, trackProgress, prefixOrKey, isWiFi, br, 0.3963 * size, colorInfo);
        if (this.ctx.globalAlpha !== prevAlpha) this.ctx.globalAlpha = prevAlpha;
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
        if (s.isMine && this.settings?.majdataMineSlide) {
            return displaySlideProgress >= 1 && (s.lastSlide || s.slideFinish);
        }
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
            const colorInfo = s.color ? parseNoteColor(s.color) : null;
            if (colorInfo && colorInfo.alpha <= 0) return;

            const { x, y, rot } = p.getPointAt(Math.min(1, displaySlideProgress));
            const baseAlpha = slideDelay < 1e-4 ? 1 : sz;
            const finalAlpha = colorInfo ? (baseAlpha * colorInfo.alpha) : baseAlpha;
            if (finalAlpha <= 0) return;

            const isWiFi = s.slideType === "w";
            const starSize = (this.settings.noteBaseSize ?? DEFAULT_RENDER_SETTINGS.noteBaseSize) * sz * 1.45;
            if (this._activeStaticSlideStarSet && !isWiFi && displaySlideProgress <= 0 && finalAlpha >= 0.99 && (!colorInfo || colorInfo.alpha >= 1)) {
                const stBits = (s.isMine ? 1 : 0) | (s.isBreak ? 2 : 0) | (s.isDouble ? 4 : 0);
                const starKey = `${Math.round(x * 4)}|${Math.round(y * 4)}|${Math.round(starSize * 4)}|${stBits}|${colorInfo ? colorInfo.hex : ''}`;
                if (this._activeStaticSlideStarSet.has(starKey)) {
                    return;
                }
                this._activeStaticSlideStarSet.add(starKey);
            }

            this.ctx.save();
            this.ctx.globalAlpha = finalAlpha;
            const rawStarImg = this.getStarImage(s.isMine, s.isBreak, s.isDouble, false, true);
            const starImg = this._resolveStyledSpriteFast(
                rawStarImg,
                s.isBreak,
                s.isMine,
                (s.isBreak && !s.isMine) ? this.getBreakTint(s.isBreak, s.isMine) : 0,
                1,
                colorInfo
            );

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
            const c = this.createOffscreenCanvas(1, 1);
            this._dummyCtx = c ? c.getContext('2d') : null;
        }
        if (!this._dummyCtx || typeof this._dummyCtx.isPointInPath !== 'function') return null;
        this._dummyCtx.setTransform(1, 0, 0, 1, 0, 0);

        const paths = getTouchPaths();
        let insideId = null;
        let strokeId = null;

        // Pass 1: 優先檢查 isPointInPath，命中即跳出，徹底略過昂貴的 isPointInStroke
        for (let j = 0; j < paths.length; j++) {
            const shape = paths[j];
            if (ignoreD && shape.id.startsWith('D')) continue;
            if (this._dummyCtx.isPointInPath(shape.path, x, y)) {
                insideId = (shape.id === 'C1' || shape.id === 'C2') ? 'C' : shape.id;
                break;
            }
        }

        // Pass 2: 僅在所有內部皆未命中時，才檢查邊線命中
        if (!insideId) {
            for (let j = 0; j < paths.length; j++) {
                const shape = paths[j];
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

    _collectSensorsAtPointWithRadius(x, y, radiusOrZoneMap, ignoreD, lookupFn) {
        const sensors = new Set();
        const centerId = lookupFn(x, y, ignoreD);
        if (centerId) sensors.add(centerId);

        const angles8 = [0, 0.785398, 1.570796, 2.356194, 3.141593, 3.926991, 4.712389, 5.497787];
        const angles4 = [0.392699, 1.963495, 3.534292, 5.105088];

        const sampleRing = (dist, angles, acceptFn = null) => {
            if (!(dist > 0)) return;
            for (let i = 0; i < angles.length; i++) {
                const a = angles[i];
                const sid = lookupFn(x + Math.cos(a) * dist, y + Math.sin(a) * dist, ignoreD);
                if (sid && (!acceptFn || acceptFn(sid, dist))) {
                    sensors.add(sid);
                }
            }
        };

        if (radiusOrZoneMap && typeof radiusOrZoneMap === 'object') {
            const zoneCaps = {
                A: Math.max(0, Number(radiusOrZoneMap.A) || 0),
                B: Math.max(0, Number(radiusOrZoneMap.B) || 0),
                C: Math.max(0, Number(radiusOrZoneMap.C) || 0),
                D: Math.max(0, Number(radiusOrZoneMap.D) || 0),
                E: Math.max(0, Number(radiusOrZoneMap.E) || 0),
            };
            const uniqueRadii = Array.from(new Set(Object.values(zoneCaps).filter(v => v > 0))).sort((a, b) => a - b);
            if (uniqueRadii.length === 0) return sensors;

            const acceptByZone = (sid, dist) => {
                const zoneKey = sid[0] === 'K' ? 'A' : sid[0];
                const limit = zoneCaps[zoneKey] ?? 0;
                return dist <= limit + 1e-6;
            };

            const sampledDist = new Set();
            for (const r of uniqueRadii) {
                const keyOuter = Math.round(r * 1000);
                if (!sampledDist.has(keyOuter)) {
                    sampledDist.add(keyOuter);
                    sampleRing(r, angles8, acceptByZone);
                }
                const midR = r * 0.55;
                const keyMid = Math.round(midR * 1000);
                if (!sampledDist.has(keyMid)) {
                    sampledDist.add(keyMid);
                    sampleRing(midR, angles4, acceptByZone);
                }
            }
            return sensors;
        }

        const radius = Number(radiusOrZoneMap) || 0;
        if (!(radius > 0)) return sensors;
        sampleRing(radius, angles8);
        sampleRing(radius * 0.55, angles4);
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
        if (
            recorder[key] &&
            Math.abs((recorder[spacingKey] ?? -1) - spacing) < 1e-5
        ) {
            return recorder[key];
        }

        const geomKey = getPathGeomKey(recorder);
        const sharedKey = geomKey ? `${typew ? 1 : 0}|${Math.round(spacing * 100)}|${geomKey}` : null;
        if (sharedKey && this._sharedArrowGeomCache && this._sharedArrowGeomCache.has(sharedKey)) {
            const shared = this._sharedArrowGeomCache.get(sharedKey);
            recorder[key] = shared;
            recorder[spacingKey] = spacing;
            return shared;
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

            // sensorId 延遲到滑動中 (starProgress > 0 && hideBySensor) 才按需計算，
            // 避免靜態軌道與大量 Mine Slide 預先觸發數十萬次 isPointInPath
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
                sensorId: undefined
            });
        }

        recorder[key] = arrows;
        recorder[spacingKey] = spacing;
        if (sharedKey && this._sharedArrowGeomCache) {
            if (this._sharedArrowGeomCache.size >= 2048) {
                const oldest = this._sharedArrowGeomCache.keys().next().value;
                this._sharedArrowGeomCache.delete(oldest);
            }
            this._sharedArrowGeomCache.set(sharedKey, arrows);
        }
        return arrows;
    }

    drawPathWithArrows(recorder, starProgress, prefixOrKey, typew, br, spacing = 4.36, colorInfo = null) {
        if (starProgress >= 1) return;

        const arrows = this.ensureArrowCache(recorder, typew, spacing);
        if (!arrows || arrows.length === 0) return;

        const size = (this.settings.noteBaseSize ?? DEFAULT_RENDER_SETTINGS.noteBaseSize) * 0.0909;
        const totalLen = recorder.totalLength;
        const starDist = starProgress * totalLen;
        const hideBySensor = this.shouldHideSlideArrowsBySensor();
        let currentStarSensorId = null;

        if (starProgress > 0 && hideBySensor) {
            let bestDiff = Infinity;
            let bestSensorId = null;
            for (let i = 0; i < arrows.length; i++) {
                const arr = arrows[i];
                const d = Math.abs(arr.dist - starDist);
                if (d > 8 || d >= bestDiff) continue;
                if (arr.sensorId === undefined) {
                    arr.sensorId = this.getTouchSensorIdAtPoint(arr.x, arr.y, true);
                }
                if (arr.sensorId == null) continue;
                bestDiff = d;
                bestSensorId = arr.sensorId;
            }
            if (bestSensorId !== null && bestDiff <= 8) {
                currentStarSensorId = bestSensorId;
            } else {
                const pt = recorder.getPointAt(starProgress);
                currentStarSensorId = this.getTouchSensorIdAtPoint(pt.x, pt.y, true);
            }
        }

        const customHex = colorInfo ? colorInfo.hex : null;

        let baseSingleImg = null;
        let singleImg = null;
        if (!typew) {
            baseSingleImg = this.images[prefixOrKey];
            singleImg = baseSingleImg;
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
        const lighterOp = IS_IOS_OR_SAFARI ? 'source-over' : 'lighter';

        // 靜態完整軌道快取（starProgress <= 0，含 Break 閃爍與 <COLOR> 軌道）：先繪製基礎烘焙軌道，再以 lighter 疊加亮度
        const canBakeStatic = !this._skipPerTrackBake && starProgress <= 0 && !this._isRenderingVideo
            && arrows.length >= 4 && this.canCreateOffscreenCanvas();
        if (canBakeStatic) {
            const bakeP = this._p > 0 ? this._p : Math.hypot(a, b);
            if (bakeP > 0 && Number.isFinite(bakeP)) {
                const geomId = getPathGeomKey(recorder) || (recorder._trackCacheId || (recorder._trackCacheId = _nextTrackCacheId++));
                if (!this._slideTrackCache) this._slideTrackCache = new Map();
                const bakeKey = `${geomId}|${prefixOrKey}|${typew ? 1 : 0}|${customHex || ''}|${Math.round(size * 100)}|${Math.round(spacing * 100)}|${Math.round(bakeP * 10)}`;
                let baked = this._slideTrackCache.get(bakeKey);
                if (baked) {
                    this._slideTrackCache.delete(bakeKey);
                    this._slideTrackCache.set(bakeKey, baked);
                    ctx.drawImage(baked.canvas, baked.minX, baked.minY, baked.w, baked.h);
                    if (br > 0) {
                        ctx.save();
                        ctx.globalCompositeOperation = lighterOp;
                        ctx.globalAlpha *= Math.min(1, br);
                        ctx.drawImage(baked.canvas, baked.minX, baked.minY, baked.w, baked.h);
                        ctx.restore();
                    }
                    return;
                }

                // 每幀限制新烘焙軌道數量，避免大量漸顯 Slide 同時進場時單幀配置過多離屏畫布造成卡頓
                if (this._frameSlideTrackBakes < 16) {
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
                    const pxArea = pxW * pxH;
                    if (pxW > 0 && pxH > 0 && pxW <= 2048 && pxH <= 2048) {
                        const allImgsReady = typew
                            ? arrows.every(arr => {
                                const raw = this.images[prefixOrKey + arr.imgIndex];
                                return raw && typeof raw !== 'string' && raw.complete !== false && raw.naturalWidth !== 0;
                            })
                            : (baseSingleImg && typeof baseSingleImg !== 'string' && baseSingleImg.complete !== false && baseSingleImg.naturalWidth !== 0);

                        if (allImgsReady) {
                            const bakeCanvas = this.createOffscreenCanvas(pxW, pxH);
                            const bctx = bakeCanvas ? bakeCanvas.getContext('2d') : null;
                            if (bctx) {
                                this._frameSlideTrackBakes++;
                                bctx.imageSmoothingEnabled = true;
                                bctx.imageSmoothingQuality = this.getSmoothingQuality();
                                let cachedSingle = !typew ? getFastSprite(baseSingleImg, this._createCanvas) : null;
                                if (cachedSingle && customHex) {
                                    cachedSingle = getColoredImage(cachedSingle, colorInfo, this._createCanvas) || cachedSingle;
                                }
                                for (let i = 0; i < arrows.length; i++) {
                                    const arr = arrows[i];
                                    let img;
                                    if (typew) {
                                        const raw = this.images[prefixOrKey + arr.imgIndex];
                                        img = getFastSprite(raw, this._createCanvas);
                                        if (img && customHex) img = getColoredImage(img, colorInfo, this._createCanvas) || img;
                                    } else {
                                        img = cachedSingle;
                                    }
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
                                const MAX_TRACK_CACHE_ENTRIES = 320;
                                const MAX_TRACK_CACHE_PIXELS = 64 * 1024 * 1024;
                                while (
                                    this._slideTrackCache.size >= MAX_TRACK_CACHE_ENTRIES ||
                                    (this._slideTrackCache.size > 0 && this._slideTrackCachePixels + pxArea > MAX_TRACK_CACHE_PIXELS)
                                ) {
                                    const oldestKey = this._slideTrackCache.keys().next().value;
                                    const oldestVal = this._slideTrackCache.get(oldestKey);
                                    this._slideTrackCache.delete(oldestKey);
                                    if (oldestVal && oldestVal.pxArea) {
                                        this._slideTrackCachePixels = Math.max(0, this._slideTrackCachePixels - oldestVal.pxArea);
                                    }
                                }
                                baked = { canvas: bakeCanvas, minX, minY, w: pxW / bakeP, h: pxH / bakeP, pxArea };
                                this._slideTrackCache.set(bakeKey, baked);
                                this._slideTrackCachePixels += pxArea;
                                ctx.drawImage(baked.canvas, baked.minX, baked.minY, baked.w, baked.h);
                                if (br > 0) {
                                    ctx.save();
                                    ctx.globalCompositeOperation = lighterOp;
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
        }

        const quantBri = br > 0 ? Math.round((1 + br) * 10) / 10 : 1;
        if (!typew && singleImg) {
            singleImg = getFastSprite(singleImg, this._createCanvas);
            if (customHex) {
                singleImg = getColoredImage(singleImg, colorInfo, this._createCanvas) || singleImg;
            }
            if (br > 0) {
                singleImg = getBrightenedImage(singleImg, quantBri, this._createCanvas);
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
                if (currentStarSensorId && (arr.dist - starDist <= 35)) {
                    if (arr.sensorId === undefined) {
                        arr.sensorId = this.getTouchSensorIdAtPoint(arr.x, arr.y, true);
                    }
                    if (arr.sensorId && arr.sensorId === currentStarSensorId) {
                        continue;
                    }
                }
            }

            let img;
            if (typew) {
                const imgKey = prefixOrKey + arr.imgIndex;
                img = getFastSprite(this.images[imgKey], this._createCanvas);
                if (img && customHex) img = getColoredImage(img, colorInfo, this._createCanvas) || img;
                if (br > 0) img = getBrightenedImage(img, quantBri, this._createCanvas);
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
