import {
    innerCirleBase,
    PathRecorder,
    noteRefPos,
} from '../core/chartGeometry.js';

/**
 * 建立離屏工作畫布：優先使用外部注入之 createCanvas，其次 OffscreenCanvas，最後 DOM canvas。
 * 若環境完全不支援畫布建立（例如無圖形環境），安全回傳 null。
 * @param {number} w
 * @param {number} h
 * @param {Function|null} [createCanvas=null]
 * @returns {HTMLCanvasElement|OffscreenCanvas|null}
 */
export function createWorkCanvas(w, h, createCanvas = null, options = null) {
    const width = Math.max(1, Math.round(w) || 1);
    const height = Math.max(1, Math.round(h) || 1);
    if (typeof createCanvas === 'function') {
        try {
            const c = createCanvas(width, height);
            if (c) {
                if (c.width !== width) c.width = width;
                if (c.height !== height) c.height = height;
                return c;
            }
        } catch (_) { }
    }
    const preferDomCanvas = Boolean(options?.preferDomCanvas);
    if (preferDomCanvas && typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        return canvas;
    }
    if (typeof OffscreenCanvas !== 'undefined') {
        return new OffscreenCanvas(width, height);
    }
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        return canvas;
    }
    return null;
}

export function imgNotExists(image) {
    if (!image) return true;
    if ('complete' in image) {
        return !image.complete || image.naturalWidth === 0;
    }
    return (image.width || 0) <= 0 || (image.height || 0) <= 0;
}

export const exColor = {
    tap: '#D8A2C9',
    star: '#00DBF4',
    double: '#DCDA6B',
    break: '#EBBA63',
};

export function drawImgAtcenter(ctx, img, size, offsetX = 0, offsetY = 0, imgWidthMul = 1, imgHeightMul = 1) {
    if (!ctx || !img || typeof img === 'string') return;
    try {
        ctx.drawImage(
            img,
            -size / 2 * imgWidthMul + offsetX,
            -size / 2 * imgHeightMul + offsetY,
            size * imgWidthMul,
            size * imgHeightMul
        );
    } catch (e) {
        console.warn('drawImgAtcenter 繪製失敗:', e);
    }
}

export function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

export function easeOutQuad(x) {
    return 1 - (1 - x) * (1 - x);
}

export function easeInBack(x) {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return c3 * x * x * x - c1 * x * x;
}

/**
 * 解析 maidata.txt 內容為鍵值物件。
 * 僅以第一個等號分隔鍵與值，值內的其餘等號須完整保留。
 * @param {string} raw
 * @returns {Object<string, string>}
 */
export function parseMaidata(raw) {
    if (!raw || typeof raw !== 'string') return {};
    const maidata = {};
    raw.split('&').forEach(part => {
        const idx = part.indexOf('=');
        if (idx <= 0) return;
        const key = part.slice(0, idx).trim();
        if (key) maidata[key] = part.slice(idx + 1).trim();
    });
    return maidata;
}

export function generatePath(startPos, endPos) {
    console.warn("path missing, using straight line as fallback");
    const recorder = new PathRecorder();
    const startInfo = noteRefPos[startPos - 1];
    const endInfo = noteRefPos[endPos - 1];

    recorder.moveTo(startInfo.x, startInfo.y);
    recorder.lineTo(endInfo.x, endInfo.y);

    return recorder;
}

export const wSlideRatio = [
    111, 68, -3, 0,
    160, 90, -3.5, -0.004,
    204, 110, -4.6, -0.0035,
    253, 136, -5.5, -0.004,
    298, 154, -6.5, -0.003,
    353, 179, -6.2, -0.003,
    410, 205, -5.75, -0.003,
    464, 226, -5.45, -0.003,
    519, 251, -5.4, -0.004,
    571, 271, -5.2, -0.003,
    653, 313, -3.9, -0.003,
];

