/**
 * MajdataPlay SlideTables & SlideArea Queue System
 * Reference: TeamMajdata/MajdataPlay (Assets/Scripts/Scenes/Game/Misc/Notes/Slide/SlideTables.cs, SlideArea.cs)
 */

import { touchRefPos, noteRefPos } from '../Scripts/core/chartGeometry.js';

export class SlideArea {
    constructor(areas, isLast = false, isSkippable = true) {
        this.areas = Array.isArray(areas) ? areas : [areas];
        this.isLast = isLast;
        this.isSkippable = isSkippable;
        this._wasOn = false;
        this._wasOff = false;
    }

    get on() {
        return this._wasOn;
    }

    get isFinished() {
        if (this.isLast) {
            return this._wasOn;
        }
        return this._wasOn && this._wasOff;
    }

    check(currentSensors) {
        if (!currentSensors) return;
        let pressed = false;
        for (let i = 0; i < this.areas.length; i++) {
            if (currentSensors.has(this.areas[i])) {
                pressed = true;
                break;
            }
        }
        if (pressed) {
            this._wasOn = true;
        } else {
            if (this._wasOn) {
                this._wasOff = true;
            }
        }
    }

    clone() {
        const area = new SlideArea([...this.areas], this.isLast, this.isSkippable);
        area._wasOn = this._wasOn;
        area._wasOff = this._wasOff;
        return area;
    }
}

/**
 * 將感應區代號依照起始位置偏差 diff 進行模 8 旋轉
 * 例如: rotateSensor('A1', 2) -> 'A3', rotateSensor('C', 2) -> 'C'
 */
export function rotateSensor(sensor, diff) {
    if (!sensor || sensor === 'C') return 'C';
    diff = ((diff % 8) + 8) % 8;
    if (diff === 0) return sensor;

    const group = sensor[0];
    const index = parseInt(sensor.slice(1), 10);
    if (isNaN(index)) return sensor;

    const newIndex = ((index - 1 + diff) % 8) + 1;
    return `${group}${newIndex}`;
}

/**
 * 水平鏡像感應區 (以 1-5 軸線為基準鏡像: 1<->1, 2<->8, 3<->7, 4<->6, 5<->5)
 */
export function mirrorSensor(sensor) {
    if (!sensor || sensor === 'C') return 'C';
    const group = sensor[0];
    const index = parseInt(sensor.slice(1), 10);
    if (isNaN(index)) return sensor;

    // 鏡像對應: 1->1, 2->8, 3->7, 4->6, 5->5, 6->4, 7->3, 8->2
    const mirrorMap = { 1: 1, 2: 8, 3: 7, 4: 6, 5: 5, 6: 4, 7: 3, 8: 2 };
    return `${group}${mirrorMap[index] || index}`;
}

function createArea(areas, isLast = false, isSkippable = true) {
    return { areas: Array.isArray(areas) ? areas : [areas], isLast, isSkippable };
}

