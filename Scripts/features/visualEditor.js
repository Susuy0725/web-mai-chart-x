import { simpleToast, popupWindow } from '../helper.js';
import { t } from '../i18n.js';
import { resolveOrCreateCommaAtTime, cleanupSimaiDivisions, scanCommaStates } from './autoDivision.js';
import {
    transformTokenRotate,
    transformTokenVerticalFlip,
    transformTokenHorizontalFlip
} from './noteModifier.js';

/**
 * 去除字串開頭的 BPM、拍號等前綴標籤
 * @param {string} str 
 * @returns {string}
 */
export function stripLeadingTags(str) {
    return str.replace(/^(?:(?:\([^\)]*\))|(?:\{[^\}]*\})|(?:<[^>]*>))+/, '');
}

/**
 * 拆解同時押段落並將無斜線雙押簡寫展開為獨立音符片段
 * @param {string} segment
 * @returns {string[]}
 */
export function splitAndExpandSegmentParts(segment) {
    const trimmed = segment ? segment.trim() : "";
    if (!trimmed) return [];
    const rawParts = trimmed.split('/');
    if (rawParts.length === 1) {
        const part = rawParts[0];
        const clean = stripLeadingTags(part);
        if (/^[1-8]{2}$/.test(clean) && clean[0] !== clean[1]) {
            const leadingTags = part.substring(0, part.length - clean.length);
            return [leadingTags + clean[0], clean[1]];
        }
    }
    return rawParts;
}

/**
 * 在已拆分的同時押陣列中定位目標音符的片段索引
 * @param {string[]} parts
 * @param {Object} note
 * @returns {number}
 */
const SLIDE_SYMBOL_REGEX = /((?:pp)|(?:qq)|[-<>^vpqszVw])/;

function extractBranchSlideSegments(branchStr, fallbackHead = NaN) {
    const withoutBracket = String(branchStr || '').replace(/\[[^\]]*\]/g, '');
    const match = withoutBracket.match(SLIDE_SYMBOL_REGEX);
    if (!match) return [];

    const tokens = withoutBracket.split(SLIDE_SYMBOL_REGEX).filter((_, idx) => idx % 2 === 0);
    const symbols = withoutBracket.match(new RegExp(SLIDE_SYMBOL_REGEX.source, 'g')) || [];
    const headRaw = tokens[0].replace(/[bxm$@?!h]/g, '').trim();
    const firstHead = headRaw ? parseInt(headRaw.slice(-1), 10) : fallbackHead;

    const segments = [];
    for (let j = 0; j < symbols.length; j++) {
        const type = symbols[j];
        const prevClean = tokens[j] ? tokens[j].replace(/[bxm$@?!h]/g, '').trim() : '';
        const head = j === 0 ? firstHead : (prevClean ? parseInt(prevClean.slice(-1), 10) : NaN);
        const nextClean = tokens[j + 1] ? tokens[j + 1].replace(/[bxm$@?!h]/g, '').trim() : '';
        if (!nextClean) continue;
        const end = parseInt(nextClean.slice(-1), 10);
        const mid = nextClean.length > 1 ? parseInt(nextClean.slice(-2, -1), 10) : undefined;
        segments.push({ head, type, mid, end });
    }
    return segments;
}

function doesBranchMatchSlideNote(branchStr, fallbackHead, note) {
    const segs = extractBranchSlideSegments(branchStr, fallbackHead);
    if (segs.length === 0) return false;
    return segs.some(seg => (
        seg.head === note.pos &&
        (note.slideType === undefined || seg.type === note.slideType) &&
        (note.slideEnd === undefined || seg.end === note.slideEnd) &&
        (note.slideMid === undefined || seg.mid === note.slideMid)
    ));
}

export function findSlideStarBranchIndex(cleanToken, note) {
    if (!cleanToken || !cleanToken.includes('*')) return 0;
    const branches = cleanToken.split('*');
    const headMatch = stripLeadingTags(branches[0]).match(/^(\d+)/);
    const fallbackHead = headMatch ? parseInt(headMatch[1], 10) : note?.pos;

    if (note) {
        const idxExact = branches.findIndex(b => doesBranchMatchSlideNote(b, fallbackHead, note));
        if (idxExact !== -1) return idxExact;

        if (note.slideEnd !== undefined) {
            const idxEnd = branches.findIndex(b =>
                extractBranchSlideSegments(b, fallbackHead).some(seg => seg.end === note.slideEnd)
            );
            if (idxEnd !== -1) return idxEnd;
        }
    }
    return 0;
}

export function findNotePartIndex(parts, note) {
    if (!Array.isArray(parts) || !note) return -1;
    const lane = note.pos;
    const isTouch = (note.type === 'touch' || Boolean(note.touchPos));

    const isSlide = (note.type === 'slide' || Boolean(note.isSlide));
    if (isSlide && !isTouch && (note.slideEnd !== undefined || note.slideType !== undefined)) {
        const exactSlideIdx = parts.findIndex(p => {
            const clean = stripLeadingTags(p);
            const headMatch = clean.match(/^(\d+)/);
            const fallbackHead = headMatch ? parseInt(headMatch[1], 10) : lane;
            return clean.split('*').some(b => doesBranchMatchSlideNote(b, fallbackHead, note));
        });
        if (exactSlideIdx !== -1) return exactSlideIdx;
    }

    let partIndex = parts.findIndex(p => {
        const clean = stripLeadingTags(p);
        if (isTouch) {
            if (note.touchPos === 'C') return clean.startsWith('C');
            if (note.touchPos && note.pos) return clean.startsWith(note.touchPos + note.pos);
            return /^[A-E]\d|C/i.test(clean);
        }
        if (!clean.startsWith(String(lane))) return false;
        const isHold = (note.type === 'hold' || Boolean(note.isHold));
        const hasSlideChar = /[-<>^vpqszVw]|(?:pp)|(?:qq)/.test(clean);
        const hasHoldChar = clean.includes('h');
        if (isSlide) return hasSlideChar;
        if (note.isStar) return hasSlideChar;
        if (isHold) return hasHoldChar && !hasSlideChar;
        return !hasSlideChar && !hasHoldChar;
    });

    if (partIndex === -1 && !isTouch) {
        partIndex = parts.findIndex(p => stripLeadingTags(p).startsWith(String(lane)));
    }
    return partIndex;
}

/**
 * 從片段陣列移除指定索引之音符，完整保留前導標籤 (`(bpm)`, `{div}`, `<...>`)
 */
function removePartPreservingTags(parts, partIndex) {
    const targetPart = parts[partIndex];
    const clean = stripLeadingTags(targetPart);
    const leadingTags = targetPart.substring(0, targetPart.length - clean.length);

    if (leadingTags) {
        if (parts.length === 1) {
            parts[0] = leadingTags;
        } else if (partIndex + 1 < parts.length) {
            parts[partIndex + 1] = leadingTags + parts[partIndex + 1];
            parts.splice(partIndex, 1);
        } else if (partIndex > 0) {
            parts[partIndex - 1] = leadingTags + parts[partIndex - 1];
            parts.splice(partIndex, 1);
        }
    } else {
        parts.splice(partIndex, 1);
    }
}

export function parseTouchLaneToken(lane) {
    if (typeof lane !== 'string' || !lane.startsWith('TOUCH:')) return null;
    const parts = lane.split(':');
    const group = String(parts[1] || 'A').toUpperCase();
    const pos = Math.max(1, Math.min(8, parseInt(parts[2], 10) || 1));
    const prefix = (group === 'C') ? 'C' : `${group}${pos}`;
    return { group, pos, prefix };
}

function matchesTouchPrefix(clean, parsedTouch) {
    const upper = String(clean || '').toUpperCase();
    if (!parsedTouch) return /^[A-E]\d|C/i.test(upper);
    if (parsedTouch.group === 'C') return upper.startsWith('C');
    return upper.startsWith(parsedTouch.prefix);
}

/**
 * 將單個乾淨音符字串（不含前導標籤）平移至目標軌道；Touch 可於指定感應區前綴更新或保留原感應區，Slide 等比旋轉所有鍵位數字
 * @param {string} cleanToken
 * @param {number|string} oldLane
 * @param {number|string} targetLane
 * @returns {string}
 */
export function shiftNoteTokenLane(cleanToken, oldLane, targetLane) {
    if (!cleanToken) return cleanToken;
    const peeled = peelNoteStructure(cleanToken);
    const parsedTouch = parseTouchLaneToken(targetLane);
    if (peeled.isTouch || targetLane === 'T' || parsedTouch) {
        if (parsedTouch && peeled.isTouch) {
            peeled.pos = parsedTouch.prefix;
            return rebuildPeeledNote(peeled);
        }
        return cleanToken;
    }

    const fromPos = parseInt(oldLane, 10);
    const toPos = parseInt(targetLane, 10);
    if (isNaN(toPos) || toPos < 1 || toPos > 8) return cleanToken;
    if (peeled.type !== 'slide') {
        peeled.pos = String(toPos);
        return rebuildPeeledNote(peeled);
    }

    const validFrom = (!isNaN(fromPos) && fromPos >= 1 && fromPos <= 8) ? fromPos : (parseInt(peeled.headLane, 10) || toPos);
    const delta = ((toPos - validFrom) % 8 + 8) % 8;
    if (delta === 0) return cleanToken;

    // 僅替換中括號 [...] 外的鍵位數字 1..8，避免改動滑星時長如 [4:1]
    let out = '';
    let inBracket = false;
    for (let i = 0; i < cleanToken.length; i++) {
        const ch = cleanToken[i];
        if (ch === '[') inBracket = true;
        else if (ch === ']') inBracket = false;

        if (!inBracket && ch >= '1' && ch <= '8') {
            out += String(((Number(ch) - 1 + delta) % 8) + 1);
        } else {
            out += ch;
        }
    }
    return out;
}

/**
 * 在 rawData / dataIndexToTime 上批次移動多個音符至新的時間與軌道並自動重算 `{}` 切分
 */
