/**
 * @file sensorGeometry.js
 * @description 圓盤感應區幾何：頂點定義、單點命中、半徑擴張採樣與路徑採樣。
 * 全程純數學計算，不依賴 Canvas／Path2D，於瀏覽器、Worker 與 Node 結果一致。
 * 渲染器繪製用的 Path2D 亦由 {@link SENSOR_POLYGONS} 建立，確保「畫的」與「判的」同源。
 */

import { innerCirleBase } from './chartGeometry.js';

export const OUTER_KEY_MIN_R = innerCirleBase;
const OUTER_KEY_MAX_R = innerCirleBase * 2.8;
const OUTER_FALLBACK_MIN_R = innerCirleBase * 0.95;
/** 邊線容許寬度的一半：A 區較寬，其餘區域較窄 */
const EDGE_HALF_WIDTH_A = 7.5;
const EDGE_HALF_WIDTH = 1.5;
/** 與 Canvas 預設 miterLimit 相同 */
const MITER_LIMIT = 10;
/** A / D 判定區域向外延伸倍數（覆蓋至 OUTER_KEY_MAX_R，不影響顯示用多邊形） */
const HIT_OUTER_RADIUS_MULT = 2.6;

const SENSOR_SHAPES = {
    A: [[0.31, 1.0], [0.31, 0.65], [0.15, 0.6]],
    B: [[0.22, 0.53], [0.46, 0.415], [0.45, 0.35], [0, 0.275]],
    D: [[0.167, 1], [0.155, 0.66], [0, 0.732]],
    E: [[0, 0.7], [0.29, 0.585], [0, 0.437]],
};

function buildSensorPoints(type, index, outerRadiusMult = null) {
    // A/B 以按鍵為中心，D/E 位於相鄰按鍵之間
    const base = (type === 'A' || type === 'B') ? index - 2.5 : index - 3;
    const half = SENSOR_SHAPES[type];
    const len = half.length;
    const points = [];
    for (let j = 0; j < len * 2; j++) {
        const idx = (j < len) ? j : (len * 2 - 1 - j);
        const [offset, baseRadiusMult] = half[idx];
        const radiusMult = (outerRadiusMult !== null && idx === 0) ? outerRadiusMult : baseRadiusMult;
        const angle = (base - (j < len ? offset : -offset)) * (Math.PI / 4);
        const radius = innerCirleBase * radiusMult * 1.135;
        points.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
    }
    return points;
}

function buildCenterPoints(mirror) {
    const radius = innerCirleBase * 0.205 * 1.135;
    const pts = [-0.375, -0.375, -0.125, 0.125, 0.375, 0.375].map((turn, i) => [
        Math.cos(Math.PI * turn) * radius - ((i === 0 || i === 5) ? 3 : 0),
        Math.sin(Math.PI * turn) * radius,
    ]);
    return mirror ? pts.map(([x, y]) => [-x, y]) : pts;
}

/**
 * 內圈感應區多邊形（B1~B8、E1~E8、A1~A8、D1~D8、C1、C2）。陣列順序即命中優先序（先 A 再 D，避免跨編號不對稱）。
 * 僅供渲染顯示與基礎幾何參考；A / D 的實際判定範圍於 {@link HIT_SHAPES} 向外延伸至邊緣。
 * @type {ReadonlyArray<{ id: string, type: string, points: number[][] }>}
 */
export const SENSOR_POLYGONS = Object.freeze((() => {
    const list = [];
    for (const type of ['B', 'E', 'A', 'D']) {
        for (let i = 1; i <= 8; i++) {
            list.push(Object.freeze({ id: `${type}${i}`, type, points: buildSensorPoints(type, i) }));
        }
    }
    list.push(Object.freeze({ id: 'C1', type: 'C1', points: buildCenterPoints(false) }));
    list.push(Object.freeze({ id: 'C2', type: 'C2', points: buildCenterPoints(true) }));
    return list;
})());

/**
 * 建立「多邊形邊線加粗」後的涵蓋區塊：每條邊一個矩形、每個外角一個尖角接合面，
 * 等同於 Canvas 以 miter 接合描邊的範圍。
 */