// MajdataPlay 標準預定義 SlideTables (皆以起點 head = 1 為基準)
export const PREDEFINED_SLIDE_TABLES = {
    // 圓弧 (順時針: circle2 ~ circle8, circle1)
    circle2: [
        createArea('A1', false, false),
        createArea('A2', true, true)
    ],
    circle3: [
        createArea('A1', false, true),
        createArea('A2', false, false),
        createArea('A3', true, true)
    ],
    circle4: [
        createArea('A1', false, true),
        createArea('A2', false, true),
        createArea('A3', false, true),
        createArea('A4', true, true)
    ],
    circle5: [
        createArea('A1', false, true),
        createArea('A2', false, true),
        createArea('A3', false, true),
        createArea('A4', false, true),
        createArea('A5', true, true)
    ],
    circle6: [
        createArea('A1', false, true),
        createArea('A2', false, true),
        createArea('A3', false, true),
        createArea('A4', false, true),
        createArea('A5', false, true),
        createArea('A6', true, true)
    ],
    circle7: [
        createArea('A1', false, true),
        createArea('A2', false, true),
        createArea('A3', false, true),
        createArea('A4', false, true),
        createArea('A5', false, true),
        createArea('A6', false, true),
        createArea('A7', true, true)
    ],
    circle8: [
        createArea('A1', false, true),
        createArea('A2', false, true),
        createArea('A3', false, true),
        createArea('A4', false, true),
        createArea('A5', false, true),
        createArea('A6', false, true),
        createArea('A7', false, true),
        createArea('A8', true, true)
    ],
    circle1: [
        createArea('A1', false, true),
        createArea('A2', false, true),
        createArea('A3', false, true),
        createArea('A4', false, true),
        createArea('A5', false, true),
        createArea('A6', false, true),
        createArea('A7', false, true),
        createArea('A8', false, true),
        createArea('A1', true, true)
    ],

    // 直線 (line3 ~ line7)
    line3: [
        createArea('A1', false, true),
        createArea(['A2', 'B2'], false, false),
        createArea('A3', true, true)
    ],
    line4: [
        createArea('A1', false, true),
        createArea('B2', false, true),
        createArea('B3', false, true),
        createArea('A4', true, true)
    ],
    line5: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea('B5', false, true),
        createArea('A5', true, true)
    ],
    line6: [
        createArea('A1', false, true),
        createArea('B8', false, true),
        createArea('B7', false, true),
        createArea('A6', true, true)
    ],
    line7: [
        createArea('A1', false, true),
        createArea(['A8', 'B8'], false, false),
        createArea('A7', true, true)
    ],

    // V 字折線 (v1 ~ v8, 經由圓心 C)
    v1: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea('B1', false, true),
        createArea('A1', true, true)
    ],
    v2: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea('B2', false, true),
        createArea('A2', true, true)
    ],
    v3: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea('B3', false, true),
        createArea('A3', true, true)
    ],
    v4: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea('B4', false, true),
        createArea('A4', true, true)
    ],
    v6: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea('B6', false, true),
        createArea('A6', true, true)
    ],
    v7: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea('B7', false, true),
        createArea('A7', true, true)
    ],
    v8: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea('B8', false, true),
        createArea('A8', true, true)
    ],

    // S 字彎線 (1 -> 5)
    s: [
        createArea('A1', false, true),
        createArea('B8', false, true),
        createArea('B7', false, true),
        createArea('C', false, true),
        createArea('B3', false, true),
        createArea('B4', false, true),
        createArea('A5', true, true)
    ],

    // L 字轉角 (L2 ~ L5, 經由 7 轉折)
    L2: [
        createArea('A1', false, true),
        createArea(['B8', 'A8'], false, false),
        createArea('A7', false, true),
        createArea('B8', false, true),
        createArea('B1', false, true),
        createArea('A2', true, true)
    ],
    L3: [
        createArea('A1', false, true),
        createArea(['B8', 'A8'], false, false),
        createArea('A7', false, true),
        createArea('B7', false, true),
        createArea('C', false, true),
        createArea('B3', false, true),
        createArea('A3', true, true)
    ],
    L4: [
        createArea('A1', false, true),
        createArea(['B8', 'A8'], false, false),
        createArea('A7', false, true),
        createArea('B6', false, true),
        createArea('B5', false, true),
        createArea('A4', true, true)
    ],
    L5: [
        createArea('A1', false, true),
        createArea(['B8', 'A8'], false, false),
        createArea('A7', false, true),
        createArea(['B6', 'A6'], false, false),
        createArea('A5', true, true)
    ],

    // P/Q 迴旋 (pq1 ~ pq8)
    pq1: [
        createArea('A1', false, true), createArea('B8', false, true), createArea('B7', false, true),
        createArea('B6', false, true), createArea('B5', false, true), createArea('B4', false, true),
        createArea('B3', false, true), createArea('B2', false, true), createArea('A1', true, true)
    ],
    pq2: [
        createArea('A1', false, true), createArea('B8', false, true), createArea('B7', false, true),
        createArea('B6', false, true), createArea('B5', false, true), createArea('B4', false, true),
        createArea('B3', false, true), createArea('A2', true, true)
    ],
    pq3: [
        createArea('A1', false, true), createArea('B8', false, true), createArea('B7', false, true),
        createArea('B6', false, true), createArea('B5', false, true), createArea('B4', false, true),
        createArea('A3', true, true)
    ],
    pq4: [
        createArea('A1', false, true), createArea('B8', false, true), createArea('B7', false, true),
        createArea('B6', false, true), createArea('B5', false, true), createArea('A4', true, true)
    ],
    pq5: [
        createArea('A1', false, true), createArea('B8', false, true), createArea('B7', false, true),
        createArea('B6', false, true), createArea('A5', true, true)
    ],
    pq6: [
        createArea('A1', false, true), createArea('B8', false, true), createArea('B7', false, true),
        createArea('B6', false, true), createArea('B5', false, true), createArea('B4', false, true),
        createArea('B3', false, true), createArea('B2', false, true), createArea('B1', false, true),
        createArea('B8', false, true), createArea('B7', false, true), createArea('A6', true, true)
    ],
    pq7: [
        createArea('A1', false, true), createArea('B8', false, true), createArea('B7', false, true),
        createArea('B6', false, true), createArea('B5', false, true), createArea('B4', false, true),
        createArea('B3', false, true), createArea('B2', false, true), createArea('B1', false, true),
        createArea('B8', false, true), createArea('A7', true, true)
    ],
    pq8: [
        createArea('A1', false, true), createArea('B8', false, true), createArea('B7', false, true),
        createArea('B6', false, true), createArea('B5', false, true), createArea('B4', false, true),
        createArea('B3', false, true), createArea('B2', false, true), createArea('B1', false, true),
        createArea('A8', true, true)
    ],

    // 雙迴旋 (ppqq1 ~ ppqq8)
    ppqq1: [
        createArea('A1', false, true), createArea('B1', false, true), createArea('C', false, true),
        createArea('B4', false, true), createArea('A3', false, true), createArea('A2', false, true),
        createArea('A1', true, true)
    ],
    ppqq2: [
        createArea('A1', false, true), createArea('B1', false, true), createArea('C', false, true),
        createArea('B4', false, true), createArea('A3', false, true), createArea('A2', true, true)
    ],
    ppqq3: [
        createArea('A1', false, true), createArea('B1', false, true), createArea('C', false, true),
        createArea('B4', false, true), createArea('A3', true, true)
    ],
    ppqq4: [
        createArea('A1', false, true), createArea('B1', false, true), createArea('C', false, true),
        createArea('B4', false, true), createArea('A3', false, true), createArea('A2', false, true),
        createArea('B1', false, true), createArea('C', false, true), createArea('B4', false, true),
        createArea('A4', true, true)
    ],
    ppqq5: [
        createArea('A1', false, true), createArea('B1', false, true), createArea('C', false, true),
        createArea('B4', false, true), createArea('A3', false, true), createArea('A2', false, true),
        createArea('B1', false, true), createArea('C', false, true), createArea('B5', false, true),
        createArea('A5', true, true)
    ],
    ppqq6: [
        createArea('A1', false, true), createArea('B1', false, true), createArea('C', false, true),
        createArea('B4', false, true), createArea('A3', false, true), createArea('A2', false, true),
        createArea('B1', false, true), createArea(['C', 'B8'], false, true),
        createArea(['B7', 'B6'], false, true), createArea('A6', true, true)
    ],
    ppqq7: [
        createArea('A1', false, true), createArea('B1', false, true), createArea('C', false, true),
        createArea('B4', false, true), createArea('A3', false, true), createArea('A2', false, true),
        createArea('B1', false, true), createArea('B8', false, true), createArea('A7', true, true)
    ],
    ppqq8: [
        createArea('A1', false, true), createArea('B1', false, true), createArea('C', false, true),
        createArea('B4', false, true), createArea('A3', false, true), createArea('A2', false, true),
        createArea(['B1', 'A1'], false, true), createArea('A8', true, true)
    ],

    // 扇形滑條預定義表格 (兼容舊版單一隊列引用)
    wifi: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea(['A5', 'B5'], true, true)
    ]
};

