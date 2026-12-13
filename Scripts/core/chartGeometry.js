/**
 * chartGeometry.js
 * 幾何座標與軌跡記錄器核心模組（純 JS，零 DOM/瀏覽器 API 依賴）
 * 供主線程與 Web Worker 共享使用
 */

export const scaleBase = 100;
export const innerCirleBase = (() => {
    const innerCirleScale = 0.889;
    return scaleBase * innerCirleScale / 2;
})();

export class PathRecorder {
    constructor() {
        this.segments = [];
        this.totalLength = 0;
        this.currentPoint = { x: 0, y: 0 };
    }

    moveTo(x, y) {
        this.currentPoint = { x, y };
    }

    lineTo(x, y) {
        const x1 = this.currentPoint.x;
        const y1 = this.currentPoint.y;
        const length = Math.sqrt((x - x1) ** 2 + (y - y1) ** 2);

        this.segments.push({
            type: 'line',
            start: { x: x1, y: y1 },
            end: { x, y },
            length: length,
            cumLength: this.totalLength
        });

        this.totalLength += length;
        this.currentPoint = { x, y };
    }

    // startAngle, endAngle 使用弧度 (Radian)
    arc(cx, cy, r, startAngle, endAngle, anticlockwise = false, laps = 0) {
        let diff = endAngle - startAngle;

        // 1. 基礎處理：確保方向與角度差在 2*PI 以內
        if (!anticlockwise && diff <= 0) diff += Math.PI * 2;
        if (anticlockwise && diff >= 0) diff -= Math.PI * 2;

        // 2. 加入額外的圈數
        const extraRotation = Math.PI * 2 * laps;
        if (anticlockwise) {
            diff -= extraRotation; // 逆時針方向，角度差為負值
        } else {
            diff += extraRotation; // 順時針方向，角度差為正值
        }

        const length = Math.abs(diff * r);

        this.segments.push({
            type: 'arc',
            cx, cy, r, startAngle, endAngle,
            diff, // 這裡的 diff 現在包含了總旋轉量
            length,
            cumLength: this.totalLength
        });

        this.totalLength += length;

        // 更新當前點位置
        this.currentPoint = {
            x: cx + r * Math.cos(endAngle),
            y: cy + r * Math.sin(endAngle)
        };
    }

    getPointAt(t) {
        if (this.segments.length === 0) return { ...this.currentPoint, rot: 0 };

        // 邊界處理
        if (t <= 0) t = 0;
        if (t >= 1) t = 1;

        const targetLen = t * this.totalLength;
        const seg = this.segments.find(s => targetLen >= s.cumLength && targetLen <= s.cumLength + s.length)
            || this.segments[this.segments.length - 1];

        const localT = seg.length === 0 ? 1 : (targetLen - seg.cumLength) / seg.length;

        if (seg.type === 'line') {
            const rot = Math.atan2(seg.end.y - seg.start.y, seg.end.x - seg.start.x);
            return {
                x: seg.start.x + (seg.end.x - seg.start.x) * localT,
                y: seg.start.y + (seg.end.y - seg.start.y) * localT,
                rot: rot
            };
        } else if (seg.type === 'arc') {
            const currentAngle = seg.startAngle + seg.diff * localT;
            const rot = currentAngle + (seg.diff > 0 ? Math.PI / 2 : -Math.PI / 2);
            return {
                x: seg.cx + seg.r * Math.cos(currentAngle),
                y: seg.cy + seg.r * Math.sin(currentAngle),
                rot: rot
            };
        }
    }

    lineToArc(cx, cy, r, startAngle) {
        const x = cx + r * Math.cos(startAngle);
        const y = cy + r * Math.sin(startAngle);
        this.lineTo(x, y);
    }

    endTangent() {
        return this.getPointAt(1).rot;
    }
}

