/**
 * 遊玩模擬用的相同 Slide 分組。
 *
 * 模擬的手指只依譜面移動，所有 Slide 又讀同一份感應區狀態，因此軌道與時間相同、排列上又相連的 Slide，
 * 每一步的判定狀態必然一樣。模擬時每組只計算排在最前面的代表，其餘成員複製它的狀態；
 * 分數、Combo 與判定文字仍逐條處理。手動遊玩與無理檢測不使用分組。
 */

/**
 * @typedef {Object} SlideGroup 一組相同的 Slide；連鎖的每一段各自成組
 * @property {Object} rep 代表，排在整組最前面
 * @property {number} fingerPass 手指已移動到第幾步
 * @property {number} judgePass 判定已計算到第幾步
 * @property {{isTail: boolean, result: Object}[]} judged 代表這一步觸發的判定文字；isTail 表示觸發的是連鎖尾段
 */

/** 只列會影響判定的內容；顏色、大小、流速與時間的寫法不影響判定，不列入 */
function getJudgeKey(note) {
    return [
        note.pos, note.slideType, note.slideMid, note.slideEnd, note.slideDelay, note.slideDuration, note.cullSkipExtend,
        note.isBreak, note.isMine, note.isEx, note.hideHead, note.noHead, note.isHeadless, note.firstSlide, note.lastSlide,
    ].join();
}

/** 取得從 index 開始的整條連鎖；各段在譜面中沒有相連時回傳 null */
function getContiguousChain(notes, index) {
    const chain = notes[index].chainList;
    if (!chain) return null;
    for (let k = 0; k < chain.length; k++) {
        if (notes[index + k] !== chain[k] || chain[k].time !== notes[index].time) return null;
    }
    return chain;
}

function joinGroup(rep, note, followers) {
    rep._slideGroup ??= { rep, fingerPass: 0, judgePass: 0, judged: [] };
    note._slideGroup = rep._slideGroup;
    followers.push(note);
}

function buildSlideGroups(notes) {
    const followers = [];
    const len = notes.length;
    for (let start = 0; start < len;) {
        if (notes[start].type !== 'slide') {
            start++;
            continue;
        }
        // 判定游標只會停在 Slide 以外的音符，中間沒有隔著其他音符的 Slide 才保證同時被解鎖
        let end = start;
        while (end < len && notes[end].type === 'slide' && notes[end].time === notes[start].time) {
            notes[end++]._slideGroup = null;
        }
        if (end - start > 1) {
            const reps = new Map();
            for (let i = start; i < end;) {
                const chain = getContiguousChain(notes, i);
                if (!chain) {
                    i++;
                    continue;
                }
                const key = chain.map(getJudgeKey).join('/');
                const repChain = reps.get(key);
                if (repChain) {
                    chain.forEach((note, k) => joinGroup(repChain[k], note, followers));
                } else {
                    reps.set(key, chain);
                }
                i += chain.length;
            }
        }
        start = end;
    }
    return { notes, followers, pass: 0, isShared: false };
}

/** 取得譜面的分組，第一次使用時建立；沒有任何相同的 Slide 時回傳 null */
export function getSlideGroups(datas) {
    if (datas._slideGroups?.notes !== datas.notes) {
        datas._slideGroups = buildSlideGroups(datas.notes);
    }
    return datas._slideGroups.followers.length > 0 ? datas._slideGroups : null;
}

/** 判定區佇列以參考共用，離開模擬前必須以 separateSlideGroups 拆開 */
function copySlideState(from, to) {
    to.triggered = from.triggered;
    to.headTriggered = from.headTriggered;
    to.triggeredTime = from.triggeredTime;
    to.unlocked = from.unlocked;
    to.slideProgress = from.slideProgress;
    to.slideFinish = from.slideFinish;
    to.chainFinished = from.chainFinished;
    to.hideStar = from.hideStar;
    to.judgeResult = from.judgeResult;
    to._slideJudged = from._slideJudged;
    to.lastStayTime = from.lastStayTime;
    to._judgeDisplayTime = from._judgeDisplayTime;
    to._judgeVisualDisplayTime = from._judgeVisualDisplayTime;
    to._judgeSettleTime = from._judgeSettleTime;
    to._judgeEffectSpawned = from._judgeEffectSpawned;
    to._mineTouched = from._mineTouched;
    to._mineBarsHidden = from._mineBarsHidden;
    to._slideStartPlayed = from._slideStartPlayed;
    to._startEffectPlayed = from._startEffectPlayed;
    to._endEffectPlayed = from._endEffectPlayed;
    to._simplayAutoCompleted = from._simplayAutoCompleted;
    to._lastSimStepIdx = from._lastSimStepIdx;
    to._singleAreaTriggered = from._singleAreaTriggered;
    to.isWifi = from.isWifi;
    to.tableConst = from.tableConst;
    to.lastWaitTimeSec = from.lastWaitTimeSec;
    to.judgeTiming = from.judgeTiming;
    to.judgeQueue = from.judgeQueue;
    to.judgeQueues = from.judgeQueues;
    to._fullJudgeQueue = from._fullJudgeQueue;
    to._fullJudgeQueues = from._fullJudgeQueues;
    to._totalAreasCount = from._totalAreasCount;
    to._debugMeta = from._debugMeta;
}

/** 讓組內成員跟上代表目前的狀態 */
export function followSlideGroup(note) {
    const { chainList } = note;
    if (chainList.length > 1 && (note.lastSlide || !note.nextSlide)) {
        // 尾段結算時會一併改寫已經滑完、不再逐步處理的前面各段
        for (const segment of chainList) copySlideState(segment._slideGroup.rep, segment);
    } else {
        copySlideState(note._slideGroup.rep, note);
    }
}

/** 模擬中途切換為手動遊玩時，把共用的判定區佇列拆成各自獨立的一份 */
export function separateSlideGroups(groups) {
    for (const note of groups.followers) {
        const { judgeQueue, judgeQueues } = note;
        if (!judgeQueues || note.slideFinish) continue;
        note.judgeQueues = judgeQueues.map((queue) => queue.map((area) => area.clone()));
        const index = judgeQueues.indexOf(judgeQueue);
        if (index >= 0) note.judgeQueue = note.judgeQueues[index];
    }
    groups.isShared = false;
}