export function moveNotesInSimai({
    rawData,
    dataIndexToTime,
    moves,
    quantizeTime = null,
    gridDivision = 4,
    defaultBpm = 60
}) {
    let raw = Array.isArray(rawData) ? [...rawData] : [];
    let times = Array.isArray(dataIndexToTime) ? [...dataIndexToTime] : [];
    if (!Array.isArray(moves) || moves.length === 0) {
        return { rawData: raw, dataIndexToTime: times, movedTargets: [] };
    }

    const extracted = [];
    const seenKeys = new Set();

    for (const m of moves) {
        const note = m?.note;
        if (!note) continue;
        const commaIndex = note.index;
        if (commaIndex === undefined || commaIndex === null || commaIndex < 0 || commaIndex >= raw.length) continue;

        const rawSeg = raw[commaIndex] || '';
        const segment = rawSeg.trim();
        if (!segment || segment.startsWith('||')) continue;

        const parts = splitAndExpandSegmentParts(segment);
        const partIndex = findNotePartIndex(parts, note);
        if (partIndex === -1) continue;

        const dedupeKey = `${commaIndex}:${partIndex}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const cleanToken = stripLeadingTags(parts[partIndex]);
        if (!cleanToken) continue;

        const isTouch = (note.type === 'touch' || Boolean(note.touchPos));
        const parsedTouchTarget = isTouch ? parseTouchLaneToken(m.targetLane) : null;
        const origLane = isTouch ? 'T' : note.pos;
        const targetLane = isTouch
            ? (parsedTouchTarget ? m.targetLane : 'T')
            : (Math.max(1, Math.min(8, parseInt(m.targetLane, 10) || origLane)));
        const shiftedClean = shiftNoteTokenLane(cleanToken, origLane, targetLane);

        const rawTargetTime = Math.max(0, Number(m.targetTime) || 0);
        const snappedTime = (typeof quantizeTime === 'function')
            ? (quantizeTime(rawTargetTime) ?? rawTargetTime)
            : rawTargetTime;

        extracted.push({
            commaIndex,
            partIndex,
            isTouch,
            parsedTouchTarget,
            note,
            shiftedClean,
            targetLane,
            targetTime: snappedTime
        });
    }

    if (extracted.length === 0) {
        return { rawData: raw, dataIndexToTime: times, movedTargets: [] };
    }

    // 1. 依逗號區塊由後往前移除原始音符，保留各段落原本的前導空白與標籤
    const byComma = new Map();
    for (const item of extracted) {
        if (!byComma.has(item.commaIndex)) byComma.set(item.commaIndex, []);
        byComma.get(item.commaIndex).push(item.partIndex);
    }

    for (const [commaIndex, partIndices] of byComma.entries()) {
        const rawSeg = raw[commaIndex] || '';
        const leadingWs = (rawSeg.match(/^(\s*)/) || ['', ''])[1];
        const parts = splitAndExpandSegmentParts(rawSeg.trim());
        partIndices.sort((a, b) => b - a);
        for (const idx of partIndices) {
            if (idx >= 0 && idx < parts.length) {
                removePartPreservingTags(parts, idx);
            }
        }
        raw[commaIndex] = leadingWs + parts.join('/');
    }

    // 2. 先合併清除移動後留下的空餘細分
    const postDelete = cleanupSimaiDivisions(raw, times, defaultBpm);
    raw = postDelete.rawData;
    times = postDelete.dataIndexToTime || times;

    // 3. 依序插入至目標時間與軌道
    const movedTargets = [];
    for (const item of extracted) {
        const loc = resolveOrCreateCommaAtTime({
            rawData: raw,
            dataIndexToTime: times,
            targetTime: item.targetTime,
            gridDivision,
            defaultBpm
        });
        raw = loc.rawData;
        times = loc.dataIndexToTime;
        const destIdx = loc.index;
        if (destIdx === null || destIdx === undefined) continue;

        const rawSeg = raw[destIdx] || '';
        const leadingWs = (rawSeg.match(/^(\s*)/) || ['', ''])[1];
        const segment = rawSeg.trim();
        if (segment.startsWith('||')) continue;

        const destParts = splitAndExpandSegmentParts(segment);
        const dupIdx = destParts.findIndex(p => {
            const clean = stripLeadingTags(p);
            if (item.isTouch) {
                if (item.parsedTouchTarget) return matchesTouchPrefix(clean, item.parsedTouchTarget);
                if (item.note.touchPos === 'C') return clean.startsWith('C');
                if (item.note.touchPos && item.note.pos) return clean.startsWith(item.note.touchPos + item.note.pos);
                return false;
            }
            return clean.startsWith(String(item.targetLane));
        });

        if (dupIdx !== -1) {
            const clean = stripLeadingTags(destParts[dupIdx]);
            const leadingTags = destParts[dupIdx].substring(0, destParts[dupIdx].length - clean.length);
            destParts[dupIdx] = leadingTags + item.shiftedClean;
            raw[destIdx] = leadingWs + destParts.join('/');
        } else {
            const cleanNotePart = stripLeadingTags(segment);
            raw[destIdx] = leadingWs + (cleanNotePart === '' ? `${segment}${item.shiftedClean}` : `${segment}/${item.shiftedClean}`);
        }

        movedTargets.push({
            time: item.targetTime,
            pos: item.isTouch ? (item.parsedTouchTarget ? item.parsedTouchTarget.pos : item.note.pos) : item.targetLane,
            touchPos: item.parsedTouchTarget ? item.parsedTouchTarget.group : (item.note.touchPos || null),
            type: item.note.type
        });
    }

    // 4. 最終自動簡化 `{}` 切分標籤
    const finalRes = cleanupSimaiDivisions(raw, times, defaultBpm);
    return {
        rawData: finalRes.rawData,
        dataIndexToTime: finalRes.dataIndexToTime || times,
        movedTargets
    };
}

function timeToBeatsFromStates(states, targetTime, defaultBpm = 60) {
    const safeBpm = (Number.isFinite(defaultBpm) && defaultBpm > 0) ? defaultBpm : 60;
    const tVal = Number(targetTime) || 0;
    if (!Array.isArray(states) || states.length === 0) {
        return tVal * (safeBpm / 60);
    }
    const firstStart = states[0].startTime;
    if (tVal <= firstStart) {
        const bpm0 = (Number.isFinite(states[0].enterBpm) && states[0].enterBpm > 0)
            ? states[0].enterBpm
            : ((Number.isFinite(states[0].exitBpm) && states[0].exitBpm > 0) ? states[0].exitBpm : safeBpm);
        return (tVal - firstStart) * (bpm0 / 60);
    }
    let accBeats = 0;
    for (let i = 0; i < states.length; i++) {
        const st = states[i];
        const blockStart = st.startTime;
        const blockEnd = (i + 1 < states.length) ? states[i + 1].startTime : (st.startTime + st.duration);
        const bpm = (Number.isFinite(st.exitBpm) && st.exitBpm > 0) ? st.exitBpm : safeBpm;
        if (tVal <= blockEnd || i === states.length - 1) {
            return accBeats + Math.max(0, tVal - blockStart) * (bpm / 60);
        }
        accBeats += Math.max(0, blockEnd - blockStart) * (bpm / 60);
    }
    return accBeats;
}

function beatsToTimeFromStates(states, targetBeat, defaultBpm = 60) {
    const safeBpm = (Number.isFinite(defaultBpm) && defaultBpm > 0) ? defaultBpm : 60;
    const bVal = Number(targetBeat) || 0;
    if (!Array.isArray(states) || states.length === 0) {
        return Math.max(0, bVal * (60 / safeBpm));
    }
    if (bVal <= 0) {
        const bpm0 = (Number.isFinite(states[0].enterBpm) && states[0].enterBpm > 0)
            ? states[0].enterBpm
            : ((Number.isFinite(states[0].exitBpm) && states[0].exitBpm > 0) ? states[0].exitBpm : safeBpm);
        return Math.max(0, states[0].startTime + bVal * (60 / bpm0));
    }
    let accBeats = 0;
    for (let i = 0; i < states.length; i++) {
        const st = states[i];
        const blockStart = st.startTime;
        const blockEnd = (i + 1 < states.length) ? states[i + 1].startTime : (st.startTime + st.duration);
        const bpm = (Number.isFinite(st.exitBpm) && st.exitBpm > 0) ? st.exitBpm : safeBpm;
        const segBeats = Math.max(0, blockEnd - blockStart) * (bpm / 60);
        if (bVal <= accBeats + segBeats + 1e-9 || i === states.length - 1) {
            return Math.max(0, blockStart + (bVal - accBeats) * (60 / bpm));
        }
        accBeats += segBeats;
    }
    return Math.max(0, states[states.length - 1].startTime);
}

function beatOffsetToTimeFromStates(states, anchorTime, deltaBeats, defaultBpm = 60) {
    const anchorBeat = timeToBeatsFromStates(states, anchorTime, defaultBpm);
    return beatsToTimeFromStates(states, anchorBeat + (Number(deltaBeats) || 0), defaultBpm);
}

/**
 * 從 rawData / dataIndexToTime 擷取指定音符集合的剪貼簿資料（依相對拍數與時間偏移保存）
 */
export function copyNotesFromSimai({ rawData, dataIndexToTime, notes, defaultBpm = 60 }) {
    const raw = Array.isArray(rawData) ? rawData : [];
    const times = Array.isArray(dataIndexToTime) ? dataIndexToTime : [];
    const list = Array.isArray(notes) ? notes : (notes instanceof Set ? Array.from(notes) : (notes ? [notes] : []));
    if (list.length === 0) return { items: [], count: 0, minTime: 0, minBeat: 0 };

    const states = scanCommaStates(raw, times, defaultBpm);
    const rawItems = [];
    const seenKeyToItem = new Map();

    for (const note of list) {
        if (!note) continue;
        const commaIndex = note.index;
        if (commaIndex === undefined || commaIndex === null || commaIndex < 0 || commaIndex >= raw.length) continue;

        const segment = (raw[commaIndex] || '').trim();
        if (!segment || segment.startsWith('||')) continue;

        const parts = splitAndExpandSegmentParts(segment);
        const partIndex = findNotePartIndex(parts, note);
        if (partIndex === -1) continue;

        const noteMeta = {
            pos: note.pos,
            touchPos: note.touchPos || null,
            type: note.type,
            hitPart: note.hitPart,
            slideEnd: note.slideEnd,
            slideMid: note.slideMid,
            slideType: note.slideType,
            slideDelay: note.slideDelay,
            chainIndex: note.chainIndex
        };

        const dedupeKey = `${commaIndex}:${partIndex}`;
        const existingItem = seenKeyToItem.get(dedupeKey);
        if (existingItem) {
            existingItem.origNoteMetas.push(noteMeta);
            continue;
        }

        const cleanToken = stripLeadingTags(parts[partIndex]);
        if (!cleanToken) continue;

        const isTouch = (note.type === 'touch' || Boolean(note.touchPos));
        const stateStart = states[commaIndex]?.startTime;
        const itemTime = (typeof note.time === 'number' && Number.isFinite(note.time))
            ? note.time
            : ((typeof stateStart === 'number' && Number.isFinite(stateStart))
                ? stateStart
                : ((typeof times[commaIndex] === 'number' && Number.isFinite(times[commaIndex])) ? times[commaIndex] : 0));
        const itemBeat = timeToBeatsFromStates(states, itemTime, defaultBpm);

        const itemObj = {
            time: itemTime,
            beat: itemBeat,
            isTouch,
            origPos: note.pos,
            lane: isTouch ? 'T' : note.pos,
            touchPos: note.touchPos || null,
            type: note.type,
            cleanToken,
            origNoteMeta: noteMeta,
            origNoteMetas: [noteMeta]
        };
        seenKeyToItem.set(dedupeKey, itemObj);
        rawItems.push(itemObj);
    }

    if (rawItems.length === 0) {
        return { items: [], count: 0, minTime: 0, minBeat: 0 };
    }

    const minTime = Math.min(...rawItems.map(item => item.time));
    const minBeat = Math.min(...rawItems.map(item => item.beat));
    const items = rawItems
        .map(item => ({
            ...item,
            deltaTime: Math.max(0, item.time - minTime),
            deltaBeats: Math.max(0, item.beat - minBeat)
        }))
        .sort((a, b) => a.deltaBeats - b.deltaBeats);

    return {
        items,
        count: items.length,
        minTime,
        minBeat
    };
}

function groupClipboardItemsByBeat(clipboardItems) {
    const groups = [];
    for (const item of clipboardItems) {
        if (!item?.cleanToken) continue;
        const useBeats = Number.isFinite(item.deltaBeats);
        const offsetVal = useBeats ? item.deltaBeats : (Number(item.deltaTime) || 0);
        const last = groups[groups.length - 1];
        if (last && last.useBeats === useBeats && Math.abs((useBeats ? last.deltaBeats : last.deltaTime) - offsetVal) <= 1e-5) {
            last.items.push(item);
        } else {
            groups.push({
                useBeats,
                deltaBeats: useBeats ? offsetVal : 0,
                deltaTime: useBeats ? (Number(item.deltaTime) || 0) : offsetVal,
                items: [item]
            });
        }
    }
    return groups;
}

function findPasteDuplicateIndex(destParts, item) {
    const meta0 = item.origNoteMeta || {};
    const itemType = meta0.type || item.type || 'tap';
    return destParts.findIndex(p => {
        const clean = stripLeadingTags(p);
        if (!clean) return false;
        if (item.isTouch) {
            if (item.touchPos === 'C') return clean.startsWith('C');
            if (item.touchPos && item.origPos) return clean.startsWith(item.touchPos + item.origPos);
            return false;
        }
        if (!clean.startsWith(String(item.lane))) return false;
        const hasSlideChar = /[-<>^vpqszVw]|(?:pp)|(?:qq)/.test(clean);
        const hasHoldChar = clean.includes('h');
        if (itemType === 'slide') {
            if (!hasSlideChar) return false;
            if (meta0.slideEnd !== undefined || meta0.slideType !== undefined) {
                const headMatch = clean.match(/^(\d+)/);
                const fallbackHead = headMatch ? parseInt(headMatch[1], 10) : item.lane;
                return clean.split('*').some(b => doesBranchMatchSlideNote(b, fallbackHead, {
                    pos: meta0.pos ?? item.origPos ?? item.lane,
                    slideType: meta0.slideType,
                    slideEnd: meta0.slideEnd,
                    slideMid: meta0.slideMid
                }));
            }
            return true;
        }
        if (itemType === 'hold') return hasHoldChar && !hasSlideChar;
        return !hasSlideChar && !hasHoldChar;
    });
}

function mergeItemsIntoSegment(rawSeg, items) {
    const leadingWs = (rawSeg.match(/^(\s*)/) || ['', ''])[1];
    const segment = rawSeg.trim();
    if (segment.startsWith('||')) {
        return { skipped: true, segment: rawSeg };
    }

    let destParts = splitAndExpandSegmentParts(segment);
    let hasNotes = stripLeadingTags(segment) !== '';

    for (const item of items) {
        if (!hasNotes) {
            destParts = [`${segment}${item.cleanToken}`];
            hasNotes = true;
            continue;
        }
        const dupIdx = findPasteDuplicateIndex(destParts, item);
        if (dupIdx !== -1) {
            const clean = stripLeadingTags(destParts[dupIdx]);
            const leadingTags = destParts[dupIdx].substring(0, destParts[dupIdx].length - clean.length);
            destParts[dupIdx] = leadingTags + item.cleanToken;
        } else {
            destParts.push(item.cleanToken);
        }
    }

    return {
        skipped: false,
        segment: leadingWs + destParts.join('/')
    };
}

/**
 * 將剪貼簿中的音符貼上至 anchorTime（以拍點分組、單次掃描規劃目標時間、逐拍批次合併寫入）
 */
export function pasteNotesInSimai({
    rawData,
    dataIndexToTime,
    clipboardItems,
    anchorTime,
    quantizeTime = null,
    gridDivision = 4,
    defaultBpm = 60
}) {
    let raw = Array.isArray(rawData) ? [...rawData] : [];
    let times = Array.isArray(dataIndexToTime) ? [...dataIndexToTime] : [];
    if (!Array.isArray(clipboardItems) || clipboardItems.length === 0) {
        return { rawData: raw, dataIndexToTime: times, pastedTargets: [], skippedCount: 0 };
    }

    const rawAnchor = Math.max(0, Number(anchorTime) || 0);
    const snappedAnchor = (typeof quantizeTime === 'function')
        ? (quantizeTime(rawAnchor) ?? rawAnchor)
        : rawAnchor;
    const initStates = scanCommaStates(raw, times, defaultBpm);
    const effectiveAnchor = (initStates.length > 0 && snappedAnchor < initStates[0].startTime)
        ? initStates[0].startTime
        : snappedAnchor;

    const groups = groupClipboardItemsByBeat(clipboardItems).map(group => ({
        ...group,
        targetTime: group.useBeats
            ? beatOffsetToTimeFromStates(initStates, effectiveAnchor, group.deltaBeats, defaultBpm)
            : Math.max(0, effectiveAnchor + group.deltaTime)
    }));

    const pastedTargets = [];
    let skippedCount = 0;

    for (const group of groups) {
        const loc = resolveOrCreateCommaAtTime({
            rawData: raw,
            dataIndexToTime: times,
            targetTime: group.targetTime,
            gridDivision,
            defaultBpm
        });
        raw = loc.rawData;
        times = loc.dataIndexToTime;
        const destIdx = loc.index;
        if (destIdx === null || destIdx === undefined) continue;

        const merged = mergeItemsIntoSegment(raw[destIdx] || '', group.items);
        if (merged.skipped) {
            skippedCount += group.items.length;
            continue;
        }
        raw[destIdx] = merged.segment;

        const actualTime = (typeof times[destIdx] === 'number' && Number.isFinite(times[destIdx]))
            ? times[destIdx]
            : group.targetTime;
        for (const item of group.items) {
            const meta0 = item.origNoteMeta || {};
            const metas = Array.isArray(item.origNoteMetas) && item.origNoteMetas.length > 0
                ? item.origNoteMetas
                : [meta0];
            for (const meta of metas) {
                pastedTargets.push({
                    time: actualTime,
                    pos: meta.pos ?? item.origPos ?? item.lane,
                    touchPos: item.touchPos || null,
                    type: meta.type || item.type || 'tap',
                    hitPart: meta.hitPart,
                    slideEnd: meta.slideEnd,
                    slideMid: meta.slideMid,
                    slideType: meta.slideType,
                    slideDelay: meta.slideDelay,
                    chainIndex: meta.chainIndex
                });
            }
        }
    }

    if (pastedTargets.length === 0) {
        return { rawData: raw, dataIndexToTime: times, pastedTargets: [], skippedCount };
    }

    const finalRes = cleanupSimaiDivisions(raw, times, defaultBpm);
    return {
        rawData: finalRes.rawData,
        dataIndexToTime: finalRes.dataIndexToTime || times,
        pastedTargets,
        skippedCount
    };
}

const VISUAL_VERTICAL_DE_MAP = { 1: 5, 2: 4, 3: 3, 4: 2, 5: 1, 6: 8, 7: 7, 8: 6 };
const VISUAL_HORIZONTAL_DE_MAP = { 1: 1, 2: 8, 3: 7, 4: 6, 5: 5, 6: 4, 7: 3, 8: 2 };

function mapNoteLaneByTransform(laneVal, touchPos, kind, direction = 1) {
    if (touchPos === 'C') return laneVal;
    const n = parseInt(laneVal, 10);
    if (Number.isNaN(n) || n < 1 || n > 8) return laneVal;
    if (kind === 'rotate') {
        return (((n - 1 + direction) % 8) + 8) % 8 + 1;
    }
    const isDE = touchPos === 'D' || touchPos === 'E';
    if (kind === 'flipV') {
        return isDE ? VISUAL_VERTICAL_DE_MAP[n] : (((12 - n) % 8) + 1);
    }
    if (kind === 'flipH') {
        return isDE ? VISUAL_HORIZONTAL_DE_MAP[n] : (((8 - n) % 8) + 1);
    }
    return laneVal;
}

function mapSlideTypeByTransform(slideType, origHeadPos, newHeadPos, kind) {
    if (!slideType) return slideType;
    if (kind === 'flipV') {
        if (slideType === 'p') return 'q';
        if (slideType === 'q') return 'p';
        if (slideType === 'pp') return 'qq';
        if (slideType === 'qq') return 'pp';
        return slideType;
    }
    if (kind === 'flipH') {
        if (slideType === 'p') return 'q';
        if (slideType === 'q') return 'p';
        if (slideType === 'pp') return 'qq';
        if (slideType === 'qq') return 'pp';
        if (slideType === 's') return 'z';
        if (slideType === 'z') return 's';
        if (slideType === '<') return '>';
        if (slideType === '>') return '<';
        return slideType;
    }
    if (kind === 'rotate' && (slideType === '<' || slideType === '>')) {
        const oldN = parseInt(origHeadPos, 10);
        const newN = parseInt(newHeadPos, 10);
        if (!Number.isNaN(oldN) && !Number.isNaN(newN)) {
            const oldFlip = oldN >= 3 && oldN <= 6;
            const newFlip = newN >= 3 && newN <= 6;
            if (oldFlip !== newFlip) {
                return slideType === '<' ? '>' : '<';
            }
        }
    }
    return slideType;
}

/**
 * 對視覺化選取的音符集合套用旋轉或反轉，並回傳供重新對齊選取的目標資訊
 */
export function transformNotesInSimai({ rawData, notes, kind, direction = 1 }) {
    const raw = Array.isArray(rawData) ? [...rawData] : [];
    const list = Array.isArray(notes) ? notes : (notes instanceof Set ? Array.from(notes) : (notes ? [notes] : []));
    if (list.length === 0) {
        return { rawData: raw, changedCount: 0, transformedTargets: [] };
    }

    const transformToken = (token) => {
        if (kind === 'rotate') return transformTokenRotate(token, direction);
        if (kind === 'flipV') return transformTokenVerticalFlip(token);
        if (kind === 'flipH') return transformTokenHorizontalFlip(token);
        return token;
    };

    const byComma = new Map();
    const seenKeys = new Set();

    for (const note of list) {
        if (!note) continue;
        const commaIndex = note.index;
        if (commaIndex === undefined || commaIndex === null || commaIndex < 0 || commaIndex >= raw.length) continue;

        const segment = (raw[commaIndex] || '').trim();
        if (!segment || segment.startsWith('||')) continue;

        const parts = splitAndExpandSegmentParts(segment);
        const partIndex = findNotePartIndex(parts, note);
        if (partIndex === -1) continue;

        const dedupeKey = `${commaIndex}:${partIndex}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        if (!byComma.has(commaIndex)) byComma.set(commaIndex, []);
        byComma.get(commaIndex).push(partIndex);
    }

    if (byComma.size === 0) {
        return { rawData: raw, changedCount: 0, transformedTargets: [] };
    }

    let changedCount = 0;
    for (const [commaIndex, partIndices] of byComma.entries()) {
        const rawSeg = raw[commaIndex] || '';
        const leadingWs = (rawSeg.match(/^(\s*)/) || ['', ''])[1];
        const parts = splitAndExpandSegmentParts(rawSeg.trim());
        for (const partIndex of partIndices) {
            if (partIndex < 0 || partIndex >= parts.length) continue;
            const origPart = parts[partIndex];
            const clean = stripLeadingTags(origPart);
            if (!clean) continue;
            const leadingTags = origPart.substring(0, origPart.length - clean.length);
            const transformedClean = transformToken(clean);
            if (transformedClean !== clean) {
                parts[partIndex] = leadingTags + transformedClean;
                changedCount++;
            }
        }
        raw[commaIndex] = leadingWs + parts.join('/');
    }

    const transformedTargets = list.map((note) => {
        const touchPos = note.touchPos || null;
        const newPos = mapNoteLaneByTransform(note.pos, touchPos, kind, direction);
        const isTouch = (note.type === 'touch' || Boolean(touchPos));
        return {
            time: note.time,
            pos: newPos,
            touchPos,
            type: note.type,
            hitPart: note.hitPart,
            slideEnd: isTouch ? note.slideEnd : mapNoteLaneByTransform(note.slideEnd, null, kind, direction),
            slideMid: isTouch ? note.slideMid : mapNoteLaneByTransform(note.slideMid, null, kind, direction),
            slideType: mapSlideTypeByTransform(note.slideType, note.pos, newPos, kind),
            slideDelay: note.slideDelay,
            chainIndex: note.chainIndex
        };
    });

    return {
        rawData: raw,
        changedCount,
        transformedTargets
    };
}