function buildEdgePieces(points, h) {
    const pieces = [];
    const n = points.length;
    const edges = [];
    for (let i = 0; i < n; i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[(i + 1) % n];
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 1e-9) continue;
        const nx = -(by - ay) / len * h;
        const ny = (bx - ax) / len * h;
        edges.push({ ax, ay, bx, by, nx, ny });
        pieces.push([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]);
    }
    for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const f = edges[(i + 1) % edges.length];
        const cross = e.nx * f.ny - e.ny * f.nx;
        if (Math.abs(cross) < 1e-12) continue;
        // 法線朝轉角外側
        const side = cross > 0 ? -1 : 1;
        const n1x = e.nx * side, n1y = e.ny * side;
        const n2x = f.nx * side, n2y = f.ny * side;
        const vx = e.bx, vy = e.by;
        const mx = n1x + n2x, my = n1y + n2y;
        const mLenSq = mx * mx + my * my;
        const piece = [[vx, vy], [vx + n1x, vy + n1y]];
        const tipScale = mLenSq > 1e-12 ? (2 * h * h) / mLenSq : Infinity;
        if (tipScale * Math.sqrt(mLenSq) <= MITER_LIMIT * h) {
            piece.push([vx + mx * tipScale, vy + my * tipScale]);
        }
        piece.push([vx + n2x, vy + n2y]);
        pieces.push(piece);
    }
    return pieces;
}

/** 邊界容差：對稱軸上的座標常恰好落在共用頂點，須穩定視為區域內部 */
const BOUNDARY_EPS = 1e-6;

/**
 * 射線法命中測試；邊界視為內部（與 Canvas isPointInPath 相同）
 */
function isInsidePolygon(points, x, y) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        const dx = xj - xi, dy = yj - yi;
        const px = x - xi, py = y - yi;
        const lenSq = dx * dx + dy * dy;
        const t = lenSq > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq)) : 0;
        const ex = px - dx * t, ey = py - dy * t;
        if (ex * ex + ey * ey <= BOUNDARY_EPS * BOUNDARY_EPS) return true;
        if ((yi > y) !== (yj > y) && x < dx * py / dy + xi) inside = !inside;
    }
    return inside;
}

const HIT_SHAPES = SENSOR_POLYGONS.map(({ id, type, points }) => {
    const hitPoints = (type === 'A' || type === 'D')
        ? buildSensorPoints(type, parseInt(id.slice(1), 10), HIT_OUTER_RADIUS_MULT)
        : points;
    const edges = buildEdgePieces(hitPoints, type === 'A' ? EDGE_HALF_WIDTH_A : EDGE_HALF_WIDTH);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const piece of edges) {
        for (const [px, py] of piece) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
        }
    }
    return { id: type[0] === 'C' ? 'C' : id, isD: type === 'D', points: hitPoints, edges, minX, minY, maxX, maxY };
});

function isInBounds(shape, x, y) {
    return x >= shape.minX - BOUNDARY_EPS && x <= shape.maxX + BOUNDARY_EPS
        && y >= shape.minY - BOUNDARY_EPS && y <= shape.maxY + BOUNDARY_EPS;
}

function getOuterKeyNumber(x, y) {
    let angle = Math.atan2(y, x) + Math.PI / 2;
    if (angle < 0) angle += Math.PI * 2;
    return Math.min(8, Math.floor(angle / (Math.PI / 4)) + 1);
}

/**
 * 取得座標所在的感應區代號（圓盤座標系，原點為圓心）
 * @param {number} x
 * @param {number} y
 * @param {boolean} [ignoreD=false] 是否略過 D 區
 * @param {'A'|'K'} [outerPrefix='A'] 圓盤外側按鍵區的代號前綴；`K` 用於區分實體按鍵
 * @returns {string|null}
 */