// MajdataPlay 標準預定義 Wifi 三分支判定隊列 (基準起點為 1)
// 參考 MajdataPlay: WIFISLIDE_JUDGE_QUEUE (Left, Center, Right)
export const PREDEFINED_WIFI_TABLE = {
    left: [
        createArea('A1', false, true),
        createArea('B8', false, true),
        createArea('B7', false, true),
        createArea(['A6', 'D6'], true, true)
    ],
    center: [
        createArea('A1', false, true),
        createArea('B1', false, true),
        createArea('C', false, true),
        createArea(['A5', 'B5'], true, true)
    ],
    right: [
        createArea('A1', false, true),
        createArea('B2', false, true),
        createArea('B3', false, true),
        createArea(['A4', 'D5'], true, true)
    ]
};

// MajdataPlay SlideTables.cs 官方 Const 停留比例對照表 (Table.Const)
export const PREDEFINED_SLIDE_CONSTANTS = {
    circle2: 0.465,
    circle3: 0.233,
    circle4: 0.155,
    circle5: 0.116,
    circle6: 0.093,
    circle7: 0.078,
    circle8: 0.066,
    circle1: 0.058,
    line3: 0.182,
    line4: 0.19,
    line5: 0.152,
    line6: 0.19,
    line7: 0.182,
    v1: 0.185,
    v2: 0.15,
    v3: 0.158,
    v4: 0.158,
    v6: 0.158,
    v7: 0.158,
    v8: 0.154,
    ppqq1: 0.065,
    ppqq2: 0.086,
    ppqq3: 0.157,
    ppqq4: 0.065,
    ppqq5: 0.065,
    ppqq6: 0.067,
    ppqq7: 0.079,
    ppqq8: 0.0626,
    L2: 0.1,
    L3: 0.104,
    L4: 0.098,
    L5: 0.105,
    s: 0.13,
    pq1: 0.095,
    pq2: 0.112,
    pq3: 0.125,
    pq4: 0.139,
    pq5: 0.16,
    pq6: 0.08,
    pq7: 0.084,
    pq8: 0.0895,
    wifi: 0.16287
};