const touchPathConfigs = {
    A: { points: [[0.31, 1.0], [0.31, 0.65], [0.15, 0.6]] },
    B: { points: [[0.22, 0.53], [0.46, 0.415], [0.45, 0.35], [0, 0.275]] },
    D: { points: [[0.167, 1], [0.155, 0.66], [0, 0.732]] },
    E: { points: [[0, 0.7], [0.29, 0.585], [0, 0.437]] }
};

let _touchPathsCache = new WeakMap();

/**
 * 惰性建立 maimai 內圈感應區幾何路徑清單（A1~A8, B1~B8, D1~D8, E1~E8, C1, C2）。
 * 若環境未提供 Path2D 且未傳入 Path2DCtor，安全回傳空陣列。
 * @param {Function|null} [Path2DCtor=null]
 * @returns {Array<{id: string, type: string, path: Path2D}>}
 */
export function getTouchPaths(Path2DCtor = null) {
    const Ctor = Path2DCtor || (typeof Path2D !== 'undefined' ? Path2D : null);
    if (!Ctor) return [];

    const cached = _touchPathsCache.get(Ctor);
    if (cached) return cached;

    const paths = [];
    for (let i = 1; i <= 8; i++) {
        // 根據圖片，A/B 的 base 與 D/E 的 base 角度有位移
        // 這裡我們把 A/B 設在中心，D/E 設在間隔處
        const baseAngles = { A: i - 2.5, B: i - 2.5, D: i - 3, E: i - 3 };

        ['B', 'E', 'A', 'D'].forEach(type => {
            const path = new Ctor();
            const config = touchPathConfigs[type];
            const len = config.points.length;
            const base = baseAngles[type];

            for (let j = 0; j < len * 2; j++) {
                let [angleOffset, radiusMult] = (j < len)
                    ? config.points[j]
                    : config.points[len - 1 - (j - len)];

                if (j >= len) angleOffset = -angleOffset;

                const angle = (base - angleOffset) * (Math.PI / 4);
                const radius = innerCirleBase * radiusMult * 1.135;
                const x = Math.cos(angle) * radius;
                const y = Math.sin(angle) * radius;

                if (j === 0) path.moveTo(x, y);
                else path.lineTo(x, y);
            }
            path.closePath();

            paths.push({ id: `${type}${i}`, type, path });
        });
    }

    const c1 = new Ctor();
    c1.moveTo(Math.cos(Math.PI * -0.375) * innerCirleBase * 0.205 * 1.135 - 3, Math.sin(Math.PI * -0.375) * innerCirleBase * 0.205 * 1.135);
    c1.lineTo(Math.cos(Math.PI * -0.375) * innerCirleBase * 0.205 * 1.135, Math.sin(Math.PI * -0.375) * innerCirleBase * 0.205 * 1.135);
    c1.lineTo(Math.cos(Math.PI * (-0.375 + 0.25)) * innerCirleBase * 0.205 * 1.135, Math.sin(Math.PI * (-0.375 + 0.25)) * innerCirleBase * 0.205 * 1.135);
    c1.lineTo(Math.cos(Math.PI * (-0.375 + 0.5)) * innerCirleBase * 0.205 * 1.135, Math.sin(Math.PI * (-0.375 + 0.5)) * innerCirleBase * 0.205 * 1.135);
    c1.lineTo(Math.cos(Math.PI * (-0.375 + 0.75)) * innerCirleBase * 0.205 * 1.135, Math.sin(Math.PI * (-0.375 + 0.75)) * innerCirleBase * 0.205 * 1.135);
    c1.lineTo(Math.cos(Math.PI * (-0.375 + 0.75)) * innerCirleBase * 0.205 * 1.135 - 3, Math.sin(Math.PI * (-0.375 + 0.75)) * innerCirleBase * 0.205 * 1.135);
    c1.closePath();
    paths.push({ id: `C1`, type: 'C1', path: c1 });

    const c2 = new Ctor();
    c2.moveTo(-(Math.cos(Math.PI * -0.375) * innerCirleBase * 0.205 * 1.135 - 3), Math.sin(Math.PI * -0.375) * innerCirleBase * 0.205 * 1.135);
    c2.lineTo(-Math.cos(Math.PI * -0.375) * innerCirleBase * 0.205 * 1.135, Math.sin(Math.PI * -0.375) * innerCirleBase * 0.205 * 1.135);
    c2.lineTo(-Math.cos(Math.PI * (-0.375 + 0.25)) * innerCirleBase * 0.205 * 1.135, Math.sin(Math.PI * (-0.375 + 0.25)) * innerCirleBase * 0.205 * 1.135);
    c2.lineTo(-Math.cos(Math.PI * (-0.375 + 0.5)) * innerCirleBase * 0.205 * 1.135, Math.sin(Math.PI * (-0.375 + 0.5)) * innerCirleBase * 0.205 * 1.135);
    c2.lineTo(-Math.cos(Math.PI * (-0.375 + 0.75)) * innerCirleBase * 0.205 * 1.135, Math.sin(Math.PI * (-0.375 + 0.75)) * innerCirleBase * 0.205 * 1.135);
    c2.lineTo(-(Math.cos(Math.PI * (-0.375 + 0.75)) * innerCirleBase * 0.205 * 1.135 - 3), Math.sin(Math.PI * (-0.375 + 0.75)) * innerCirleBase * 0.205 * 1.135);
    c2.closePath();
    paths.push({ id: `C2`, type: 'C2', path: c2 });

    _touchPathsCache.set(Ctor, paths);
    return paths;
}