/**
 * 依標準順序排列 Touch 音符旗標字串
 * @param {Iterable<string>} flags
 * @returns {string}
 */
function formatTouchFlags(flags) {
    const order = { b: 1, x: 2, f: 3, m: 4 };
    return Array.from(flags || [])
        .sort((a, b) => (order[a] || 9) - (order[b] || 9))
        .join('');
}

/**
 * 組合段落的前綴標籤，嚴格保證 () 永遠在 {} 前面，即 (BPM){SPLIT}REMAINDER
 * @param {string} segment 原始段落文字
 * @param {Object} updates { bpm?: number|string, split?: number|string }
 * @returns {string} 重新格式化後的段落文字
 */
export function formatSegmentTags(segment, updates = {}) {
    let cur = segment ? segment.trim() : "";
    let bpmVal = updates.bpm !== undefined ? updates.bpm : null;
    let splitVal = updates.split !== undefined ? updates.split : null;

    if (bpmVal === null) {
        const bpmMatch = cur.match(/\(([0-9]+(?:\.[0-9]+)?)\)/);
        if (bpmMatch) bpmVal = bpmMatch[1];
    }
    if (splitVal === null) {
        const splitMatch = cur.match(/\{([^\}]+)\}/);
        if (splitMatch) splitVal = splitMatch[1];
    }

    const remainder = cur.replace(/\([0-9]+(?:\.[0-9]+)?\)/g, '').replace(/\{[^\}]+\}/g, '').trim();

    let result = "";
    if (bpmVal !== null && bpmVal !== undefined && bpmVal !== "") {
        result += `(${bpmVal})`;
    }
    if (splitVal !== null && splitVal !== undefined && splitVal !== "") {
        result += `{${splitVal}}`;
    }
    result += remainder;
    return result;
}

/**
 * 輔助判斷音符變換邏輯
 */
export function getNextNoteClean(clean, L) {
    const slide = clean.match(/((?:pp)|(?:qq)|[-<>^vpqszVw])/g);
    const hold = clean.includes('h');
    const touch = clean.match(/^([ABCDE])(\d+)|C/);

    const isBreak = clean.includes('b');
    const isEx = clean.includes('x');

    console.log(`isBreak=${isBreak}, isEx=${isEx}, slide=${slide}, hold=${hold}, touch=${touch}`);
    return String(clean);
}

/**
 * 剝皮解析音符字串結構 (參考 decode.js 解析流水線)
 * @param {string} clean 
 */
export function peelNoteStructure(clean) {
    // 1. 剝離時長
    const bracketMatch = clean.match(/\[([^\]]*)\]/);
    const duration = bracketMatch ? bracketMatch[0] : '';
    const withoutBracket = clean.replace(/\[[^\]]*\]/g, '');

    // 2. 判斷是否為 Slide
    const REGEX_SLIDE_SYM = /((?:pp)|(?:qq)|[-<>^vpqszVw])/;
    const slideMatch = withoutBracket.match(REGEX_SLIDE_SYM);

    if (slideMatch) {
        const slideIndex = slideMatch.index;
        const headPart = withoutBracket.slice(0, slideIndex);
        const trackPart = withoutBracket.slice(slideIndex);

        const headLaneMatch = headPart.match(/^\d+/);
        const headLane = headLaneMatch ? headLaneMatch[0] : '';
        const headFlagsRaw = headPart.slice(headLane.length);
        const headFlags = new Set(headFlagsRaw.match(/[bxm$@?!]/g) || []);

        const trackFlags = new Set(trackPart.match(/[bm]/g) || []);
        const cleanTrack = trackPart.replace(/[bm]/g, '');

        return {
            type: 'slide',
            headLane,
            headFlags,
            trackPart: cleanTrack,
            trackFlags,
            duration,
            isTouch: false
        };
    }

    // 3. 判斷是否為 Touch 類音符
    const touchMatch = withoutBracket.match(/^([ABCDE]\d+|C)/i);
    if (touchMatch) {
        const touchPos = touchMatch[0].toUpperCase();
        const rest = withoutBracket.slice(touchPos.length);
        const isHold = rest.includes('h');
        const flagsRaw = rest.replace(/h/g, '');
        const flags = new Set(flagsRaw.match(/[bmfx]/g) || []);

        return {
            type: isHold ? 'touchhold' : 'touch',
            pos: touchPos,
            isHold,
            flags,
            duration,
            isTouch: true
        };
    }

    // 4. 普通音符 / Hold 音符
    const laneMatch = withoutBracket.match(/^\d+/);
    const lane = laneMatch ? laneMatch[0] : '1';
    const rest = withoutBracket.slice(lane.length);
    const isHold = rest.includes('h');
    const flagsRaw = rest.replace(/h/g, '');
    const flags = new Set(flagsRaw.match(/[bxm]/g) || []);

    return {
        type: isHold ? 'hold' : 'tap',
        pos: lane,
        isHold,
        flags,
        duration,
        isTouch: false
    };
}

function sortModifierFlags(flags, order = { b: 1, x: 2, f: 3, m: 4 }) {
    return Array.from(flags || []).sort((a, b) => (order[a] || 9) - (order[b] || 9)).join('');
}

function applyOverlayFlagToSet(flags, targetFlag, clearAll = false) {
    if (!flags) return;
    if (clearAll) {
        flags.delete('b');
        flags.delete('x');
        flags.delete('m');
        flags.delete('f');
        return;
    }
    if (!targetFlag) return;
    if (targetFlag === 'x') flags.delete('m');
    if (targetFlag === 'm') flags.delete('x');
    flags.add(targetFlag);
}

/**
 * 將剝皮後的結構重新拼裝為標準 simai 字串
 * @param {Object} peeled 
 */
export function rebuildPeeledNote(peeled) {
    if (peeled.type === 'slide') {
        const headFlagsStr = sortModifierFlags(peeled.headFlags, { b: 1, x: 2, m: 3 });
        const trackFlagsStr = sortModifierFlags(peeled.trackFlags, { b: 1, m: 2 });
        return `${peeled.headLane}${headFlagsStr}${peeled.trackPart}${trackFlagsStr}${peeled.duration}`;
    }

    if (peeled.isTouch) {
        const flagsStr = formatTouchFlags(peeled.flags);
        const holdStr = peeled.isHold ? 'h' : '';
        const durStr = peeled.isHold ? (peeled.duration ? (peeled.duration.startsWith('[') ? peeled.duration : `[${peeled.duration}]`) : '[4:1]') : '';
        return `${peeled.pos}${holdStr}${durStr}${flagsStr}`;
    }

    const flagsStr = sortModifierFlags(peeled.flags, { b: 1, x: 2, m: 3 });
    const holdStr = peeled.isHold ? 'h' : '';
    return `${peeled.pos}${flagsStr}${holdStr}${peeled.duration}`;
}

/**
 * 彈出設定拍點 BPM 數值的視窗 (Material Design 原生 HTML + CSS)
 * @param {Object} options
 * @param {number} options.currentBpm 當前 BPM 數值
 * @param {Function} options.onApply 套用回呼 (newBpm) => void
 */