/**
 * 依據 simai slide 參數與幾何路徑，建構對應的 SlideArea 判定隊列
 * @param {Object} note Slide 音符物件 (包含 pos, slideEnd, slideType, slideMid, path)
 * @param {Object} renderer 繪製器 (供幾何採樣 fallback)
 * @returns {Array<SlideArea>} 判定感應區隊列
 */
export function getSlideJudgeQueue(note, renderer = null) {
    const head = note.pos;
    const end = note.slideEnd;
    const type = note.slideType || '-';
    const mid = note.slideMid;
    const diff = head - 1;

    let baseKey = null;
    let needMirror = false;

    const relEnd = ((end - head + 8) % 8) + 1; // 相對終點 (以 head 為 1)

    switch (type) {
        case '-': // 直線
            if (relEnd >= 3 && relEnd <= 7) {
                baseKey = `line${relEnd}`;
            }
            break;
        case '^': { // 較近弧線
            const c = (end - head + 8) % 8;
            if (c <= 4) {
                baseKey = `circle${relEnd}`;
            } else {
                // 逆時針走，鏡像對稱
                const mirrorEnd = ((head - end + 8) % 8) + 1;
                baseKey = `circle${mirrorEnd}`;
                needMirror = true;
            }
            break;
        }
        case '>': {  // 順時針弧線
            const isReversed = head >= 3 && head <= 6;
            const mirrorEnd = isReversed ? ((head - end + 8) % 8) + 1 : relEnd;
            baseKey = `circle${mirrorEnd}`;
            needMirror = isReversed;
            break;
        }
        case '<': { // 逆時針弧線
            const isReversed = head >= 3 && head <= 6;
            const mirrorEnd = !isReversed ? ((head - end + 8) % 8) + 1 : relEnd;
            baseKey = `circle${mirrorEnd}`;
            needMirror = !isReversed;
            break;
        }
        case 'v': // 經中心 C 的 V 字折線
            if (relEnd >= 1 && relEnd <= 8) {
                baseKey = `v${relEnd}`;
            }
            break;
        case 'V': // 經 mid 點的折線 (L 系列)
            if (mid !== undefined && mid !== null) {
                const relMid = ((mid - head + 8) % 8) + 1;
                if (relMid === 7 && relEnd >= 2 && relEnd <= 5) {
                    baseKey = `L${relEnd}`;
                } else if (relMid === 3) {
                    // 鏡像 L
                    const mirrorRelEnd = ((head - end + 8) % 8) + 1;
                    if (mirrorRelEnd >= 2 && mirrorRelEnd <= 5) {
                        baseKey = `L${mirrorRelEnd}`;
                        needMirror = true;
                    }
                }
            }
            break;
        case 's': // S 形
            baseKey = 's';
            break;
        case 'z': // Z 形 (S 鏡像)
            baseKey = 's';
            needMirror = true;
            break;
        case 'p':
            baseKey = `pq${relEnd}`;
            break;
        case 'q': {
            const mirrorEnd = ((head - end + 8) % 8) + 1;
            baseKey = `pq${mirrorEnd}`;
            needMirror = true;
            break;
        }
        case 'pp': {
            baseKey = `ppqq${relEnd}`;
            break;
        }
        case 'qq': {
            const mirrorEnd = ((head - end + 8) % 8) + 1;
            baseKey = `ppqq${mirrorEnd}`;
            needMirror = true;
            break;
        }
        case 'w': {
            const isChainChild = note && (note.firstSlide === false || !!note.prevSlide);
            const buildBranch = (template) => {
                const queue = [];
                for (let i = 0; i < template.length; i++) {
                    const item = template[i];
                    const mappedAreas = item.areas.map(sensor => {
                        let s = sensor;
                        if (diff !== 0) s = rotateSensor(s, diff);
                        return s;
                    });
                    const isSkippable = (i === 0)
                        ? ((isChainChild && template.length > 2) ? true : false)
                        : item.isSkippable;
                    queue.push(new SlideArea(mappedAreas, item.isLast, isSkippable));
                }
                return queue;
            };

            const leftQueue = buildBranch(PREDEFINED_WIFI_TABLE.left);
            const centerQueue = buildBranch(PREDEFINED_WIFI_TABLE.center);
            const rightQueue = buildBranch(PREDEFINED_WIFI_TABLE.right);

            const queue = centerQueue.slice();
            queue.isWifi = true;
            queue.branches = { left: leftQueue, center: centerQueue, right: rightQueue };
            queue.queues = [leftQueue, centerQueue, rightQueue];
            const tableConst = PREDEFINED_SLIDE_CONSTANTS.wifi ?? 0.16287;
            queue.tableConst = tableConst;
            const meta = { baseKey: 'wifi', relEnd: 5, diff, needMirror: false, type: 'w', head, end, isPredefined: true, isWifi: true, tableConst };
            queue._debugMeta = meta;
            if (note) note._debugMeta = meta;
            return queue;
        }
    }

    // 1. 若找到 MajdataPlay 標準預定義表格，使用標準表格並做旋轉與鏡像
    if (baseKey && PREDEFINED_SLIDE_TABLES[baseKey]) {
        const template = PREDEFINED_SLIDE_TABLES[baseKey];
        const queue = [];
        const isChainChild = note && (note.firstSlide === false || !!note.prevSlide);
        for (let i = 0; i < template.length; i++) {
            const item = template[i];
            const mappedAreas = item.areas.map(sensor => {
                let s = sensor;
                if (needMirror) s = mirrorSensor(s);
                if (diff !== 0) s = rotateSensor(s, diff);
                return s;
            });
            // 僅 3 區以上的連鎖後續段允許跳過與前段終點重疊的起點 (i === 0)；
            // 2 區短滑條 (如 circle2: 3^4^3^4) 起點與所有中繼區 (i > 0) 皆須遵守模板的 isSkippable，
            // 防止同時按壓起終點感應區時直接跳過起點並連鎖吃光整條 Slide
            const isSkippable = (i === 0)
                ? ((isChainChild && template.length > 2) ? true : false)
                : item.isSkippable;
            queue.push(new SlideArea(mappedAreas, item.isLast, isSkippable));
        }
        const tableConst = PREDEFINED_SLIDE_CONSTANTS[baseKey] ?? 0.18;
        queue.tableConst = tableConst;
        const meta = { baseKey, relEnd, diff, needMirror, type, head, end, isPredefined: true, tableConst };
        queue._debugMeta = meta;
        if (note) note._debugMeta = meta;
        return queue;
    }

    // 2. Fallback: 對於自訂形狀或未收錄複合路徑，採用幾何路徑感應器採樣
    const fQueue = fallbackGeometricQueue(note, renderer);
    const tableConst = 0.18;
    fQueue.tableConst = tableConst;
    const meta = { baseKey: null, relEnd, diff, needMirror, type, head, end, isPredefined: false, isFallback: true, tableConst };
    fQueue._debugMeta = meta;
    if (note) note._debugMeta = meta;
    return fQueue;
}