export const touchPaths = (typeof Path2D !== 'undefined') ? getTouchPaths(Path2D) : [];

let _tintScratchCanvas = null;
let _tintScratchCtx = null;

const _parsedNoteColorCache = new Map();

/**
 * 解析音符 <COLOR*RRGGBB> / <COLOR*RRGGBBAA> 屬性字串（具備快取，熱路徑零正則配置）
 * @param {string|null|undefined} colorStr
 * @returns {{ hex: string, r: number, g: number, b: number, alpha: number }|null}
 */
export function parseNoteColor(colorStr) {
    if (!colorStr || typeof colorStr !== 'string') return null;
    if (_parsedNoteColorCache.has(colorStr)) {
        return _parsedNoteColorCache.get(colorStr);
    }

    let hex = colorStr.charCodeAt(0) === 35 ? colorStr.slice(1) : colorStr;
    let result = null;
    if (/^[0-9A-Fa-f]{6}$/.test(hex)) {
        const lower = hex.toLowerCase();
        const r = parseInt(lower.slice(0, 2), 16);
        const g = parseInt(lower.slice(2, 4), 16);
        const b = parseInt(lower.slice(4, 6), 16);
        result = { hex: '#' + lower, r, g, b, alpha: 1 };
    } else if (/^[0-9A-Fa-f]{8}$/.test(hex)) {
        const lower = hex.toLowerCase();
        const r = parseInt(lower.slice(0, 2), 16);
        const g = parseInt(lower.slice(2, 4), 16);
        const b = parseInt(lower.slice(4, 6), 16);
        const alpha = parseInt(lower.slice(6, 8), 16) / 255;
        result = { hex: '#' + lower.slice(0, 6), r, g, b, alpha };
    }

    if (_parsedNoteColorCache.size >= 256) {
        _parsedNoteColorCache.clear();
    }
    _parsedNoteColorCache.set(colorStr, result);
    return result;
}

