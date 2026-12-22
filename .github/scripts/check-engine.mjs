/**
 * 於純 Node（無 DOM、無畫布）匯入引擎並完整判定一段譜面，確保引擎可獨立於網站使用。
 * 儲存庫沒有 package.json，Node 不會將 .js 視為 ESM，故先複製到暫存目錄並標記模組型別。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wmcx-engine-'));

try {
    fs.cpSync(path.join(ROOT_DIR, 'Scripts'), path.join(workDir, 'Scripts'), { recursive: true });
    fs.writeFileSync(path.join(workDir, 'package.json'), '{"type":"module"}');
    const load = (rel) => import(pathToFileURL(path.join(workDir, rel)).href);
    const engine = await load('Scripts/engine/index.js');
    const render = await load('Scripts/render/index.js');

    // 感應區：各區中心、圓盤外側按鍵與區域外
    assert.equal(engine.getSensorAtPoint(0, 0), 'C');
    assert.equal(engine.getSensorAtPoint(0, -200), null);
    for (const [zone, points] of Object.entries(engine.touchRefPos)) {
        points.forEach(({ x, y }, i) => {
            assert.equal(engine.getSensorAtPoint(x, y), zone === 'C' ? 'C' : `${zone}${i + 1}`);
        });
    }

    // 模擬遊玩：含 Touch 群組、Hold、Wifi 與查表外滑星，全程不提供渲染器
    const chart = '(150){8}1,2b,4h[4:1],B3/E4/A5,Chf[4:1],,1-5[4:1],,3w7[4:1],,,,3V13[2:1],,,,,,,,E,';
    const datas = engine.simaiDecode(chart, 0);
    engine.prepareChartForPlayJudge(datas);
    const playScoreRes = engine.buildPlayScoreRes(datas.notesCounts);
    const simplayController = new engine.SimulatedPlayController();
    const scrubState = engine.createSimplayScrubState();
    const usedSensorsThisFrame = new Set();
    const buckets = { slide: [], tapnhold: [], touch: [] };
    const judged = new Set();
    const effects = { judge: (note) => judged.add(note) };
    const settings = { speed: 6.5, touchSpeed: 7 };
    let stats;
    for (let frame = -30; frame < 60 * 8; frame++) {
        const globalTime = frame / 60;
        engine.stepSimplayLiveGrid({
            datas, simplayController, scrubState, targetJudgeTime: globalTime, settings, usedSensorsThisFrame, effects,
        });
        stats = engine.evaluatePlayFrameScoreAndBuckets({
            datas, globalTime, scoreNow: scrubState.lastSimTime, playing: true, settings, playScoreRes, buckets, effects,
        });
    }
    for (const note of datas.notes) {
        assert.ok(note.judgeResult, `音符未判定：${note.type} @ ${note.time}`);
        assert.notEqual(note.judgeResult.grade, 'MISS', `音符誤判為 MISS：${note.type} @ ${note.time}`);
    }
    assert.ok(judged.size > 0, '未收到任何判定事件');
    assert.ok(stats.playScore > 100, `達成率異常：${stats.playScore}`);

    // 時間軸不需渲染器；渲染入口可在無畫布環境匯入
    const timeline = new engine.SimaiLogicControler();
    timeline.prepare(datas.notes, playScoreRes);
    assert.ok(timeline.get({ globalTime: 0, realTime: 0, playing: false, settings, notes: datas.notes, skipAudioQueue: true }).buckets);
    assert.equal(typeof render.createChartPlayer, 'function');
    assert.equal(typeof new render.RenderOverlayRegistry().register, 'function');

    console.log(`[check-engine] 通過：純 Node 判定 ${datas.notes.length} 個音符，達成率 ${stats.playScore.toFixed(4)}%。`);
} finally {
    fs.rmSync(workDir, { recursive: true, force: true });
}