function normalizeSlideSensorId(sensorId) {
    if (!sensorId) return null;
    return sensorId.startsWith('K') ? ('A' + sensorId.slice(1)) : sensorId;
}

function fallbackGeometricQueue(note, renderer) {
    const isChainChild = note && (note.firstSlide === false || !!note.prevSlide);
    const hasTouchSensorLookup = renderer && (
        typeof renderer.getTouchSensorIdAtPoint === 'function' ||
        typeof renderer.getSensorIdAtPoint === 'function'
    );
    if (!hasTouchSensorLookup) {
        return [
            new SlideArea(`A${note.pos}`, false, false),
            new SlideArea(`A${note.slideEnd}`, true, true)
        ];
    }

    const path = note.path;
    if (!path || path.totalLength < 1e-4) {
        return [
            new SlideArea(`A${note.pos}`, false, false),
            new SlideArea(`A${note.slideEnd}`, true, true)
        ];
    }

    const samples = typeof renderer.ensurePathSensorMap === 'function'
        ? renderer.ensurePathSensorMap(path)
        : null;

    const sensorList = [];
    let lastSensor = null;

    if (samples && samples.length > 0) {
        for (let i = 0; i < samples.length; i++) {
            const s = samples[i];
            const sid = normalizeSlideSensorId(s && s.sensorId);
            if (sid && sid !== lastSensor) {
                sensorList.push(sid);
                lastSensor = sid;
            }
        }
    } else {
        const numSamples = Math.max(8, Math.min(24, Math.ceil(path.totalLength * 0.4)));
        const getTouchSensor = typeof renderer.getTouchSensorIdAtPoint === 'function'
            ? (x, y) => renderer.getTouchSensorIdAtPoint(x, y, true)
            : (x, y) => normalizeSlideSensorId(renderer.getSensorIdAtPoint(x, y, true));
        for (let i = 0; i <= numSamples; i++) {
            const pt = path.getPointAt(i / numSamples);
            const sid = getTouchSensor(pt.x, pt.y);
            if (sid && sid !== lastSensor) {
                sensorList.push(sid);
                lastSensor = sid;
            }
        }
    }

    if (sensorList.length === 0) {
        sensorList.push(`A${note.pos}`, `A${note.slideEnd}`);
    }

    const startSkippable = Boolean(isChainChild && sensorList.length > 2);
    const queue = [];
    for (let i = 0; i < sensorList.length; i++) {
        const isLast = (i === sensorList.length - 1);
        const isSkippable = (i === 0) ? startSkippable : true;
        queue.push(new SlideArea(sensorList[i], isLast, isSkippable));
    }
    return queue;
}