export function getSensorAtPoint(x, y, ignoreD = false, outerPrefix = 'A') {
    const r = Math.hypot(x, y);
    if (r > OUTER_KEY_MAX_R) return null;
    if (outerPrefix === 'K' && r >= OUTER_KEY_MIN_R) {
        return outerPrefix + getOuterKeyNumber(x, y);
    }

    for (let i = 0; i < HIT_SHAPES.length; i++) {
        const shape = HIT_SHAPES[i];
        if ((ignoreD && shape.isD) || !isInBounds(shape, x, y)) continue;
        if (isInsidePolygon(shape.points, x, y)) return shape.id;
    }

    // 未落在任何區域內部時，才檢查加粗後的邊線
    for (let i = 0; i < HIT_SHAPES.length; i++) {
        const shape = HIT_SHAPES[i];
        if ((ignoreD && shape.isD) || !isInBounds(shape, x, y)) continue;
        for (let k = 0; k < shape.edges.length; k++) {
            if (isInsidePolygon(shape.edges[k], x, y)) return shape.id;
        }
    }

    if (r >= OUTER_FALLBACK_MIN_R) {
        return outerPrefix + getOuterKeyNumber(x, y);
    }
    return null;
}

const RING_ANGLES_OUTER = Array.from({ length: 8 }, (_, i) => i * (Math.PI / 4));
const RING_ANGLES_MID = Array.from({ length: 4 }, (_, i) => Math.PI / 8 + i * (Math.PI / 2));
const RADIUS_ZONES = ['A', 'B', 'C', 'D', 'E'];

/**
 * 以座標為中心、於半徑範圍內多點取樣所觸及的感應區（手指寬度）
 * @param {number} x
 * @param {number} y
 * @param {number|{A?:number,B?:number,C?:number,D?:number,E?:number}} radius 單一半徑或各區獨立半徑
 * @param {boolean} [ignoreD=false]
 * @param {'A'|'K'} [outerPrefix='A']
 * @returns {Set<string>}
 */
export function getSensorsInRadius(x, y, radius, ignoreD = false, outerPrefix = 'A') {
    const sensors = new Set();
    const centerId = getSensorAtPoint(x, y, ignoreD, outerPrefix);
    if (centerId) sensors.add(centerId);

    const sampleRing = (dist, angles, caps = null) => {
        for (let i = 0; i < angles.length; i++) {
            const id = getSensorAtPoint(x + Math.cos(angles[i]) * dist, y + Math.sin(angles[i]) * dist, ignoreD, outerPrefix);
            if (!id) continue;
            if (caps && dist > (caps[id[0] === 'K' ? 'A' : id[0]] ?? 0) + 1e-6) continue;
            sensors.add(id);
        }
    };

    if (radius && typeof radius === 'object') {
        const caps = {};
        for (const zone of RADIUS_ZONES) caps[zone] = Math.max(0, Number(radius[zone]) || 0);
        const radii = Array.from(new Set(Object.values(caps).filter((v) => v > 0))).sort((a, b) => a - b);
        for (const r of radii) {
            sampleRing(r, RING_ANGLES_OUTER, caps);
            sampleRing(r * 0.55, RING_ANGLES_MID, caps);
        }
        return sensors;
    }

    const r = Number(radius) || 0;
    if (r > 0) {
        sampleRing(r, RING_ANGLES_OUTER);
        sampleRing(r * 0.55, RING_ANGLES_MID);
    }
    return sensors;
}

const _pathSamples = new WeakMap();

/**
 * 沿滑星路徑等距取樣所經過的感應區（略過 D 區），結果依路徑物件快取
 * @param {{ totalLength: number, getPointAt: (t: number) => { x: number, y: number } }} path
 * @returns {Array<{ dist: number, sensorId: string|null }>}
 */
export function getPathSensorSamples(path) {
    const cached = _pathSamples.get(path);
    if (cached) return cached;
    const totalLen = path.totalLength;
    const count = Math.max(20, Math.ceil(totalLen * 0.5));
    const samples = new Array(count + 1);
    // 同一條路徑上落在同一 0.5 單位格內的取樣點共用首個結果。
    // 此規則會影響查表外滑星的判定路徑，更動前須比對既有譜面。
    const cells = new Map();
    for (let i = 0; i <= count; i++) {
        const ratio = i / count;
        const pt = path.getPointAt(ratio);
        const key = `${Math.round(pt.x * 2)},${Math.round(pt.y * 2)}`;
        if (!cells.has(key)) cells.set(key, getSensorAtPoint(pt.x, pt.y, true));
        samples[i] = { dist: ratio * totalLen, sensorId: cells.get(key) };
    }
    _pathSamples.set(path, samples);
    return samples;
}