export function openBpmInputModal({ currentBpm = 120, onApply }) {
    const container = document.createElement('div');
    container.style.cssText = 'display: flex; flex-direction: column; gap: 14px; color: var(--popup-text-main); font-family: "Plus Jakarta Sans", "Noto Sans TC", sans-serif; user-select: none; -webkit-user-select: none;';

    container.innerHTML = `
        <div style="font-size: 13px; color: var(--popup-text-sub);">${t('visualEditor.setBpmPrompt')}</div>
        <div style="display: flex; align-items: center; gap: 8px;">
            <input type="number" id="wmc-bpm-input" step="0.1" min="1" max="999" value="${currentBpm}" 
                style="flex: 1; height: 42px; padding: 0 14px; font-size: 18px; font-weight: bold; background: var(--popup-surface); border: 1px solid var(--popup-border-light); border-radius: 8px; color: var(--popup-text-main); outline: none; transition: border-color 0.15s ease;">
        </div>
        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
            ${[-10, -5, -1, 1, 5, 10].map(delta => `
                <button type="button" class="wmc-bpm-delta-btn" data-delta="${delta}"
                    style="background: var(--popup-button-bg); border: 1px solid var(--popup-button-border); color: var(--popup-text-main); padding: 5px 10px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.15s ease;">
                    ${delta > 0 ? `+${delta}` : delta}
                </button>
            `).join('')}
        </div>
    `;

    const input = container.querySelector('#wmc-bpm-input');
    container.querySelectorAll('.wmc-bpm-delta-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const delta = parseFloat(btn.dataset.delta);
            const val = parseFloat(input.value) || currentBpm;
            input.value = Math.max(1, Math.round((val + delta) * 10) / 10);
        });
    });

    let modal = null;
    const handleApply = () => {
        const val = parseFloat(input.value);
        if (isNaN(val) || val <= 0) {
            simpleToast({ content: t('visualEditor.bpmInvalid'), type: 'warning', timeout: 1500 });
            return;
        }
        if (typeof onApply === 'function') {
            onApply(val);
        }
        modal?.close();
    };

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleApply();
        }
    });

    modal = popupWindow({
        title: t('visualEditor.setBpmTitle'),
        customContent: container,
        width: 340,
        buttons: [
            {
                text: t('common.cancel'),
                onClick: () => modal?.close()
            },
            {
                text: t('common.apply'),
                isPrimary: true,
                onClick: handleApply
            }
        ]
    });

    setTimeout(() => {
        input.focus();
        input.select();
    }, 50);
}

/**
 * 彈出設定拍點時值/切分數值的視窗 (Material Design 原生 HTML + CSS)
 * @param {Object} options
 * @param {string|number} options.currentDiv 當前時值
 * @param {Function} options.onApply 套用回呼 (newDiv) => void
 */
export function openDivisionInputModal({ currentDiv = 4, onApply }) {
    const container = document.createElement('div');
    container.style.cssText = 'display: flex; flex-direction: column; gap: 14px; color: var(--popup-text-main); font-family: "Plus Jakarta Sans", "Noto Sans TC", sans-serif; user-select: none; -webkit-user-select: none;';

    const presets = [4, 8, 12, 16, 24, 32, 48, 64];

    container.innerHTML = `
        <div style="font-size: 13px; color: var(--popup-text-sub);">${t('visualEditor.setDivisionPrompt') || '設定此拍點的時值標籤 (如 4, 8, 16 或 #0.5)：'}</div>
        <div style="display: flex; align-items: center; gap: 8px;">
            <input type="text" id="wmc-div-input" value="${currentDiv}" 
                style="flex: 1; height: 42px; padding: 0 14px; font-size: 18px; font-weight: bold; background: var(--popup-surface); border: 1px solid var(--popup-border-light); border-radius: 8px; color: var(--popup-text-main); outline: none; transition: border-color 0.15s ease;">
        </div>
        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
            ${presets.map(p => `
                <button type="button" class="wmc-div-preset-btn" data-preset="${p}"
                    style="background: var(--popup-button-bg); border: 1px solid var(--popup-button-border); color: var(--popup-text-main); padding: 5px 10px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.15s ease;">
                    1/${p}
                </button>
            `).join('')}
        </div>
    `;

    const input = container.querySelector('#wmc-div-input');
    container.querySelectorAll('.wmc-div-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            input.value = btn.dataset.preset;
        });
    });

    let modal = null;
    const handleApply = () => {
        const valStr = input.value.trim();
        if (!valStr) return;
        if (typeof onApply === 'function') {
            onApply(valStr);
        }
        modal?.close();
    };

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleApply();
        }
    });

    modal = popupWindow({
        title: t('visualEditor.setDivisionTitle') || '設定拍點時值',
        customContent: container,
        width: 340,
        buttons: [
            {
                text: t('common.cancel'),
                onClick: () => modal?.close()
            },
            {
                text: t('common.apply'),
                isPrimary: true,
                onClick: handleApply
            }
        ]
    });

    setTimeout(() => {
        input.focus();
        input.select();
    }, 50);
}

/**
 * 建立視覺化音符編輯操作回呼（放置 Tap、Hold、刪除與變更）
 * @param {Object} ctx
 */