function getSlideSensorPoint(sensorId) {
    if (!sensorId || sensorId === 'C' || sensorId === 'C1' || sensorId === 'C2') {
        return { x: 0, y: 0 };
    }
    const group = sensorId[0].toUpperCase();
    const num = parseInt(sensorId.slice(1), 10);
    if (!isNaN(num) && num >= 1 && num <= 8) {
        if (touchRefPos[group] && touchRefPos[group][num - 1]) {
            return touchRefPos[group][num - 1];
        }
        if (group === 'A' && noteRefPos[num - 1]) {
            return noteRefPos[num - 1];
        }
    }
    return { x: 0, y: 0 };
}

function getSlideAreaCenter(area) {
    const ids = area && Array.isArray(area.areas) ? area.areas : [];
    if (ids.length === 0) return { x: 0, y: 0 };
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < ids.length; i++) {
        const pt = getSlideSensorPoint(ids[i]);
        sx += pt.x;
        sy += pt.y;
    }
    return { x: sx / ids.length, y: sy / ids.length };
}

/**
 * 依據 Slide 音符與分支索引取得該分支對應的幾何路徑 (Wi-Fi 支援左/中/右三分支)
 */
export function getSlideBranchPath(note, branchIndex = 0, branchCount = 1) {
    if (!note) return null;
    if (note.isWifi && note.wPaths && branchCount === 3) {
        if (branchIndex === 0) return note.wPaths.w1 || note.path;
        if (branchIndex === 2) return note.wPaths.w2 || note.path;
    }
    return note.path || null;
}

/**
 * 計算 Slide 判定隊列各步驟在路徑上的非線性勻速時間門檻 [0 ... 1]
 * 使模擬手指與電腦自動遊玩依路徑真實弧長勻速推進，且最後一個感應區固定於 progress = 1.0 按下。
 */