function acquireScratchCanvas(w, h, createCanvas) {
    if (createCanvas == null) {
        if (!_tintScratchCanvas) {
            _tintScratchCanvas = createWorkCanvas(w, h, null);
            _tintScratchCtx = _tintScratchCanvas ? _tintScratchCanvas.getContext('2d') : null;
        }
        const canvas = _tintScratchCanvas;
        const ctx = _tintScratchCtx;
        if (!canvas || !ctx) {
            _tintScratchCanvas = null;
            _tintScratchCtx = null;
            return null;
        }
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        } else {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 1;
            ctx.clearRect(0, 0, w, h);
        }
        return { canvas, ctx };
    }
    const canvas = createWorkCanvas(w, h, createCanvas);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    return { canvas, ctx };
}

/**
 * 對圖像進行保留明暗邊框的換色 (<COLOR> 屬性專用)
 * 使用 'color' 混色保留白框、高光與黑邊，並針對極深／極淺色自動補齊明度偏移。
 */
function colorizeImage(img, r, g, b, createCanvas = null) {
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w === 0 || h === 0) return null;

    const canvas = createWorkCanvas(w, h, createCanvas);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, w, h);

    const fillStyle = `rgb(${r}, ${g}, ${b})`;
    try {
        const scratch = acquireScratchCanvas(w, h, createCanvas);
        if (scratch) {
            const { canvas: sCanvas, ctx: sctx } = scratch;
            sctx.drawImage(img, 0, 0, w, h);
            sctx.globalCompositeOperation = 'source-in';
            sctx.fillStyle = fillStyle;
            sctx.fillRect(0, 0, w, h);
            sctx.globalCompositeOperation = 'source-over';

            ctx.save();
            ctx.globalCompositeOperation = 'color';
            ctx.drawImage(sCanvas, 0, 0);
            ctx.restore();
        }

        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        if (maxC < 128) {
            ctx.save();
            ctx.globalCompositeOperation = 'source-atop';
            ctx.fillStyle = fillStyle;
            ctx.globalAlpha = (1 - maxC / 128) * 0.72;
            ctx.fillRect(0, 0, w, h);
            ctx.restore();
        } else if (minC > 220) {
            ctx.save();
            ctx.globalCompositeOperation = 'source-atop';
            ctx.fillStyle = fillStyle;
            ctx.globalAlpha = ((minC - 220) / 35) * 0.35;
            ctx.fillRect(0, 0, w, h);
            ctx.restore();
        }
    } catch (_) {
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        ctx.save();
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillStyle = fillStyle;
        ctx.globalAlpha = 0.65;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
    }

    return canvas;
}

let _colorCache = new WeakMap();

/**
 * 取得套用 <COLOR> 換色後的快取圖片
 */
export function getColoredImage(img, colorCode, createCanvas = null) {
    if (!img || !colorCode) return img || null;
    const parsed = typeof colorCode === 'string' ? parseNoteColor(colorCode) : colorCode;
    if (!parsed) return img;

    let map = _colorCache.get(img);
    if (!map) {
        map = new Map();
        _colorCache.set(img, map);
    }

    const key = parsed.hex;
    if (map.has(key)) return map.get(key);

    const canvas = colorizeImage(img, parsed.r, parsed.g, parsed.b, createCanvas);
    if (!canvas) return img;
    if (map.size >= 64) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
    }
    map.set(key, canvas);
    return canvas;
}

export function clearColorCache(img) {
    if (img) {
        _colorCache.delete(img);
    } else {
        _colorCache = new WeakMap();
    }
}

/**
 * 對圖像套用色調 (Flat Tint)
 */