export const touchRefPos = {
    A: Array.from({ length: 8 }, (_, i) => {
        const a = (i - 1.5) * Math.PI / 4;
        return {
            x: Math.cos(a) * innerCirleBase * 0.833,
            y: Math.sin(a) * innerCirleBase * 0.833,
            rot: a + Math.PI / 2
        };
    }),
    B: Array.from({ length: 8 }, (_, i) => {
        const a = (i - 1.5) * Math.PI / 4;
        return {
            x: Math.cos(a) * innerCirleBase * 0.458,
            y: Math.sin(a) * innerCirleBase * 0.458,
            rot: a + Math.PI / 2
        };
    }),
    C: [{ x: 0, y: 0, rot: 0 }],
    D: Array.from({ length: 8 }, (_, i) => {
        const a = (i - 2) * Math.PI / 4;
        return {
            x: Math.cos(a) * innerCirleBase * 0.854,
            y: Math.sin(a) * innerCirleBase * 0.854,
            rot: a + Math.PI / 2
        };
    }),
    E: Array.from({ length: 8 }, (_, i) => {
        const a = (i - 2) * Math.PI / 4;
        return {
            x: Math.cos(a) * innerCirleBase * 0.645,
            y: Math.sin(a) * innerCirleBase * 0.645,
            rot: a + Math.PI / 2
        };
    })
};

export const noteRefPos = Array.from({ length: 8 }, (_, i) => {
    const a = (i - 1.5) * Math.PI / 4;
    const rot = a + Math.PI / 2;
    return {
        x: Math.cos(a) * innerCirleBase,
        y: Math.sin(a) * innerCirleBase,
        rot,
        cosRot: Math.cos(rot),
        sinRot: Math.sin(rot)
    };
});

export const visualNoteRefPos = Array.from({ length: 9 }, (_, i) => {
    return {
        x: (4 - i) * innerCirleBase / 4,
    };
});

export function isObject(val) {
    return val !== null && typeof val === 'object';
}

const REFERENCE_BPM = 120;

/**
 * 依據 BPM 標籤列表建立分段線性的「時間 (秒) ↔ 節拍位置 (以 120 BPM 為基準的秒數)」對照表。
 * 使任一拍子或切分在所有 BPM 下於視覺編輯器皆保持固定垂直間距（1 四分音符 = 0.5，1 4/4 小節 = 2.0）。
 * @param {Array<Object>} decodedTags
 * @param {number} [fallbackBpm=120]
 * @returns {Array<{time: number, bpm: number, beatPos: number}>}
 */
export function buildBpmTimeline(decodedTags, fallbackBpm = REFERENCE_BPM) {
    const safeFallback = (Number.isFinite(fallbackBpm) && fallbackBpm > 0) ? fallbackBpm : REFERENCE_BPM;
    const rawBpmTags = [];
    if (Array.isArray(decodedTags)) {
        for (let i = 0; i < decodedTags.length; i++) {
            const tag = decodedTags[i];
            if (tag && tag.type === 'bpm' && Number.isFinite(tag.value) && tag.value > 0 && Number.isFinite(tag.time)) {
                rawBpmTags.push({ time: tag.time, bpm: tag.value });
            }
        }
    }

    if (rawBpmTags.length === 0) {
        return [{ time: 0, bpm: safeFallback, beatPos: 0 }];
    }

    rawBpmTags.sort((a, b) => a.time - b.time);

    // 同時間重複的 BPM 標籤僅保留最後一個
    const deduped = [];
    for (let i = 0; i < rawBpmTags.length; i++) {
        const cur = rawBpmTags[i];
        const prev = deduped[deduped.length - 1];
        if (prev && Math.abs(cur.time - prev.time) < 1e-6) {
            prev.bpm = cur.bpm;
        } else {
            deduped.push({ time: cur.time, bpm: cur.bpm, beatPos: 0 });
        }
    }

    // 若首個 BPM 標籤位於 t > 0（例如首小節前導休止），以首個 BPM 補齊 t = 0 起點
    if (deduped[0].time > 1e-6) {
        deduped.unshift({ time: 0, bpm: deduped[0].bpm, beatPos: 0 });
    }

    deduped[0].beatPos = deduped[0].time * (deduped[0].bpm / REFERENCE_BPM);
    for (let i = 1; i < deduped.length; i++) {
        const prev = deduped[i - 1];
        deduped[i].beatPos = prev.beatPos + (deduped[i].time - prev.time) * (prev.bpm / REFERENCE_BPM);
    }
    return deduped;
}