export function getSlideStepThresholds(fullQ, path = null) {
    const n = Array.isArray(fullQ) ? fullQ.length : 0;
    if (n <= 1) return [0];
    if (n === 2) return [0, 1];

    if (fullQ._stepThresholds && fullQ._stepThresholdPath === (path || null) && fullQ._stepThresholds.length === n) {
        return fullQ._stepThresholds;
    }

    const centers = new Array(n);
    for (let i = 0; i < n; i++) {
        centers[i] = getSlideAreaCenter(fullQ[i]);
    }

    let thresholds;

    if (path && path.totalLength >= 1e-4 && typeof path.getPointAt === 'function') {
        const sampleCount = Math.max(48, n * 12);
        const pts = new Array(sampleCount + 1);
        for (let k = 0; k <= sampleCount; k++) {
            pts[k] = path.getPointAt(k / sampleCount);
        }

        const stride = sampleCount + 1;
        const dp = new Float64Array(n * stride);
        const prevChoice = new Int16Array(n * stride);
        dp.fill(Infinity);
        prevChoice.fill(-1);

        dp[0] = 0;

        for (let i = 1; i < n - 1; i++) {
            const cx = centers[i].x;
            const cy = centers[i].y;
            const minK = i;
            const maxK = sampleCount - (n - 1 - i);
            const rowOffset = i * stride;
            const prevRowOffset = (i - 1) * stride;

            // 前綴最小值優化：使嚴格單調搜尋 O(n * sampleCount) 完成
            let bestPrevCost = Infinity;
            let bestPrevK = -1;
            for (let k = minK; k <= maxK; k++) {
                const candidatePrevK = k - 1;
                const candidateCost = dp[prevRowOffset + candidatePrevK];
                if (candidateCost < bestPrevCost) {
                    bestPrevCost = candidateCost;
                    bestPrevK = candidatePrevK;
                }
                if (bestPrevK !== -1) {
                    const dx = pts[k].x - cx;
                    const dy = pts[k].y - cy;
                    dp[rowOffset + k] = bestPrevCost + dx * dx + dy * dy;
                    prevChoice[rowOffset + k] = bestPrevK;
                }
            }
        }

        // 終點固定落在 k = sampleCount，從最後一步的合法範圍挑選最佳前驅
        let bestLastPrevK = -1;
        let bestLastCost = Infinity;
        const lastPrevRowOffset = (n - 2) * stride;
        for (let k = n - 2; k <= sampleCount - 1; k++) {
            const cost = dp[lastPrevRowOffset + k];
            if (cost < bestLastCost) {
                bestLastCost = cost;
                bestLastPrevK = k;
            }
        }

        thresholds = new Array(n);
        thresholds[0] = 0;
        thresholds[n - 1] = 1;
        let curK = bestLastPrevK;
        for (let i = n - 2; i >= 1; i--) {
            thresholds[i] = curK / sampleCount;
            curK = prevChoice[i * stride + curK];
        }
    } else {
        // Fallback：無可用路徑時依感應區中心累計歐氏距離比例分配
        const cumDist = new Array(n);
        cumDist[0] = 0;
        for (let i = 1; i < n; i++) {
            const dx = centers[i].x - centers[i - 1].x;
            const dy = centers[i].y - centers[i - 1].y;
            cumDist[i] = cumDist[i - 1] + Math.max(0.01, Math.hypot(dx, dy));
        }
        const total = cumDist[n - 1] || 1;
        thresholds = new Array(n);
        thresholds[0] = 0;
        for (let i = 1; i < n - 1; i++) {
            thresholds[i] = cumDist[i] / total;
        }
        thresholds[n - 1] = 1;
    }

    fullQ._stepThresholds = thresholds;
    fullQ._stepThresholdPath = path || null;
    return thresholds;
}

/**
 * 將線性時間進度 progress ∈ [0, 1] 非線性映射為勻速滑動之感應區步驟索引與區內進度
 * - p < 1.0 時僅推進於 0 .. n-2
 * - p >= 1.0 (Slide 結束時刻) 才按下最後一個感應區 n-1
 */
export function getSlideStepState(fullQ, path, progress) {
    const n = Array.isArray(fullQ) ? fullQ.length : 0;
    const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
    if (n <= 1) {
        return { curIdx: 0, floatIdx: 0, frac: 0, progress: p };
    }
    if (p >= 1) {
        return { curIdx: n - 1, floatIdx: n - 1, frac: 0, progress: 1 };
    }

    const thresholds = getSlideStepThresholds(fullQ, path);
    let curIdx = 0;
    for (let i = n - 2; i >= 0; i--) {
        if (p >= thresholds[i]) {
            curIdx = i;
            break;
        }
    }
    const startP = thresholds[curIdx];
    const endP = thresholds[curIdx + 1];
    const span = Math.max(1e-6, endP - startP);
    const frac = Math.min(0.999999, Math.max(0, (p - startP) / span));
    return {
        curIdx,
        floatIdx: curIdx + frac,
        frac,
        progress: p
    };
}