function tintImage(img, r, g, b, amount = 0.5, createCanvas = null) {
    const w = img.width || img.naturalWidth || 0;
    const h = img.height || img.naturalHeight || 0;
    if (w === 0 || h === 0) return null;

    const canvas = createWorkCanvas(w, h, createCanvas);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, w, h);

    if (amount <= 0) return canvas;

    try {
        const scratch = acquireScratchCanvas(w, h, createCanvas);
        if (!scratch) return canvas;
        const { canvas: tintCanvas, ctx: tctx } = scratch;

        tctx.drawImage(img, 0, 0, w, h);

        tctx.save();
        tctx.globalCompositeOperation = 'source-in';
        tctx.fillStyle = `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
        tctx.fillRect(0, 0, w, h);
        tctx.restore();

        tctx.save();
        tctx.globalCompositeOperation = 'multiply';
        tctx.drawImage(img, 0, 0, w, h);
        tctx.restore();

        tctx.save();
        tctx.globalCompositeOperation = 'destination-in';
        tctx.drawImage(img, 0, 0, w, h);
        tctx.restore();

        ctx.save();
        ctx.globalAlpha = amount;
        ctx.drawImage(tintCanvas, 0, 0);
        ctx.restore();
    } catch (e) {
        console.warn("GPU tint failed: falling back to source-atop method.", e);
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        ctx.save();
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillStyle = `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
        ctx.globalAlpha = Math.max(0, Math.min(1, amount));
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
    }

    return canvas;
}

let _tintCache = new WeakMap();

/**
 * 取得染色後的圖片 (具備快取機制)
 */
export function getTintedImage(img, amount = 0.5, { r = 255, g = 255, b = 255, colorCode = null, createCanvas = null } = {}) {
    if (!img) return null;
    if (amount <= 0) return img;

    let map = _tintCache.get(img);
    if (!map) {
        map = new Map();
        _tintCache.set(img, map);
    }

    if (colorCode !== null) {
        let hex = colorCode.replace('#', '');
        if (hex.length === 3) {
            hex = hex.split('').map(c => c + c).join('');
        }

        if (/^[0-9A-Fa-f]{6}$/.test(hex)) {
            r = parseInt(hex.slice(0, 2), 16);
            g = parseInt(hex.slice(2, 4), 16);
            b = parseInt(hex.slice(4, 6), 16);
        } else {
            console.warn("Invalid tint color code:", colorCode);
        }
    }

    const clampVal = (v) => Math.max(0, Math.min(255, Math.round(v)));
    r = clampVal(r); g = clampVal(g); b = clampVal(b);

    const normalizedAmount = Math.round(amount * 20) / 20;
    const key = `${r}|${g}|${b}|${normalizedAmount}`;
    if (map.has(key)) return map.get(key);

    const canvas = tintImage(img, r, g, b, normalizedAmount, createCanvas);
    if (!canvas) return img;
    map.set(key, canvas);

    return canvas;
}

export function clearTintCache(img) {
    if (img) {
        _tintCache.delete(img);
    } else {
        _tintCache = new WeakMap();
    }
}

/**
 * 對圖像調整亮度 (1.0 為原始亮度，< 1 變暗，> 1 變亮，完整保留透明通道)
 * 以純 GPU 混色通道取代 ctx.filter('brightness(...)')，避免 Chromium 初次命中時觸發 Skia 軟體濾鏡卡頓。
 */
function brightenImage(img, brightness = 1, createCanvas = null) {
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w === 0 || h === 0) return null;

    const canvas = createWorkCanvas(w, h, createCanvas);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, w, h);
    if (Math.abs(brightness - 1) < 1e-4) return canvas;

    if (brightness < 1) {
        ctx.save();
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillStyle = '#000000';
        ctx.globalAlpha = Math.max(0, Math.min(1, 1 - brightness));
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
        return canvas;
    }

    // 優先使用像素 LUT 等比提亮 RGB 並完整保留原始 Alpha（避免 lighter + destination-in 平方衰減半透明光暈，亦不依賴高開銷的 ctx.filter）
    const pixelCount = w * h;
    if (pixelCount <= 262144 && typeof ctx.getImageData === 'function' && typeof ctx.putImageData === 'function') {
        try {
            const imgData = ctx.getImageData(0, 0, w, h);
            const data = imgData && imgData.data;
            if (data) {
                const scale = Math.min(5, brightness);
                const lut = new Uint8ClampedArray(256);
                for (let v = 0; v < 256; v++) {
                    lut[v] = Math.min(255, Math.round(v * scale));
                }
                for (let i = 0, n = data.length; i < n; i += 4) {
                    if (data[i + 3] === 0) continue;
                    data[i] = lut[data[i]];
                    data[i + 1] = lut[data[i + 1]];
                    data[i + 2] = lut[data[i + 2]];
                }
                ctx.putImageData(imgData, 0, 0);
                return canvas;
            }
        } catch {
            // 畫布受跨來源污染時降級至合成模式
        }
    }

    const extraPasses = Math.min(4, brightness - 1);
    let remain = extraPasses;
    while (remain > 0.01) {
        const alpha = Math.min(1, remain);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = alpha;
        ctx.drawImage(img, 0, 0, w, h);
        ctx.restore();
        remain -= alpha;
    }

    return canvas;
}