function findSegmentIndexByField(timeline, value, field) {
    let low = 0;
    let high = timeline.length - 1;
    while (low <= high) {
        const mid = (low + high) >> 1;
        if (timeline[mid][field] <= value) {
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    return Math.max(0, high);
}

/**
 * 將實際時間（秒）轉換為不受 BPM 影響的基準節拍位置
 */
export function timeToBeatPos(timeline, time) {
    if (!Number.isFinite(time)) return 0;
    if (!timeline || timeline.length === 0) return time;
    const idx = findSegmentIndexByField(timeline, time, 'time');
    const seg = timeline[idx];
    return seg.beatPos + (time - seg.time) * (seg.bpm / REFERENCE_BPM);
}

/**
 * 將基準節拍位置反向還原為實際時間（秒）
 */
export function beatPosToTime(timeline, beatPos) {
    if (!Number.isFinite(beatPos)) return 0;
    if (!timeline || timeline.length === 0) return beatPos;
    const idx = findSegmentIndexByField(timeline, beatPos, 'beatPos');
    const seg = timeline[idx];
    return seg.time + (beatPos - seg.beatPos) * (REFERENCE_BPM / seg.bpm);
}

/**
 * 依據節拍視窗半高 (halfBeatSpan) 計算對應的實際時間視窗 [minTime, maxTime]
 */
export function beatWindowToTimeRange(timeline, centerTime, halfBeatSpan) {
    const centerBp = timeToBeatPos(timeline, centerTime);
    const span = Number.isFinite(halfBeatSpan) ? Math.max(0, halfBeatSpan) : 0;
    return {
        minTime: beatPosToTime(timeline, centerBp - span),
        maxTime: beatPosToTime(timeline, centerBp + span),
    };
}

/**
 * 將時間點嚴格吸附至全域切分網格（與 drawGlobalGrid 使用完全相同的 BPM 時間軸與 segStartBp）
 * @param {Array<{time: number, bpm: number, beatPos: number}>} timeline
 * @param {number} time
 * @param {number} [gridDivision=4]
 * @returns {number}
 */
export function quantizeTimeToGrid(timeline, time, gridDivision = 4) {
    const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
    const div = Math.max(1, parseInt(gridDivision, 10) || 4);
    const subBp = 2.0 / div;

    if (!timeline || timeline.length === 0) {
        const bp = safeTime;
        return Math.max(0, Math.round(bp / subBp) * subBp);
    }

    const rawBp = Math.max(0, timeToBeatPos(timeline, safeTime));
    const idx = findSegmentIndexByField(timeline, rawBp, 'beatPos');
    const seg = timeline[idx];
    const nextSeg = timeline[idx + 1];
    const segStartBp = Math.max(0, seg.beatPos);
    const segEndBp = nextSeg ? nextSeg.beatPos : Infinity;

    const kFloor = Math.max(0, Math.floor((rawBp - segStartBp) / subBp));
    const kCeil = Math.max(0, Math.ceil((rawBp - segStartBp) / subBp));

    const bpLow = segStartBp + kFloor * subBp;
    let bpHigh = segStartBp + kCeil * subBp;
    if (bpHigh >= segEndBp - 1e-6 && Number.isFinite(segEndBp)) {
        bpHigh = segEndBp;
    }

    const bestBp = Math.abs(rawBp - bpLow) <= Math.abs(bpHigh - rawBp) ? bpLow : bpHigh;
    return Math.max(0, beatPosToTime(timeline, bestBp));
}