export function createVisualNoteCallbacks(ctx) {
    const {
        quantizeTime,
        getRawData,
        setRawData,
        getDataIndexToTime,
        setDataIndexToTime,
        getClockBpm,
        getSettings,
        getDecodedTags,
        updateEditorAndSave
    } = ctx;

    const getOrCreateCommaIndex = (targetTime) => {
        const res = resolveOrCreateCommaAtTime({
            rawData: getRawData(),
            dataIndexToTime: getDataIndexToTime(),
            targetTime,
            gridDivision: getSettings()?.gridDivision || 4,
            defaultBpm: getClockBpm() || 60
        });
        if (res.changed) {
            setRawData(res.rawData);
            setDataIndexToTime(res.dataIndexToTime);
        }
        return res.index;
    };

    const commitRawDataWithDivisionCleanup = (rawData) => {
        const cleaned = cleanupSimaiDivisions(rawData, getDataIndexToTime(), getClockBpm() || 60);
        setRawData(cleaned.rawData);
        if (cleaned.dataIndexToTime) {
            setDataIndexToTime(cleaned.dataIndexToTime);
        }
        updateEditorAndSave(cleaned.rawData.join(','));
    };

    const visualPlaceNote = (lane, clickTime) => {
        const settings = getSettings();
        const selectedType = settings?.visualSelectedNoteType || 'tap';

        const parsedTouchLane = parseTouchLaneToken(lane);
        const isTouchLane = (lane === 'T' || lane === 9 || Boolean(parsedTouchLane));
        const touchPrefix = parsedTouchLane ? parsedTouchLane.prefix : 'C';
        const isTouchType = (selectedType === 'touch' || selectedType === 'touchhold');

        if (isTouchLane && !isTouchType) {
            simpleToast({ content: t('visualEditor.touchLaneOnlyTouch'), type: 'warning', timeout: 1500 });
            return;
        }
        if (!isTouchLane && isTouchType) {
            simpleToast({ content: t('visualEditor.touchNoteOnlyTouchLane'), type: 'warning', timeout: 1500 });
            return;
        }

        const snappedTime = quantizeTime(clickTime);
        if (snappedTime === null || snappedTime === undefined) {
            simpleToast({ content: t('visualEditor.tooFarFromBeat'), type: 'warning', timeout: 1500 });
            return;
        }

        const closestIndex = getOrCreateCommaIndex(snappedTime);
        if (closestIndex === null || closestIndex === undefined) {
            simpleToast({ content: t('visualEditor.cannotLocateBeat'), type: 'warning', timeout: 1500 });
            return;
        }

        const rawData = getRawData();
        const rawSegment = rawData[closestIndex] || "";
        const leadingWsMatch = rawSegment.match(/^(\s*)/);
        const leadingWs = leadingWsMatch ? leadingWsMatch[1] : "";
        const segment = rawSegment.trim();
        if (segment.startsWith("||")) {
            simpleToast({ content: t('visualEditor.cannotPlaceInComment'), type: 'warning', timeout: 1500 });
            return;
        }

        // 放置 BPM 標籤模式
        if (selectedType === 'bpm') {
            let currentBpm = getClockBpm() || 120;
            const decodedTags = getDecodedTags();
            if (decodedTags) {
                const bpmTag = decodedTags.filter(t => t.type === 'bpm' && t.time <= snappedTime + 0.001).sort((a, b) => b.time - a.time)[0];
                if (bpmTag) currentBpm = bpmTag.value;
            }

            const existingBpmMatch = segment.match(/\(([0-9]+(?:\.[0-9]+)?)\)/);
            if (existingBpmMatch) {
                currentBpm = parseFloat(existingBpmMatch[1]);
            }

            openBpmInputModal({
                currentBpm,
                onApply: (bpmVal) => {
                    const raw = getRawData();
                    let curSegment = raw[closestIndex] ? raw[closestIndex].trim() : "";
                    raw[closestIndex] = formatSegmentTags(curSegment, { bpm: bpmVal });
                    const newContent = raw.join(',');
                    updateEditorAndSave(newContent);
                    simpleToast({ content: t('visualEditor.bpmSetSuccess', { bpm: bpmVal }), type: 'success', timeout: 1000 });
                }
            });
            return;
        }

        const parts = splitAndExpandSegmentParts(segment);
        const existingIndex = parts.findIndex(p => {
            const clean = stripLeadingTags(p);
            if (isTouchLane) {
                return matchesTouchPrefix(clean, parsedTouchLane);
            }
            return clean.startsWith(String(lane));
        });

        const selectedModifier = 'none';
        const effectiveType = selectedType === 'break' ? 'tap' : selectedType;

        const modChar = (selectedModifier === 'ex') ? 'x' :
            (selectedModifier === 'break') ? 'b' :
                (selectedModifier === 'mine') ? 'm' :
                    (selectedModifier === 'firework') ? 'f' : '';

        // 已存在音符時：同種類不更動，不同種類就地替換
        if (existingIndex !== -1) {
            const origPart = parts[existingIndex];
            const origClean = stripLeadingTags(origPart);
            const leadingTags = origPart.substring(0, origPart.length - origClean.length);

            // 辨識原有音符種類
            const REGEX_SLIDE_SYM = /(?:pp)|(?:qq)|[-<>^vpqszVw]/;
            let origType = 'tap';
            if (REGEX_SLIDE_SYM.test(origClean)) {
                origType = 'slide';
            } else if (/^[A-E]\d|C/i.test(origClean)) {
                origType = origClean.includes('h') ? 'touchhold' : 'touch';
            } else if (origClean.includes('h')) {
                origType = 'hold';
            } else {
                origType = 'tap';
            }

            // 1. 拿著相同種類音符點擊：套用或移除效果（none 清空效果；break/ex/mine/firework 疊加至現有音符，保留原有時長與軌道）
            if (origType === effectiveType) {
                const modFlag = selectedModifier === 'ex' ? 'x'
                    : (selectedModifier === 'break' ? 'b'
                        : (selectedModifier === 'mine' ? 'm'
                            : (selectedModifier === 'firework' ? 'f' : '')));
                if (modFlag === 'f' && !(origType === 'touch' || origType === 'touchhold')) {
                    simpleToast({ content: t('visualEditor.fireworkTouchOnly'), type: 'warning', timeout: 1500 });
                    return;
                }

                const hasStarBranches = (origType === 'slide' && origClean.includes('*'));
                const branches = hasStarBranches ? origClean.split('*') : [origClean];
                const peeledBranches = branches.map(branch => {
                    const peeled = peelNoteStructure(branch);
                    let targetSet = peeled.flags;
                    if (peeled.type === 'slide') {
                        if (modFlag === 'x') {
                            targetSet = peeled.headFlags;
                        } else if (modFlag === 'b' || modFlag === 'm') {
                            const useHead = (peeled.headFlags.has('b') || peeled.headFlags.has('m')) && peeled.trackFlags.size === 0;
                            targetSet = useHead ? peeled.headFlags : peeled.trackFlags;
                        } else {
                            targetSet = null;
                        }
                    }
                    return { peeled, targetSet };
                });

                const shouldRemoveSingleMod = Boolean(
                    selectedModifier !== 'none' &&
                    modFlag &&
                    peeledBranches.every(({ targetSet }) => targetSet && targetSet.has(modFlag))
                );

                const updatedBranches = peeledBranches.map(({ peeled, targetSet }) => {
                    if (peeled.type === 'slide') {
                        if (selectedModifier === 'none') {
                            applyOverlayFlagToSet(peeled.headFlags, '', true);
                            applyOverlayFlagToSet(peeled.trackFlags, '', true);
                        } else if (shouldRemoveSingleMod) {
                            targetSet?.delete(modFlag);
                        } else {
                            applyOverlayFlagToSet(targetSet, modFlag, false);
                        }
                    } else if (selectedModifier === 'none') {
                        applyOverlayFlagToSet(peeled.flags, '', true);
                    } else if (shouldRemoveSingleMod) {
                        peeled.flags.delete(modFlag);
                    } else {
                        applyOverlayFlagToSet(peeled.flags, modFlag, false);
                    }
                    return rebuildPeeledNote(peeled);
                });

                const updatedClean = hasStarBranches ? updatedBranches.join('*') : updatedBranches[0];
                if (updatedClean === origClean) {
                    return;
                }

                parts[existingIndex] = leadingTags + updatedClean;
                rawData[closestIndex] = leadingWs + parts.join('/');
                commitRawDataWithDivisionCleanup(rawData);
                return;
            }

            // 2. 拿著不同種類音符點擊：執行就地替換，使用預設值（不繼承舊時長與旗標）
            let newNoteStr = String(lane);
            let newLabel = 'Tap';

            if (effectiveType === 'slide') {
                const endLane = ((lane + 3) % 8) + 1;
                const headMod = (selectedModifier === 'firework') ? '' : modChar;
                newNoteStr = `${lane}${headMod}-${endLane}[4:1]`;
                newLabel = 'Slide';
            } else if (effectiveType === 'touch') {
                const touchMod = (selectedModifier === 'mine') ? 'm' : (selectedModifier === 'firework') ? 'f' : (selectedModifier === 'break') ? 'b' : '';
                newNoteStr = `${touchPrefix}${touchMod}`;
                newLabel = 'Touch';
            } else if (effectiveType === 'touchhold') {
                const touchMod = (selectedModifier === 'mine') ? 'm' : (selectedModifier === 'firework') ? 'f' : (selectedModifier === 'break') ? 'b' : '';
                newNoteStr = `${touchPrefix}h${touchMod}[4:1]`;
                newLabel = 'TouchHold';
            } else if (effectiveType === 'hold') {
                let holdTag = 'h';
                if (selectedModifier === 'break') holdTag = 'bh';
                else if (selectedModifier === 'ex') holdTag = 'hx';
                else if (selectedModifier === 'mine') holdTag = 'hm';
                newNoteStr = `${lane}${holdTag}[4:1]`;
                newLabel = 'Hold';
            } else {
                const tapMod = (selectedModifier === 'firework') ? '' : modChar;
                newNoteStr = `${lane}${tapMod}`;
                newLabel = 'Tap';
            }

            parts[existingIndex] = leadingTags + newNoteStr;
            rawData[closestIndex] = leadingWs + parts.join('/');
            commitRawDataWithDivisionCleanup(rawData);

            const laneLabel = isTouchLane ? t('visualEditor.touchLane') : t('visualEditor.laneLabel', { lane });
            //simpleToast({ content: t('visualEditor.noteReplaced', { lane: laneLabel, note: newLabel }), type: 'info', timeout: 1000 });
            return;
        }

        const cleanNotePart = stripLeadingTags(segment);

        let noteString = String(lane);
        let noteLabel = 'Tap';

        if (effectiveType === 'slide') {
            const endLane = ((lane + 3) % 8) + 1;
            const headMod = (selectedModifier === 'firework') ? '' : modChar;
            noteString = `${lane}${headMod}-${endLane}[4:1]`;
            noteLabel = 'Slide';
        } else if (effectiveType === 'touch') {
            const touchMod = (selectedModifier === 'mine') ? 'm' : (selectedModifier === 'firework') ? 'f' : (selectedModifier === 'break') ? 'b' : '';
            noteString = `${touchPrefix}${touchMod}`;
            noteLabel = 'Touch';
        } else if (effectiveType === 'touchhold') {
            const touchMod = (selectedModifier === 'mine') ? 'm' : (selectedModifier === 'firework') ? 'f' : (selectedModifier === 'break') ? 'b' : '';
            noteString = `${touchPrefix}h${touchMod}[4:1]`;
            noteLabel = 'TouchHold';
        } else if (effectiveType === 'hold') {
            let holdTag = 'h';
            if (selectedModifier === 'break') holdTag = 'bh';
            else if (selectedModifier === 'ex') holdTag = 'hx';
            else if (selectedModifier === 'mine') holdTag = 'hm';
            noteString = `${lane}${holdTag}[4:1]`;
            noteLabel = 'Hold';
        } else {
            const tapMod = (selectedModifier === 'firework') ? '' : modChar;
            noteString = `${lane}${tapMod}`;
        }

        let newSegment = "";
        if (cleanNotePart === "") {
            newSegment = segment + noteString;
        } else {
            newSegment = [...parts, noteString].join('/');
        }

        rawData[closestIndex] = leadingWs + newSegment;
        commitRawDataWithDivisionCleanup(rawData);

        const modName = (selectedModifier === 'ex') ? 'EX ' :
            (selectedModifier === 'break') ? 'Break ' :
                (selectedModifier === 'mine') ? `${t('visualToolbar.modMine')} ` :
                    (selectedModifier === 'firework') ? `${t('visualToolbar.modFirework')} ` : '';
        const targetLabel = isTouchLane ? t('visualEditor.touchLane') : t('visualEditor.laneLabel', { lane });
        //simpleToast({ content: t('visualEditor.notePlaced', { lane: targetLabel, note: `${modName}${noteLabel}` }), type: 'success', timeout: 1000 });
    };

    const visualPlaceHoldNote = (lane, clickTime, durationTime, originalNote = null) => {
        const snappedTime = quantizeTime(clickTime);
        if (snappedTime === null || snappedTime === undefined) return;

        const closestIndex = getOrCreateCommaIndex(snappedTime);
        if (closestIndex === null || closestIndex === undefined) return;

        let currentBpm = getClockBpm() || 60;
        const decodedTags = getDecodedTags();
        if (decodedTags) {
            const bpmTag = decodedTags.filter(t => t.type === 'bpm' && t.time <= snappedTime + 0.001).sort((a, b) => b.time - a.time)[0];
            if (bpmTag) currentBpm = bpmTag.value;
        }

        const settings = getSettings();
        const selectedModifier = 'none';
        const gridDiv = settings.gridDivision || 4;
        const tickPeriod = (240 / currentBpm) / gridDiv;

        let numTicks = Math.max(0, Math.round(durationTime / tickPeriod));
        const parsedTouchLane = parseTouchLaneToken(lane);
        const isTouchLane = (lane === 'T' || lane === 9 || Boolean(parsedTouchLane));
        const lanePrefix = isTouchLane ? (parsedTouchLane ? parsedTouchLane.prefix : 'C') : String(lane);

        let noteStr = '';
        if (isTouchLane) {
            let touchMod = (selectedModifier === 'mine') ? 'm' : (selectedModifier === 'firework') ? 'f' : (selectedModifier === 'break') ? 'b' : '';
            if (originalNote) {
                touchMod = originalNote.isMine ? 'm' : (originalNote.isBreak ? 'b' : (originalNote.isFirework ? 'f' : ''));
            }
            noteStr = numTicks === 0 ? `${lanePrefix}h${touchMod}` : `${lanePrefix}h${touchMod}[${gridDiv}:${numTicks}]`;
        } else {
            let holdTag = 'h';
            if (selectedModifier === 'break') holdTag = 'bh';
            else if (selectedModifier === 'ex') holdTag = 'hx';
            else if (selectedModifier === 'mine') holdTag = 'hm';

            noteStr = numTicks === 0 ? `${lanePrefix}${holdTag}` : `${lanePrefix}${holdTag}[${gridDiv}:${numTicks}]`;

            if (originalNote) {
                if (originalNote.isBreak) {
                    noteStr = numTicks === 0 ? `${lanePrefix}bh` : `${lanePrefix}bh[${gridDiv}:${numTicks}]`;
                } else if (originalNote.isMine) {
                    noteStr = numTicks === 0 ? `${lanePrefix}hm` : `${lanePrefix}hm[${gridDiv}:${numTicks}]`;
                } else if (originalNote.isEx) {
                    noteStr = numTicks === 0 ? `${lanePrefix}hx` : `${lanePrefix}hx[${gridDiv}:${numTicks}]`;
                }
            }
        }

        const rawData = getRawData();
        const rawSegment = rawData[closestIndex] || "";
        const leadingWsMatch = rawSegment.match(/^(\s*)/);
        const leadingWs = leadingWsMatch ? leadingWsMatch[1] : "";
        const segment = rawSegment.trim();
        if (segment.startsWith("||")) return;

        let parts = splitAndExpandSegmentParts(segment);
        const existingIndex = parts.findIndex(p => {
            const clean = stripLeadingTags(p);
            if (isTouchLane) {
                return matchesTouchPrefix(clean, parsedTouchLane);
            }
            return clean.startsWith(String(lane));
        });

        if (existingIndex !== -1) {
            const targetPart = parts[existingIndex];
            const clean = stripLeadingTags(targetPart);
            const leadingTags = targetPart.substring(0, targetPart.length - clean.length);
            parts[existingIndex] = leadingTags + noteStr;
        } else {
            const cleanNotePart = stripLeadingTags(segment);
            if (cleanNotePart === "") {
                parts = [segment + noteStr];
            } else {
                parts.push(noteStr);
            }
        }

        rawData[closestIndex] = leadingWs + parts.join('/');
        commitRawDataWithDivisionCleanup(rawData);

        simpleToast({ content: t('visualEditor.holdSetSuccess', { lane: lanePrefix, division: gridDiv, ticks: numTicks }), type: 'success', timeout: 1000 });
    };

    const visualDeleteNote = (noteOrNotes) => {
        const list = Array.isArray(noteOrNotes) ? noteOrNotes : (noteOrNotes instanceof Set ? Array.from(noteOrNotes) : (noteOrNotes ? [noteOrNotes] : []));
        if (list.length === 0) return;

        let deletedCount = 0;
        const rawData = getRawData();

        for (const note of list) {
            if (!note) continue;
            const commaIndex = note.index;
            if (commaIndex === undefined || commaIndex === null) continue;
            const lane = note.pos;
            const isTouch = (note.type === 'touch' || Boolean(note.touchPos));
            if (!lane && !isTouch) continue;

            const segment = rawData[commaIndex] ? rawData[commaIndex].trim() : "";
            if (segment === "" || segment.startsWith("||")) continue;

            const parts = splitAndExpandSegmentParts(segment);
            const partIndex = findNotePartIndex(parts, note);

            if (partIndex === -1) continue;

            removePartPreservingTags(parts, partIndex);

            rawData[commaIndex] = parts.join('/');
            deletedCount++;
        }

        if (deletedCount > 0) {
            commitRawDataWithDivisionCleanup(rawData);
            if (deletedCount === 1) {
                const firstNote = list[0];
                const isTouch = (firstNote?.type === 'touch' || Boolean(firstNote?.touchPos));
                const label = isTouch ? t('visualToolbar.noteTouch') : t('visualEditor.laneLabel', { lane: firstNote?.pos || '' });
                simpleToast({ content: t('visualEditor.noteDeleted', { lane: label }), type: 'info', timeout: 1000 });
            } else {
                simpleToast({ content: t('visualEditor.notesDeleted', { count: deletedCount }), type: 'info', timeout: 1000 });
            }
        }
    };

    const visualApplyModifierToNotes = (notesOrSet, modType) => {
        const list = Array.isArray(notesOrSet)
            ? notesOrSet
            : (notesOrSet instanceof Set ? Array.from(notesOrSet) : (notesOrSet ? [notesOrSet] : []));
        if (list.length === 0) return 0;

        const targetMod = modType || 'none';
        const targetFlag = targetMod === 'ex' ? 'x'
            : (targetMod === 'break' ? 'b'
                : (targetMod === 'mine' ? 'm'
                    : (targetMod === 'firework' ? 'f' : '')));

        const rawData = getRawData();
        const items = [];
        const seenKeys = new Set();

        for (const note of list) {
            if (!note) continue;
            const commaIndex = note.index;
            if (commaIndex === undefined || commaIndex === null) continue;
            const lane = note.pos;
            const isTouch = (note.type === 'touch' || Boolean(note.touchPos));
            if (!lane && !isTouch) continue;

            const rawSeg = rawData[commaIndex] || '';
            const segment = rawSeg.trim();
            if (!segment || segment.startsWith('||')) continue;

            const parts = splitAndExpandSegmentParts(segment);
            const partIndex = findNotePartIndex(parts, note);
            if (partIndex === -1) continue;

            const originalPart = parts[partIndex];
            const clean = stripLeadingTags(originalPart);
            const hasStarBranches = ((note.type === 'slide' || Boolean(note.isStar)) && clean.includes('*'));
            const targetBranchIdx = (hasStarBranches && note.type === 'slide')
                ? findSlideStarBranchIndex(clean, note)
                : 0;

            const key = `${commaIndex}:${partIndex}:${targetBranchIdx}`;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);

            const branches = hasStarBranches ? clean.split('*') : [clean];
            const peeled = peelNoteStructure(branches[targetBranchIdx]);

            // 相容性判定
            if (targetFlag === 'f' && !peeled.isTouch) continue;
            if (peeled.type === 'slide') {
                const isExplicitHead = (note.hitPart === 'head');
                const applyToHead = (targetFlag === 'x') || (isExplicitHead && targetFlag !== '');
                if (targetFlag === 'x' && note.hitPart === 'track') continue;
                items.push({ note, commaIndex, partIndex, targetBranchIdx, peeled, slideTarget: applyToHead ? 'head' : 'track' });
            } else {
                items.push({ note, commaIndex, partIndex, targetBranchIdx, peeled, slideTarget: null });
            }
        }

        if (items.length === 0) {
            if (targetFlag === 'f') {
                simpleToast({ content: t('visualEditor.fireworkTouchOnly'), type: 'warning', timeout: 1500 });
            }
            return 0;
        }

        const modLabel = targetMod === 'ex' ? 'EX'
            : (targetMod === 'break' ? 'Break'
                : (targetMod === 'mine' ? t('visualToolbar.modMine')
                    : (targetMod === 'firework' ? t('visualToolbar.modFirework') : '')));

        let shouldRemove = false;
        if (targetMod !== 'none' && targetFlag) {
            shouldRemove = items.every(item => {
                if (item.peeled.type === 'slide') {
                    const flags = (item.slideTarget === 'head') ? item.peeled.headFlags : item.peeled.trackFlags;
                    return flags.has(targetFlag);
                }
                return item.peeled.flags.has(targetFlag);
            });
        }

        for (const item of items) {
            const p = item.peeled;
            if (targetMod === 'none') {
                if (p.type === 'slide') {
                    p.headFlags.clear();
                    p.trackFlags.clear();
                } else {
                    p.flags.clear();
                }
            } else if (targetFlag) {
                const flags = (p.type === 'slide')
                    ? (item.slideTarget === 'head' ? p.headFlags : p.trackFlags)
                    : p.flags;
                if (shouldRemove) {
                    flags.delete(targetFlag);
                } else {
                    applyOverlayFlagToSet(flags, targetFlag, false);
                }
            }

            const rawSeg = rawData[item.commaIndex] || '';
            const leadingWs = (rawSeg.match(/^(\s*)/) || ['', ''])[1];
            const parts = splitAndExpandSegmentParts(rawSeg.trim());
            if (item.partIndex < 0 || item.partIndex >= parts.length) continue;

            const origPart = parts[item.partIndex];
            const clean = stripLeadingTags(origPart);
            const prefix = origPart.substring(0, origPart.length - clean.length);
            const hasStarBranches = ((item.note.type === 'slide' || Boolean(item.note.isStar)) && clean.includes('*'));
            const branches = hasStarBranches ? clean.split('*') : [clean];
            branches[item.targetBranchIdx] = rebuildPeeledNote(p);
            parts[item.partIndex] = prefix + (hasStarBranches ? branches.join('*') : branches[0]);
            rawData[item.commaIndex] = leadingWs + parts.join('/');
        }

        updateEditorAndSave(rawData.join(','));

        if (targetMod === 'none') {
            simpleToast({ content: t('visualEditor.clearAllModifiers'), type: 'info', timeout: 1000 });
        } else if (shouldRemove) {
            simpleToast({ content: t('visualEditor.modRemoved', { target: t('visualEditor.targetNote'), mod: modLabel }), type: 'info', timeout: 1000 });
        } else {
            simpleToast({ content: t('visualEditor.modApplied', { target: t('visualEditor.targetNote'), mod: modLabel }), type: 'success', timeout: 1000 });
        }

        return items.length;
    };

    const visualChangeNote = (note) => {
        const commaIndex = note.index;
        if (commaIndex === undefined || commaIndex === null) return;
        const lane = note.pos;
        const isTouch = (note.type === 'touch' || Boolean(note.touchPos));
        if (!lane && !isTouch) return;

        const rawData = getRawData();
        const segment = rawData[commaIndex] ? rawData[commaIndex].trim() : "";
        if (segment === "" || segment.startsWith("||")) return;

        const parts = splitAndExpandSegmentParts(segment);
        const settings = getSettings();
        const toolMode = settings?.visualToolMode;

        if (toolMode === 'modifier' && isTouch) {
            const touchItems = [];
            parts.forEach((p, idx) => {
                const clean = stripLeadingTags(p);
                const peeled = peelNoteStructure(clean);
                if (peeled.isTouch) {
                    touchItems.push({
                        index: idx,
                        prefix: p.substring(0, p.length - clean.length),
                        peeled
                    });
                }
            });

            if (touchItems.length === 0) return;

            const selectedModifier = settings?.visualSelectedModifier || 'none';
            if (selectedModifier === 'none') {
                for (const item of touchItems) {
                    item.peeled.flags.clear();
                    parts[item.index] = item.prefix + rebuildPeeledNote(item.peeled);
                }
                simpleToast({ content: t('visualEditor.clearAllModifiers'), type: 'info', timeout: 1000 });
            } else {
                const targetFlag = selectedModifier === 'ex' ? 'x' :
                                   selectedModifier === 'break' ? 'b' :
                                   selectedModifier === 'mine' ? 'm' :
                                   selectedModifier === 'firework' ? 'f' : '';
                if (!targetFlag) return;
                const modLabel = selectedModifier === 'ex' ? 'EX' :
                                 selectedModifier === 'break' ? 'Break' :
                                 selectedModifier === 'mine' ? t('visualToolbar.modMine') :
                                 selectedModifier === 'firework' ? t('visualToolbar.modFirework') : '';

                // 同時間所有 Touch 皆已具備該旗標時才全面移除，否則統一套用
                const allHaveFlag = touchItems.every(item => item.peeled.flags.has(targetFlag));
                for (const item of touchItems) {
                    if (allHaveFlag) {
                        item.peeled.flags.delete(targetFlag);
                    } else {
                        applyOverlayFlagToSet(item.peeled.flags, targetFlag, false);
                    }
                    parts[item.index] = item.prefix + rebuildPeeledNote(item.peeled);
                }

                if (allHaveFlag) {
                    simpleToast({ content: t('visualEditor.modRemoved', { target: t('visualEditor.targetNote'), mod: modLabel }), type: 'info', timeout: 1000 });
                } else {
                    simpleToast({ content: t('visualEditor.modApplied', { target: t('visualEditor.targetNote'), mod: modLabel }), type: 'success', timeout: 1000 });
                }
            }

            rawData[commaIndex] = parts.join('/');
            const newContent = rawData.join(',');
            updateEditorAndSave(newContent);
            return;
        }

        const partIndex = findNotePartIndex(parts, note);

        if (partIndex === -1) return;

        const originalPart = parts[partIndex];
        const clean = stripLeadingTags(originalPart);
        const prefix = originalPart.substring(0, originalPart.length - clean.length);

        let nextClean = clean;

        if (toolMode === 'modifier') {
            const selectedModifier = settings?.visualSelectedModifier || 'none';
            const hasStarBranches = ((note.type === 'slide' || Boolean(note.isStar)) && clean.includes('*'));
            const branches = hasStarBranches ? clean.split('*') : [clean];
            const targetBranchIdx = (hasStarBranches && note.type === 'slide')
                ? findSlideStarBranchIndex(clean, note)
                : 0;
            const peeled = peelNoteStructure(branches[targetBranchIdx]);

            // 1. 若選擇「無效果 (none)」：徹底剝除所有 flags
            if (selectedModifier === 'none') {
                if (peeled.type === 'slide') {
                    const isTrackClick = (note.hitPart === 'track' || note.hitPart === 'tail' || note.hitPart === 'delay')
                        || (note.type === 'slide' && note.hitPart !== 'head');
                    if (isTrackClick) {
                        peeled.trackFlags.clear();
                        simpleToast({ content: t('visualEditor.clearSlideModifier'), type: 'info', timeout: 1000 });
                    } else {
                        peeled.headFlags.clear();
                        simpleToast({ content: t('visualEditor.clearStarModifier'), type: 'info', timeout: 1000 });
                    }
                } else {
                    peeled.flags.clear();
                    simpleToast({ content: t('visualEditor.clearAllModifiers'), type: 'info', timeout: 1000 });
                }
            } else {
                // 2. 具體旗標操作
                const targetFlag = selectedModifier === 'ex' ? 'x' :
                    selectedModifier === 'break' ? 'b' :
                        selectedModifier === 'mine' ? 'm' :
                            selectedModifier === 'firework' ? 'f' : '';
                const modLabel = selectedModifier === 'ex' ? 'EX' :
                    selectedModifier === 'break' ? 'Break' :
                        selectedModifier === 'mine' ? t('visualToolbar.modMine') :
                            selectedModifier === 'firework' ? t('visualToolbar.modFirework') : '';

                // 相容性防呆校驗 (參考 decode.js)
                if (targetFlag === 'f' && !peeled.isTouch) {
                    simpleToast({ content: t('visualEditor.fireworkTouchOnly'), type: 'warning', timeout: 1500 });
                    return;
                }

                if (peeled.type === 'slide') {
                    const isTrackClick = (note.hitPart === 'track' || note.hitPart === 'tail' || note.hitPart === 'delay')
                        || (note.type === 'slide' && note.hitPart !== 'head');
                    if (isTrackClick) {
                        // 點擊軌跡：支援 b 與 m
                        if (targetFlag === 'x') {
                            simpleToast({ content: t('visualEditor.slideNoEx'), type: 'warning', timeout: 1500 });
                            return;
                        }
                        if (targetFlag === 'f') {
                            simpleToast({ content: t('visualEditor.fireworkTouchOnly'), type: 'warning', timeout: 1500 });
                            return;
                        }

                        if (peeled.trackFlags.has(targetFlag)) {
                            // 已存在 -> 剝除 (Toggle off)
                            peeled.trackFlags.delete(targetFlag);
                            simpleToast({ content: t('visualEditor.modRemoved', { target: t('visualEditor.targetTrack'), mod: modLabel }), type: 'info', timeout: 1000 });
                        } else {
                            // 不存在 -> 疊加 (b 與 m 可共存)
                            applyOverlayFlagToSet(peeled.trackFlags, targetFlag, false);
                            simpleToast({ content: t('visualEditor.modApplied', { target: t('visualEditor.targetTrack'), mod: modLabel }), type: 'success', timeout: 1000 });
                        }
                    } else {
                        // 點擊星星頭：支援 b, x, m (b 與 m/x 共存)
                        if (targetFlag === 'f') {
                            simpleToast({ content: t('visualEditor.fireworkTouchOnly'), type: 'warning', timeout: 1500 });
                            return;
                        }

                        if (peeled.headFlags.has(targetFlag)) {
                            // 已存在 -> 剝除 (Toggle off)
                            peeled.headFlags.delete(targetFlag);
                            simpleToast({ content: t('visualEditor.modRemoved', { target: t('visualEditor.targetStarHead'), mod: modLabel }), type: 'info', timeout: 1000 });
                        } else {
                            // 不存在 -> 疊加
                            applyOverlayFlagToSet(peeled.headFlags, targetFlag, false);
                            simpleToast({ content: t('visualEditor.modApplied', { target: t('visualEditor.targetStarHead'), mod: modLabel }), type: 'success', timeout: 1000 });
                        }
                    }
                } else {
                    // 普通 / Hold / Touch 音符
                    if (peeled.flags.has(targetFlag)) {
                        // 已存在 -> 剝除 (Toggle off)
                        peeled.flags.delete(targetFlag);
                        simpleToast({ content: t('visualEditor.modRemoved', { target: t('visualEditor.targetNote'), mod: modLabel }), type: 'info', timeout: 1000 });
                    } else {
                        // 不存在 -> 疊加 (b 與 m 可共存)
                        applyOverlayFlagToSet(peeled.flags, targetFlag, false);
                        simpleToast({ content: t('visualEditor.modApplied', { target: t('visualEditor.targetNote'), mod: modLabel }), type: 'success', timeout: 1000 });
                    }
                }
            }

            branches[targetBranchIdx] = rebuildPeeledNote(peeled);
            nextClean = hasStarBranches ? branches.join('*') : branches[0];
        } else {
            nextClean = getNextNoteClean(clean, lane);
            simpleToast({ content: t('visualEditor.noteTypeChanged', { note: nextClean }), type: 'success', timeout: 1000 });
        }

        const newPart = prefix + nextClean;

        parts[partIndex] = newPart;
        rawData[commaIndex] = parts.join('/');

        const newContent = rawData.join(',');
        updateEditorAndSave(newContent);
    };

    const getNoteCurrentProperties = (note) => {
        const commaIndex = note?.index;
        if (commaIndex === undefined || commaIndex === null) return null;
        const lane = note.pos;
        const isTouch = (note.type === 'touch' || Boolean(note.touchPos));
        if (!lane && !isTouch) return null;

        const rawData = getRawData();
        const segment = rawData[commaIndex] ? rawData[commaIndex].trim() : "";
        if (segment === "" || segment.startsWith("||")) return null;

        const parts = splitAndExpandSegmentParts(segment);
        const partIndex = findNotePartIndex(parts, note);

        if (partIndex === -1) return null;

        const originalPart = parts[partIndex];
        const clean = stripLeadingTags(originalPart);
        const targetBranch = (note.type === 'slide' && clean.includes('*'))
            ? clean.split('*')[findSlideStarBranchIndex(clean, note)]
            : clean;

        const bracketMatch = targetBranch.match(/\[([^\]]*)\]/);
        const duration = bracketMatch ? bracketMatch[1] : null;

        const slideMatch = targetBranch.match(/((?:pp)|(?:qq)|[-<>^vpqszVw])/);
        const slidePattern = slideMatch ? slideMatch[1] : null;

        const isSlide = !!slideMatch || note.type === 'slide' || !!note.slideType;
        const isHold = targetBranch.includes('h') || !!note.isHold || !!note.isTouchHold;
        const isTouchNote = note.type === 'touch' || Boolean(note.touchPos) || /^[A-E]\d|C/i.test(clean);

        return {
            part: targetBranch,
            duration,
            slidePattern,
            isSlide,
            isHold,
            isTouch: isTouchNote,
            hitPart: note.hitPart || (note.type === 'slide' ? 'track' : 'head')
        };
    };

    const applyNotePropertyInRawData = (rawData, note, { duration, slidePattern, fullSlideString, slideDelaySec, omitDefaultDelay }) => {
        const commaIndex = note?.index;
        if (commaIndex === undefined || commaIndex === null) return null;
        const lane = note.pos;
        const isTouch = (note.type === 'touch' || Boolean(note.touchPos));
        if (!lane && !isTouch) return null;

        const rawSeg = rawData[commaIndex] || '';
        const leadingWsMatch = rawSeg.match(/^(\s*)/);
        const leadingWs = leadingWsMatch ? leadingWsMatch[1] : '';
        const segment = rawSeg.trim();
        if (segment === "" || segment.startsWith("||")) return null;

        const parts = splitAndExpandSegmentParts(segment);
        const partIndex = findNotePartIndex(parts, note);

        if (partIndex === -1) return null;

        const originalPart = parts[partIndex];
        const clean = stripLeadingTags(originalPart);
        const prefix = originalPart.substring(0, originalPart.length - clean.length);

        let nextClean = clean;
        const hasStarBranches = (note.type === 'slide' && clean.includes('*'));
        const branches = hasStarBranches ? clean.split('*') : [clean];
        const targetBranchIdx = hasStarBranches ? findSlideStarBranchIndex(clean, note) : 0;
        let branchToken = branches[targetBranchIdx];

        if (fullSlideString !== undefined && fullSlideString !== null) {
            branchToken = fullSlideString;
        } else {
            if (duration !== undefined && duration !== null) {
                const rawDur = duration.replace(/[\[\]]/g, '');
                if (branchToken.includes('[')) {
                    branchToken = branchToken.replace(/\[([^\]]*##)?[^\]]*\]/, (_, delayPrefix) => `[${delayPrefix || ''}${rawDur}]`);
                } else {
                    branchToken = branchToken + `[${rawDur}]`;
                }
            }

            if (slideDelaySec !== undefined && slideDelaySec !== null) {
                const formattedDelay = String(Math.max(0, Math.round(Number(slideDelaySec) * 10000) / 10000));
                if (branchToken.includes('[')) {
                    branchToken = branchToken.replace(/\[([^\]]*)\]/, (_, inner) => {
                        const movePart = inner.includes('##') ? inner.split('##')[1].trim() : inner.trim();
                        if (omitDefaultDelay && !movePart.includes('#')) {
                            return `[${movePart}]`;
                        }
                        return `[${formattedDelay}##${movePart}]`;
                    });
                } else {
                    branchToken = branchToken + `[${formattedDelay}##4:1]`;
                }
            }

            if (slidePattern !== undefined && slidePattern !== null) {
                const REGEX_SLIDE_SYM = /((?:pp)|(?:qq)|[-<>^vpqszVw])/;
                if (REGEX_SLIDE_SYM.test(branchToken)) {
                    branchToken = branchToken.replace(REGEX_SLIDE_SYM, slidePattern);
                }
            }
        }

        if (hasStarBranches) {
            branches[targetBranchIdx] = branchToken;
            nextClean = branches.join('*');
        } else {
            nextClean = branchToken;
        }

        const newPart = prefix + nextClean;
        parts[partIndex] = newPart;
        rawData[commaIndex] = leadingWs + parts.join('/');
        return nextClean;
    };

    const visualUpdateNoteProperty = (note, propertyOpts) => {
        const rawData = getRawData();
        const nextClean = applyNotePropertyInRawData(rawData, note, propertyOpts);
        if (!nextClean) return;

        const newContent = rawData.join(',');
        updateEditorAndSave(newContent);
        simpleToast({ content: t('visualEditor.noteUpdated', { note: nextClean }), type: 'success', timeout: 1000 });
    };

    const visualUpdateNotesDuration = (notesOrEntries, fixedDurationStr = null) => {
        const list = Array.isArray(notesOrEntries) ? notesOrEntries : (notesOrEntries ? [notesOrEntries] : []);
        if (list.length === 0) return;

        const rawData = getRawData();
        const settings = getSettings();
        const gridDiv = settings?.gridDivision || 4;
        let updatedCount = 0;
        let lastClean = '';

        for (const entry of list) {
            const note = entry?.note || entry;
            if (!note) continue;
            let durationStr = fixedDurationStr;
            if (!durationStr) {
                const durSec = Number(entry?.duration);
                if (!Number.isFinite(durSec) || durSec <= 0) continue;
                const currentBpm = getBpmAtTime(note.time);
                const tickPeriod = (240 / currentBpm) / gridDiv;
                const numTicks = Math.max(1, Math.round(durSec / tickPeriod));
                durationStr = `${gridDiv}:${numTicks}`;
            }
            const nextClean = applyNotePropertyInRawData(rawData, note, { duration: durationStr });
            if (nextClean) {
                updatedCount++;
                lastClean = nextClean;
            }
        }

        if (updatedCount > 0) {
            updateEditorAndSave(rawData.join(','));
            if (updatedCount === 1) {
                simpleToast({ content: t('visualEditor.noteUpdated', { note: lastClean }), type: 'success', timeout: 1000 });
            } else {
                simpleToast({ content: t('visualEditor.notesUpdatedCount', { count: updatedCount }) || `已更新 ${updatedCount} 個音符時長`, type: 'success', timeout: 1000 });
            }
        }
    };

    const getNoteTouchGroup = (note) => {
        const commaIndex = note?.index;
        if (commaIndex === undefined || commaIndex === null) return null;
        const rawData = getRawData();
        const segment = rawData[commaIndex] ? rawData[commaIndex].trim() : "";
        if (segment === "" || segment.startsWith("||")) return null;

        const parts = splitAndExpandSegmentParts(segment);
        let leadingTags = "";
        const touchNotes = [];
        const nonTouchParts = [];

        parts.forEach((p, idx) => {
            const clean = stripLeadingTags(p);
            if (idx === 0) {
                leadingTags = p.substring(0, p.length - clean.length);
            }
            const peeled = peelNoteStructure(clean);
            if (peeled.isTouch) {
                touchNotes.push({
                    raw: clean,
                    pos: peeled.pos,
                    isHold: peeled.isHold,
                    duration: peeled.duration ? peeled.duration.replace(/[\[\]]/g, '') : '',
                    flags: new Set(peeled.flags)
                });
            } else {
                nonTouchParts.push(clean);
            }
        });

        let initialSelectedIndex = 0;
        const targetPos = note.touchPos === 'C' ? 'C' : ((note.touchPos && note.pos) ? `${note.touchPos}${note.pos}` : null);
        if (targetPos) {
            const foundIdx = touchNotes.findIndex(t => t.pos === targetPos);
            if (foundIdx !== -1) initialSelectedIndex = foundIdx;
        }

        return {
            commaIndex,
            leadingTags,
            touchNotes,
            nonTouchParts,
            initialSelectedIndex
        };
    };

    const visualUpdateTouchGroup = (commaIndex, { leadingTags = "", nonTouchParts = [], touchNotes = [] }) => {
        const rawData = getRawData();
        if (commaIndex === undefined || commaIndex === null || commaIndex >= rawData.length) return;

        const touchPartStrings = touchNotes.map(tn => {
            const flagsStr = formatTouchFlags(tn.flags);
            const holdStr = tn.isHold ? 'h' : '';
            const durStr = tn.isHold ? (tn.duration ? `[${tn.duration.replace(/[\[\]]/g, '')}]` : '[4:1]') : '';
            return `${tn.pos}${holdStr}${durStr}${flagsStr}`;
        });

        const allParts = [...nonTouchParts, ...touchPartStrings];
        let newSegment = "";
        if (allParts.length > 0) {
            allParts[0] = leadingTags + allParts[0];
            newSegment = allParts.join('/');
        } else {
            newSegment = leadingTags;
        }

        rawData[commaIndex] = newSegment;
        const newContent = rawData.join(',');
        updateEditorAndSave(newContent);
    };

    const visualPlaceTimingTag = (type, clickTime, originalTag = null) => {
        const snappedTime = quantizeTime(clickTime);
        if (snappedTime === null || snappedTime === undefined) {
            simpleToast({ content: t('visualEditor.tooFarFromBeat'), type: 'warning', timeout: 1500 });
            return;
        }

        const closestIndex = getOrCreateCommaIndex(snappedTime);
        if (closestIndex === null || closestIndex === undefined) {
            simpleToast({ content: t('visualEditor.cannotLocateBeat'), type: 'warning', timeout: 1500 });
            return;
        }

        const rawData = getRawData();
        let segment = rawData[closestIndex] ? rawData[closestIndex].trim() : "";
        if (segment.startsWith("||")) {
            simpleToast({ content: t('visualEditor.cannotPlaceInComment'), type: 'warning', timeout: 1500 });
            return;
        }

        if (type === 'bpm') {
            let currentBpm = originalTag ? originalTag.value : (getClockBpm() || 120);
            const decodedTags = getDecodedTags();
            if (!originalTag && decodedTags) {
                const bpmTag = decodedTags.filter(t => t.type === 'bpm' && t.time <= snappedTime + 0.001).sort((a, b) => b.time - a.time)[0];
                if (bpmTag) currentBpm = bpmTag.value;
            }

            const existingBpmMatch = segment.match(/\(([0-9]+(?:\.[0-9]+)?)\)/);
            if (existingBpmMatch) {
                currentBpm = parseFloat(existingBpmMatch[1]);
            }

            const applyBpm = (bpmVal) => {
                const raw = getRawData();
                let curSegment = raw[closestIndex] ? raw[closestIndex].trim() : "";
                raw[closestIndex] = formatSegmentTags(curSegment, { bpm: bpmVal });
                updateEditorAndSave(raw.join(','));
                simpleToast({ content: t('visualEditor.bpmSetSuccess', { bpm: bpmVal }), type: 'success', timeout: 1000 });
            };

            // 放置或編輯時皆彈窗詢問該點要設定的 BPM 數值
            openBpmInputModal({
                currentBpm,
                onApply: applyBpm
            });
        } else if (type === 'split') {
            let currentDiv = originalTag ? originalTag.value : (getSettings().gridDivision || 4);
            const decodedTags = getDecodedTags();
            if (!originalTag && decodedTags) {
                const splitTag = decodedTags.filter(t => t.type === 'split' && t.time <= snappedTime + 0.001).sort((a, b) => b.time - a.time)[0];
                if (splitTag) currentDiv = splitTag.value;
            }

            const existingDivMatch = segment.match(/\{([^\}]+)\}/);
            if (existingDivMatch) {
                currentDiv = existingDivMatch[1];
            }

            const applyDiv = (divVal) => {
                const raw = getRawData();
                let curSegment = raw[closestIndex] ? raw[closestIndex].trim() : "";
                raw[closestIndex] = formatSegmentTags(curSegment, { split: divVal });
                updateEditorAndSave(raw.join(','));
                simpleToast({ content: t('visualEditor.divisionSetSuccess', { division: divVal }), type: 'success', timeout: 1000 });
            };

            // 放置或編輯時皆彈窗詢問該點要放置的時值
            openDivisionInputModal({
                currentDiv,
                onApply: applyDiv
            });
        }
    };

    const visualDeleteTag = (tag) => {
        if (!tag) return;
        const rawData = getRawData();
        const dataIndexToTime = getDataIndexToTime();
        if (!dataIndexToTime || dataIndexToTime.length === 0) return;

        let targetIdx = -1;
        let minDiff = Infinity;
        for (let idx = 0; idx < dataIndexToTime.length; idx++) {
            const diff = Math.abs(dataIndexToTime[idx] - tag.time);
            if (diff < 0.02) {
                const seg = rawData[idx] || "";
                const hasMatch = (tag.type === 'bpm') ? /\([0-9]+(?:\.[0-9]+)?\)/.test(seg) : /\{[^\}]+\}/.test(seg);
                if (hasMatch && diff < minDiff) {
                    minDiff = diff;
                    targetIdx = idx;
                }
            }
        }
        if (targetIdx === -1) {
            for (let idx = 0; idx < dataIndexToTime.length; idx++) {
                const diff = Math.abs(dataIndexToTime[idx] - tag.time);
                if (diff < 0.02 && diff < minDiff) {
                    minDiff = diff;
                    targetIdx = idx;
                }
            }
        }
        if (targetIdx === -1) return;

        let segment = rawData[targetIdx] ? rawData[targetIdx] : "";
        if (tag.type === 'bpm') {
            segment = segment.replace(/\([0-9]+(?:\.[0-9]+)?\)/, '');
            rawData[targetIdx] = segment;
            updateEditorAndSave(rawData.join(','));
            simpleToast({ content: t('visualEditor.bpmDeleted') || '已刪除 BPM 標籤', type: 'success', timeout: 1000 });
        } else if (tag.type === 'split') {
            segment = segment.replace(/\{[^\}]+\}/, '');
            rawData[targetIdx] = segment;
            updateEditorAndSave(rawData.join(','));
            simpleToast({ content: t('visualEditor.divisionDeleted') || '已刪除時值標籤', type: 'success', timeout: 1000 });
        }
    };

    const visualEditTag = (tag) => {
        if (!tag) return;
        visualPlaceTimingTag(tag.type, tag.time, tag);
    };

    const getBpmAtTime = (time) => {
        let currentBpm = getClockBpm() || 120;
        const decodedTags = getDecodedTags();
        if (decodedTags) {
            const bpmTag = decodedTags.filter(t => t.type === 'bpm' && t.time <= time + 0.001).sort((a, b) => b.time - a.time)[0];
            if (bpmTag) currentBpm = bpmTag.value;
        }
        return currentBpm;
    };

    const visualUpdateHoldDuration = (noteOrBatch, durationSec) => {
        if (Array.isArray(noteOrBatch)) {
            visualUpdateNotesDuration(noteOrBatch);
            return;
        }
        if (!noteOrBatch || durationSec <= 0) return;
        const currentBpm = getBpmAtTime(noteOrBatch.time);
        const settings = getSettings();
        const gridDiv = settings?.gridDivision || 4;
        const tickPeriod = (240 / currentBpm) / gridDiv;
        const numTicks = Math.max(1, Math.round(durationSec / tickPeriod));

        const durationStr = `${gridDiv}:${numTicks}`;
        visualUpdateNoteProperty(noteOrBatch, { duration: durationStr });
    };

    const visualUpdateSlideDelay = (note, delaySec) => {
        if (!note || delaySec === undefined || delaySec === null || delaySec < 0) return;
        const currentBpm = getBpmAtTime(note.time);
        const safeDelay = Math.max(0, Math.round(Number(delaySec) * 10000) / 10000);
        const defaultDelay = 60 / currentBpm;
        visualUpdateNoteProperty(note, {
            slideDelaySec: safeDelay,
            omitDefaultDelay: Math.abs(safeDelay - defaultDelay) < 1e-3
        });
    };

    const visualMoveNotes = (moves) => {
        if (!Array.isArray(moves) || moves.length === 0) return [];
        const settings = getSettings();
        const res = moveNotesInSimai({
            rawData: getRawData(),
            dataIndexToTime: getDataIndexToTime(),
            moves,
            quantizeTime,
            gridDivision: settings?.gridDivision || 4,
            defaultBpm: getClockBpm() || 60
        });
        if (res.movedTargets.length > 0) {
            setRawData(res.rawData);
            if (res.dataIndexToTime) {
                setDataIndexToTime(res.dataIndexToTime);
            }
            updateEditorAndSave(res.rawData.join(','));
        }
        return res.movedTargets;
    };

    const visualCopyNotes = (noteOrNotes) => {
        return copyNotesFromSimai({
            rawData: getRawData(),
            dataIndexToTime: getDataIndexToTime(),
            notes: noteOrNotes,
            defaultBpm: getClockBpm() || 60
        });
    };

    const visualPasteNotes = ({ clipboardItems, anchorTime, onBeforeCommit, onResult }) => {
        if (!Array.isArray(clipboardItems) || clipboardItems.length === 0) {
            onResult?.({ pastedTargets: [], skippedCount: 0 });
            return [];
        }
        const settings = getSettings();
        const res = pasteNotesInSimai({
            rawData: getRawData(),
            dataIndexToTime: getDataIndexToTime(),
            clipboardItems,
            anchorTime,
            quantizeTime,
            gridDivision: settings?.gridDivision || 4,
            defaultBpm: getClockBpm() || 60
        });
        if (res.pastedTargets.length > 0) {
            if (typeof onBeforeCommit === 'function') {
                onBeforeCommit(res.pastedTargets);
            }
            setRawData(res.rawData);
            if (res.dataIndexToTime) {
                setDataIndexToTime(res.dataIndexToTime);
            }
            updateEditorAndSave(res.rawData.join(','));
        }
        onResult?.({ pastedTargets: res.pastedTargets, skippedCount: res.skippedCount || 0 });
        return res.pastedTargets;
    };

    const visualTransformNotes = (noteOrNotes, kind, direction = 1, { onBeforeCommit } = {}) => {
        const res = transformNotesInSimai({
            rawData: getRawData(),
            notes: noteOrNotes,
            kind,
            direction
        });
        if (res.changedCount > 0) {
            if (typeof onBeforeCommit === 'function') {
                onBeforeCommit(res.transformedTargets);
            }
            setRawData(res.rawData);
            updateEditorAndSave(res.rawData.join(','), { sync: true });
        }
        return res;
    };

    return {
        getOrCreateCommaIndex,
        stripLeadingTags,
        visualPlaceNote,
        visualPlaceHoldNote,
        visualDeleteNote,
        visualChangeNote,
        visualApplyModifierToNotes,
        getNoteCurrentProperties,
        visualUpdateNoteProperty,
        visualUpdateNotesDuration,
        getNoteTouchGroup,
        visualUpdateTouchGroup,
        visualPlaceTimingTag,
        visualDeleteTag,
        visualEditTag,
        visualUpdateHoldDuration,
        visualUpdateSlideDelay,
        visualMoveNotes,
        visualCopyNotes,
        visualPasteNotes,
        visualTransformNotes
    };
}

