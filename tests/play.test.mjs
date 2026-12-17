// 判定引擎快照：自動遊玩、手動打擊、計分與音效排程、結尾音效蒐集。
import test from 'node:test';
import { load } from './helpers/env.mjs';
import { line, matchSnapshot } from './helpers/snapshot.mjs';
import { CHART } from './fixtures/charts.mjs';

const { simaiDecode } = await load('decode.js');
const J = await load('engine/judgeEngine.js');
const { SimulatedPlayController } = await load('engine/simplay.js');
const { collectNonPlayChartSfxEvents } = await load('core/sfxRenderer.js');

const round = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
const decode = () => {
    const datas = simaiDecode(CHART, true, { forceFull: true });
    J.prepareChartForPlayJudge(datas);
    return datas;
};

function recordingAudio(log) {
    return {
        queueSound: (note, time, opts) => log.push(['note', note.index, note.type, round(time), opts?.grade ?? null, opts?.includeAnswer ?? null]),
        queueSoundSingle: (key, time) => log.push(['single', key, round(time)]),
        queueHitSound: (note, time, grade) => log.push(['hit', note.index, round(time), grade]),
        startLongSound: (id, key) => log.push(['start', key, id]),
        stopLongSound: (id) => log.push(['stop', id]),
    };
}

const noteState = (n) => [n.judgeResult?.grade ?? null, n._headJudge?.grade ?? null, Number(Boolean(n.triggered)), Number(Boolean(n.holdFinish))];
const newBuckets = () => ({ slide: [], tapnhold: [], touch: [] });
const stubRenderer = { timeFunction: (x) => Math.max(0, 1 - x), queueHitEffect() {}, queueTouchEffect() {}, spawnJudgeEffect() {} };

test('自動遊玩的判定結果', () => {
    const rows = [];
    for (const settings of [{}, { simplayPerfect: false }, { simplayVirtualFinger: true }, { simplayUseButton: false }]) {
        const datas = decode();
        const controller = new SimulatedPlayController();
        const scrubState = J.createSimplayScrubState();
        const used = new Set();
        let previous = [];
        for (let t = 0; t <= datas.endTime + 2; t += 0.5) {
            J.syncSimplayScrubState({ datas, simplayController: controller, scrubState, targetJudgeTime: t, settings, usedSensorsThisFrame: used });
            // 只記錄與上一步不同的音符，避免快照過大
            const states = datas.notes.map((n) => noteState(n).join(' '));
            rows.push(line(`${JSON.stringify(settings)} ${round(t)}`, states.flatMap((s, i) => (s === previous[i] ? [] : [[i, s]]))));
            previous = states;
        }
    }
    matchSnapshot('play-autoplay', rows);
});

// 依時間位移按下每顆音符的感應器，release 表示按下後立即放開
function playThrough(offset, release, settings) {
    const datas = decode();
    const audio = [];
    const audioManager = recordingAudio(audio);
    const used = new Set();
    const held = new Set();
    const presses = datas.notes.filter((n) => n.type !== 'slide').map((n) => ({
        at: n.time + offset,
        until: n.time + (release ? offset + 0.02 : (n.holdDuration ?? 0) + 0.05),
        sensor: n.type === 'touch' ? (n.touchPos === 'C' ? 'C' : n.touchPos + n.pos) : 'K' + n.pos,
    })).sort((a, b) => a.at - b.at);
    const dt = 1 / 60;
    let next = 0;
    let result = null;
    const playScoreRes = {};
    for (let frame = 0; frame * dt <= datas.endTime + 2; frame++) {
        const t = frame * dt;
        used.clear();
        const fresh = [];
        while (next < presses.length && presses[next].at <= t) fresh.push(presses[next++]);
        held.clear();
        for (const p of presses.slice(0, next)) if (p.until >= t) held.add(p.sensor);
        const common = { datas, audioManager, renderer: stubRenderer, playing: true, settings };
        if (fresh.length) {
            J.triggerManualHit(fresh.map((p) => p.sensor), null, { ...common, globalTime: t, usedSensorsThisFrame: used });
        }
        J.updateManualPlayState({ ...common, globalTime: t, notes: datas.notes, sensors: held, dt, spawnJudgeEffect: () => {} });
        result = J.evaluatePlayFrameScoreAndBuckets({ ...common, globalTime: t, playScoreRes, buckets: newBuckets(), spawnJudgeEffect: () => {} });
    }
    const score = JSON.parse(JSON.stringify(result ?? playScoreRes, (k, v) => (typeof v === 'number' ? round(v) : v)));
    return { notes: datas.notes, audio, score };
}

test('手動打擊的判定、計分與音效', () => {
    const rows = [];
    for (const offset of [-0.2, -0.1, -0.05, 0, 0.05, 0.1, 0.2]) {
        for (const release of [false, true]) {
            const { notes, audio, score } = playThrough(offset, release, {});
            const label = `${offset} ${release ? '放開' : '按住'}`;
            rows.push(line(`${label} 音符`, notes.map((n) => noteState(n).join(' '))));
            rows.push(line(`${label} 分數`, score));
            rows.push(line(`${label} 音效`, audio));
        }
    }
    rows.push(line('關閉 Hold 結尾音效', playThrough(0, false, { playHoldEnd: false }).audio));
    matchSnapshot('play-manual', rows);
});

test('非遊玩模式的譜面音效蒐集', () => {
    const calls = [];
    const audioManager = {
        sfxVolumes: {},
        getSfxEventsForNote: (note, time, opts) => {
            calls.push([note.index, note.type, round(time), Boolean(opts.startEffectPlayed)]);
            return [];
        },
    };
    const rows = [true, false].map((playHoldEnd) => {
        calls.length = 0;
        const { longSoundEvents } = collectNonPlayChartSfxEvents({ notes: decode().notes, settings: { playHoldEnd }, audioManager });
        return line(`playHoldEnd=${playHoldEnd}`, { calls, longSoundEvents });
    });
    matchSnapshot('play-sfx-collect', rows);
});