let _brightnessCache = new WeakMap();

export function getBrightenedImage(img, brightness = 1, createCanvas = null) {
    if (!img) return null;

    const safeBrightness = Number.isFinite(brightness) ? Math.max(0, brightness) : 1;
    // 以 0.10 粒度量化（取代 0.05），大幅降低 Break 閃爍動態快取張數與貼圖上傳壓力
    const normalized = Math.round(safeBrightness * 10) / 10;

    if (normalized === 1) return img;

    let map = _brightnessCache.get(img);
    if (!map) {
        map = new Map();
        _brightnessCache.set(img, map);
    }

    const key = `${normalized.toFixed(1)}`;
    if (map.has(key)) return map.get(key);

    const result = brightenImage(img, normalized, createCanvas);
    if (!result) return img;

    if (map.size >= 32) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
    }
    map.set(key, result);
    return result;
}

export function clearBrightnessCache(img) {
    if (img) {
        _brightnessCache.delete(img);
    } else {
        _brightnessCache = new WeakMap();
    }
}

let _fusedBreakCache = new WeakMap();

/**
 * 單層融合「染色 + 提亮」快取（供 Break 音符閃爍專用，避免雙層快取笛卡兒積導致上百張離屏 Canvas）
 */
export function getTintedAndBrightenedImage(img, tintAmount = 0, tintColorCode = '#fff8a6', brightness = 1, createCanvas = null) {
    if (!img) return null;
    const normTint = Math.max(0, Math.min(1, Math.round((tintAmount || 0) * 10) / 10));
    const safeBri = Number.isFinite(brightness) ? Math.max(0, brightness) : 1;
    const normBri = Math.round(safeBri * 10) / 10;

    if (normTint <= 0 && normBri === 1) return img;
    if (normTint <= 0) return getBrightenedImage(img, normBri, createCanvas);
    if (normBri === 1) return getTintedImage(img, normTint, { colorCode: tintColorCode, createCanvas });

    let map = _fusedBreakCache.get(img);
    if (!map) {
        map = new Map();
        _fusedBreakCache.set(img, map);
    }

    const key = `${tintColorCode}|${normTint.toFixed(1)}|${normBri.toFixed(1)}`;
    if (map.has(key)) return map.get(key);

    const tinted = getTintedImage(img, normTint, { colorCode: tintColorCode, createCanvas });
    const result = brightenImage(tinted || img, normBri, createCanvas);
    if (!result) return tinted || img;

    if (map.size >= 96) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
    }
    map.set(key, result);
    return result;
}

export function clearFusedBreakCache(img) {
    if (img) {
        _fusedBreakCache.delete(img);
    } else {
        _fusedBreakCache = new WeakMap();
    }
}

/**
 * 清除所有模組級離屏畫布快取（供行動裝置背景分頁喚醒或 GPU 畫布遺失復原使用）
 */
export function clearPrimitiveCanvasCaches() {
    clearColorCache();
    clearTintCache();
    clearBrightnessCache();
    clearFusedBreakCache();
    _tintScratchCanvas = null;
    _tintScratchCtx = null;
}