/**
 * 建立視覺化編輯器滾動與指針拖曳控制器
 * @param {Object} ctx
 */
export function initVisualScroller(ctx) {
    const {
        visualEditor,
        previewCanvas,
        getVisualEditorRenderer,
        getPreviewRender,
        getRealTime,
        updateVisualTime,
        slideInputDebounce,
        getSettings,
        saveSettingsDebounce,
        draw,
        getPlayButton,
        getPlaybackEngine
    } = ctx;

    const MIN_ZOOM = 15;
    const MAX_ZOOM = 400;

    const setSlidingState = (sliding) => {
        const pb = getPlaybackEngine ? getPlaybackEngine() : appContext.playbackEngine;
        if (pb) {
            pb.timeControlSliding = sliding;
            if (sliding && pb.isPlaying) {
                pb.audioManager?.stopBGM();
            }
        }
    };

    const visualScroller = {
        isActive: false,
        startX: 0, startY: 0,
        lastX: 0, lastY: 0,
        startTime: 0,
        lastTime: 0,
        velocity: 0,
        axis: 'vertical',
        momentumFrame: null,
        frictionCoeff: 0.01,

        pxToSec(px) {
            const visualEditorRenderer = getVisualEditorRenderer();
            const previewRender = getPreviewRender();
            const currentRenderer = this.axis === 'vertical' ? visualEditorRenderer : previewRender;
            const zoom = currentRenderer ? currentRenderer.zoom : 100;
            return px / zoom;
        }
    };

    // 平滑滾輪控制器 (Smooth Wheel Scroller)
    let smoothWheelTargetTime = null;
    let smoothWheelFrame = null;
    let lastSmoothWheelTime = 0;
    const SMOOTH_WHEEL_DAMPING = 24; // 每秒逼近係數 (約 120ms 內絲滑抵達，反應迅捷無拖沓)

    const finishWheelSliding = () => {
        smoothWheelFrame = null;
        smoothWheelTargetTime = null;
        const pb = getPlaybackEngine ? getPlaybackEngine() : appContext.playbackEngine;
        if (pb) {
            if (typeof pb.finishSlideInput === 'function') {
                pb.finishSlideInput();
            } else if (typeof pb._handleSlideInputDebounce === 'function') {
                pb._handleSlideInputDebounce();
            } else {
                slideInputDebounce();
            }
        } else {
            slideInputDebounce();
        }
    };

    const stopSmoothWheel = (resumePlayback = false) => {
        if (smoothWheelFrame !== null) {
            cancelAnimationFrame(smoothWheelFrame);
            smoothWheelFrame = null;
        }
        smoothWheelTargetTime = null;
        if (resumePlayback) {
            finishWheelSliding();
        }
    };

    const stepSmoothWheel = (now) => {
        if (smoothWheelTargetTime === null) {
            smoothWheelFrame = null;
            return;
        }

        const dt = now - lastSmoothWheelTime;
        lastSmoothWheelTime = now;
        const clampedDt = Math.min(100, Math.max(1, dt));

        const currentTime = getRealTime();
        const diff = smoothWheelTargetTime - currentTime;

        // 當與目標差距小於 0.0005 秒時，直接抵達目標並結束補間動畫
        if (Math.abs(diff) < 0.0005) {
            updateVisualTime(smoothWheelTargetTime);
            finishWheelSliding();
            return;
        }

        // 指數阻尼平滑插值 (Exponential smoothing)，與螢幕更新率 (60Hz/120Hz/144Hz) 無關的平滑速度
        const factor = 1 - Math.exp(-SMOOTH_WHEEL_DAMPING * (clampedDt / 1000));
        const stepDelta = diff * factor;
        const prevActual = getRealTime();
        updateVisualTime(prevActual + stepDelta);
        const nextActual = getRealTime();

        // 碰壁檢測或單步穿透跨越目標檢測：避免過衝震盪或卡在時間軸邊緣
        const remainingDiff = smoothWheelTargetTime - nextActual;
        if (
            (Math.abs(nextActual - prevActual) < 0.00001 && Math.abs(stepDelta) > 0.0005) ||
            Math.abs(remainingDiff) < 0.0005 ||
            (diff > 0 && remainingDiff <= 0) ||
            (diff < 0 && remainingDiff >= 0)
        ) {
            updateVisualTime(smoothWheelTargetTime);
            finishWheelSliding();
            return;
        }

        smoothWheelFrame = requestAnimationFrame(stepSmoothWheel);
    };

    const startMomentum = () => {
        cancelAnimationFrame(visualScroller.momentumFrame);
        let vel = visualScroller.velocity;
        let lastFrameTime = performance.now();
        const directionMult = visualScroller.axis === 'vertical' ? 1 : -1;

        const step = (now) => {
            const dt = now - lastFrameTime;
            lastFrameTime = now;
            const clampedDt = Math.min(100, dt);

            if (Math.abs(vel) < 0.04) {
                visualScroller.momentumFrame = null;
                slideInputDebounce();
                return;
            }

            const deltaPx = vel * clampedDt * directionMult;
            const visualEditorRenderer = getVisualEditorRenderer();
            if (visualScroller.axis === 'vertical' && typeof visualEditorRenderer?.shiftTimeByVisualPixels === 'function') {
                updateVisualTime(visualEditorRenderer.shiftTimeByVisualPixels(getRealTime(), deltaPx));
            } else {
                const deltaSec = visualScroller.pxToSec(deltaPx);
                updateVisualTime(getRealTime() + deltaSec);
            }
            vel *= Math.exp(-visualScroller.frictionCoeff * clampedDt);
            visualScroller.momentumFrame = requestAnimationFrame(step);
        };
        visualScroller.momentumFrame = requestAnimationFrame(step);
    };

    const bindScrollerEvents = (element, axis = 'vertical') => {
        if (!element) return;
        element.style.touchAction = 'none';
        element.style.cursor = 'grab';

        element.addEventListener('pointerdown', (e) => {
            const playButton = getPlayButton();
            const settings = getSettings();
            if (playButton && playButton.dataset.playing === 'true' && settings.autoPauseOnScroll) {
                playButton.click();
            }
            if (e.button !== 0) return;
            cancelAnimationFrame(visualScroller.momentumFrame);
            stopSmoothWheel();
            setSlidingState(true);

            visualScroller.isActive = true;
            visualScroller.axis = axis;
            visualScroller.lastTime = performance.now();
            visualScroller.startTime = getRealTime();
            visualScroller.velocity = 0;

            if (axis === 'vertical') {
                visualScroller.startY = e.clientY;
                visualScroller.lastY = e.clientY;
            } else {
                visualScroller.startX = e.clientX;
                visualScroller.lastX = e.clientX;
            }

            element.setPointerCapture(e.pointerId);
            element.style.cursor = 'grabbing';
        });

        element.addEventListener('pointermove', (e) => {
            if (!visualScroller.isActive) return;

            const now = performance.now();
            const dt = now - visualScroller.lastTime;

            if (axis === 'vertical') {
                const currentY = e.clientY;
                if (dt > 0) {
                    const instantVel = (currentY - visualScroller.lastY) / dt;
                    visualScroller.velocity = visualScroller.velocity * 0.3 + instantVel * 0.7;
                }
                const deltaPx = -(visualScroller.startY - currentY);
                const visualEditorRenderer = getVisualEditorRenderer();
                if (typeof visualEditorRenderer?.shiftTimeByVisualPixels === 'function') {
                    updateVisualTime(visualEditorRenderer.shiftTimeByVisualPixels(visualScroller.startTime, deltaPx));
                } else {
                    const deltaSec = visualScroller.pxToSec(visualScroller.startY - currentY);
                    updateVisualTime(visualScroller.startTime - deltaSec);
                }
                visualScroller.lastY = currentY;
            } else {
                const currentX = e.clientX;
                if (dt > 0) {
                    const instantVel = (currentX - visualScroller.lastX) / dt;
                    visualScroller.velocity = visualScroller.velocity * 0.3 + instantVel * 0.7;
                }
                const deltaSec = visualScroller.pxToSec(visualScroller.startX - currentX);
                updateVisualTime(visualScroller.startTime + deltaSec);
                visualScroller.lastX = currentX;
            }
            visualScroller.lastTime = now;
        });

        const handlePointerUp = (e) => {
            if (!visualScroller.isActive) return;
            visualScroller.isActive = false;
            element.releasePointerCapture(e.pointerId);
            element.style.cursor = 'grab';

            if (Math.abs(visualScroller.velocity) > 0.05) {
                startMomentum();
            } else {
                slideInputDebounce();
            }
        };

        element.addEventListener('pointerup', handlePointerUp);
        element.addEventListener('pointercancel', handlePointerUp);

        element.addEventListener('wheel', (e) => {
            e.preventDefault();
            const visualEditorRenderer = getVisualEditorRenderer();
            const previewRender = getPreviewRender();
            const renderer = axis === 'vertical' ? visualEditorRenderer : previewRender;
            if (!renderer) return;

            const settings = getSettings();
            const playButton = getPlayButton();
            if (playButton && playButton.dataset.playing === 'true' && settings.autoPauseOnScroll) {
                playButton.click();
            }

            if (e.ctrlKey) {
                const factor = e.deltaY > 0 ? (1 / 1.15) : 1.15;
                const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, settings.visualZoom * factor));
                settings.visualZoom = newZoom;
                renderer.setZoom(newZoom);
                saveSettingsDebounce();
                draw();
            } else {
                // 優先使用符合當前軸向的位移分量 (preview 水平軸優先判斷 deltaX，visualEditor 垂直軸使用 deltaY)
                const rawDelta = (axis === 'horizontal' && Math.abs(e.deltaX) > Math.abs(e.deltaY))
                    ? e.deltaX
                    : e.deltaY;

                // 將 rawDelta 根據 deltaMode 標準化為像素位移量 (像素模式直接使用，行模式換算為基準行高 24px)
                const deltaPixels = e.deltaMode === 1
                    ? rawDelta * 24
                    : (e.deltaMode === 2 ? rawDelta * 200 : rawDelta);

                // 依據當前實際縮放倍率 (zoom) 動態換算基準時間位移量
                const currentZoom = renderer.zoom || settings.visualZoom || 100;

                // 滾輪靈敏度倍率 (預設 1.0)
                const sensitivity = (typeof settings.wheelSensitivity === 'number' && !isNaN(settings.wheelSensitivity))
                    ? Math.max(0.1, settings.wheelSensitivity)
                    : 1.0;

                const scrollDelta = (deltaPixels / currentZoom) * sensitivity;

                // 判斷是否需要反轉滾輪方向 (支援 'none' | 'preview' | 'visualEditor' | 'both')
                const targetType = axis === 'vertical' ? 'visualEditor' : 'preview';
                const invertSetting = settings.invertWheelDirection || 'none';
                const isReversed = (invertSetting === 'both') || (invertSetting === targetType)
                    || (targetType === 'preview' && settings.invertPreviewWheel)
                    || (targetType === 'visualEditor' && settings.invertVisualEditorWheel);

                // 預設 (isReversed === false): 向上滾動 (delta < 0) 推進時間，向下滾動 (delta > 0) 倒退時間
                // 反轉 (isReversed === true): 向上滾動倒退時間，向下滾動推進時間
                const directionMultiplier = isReversed ? 1 : -1;
                const deltaSec = directionMultiplier * scrollDelta;

                // 平滑滾輪控制 (預設啟用)
                const isSmoothEnabled = settings.smoothScroll !== false;
                const computeNextTime = (baseTime) => {
                    if (axis === 'vertical' && typeof renderer.shiftTimeByVisualPixels === 'function') {
                        return renderer.shiftTimeByVisualPixels(baseTime, directionMultiplier * deltaPixels * sensitivity);
                    }
                    return baseTime + directionMultiplier * scrollDelta;
                };

                if (isSmoothEnabled) {
                    cancelAnimationFrame(visualScroller.momentumFrame);
                    setSlidingState(true);
                    const currentTime = getRealTime();
                    // 若當前無進行中的平滑滾動或目標偏移偏離過遠，重置目標基準
                    if (smoothWheelTargetTime === null || Math.abs(smoothWheelTargetTime - currentTime) > 5) {
                        smoothWheelTargetTime = currentTime;
                    }
                    smoothWheelTargetTime = computeNextTime(smoothWheelTargetTime);

                    if (smoothWheelFrame === null) {
                        lastSmoothWheelTime = performance.now();
                        smoothWheelFrame = requestAnimationFrame(stepSmoothWheel);
                    }
                    // 注意：平滑滾動由 stepSmoothWheel 動態驅動時間軸，完成時透過 finishWheelSliding 立即恢復播放，
                    // 切勿在此重複呼叫 80ms 的 slideInputDebounce()，以避免中途提前重設狀態或結束時畫面卡住
                } else {
                    stopSmoothWheel();
                    setSlidingState(true);
                    updateVisualTime(computeNextTime(getRealTime()));
                    slideInputDebounce();
                }
            }
        }, { passive: false });
    };

    const cancelTrackScroll = (pointerId) => {
        cancelAnimationFrame(visualScroller.momentumFrame);
        visualScroller.momentumFrame = null;
        stopSmoothWheel();
        visualScroller.isActive = false;
        setSlidingState(false);
        if (visualEditor) {
            visualEditor.style.cursor = 'grab';
            if (pointerId !== undefined && visualEditor.releasePointerCapture) {
                try { visualEditor.releasePointerCapture(pointerId); } catch (_) { }
            }
        }
    };

    if (visualEditor) bindScrollerEvents(visualEditor, 'vertical');
    if (previewCanvas) bindScrollerEvents(previewCanvas, 'horizontal');

    return {
        visualScroller,
        startMomentum,
        stopSmoothWheel,
        bindScrollerEvents,
        cancelTrackScroll
    };
}
