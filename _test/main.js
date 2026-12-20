import { SimaiRenderer } from '../Scripts/renderer.js';
import { SimaiRenderer as PlaySimaiRenderer } from '../Scripts/render/playRenderer.js';
import { simaiDecode, getSlidePath } from '../Scripts/decode.js';
import { SimaiLogicControler } from '../Scripts/core/simaiLogicControler.js';
import { defaultSettings } from '../Scripts/core/settingsConfig.js';
import { buildPlayScoreRes } from '../Scripts/core/noteScore.js';
import { parseCanvasAspectRatio, fitRectToAspectRatio } from '../Scripts/core/panelLayout.js';
import { scaleBase, innerCirleBase, noteRefPos, touchRefPos } from '../Scripts/core/chartGeometry.js';
import { loadAllImages, clamp } from '../Scripts/helper.js';

// ============================================================
// 預設測試譜面樣本 (Presets)
// ============================================================
const CHART_PRESETS = {
    slideShowcase: {
        label: 'Slide 類型與 FAST/LATE 測試',
        bpm: 150,
        text: `(150){4}
1-5[4:1],3^5[4:1],5>1[4:1],1<5[4:1],
{4}1v4[4:1],2V46[4:1],1p5[4:1],1q5[4:1],
{4}1pp5[4:1],1qq5[4:1],1s5[4:1],1z5[4:1],
{2}1w5[2:1],5w1[2:1],
{4}1-3[4:1]-7[4:1],3?^5[4:1],6!q2[4:1],1b-5[4:1],
E`,
    },
    tapHoldBreak: {
        label: 'Tap / Hold / Break / EX / 地雷',
        bpm: 160,
        text: `(160){4}
1,2x,3b,4bx,
1/5,2x/6x,3b/7b,4m,
1h[2:1],3bh[2:1],
5xh[4:1]/6xh[4:1],7mh[4:1],
1b/2b/3b/4b,5/6/7/8,
E`,
    },
    touchHanabi: {
        label: 'Touch / TouchHold / 煙火 (Hanabi)',
        bpm: 140,
        text: `(140){4}
C,A1,B2,D3,E4,
Cf,A5f,B6f,D7f,E8f,
A1/A3/A5,B2/B4/B6/B8,
Ch[2:1],Chf[2:1],
B1h[4:1]/B5h[4:1],Cbf[4:1],
E`,
    },
    hispeedTiming: {
        label: '變速 BPM 與 HS 負倍速/慢速測試',
        bpm: 180,
        text: `(180){4}
1,2,3,4,
<HS*0.2>{4}5,6,7,8,
<HS*2.5>{4}1-5[4:1],3-7[4:1],
<HS*0.1>{2}1h[2:1],5h[2:1],
(90)<HS*1.0>{4}1,2,3,4,
(240){8}1,2,3,4,5,6,7,8,
E`,
    },
};

// ============================================================
// 初始化狀態與 DOM 參照
// ============================================================
const canvasContainer = document.getElementById('canvasContainer');
const canvas = document.getElementById('main');
const ctx = canvas.getContext('2d');

const settings = {
    ...defaultSettings,
    sfxVolumes: { ...defaultSettings.sfxVolumes },
    showUI: true,
    showSensor: true,
    showSensorTextWhenPaused: true,
    showJudge: true,
    showFastLate: true,
    sensorHighlight: true,
    simplayVirtualFinger: true,
    simplayShowVirtualFinger: true,
    renderSurroundingAuxiliaryText: true,
};

const logicController = new SimaiLogicControler();
let images = null;
let editorRenderer = null;
let playRenderer = null;
let activeRenderer = null;

const debugState = {
    rendererType: 'play', // 'editor' | 'play'
    playing: false,
    loop: true,
    forceIsPlaying: true,
    globalTime: 0,
    dt: 0,
    playbackSpeed: 1.0,
    dprMode: 'auto', // 'auto' | '1' | '1.5' | '2'
    panelCollapsed: false,
    activeTab: 'chart',
    clickSensorToggle: true,
    pinJudgeEffect: false,
    introPreviewEnabled: false,
    introTime: 1.2,
    apPreviewEnabled: false,
    apPlaying: false,
    apTime: 0,
    apDuration: 6.5,
    apIsPlus: true,
    apLoop: true,
    chartInfo: {
        title: 'Renderer Debug Chart',
        artist: 'Web mai Chart X',
        des: 'Debug Lab',
        difficulty: 5,
        lv: '14+',
    },
    judgeTester: {
        noteType: 'slide',
        slideType: '-',
        startPos: 7,
        endPos: 3,
        touchPos: 'A',
        grade: 'GREAT',
        subGrade: 'LATE',
        isBreak: false,
    },
    useMockVirtualFingers: false,
    activeSensors: new Set(),
    virtualFingers: [],
    lastCursorLogical: { x: 0, y: 0, sensor: '-' },
};

let decodedChart = {
    notes: [],
    tags: [],
    errs: [],
    errpos: [],
    warns: [],
    endTime: 4,
};
let playScoreRes = buildPlayScoreRes();
let nowIndex = 0;
let lastRafTs = null;
let fpsSmoothed = 0;
let lastFrameStats = { tapnhold: 0, slide: 0, touch: 0, judgeFx: 0, hitFx: 0, hanabiFx: 0 };

// ============================================================
// 解碼與渲染邏輯
// ============================================================
function getEffectiveDpr() {
    const raw = window.devicePixelRatio || 1;
    if (debugState.dprMode === 'auto') return Math.min(raw, 2);
    return Number(debugState.dprMode) || 1;
}

function resizeCanvas() {
    if (!canvasContainer || !canvas) return;
    const parentRect = canvasContainer.parentElement?.getBoundingClientRect()
        || { width: window.innerWidth, height: window.innerHeight };
    const ratioVal = parseCanvasAspectRatio(settings.canvasAspectRatio);
    const panelWidth = (!debugState.panelCollapsed && window.innerWidth > 860) ? 390 : 0;
    const availW = Math.max(1, parentRect.width - panelWidth);
    const availH = Math.max(1, parentRect.height);

    if (ratioVal !== null) {
        const rect = fitRectToAspectRatio({ left: 0, top: 0, width: availW, height: availH }, ratioVal);
        canvasContainer.style.left = `${rect.left}px`;
        canvasContainer.style.top = `${rect.top}px`;
        canvasContainer.style.width = `${rect.width}px`;
        canvasContainer.style.height = `${rect.height}px`;
    } else {
        canvasContainer.style.left = '0px';
        canvasContainer.style.top = '0px';
        canvasContainer.style.width = `${availW}px`;
        canvasContainer.style.height = `${availH}px`;
    }

    const dpr = settings.lowRes ? 1 : getEffectiveDpr();
    const w = Math.max(1, Math.round(canvasContainer.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvasContainer.clientHeight * dpr));
    const r = activeRenderer || editorRenderer;
    const scaleValue = r?.scale ?? 0.98;
    const p = Math.min(w, h) / scaleBase * scaleValue;

    canvas.width = w;
    canvas.height = h;
    ctx.setTransform(p, 0, 0, p, w * 0.5, h * 0.5);
    if (editorRenderer) editorRenderer.invalidateCaches?.();
    if (playRenderer) playRenderer.invalidateCaches?.();
    renderNow();
}

function rebuildChartFromText(text, bpmOverride = null) {
    const cleanText = String(text || '').trim();
    const firstBpm = Number(bpmOverride) || 150;
    const hasHeader = /&inote_\d+=/.test(cleanText);
    const fullMaidata = hasHeader
        ? cleanText
        : `&title=${debugState.chartInfo.title}\n&wholebpm=${firstBpm}\n&inote_${debugState.chartInfo.difficulty}=${cleanText}\n`;

    const parsed = typeof fullMaidata === 'string' ? fullMaidata : '';
    const diff = debugState.chartInfo.difficulty;
    const inoteMatch = parsed.match(new RegExp(`&inote_${diff}=([\\s\\S]*?)(?=\\n&|$)`));
    const chartBody = inoteMatch ? inoteMatch[1].trim() : cleanText;

    const res = simaiDecode(chartBody);
    decodedChart = {
        notes: res?.notes || [],
        tags: res?.tags || [],
        errs: res?.errors || [],
        errpos: res?.errorPositions || [],
        warns: res?.warnings || [],
        endTime: Math.max(2, res?.endTime || 4),
    };
    playScoreRes = buildPlayScoreRes(res?.notesCounts);
    nowIndex = 0;

    for (const n of decodedChart.notes) {
        delete n.triggered;
        delete n.holdFinish;
        delete n.slideFinish;
        delete n.judgeResult;
    }
    return decodedChart;
}

function resetSlideRuntimeForScrub() {
    for (const n of decodedChart.notes) {
        if (n.type === 'slide') {
            delete n.slideFinish;
            delete n.slideProgress;
            delete n.judgeResult;
        }
    }
}

function makeJudgeTestNote() {
    const jt = debugState.judgeTester;
    const note = {
        type: jt.noteType,
        pos: jt.startPos,
        slideEnd: jt.endPos,
        slideType: jt.slideType,
        touchPos: jt.touchPos,
        isBreak: jt.isBreak,
        isWifi: jt.slideType === 'w',
        lastSlide: true,
        firstSlide: true,
        time: debugState.globalTime,
        rawContent: `${jt.startPos}${jt.slideType}${jt.endPos}`,
    };
    if (jt.noteType === 'slide') {
        const mid = jt.slideType === 'V' ? (((jt.startPos + 1) % 8) + 1) : null;
        const pathRes = getSlidePath(jt.startPos, jt.endPos, jt.slideType, mid);
        note.path = pathRes?.path || null;
        note.endTangent = pathRes?.path?.endTangent?.() ?? (noteRefPos[jt.endPos - 1]?.rot ?? 0);
    }
    return note;
}

function makeJudgeTestResult() {
    const jt = debugState.judgeTester;
    return {
        grade: jt.grade,
        subGrade: (jt.grade === 'GREAT' || jt.grade === 'GOOD') ? jt.subGrade : '',
        scoreMultiplier: jt.grade === 'CRITICAL_PERFECT' ? 1 : (jt.grade === 'PERFECT' ? 1 : (jt.grade === 'GREAT' ? 0.8 : (jt.grade === 'GOOD' ? 0.5 : 0))),
        breakMultiplier: jt.grade === 'CRITICAL_PERFECT' ? 1 : 0.75,
        isBreak: jt.isBreak,
    };
}

const manualHitEffects = [];

function spawnConfiguredJudgeEffect(posOverride = null) {
    if (!activeRenderer) return;
    const note = makeJudgeTestNote();
    if (posOverride !== null) {
        note.pos = posOverride;
        note.slideEnd = posOverride;
        note.endTangent = noteRefPos[posOverride - 1]?.rot ?? 0;
    }
    const res = makeJudgeTestResult();
    const decay = settings.effectDecayTime || 0.4;
    activeRenderer.isPlaying = true;
    if (debugState.pinJudgeEffect) {
        const hitNoteT = -((((performance.now() * 0.001) % decay) * 0.98) + 0.001);
        activeRenderer.queueHitEffect(note.pos, hitNoteT, res, noteRefPos[note.pos - 1].x, noteRefPos[note.pos - 1].y, noteRefPos[note.pos - 1].rot);
    } else {
        manualHitEffects.push({
            kind: 'hit',
            pos: note.pos,
            judge: res,
            x: noteRefPos[note.pos - 1].x,
            y: noteRefPos[note.pos - 1].y,
            rot: noteRefPos[note.pos - 1].rot,
            triggerTime: debugState.globalTime - 0.02,
        });
    }
    activeRenderer.spawnJudgeEffect(note, res, debugState.globalTime);
}

function spawnConfiguredVirtualFingers() {
    const list = [];
    for (let i = 0; i < 4; i++) {
        const angle = debugState.globalTime * 2 + (i * Math.PI * 0.5);
        const radius = innerCirleBase * 0.55;
        list.push({
            x: Math.cos(angle) * radius,
            y: Math.sin(angle) * radius,
            radius: settings.simplayVirtualFingerRadius ?? 3.6,
            isButton: i === 0,
        });
    }
    debugState.virtualFingers = list;
}

function renderNow() {
    if (!activeRenderer || !images) return;
    const r = activeRenderer;
    r.settings = settings;
    const p = Math.min(canvas.width, canvas.height) / scaleBase * (r.scale || 0.98);
    ctx.setTransform(p, 0, 0, p, canvas.width * 0.5, canvas.height * 0.5);

    if (debugState.introPreviewEnabled) {
        ctx.clearRect(-canvas.width, -canvas.height, canvas.width * 2, canvas.height * 2);
        r.drawLoadingIntro({
            t: debugState.introTime,
            duration: 5,
            backgroundImage: images.no_image || null,
            chartInfo: debugState.chartInfo,
        });
        return;
    }

    if (debugState.pinJudgeEffect) {
        spawnConfiguredJudgeEffect();
    }
    if (manualHitEffects.length > 0) {
        const decay = settings.effectDecayTime || 0.4;
        for (let i = manualHitEffects.length - 1; i >= 0; i--) {
            const eff = manualHitEffects[i];
            const noteT = eff.triggerTime - debugState.globalTime;
            if (noteT < -decay) {
                manualHitEffects.splice(i, 1);
                continue;
            }
            if (noteT > 0.05) continue;
            if (eff.kind === 'touch') {
                r.queueTouchEffect(noteT, eff.judge, eff.x, eff.y, eff.rot);
            } else {
                r.queueHitEffect(eff.pos, noteT, eff.judge, eff.x, eff.y, eff.rot);
            }
        }
    }
    if (debugState.useMockVirtualFingers) {
        spawnConfiguredVirtualFingers();
    } else {
        debugState.virtualFingers = [];
    }

    const effectivePlaying = debugState.playing || debugState.forceIsPlaying;
    const logicResult = logicController.get({
        renderer: r,
        globalTime: debugState.globalTime,
        realTime: debugState.globalTime,
        musicDelay: 0,
        playing: debugState.playing,
        timeControlSliding: !debugState.playing,
        readyBeat: false,
        playedClock: [],
        settings,
        visualHeight: canvas.height,
        notes: decodedChart.notes,
        decodedTags: decodedChart.tags,
        playScoreRes,
        nowIndex,
        skipAudioQueue: true,
    });
    nowIndex = logicResult.nowIndex;

    r.drawFrame({
        globalTime: debugState.globalTime,
        buckets: logicResult.buckets,
        dt: debugState.playing ? debugState.dt : 0,
        showSensor: settings.showSensor,
        showSensorText: settings.showSensorTextWhenPaused,
        activeSensors: debugState.activeSensors,
        virtualFingers: debugState.virtualFingers,
        playCombo: logicResult.playCombo,
        playScore: logicResult.playScore,
        playScoreMinus: 101 - ((101 - (logicResult.playScore || 101)) || 0),
        noteQuantity: logicResult.noteQuantity,
        playScoreRes,
        nowIndex,
        isPlaying: effectivePlaying,
    });

    lastFrameStats = {
        tapnhold: logicResult.buckets.tapnhold.length,
        slide: logicResult.buckets.slide.length,
        touch: logicResult.buckets.touch.length,
        judgeFx: r.judgeEffects?.length || 0,
        hitFx: r.hitEffects?.length || 0,
        hanabiFx: r.hanabiEffect ? r.hanabiEffect.filter(h => !h.cleared).length : 0,
    };

    if (debugState.apPreviewEnabled) {
        r.drawAllPerfect({
            t: debugState.apTime,
            duration: debugState.apDuration,
            isPlus: debugState.apIsPlus,
        });
    }
}

// ============================================================
// 綁定控制面板 DOM
// ============================================================
function createDebugPanel() {
    document.body.classList.toggle('dbg-panel-open', !debugState.panelCollapsed);

    const toggleBtn = document.getElementById('dbgToggleBtn');
    const panel = document.getElementById('renderDebugPanel');
    toggleBtn.textContent = debugState.panelCollapsed ? '開啟 Render Debug' : '隱藏面板';
    panel.classList.toggle('is-collapsed', debugState.panelCollapsed);

    toggleBtn.addEventListener('click', () => {
        debugState.panelCollapsed = !debugState.panelCollapsed;
        panel.classList.toggle('is-collapsed', debugState.panelCollapsed);
        document.body.classList.toggle('dbg-panel-open', !debugState.panelCollapsed);
        toggleBtn.textContent = debugState.panelCollapsed ? '開啟 Render Debug' : '隱藏面板';
        resizeCanvas();
    });

    const timeSlider = panel.querySelector('#dbgTimeSlider');
    const timeInput = panel.querySelector('#dbgTimeInput');
    const timeLabel = panel.querySelector('#dbgTimeLabel');
    const playBtn = panel.querySelector('#dbgPlayBtn');
    const rendererSelect = panel.querySelector('#dbgRendererSelect');
    const rendererBadge = panel.querySelector('#dbgRendererBadge');
    const loopCheck = panel.querySelector('#dbgLoopCheck');
    const forcePlayingCheck = panel.querySelector('#dbgForcePlayingCheck');
    const statFps = panel.querySelector('#dbgStatFps');
    const statBuckets = panel.querySelector('#dbgStatBuckets');
    const statFx = panel.querySelector('#dbgStatFx');
    const bodyEl = panel.querySelector('#dbgBody');

    const syncApControls = () => {
        const rangeEl = panel.querySelector('#dbgApTimeRange');
        const valEl = panel.querySelector('#dbgApTimeVal');
        const playApBtn = panel.querySelector('#dbgApPlayBtn');
        if (rangeEl) rangeEl.value = String(clamp(debugState.apTime, 0, debugState.apDuration));
        if (valEl) valEl.textContent = `${debugState.apTime.toFixed(2)}s / ${debugState.apDuration.toFixed(2)}s`;
        if (playApBtn) {
            playApBtn.textContent = debugState.apPlaying ? '暫停 AP' : '播放 AP';
            playApBtn.classList.toggle('is-primary', !debugState.apPlaying);
        }
    };

    const syncTimeControls = () => {
        const minT = -1;
        const maxT = Math.max(1, decodedChart.endTime + 1);
        timeSlider.min = String(minT);
        timeSlider.max = String(maxT);
        timeSlider.value = String(clamp(debugState.globalTime, minT, maxT));
        if (document.activeElement !== timeInput) {
            timeInput.value = debugState.globalTime.toFixed(3);
        }
        timeLabel.textContent = `${debugState.globalTime.toFixed(3)}s / ${decodedChart.endTime.toFixed(2)}s`;
    };

    const refreshDiagnostics = () => {
        const dtMs = (debugState.dt * 1000).toFixed(1);
        statFps.textContent = `${fpsSmoothed.toFixed(0)} / ${dtMs}ms`;
        statBuckets.textContent = `${lastFrameStats.tapnhold}/${lastFrameStats.slide}/${lastFrameStats.touch}`;
        statFx.textContent = `${lastFrameStats.judgeFx}/${lastFrameStats.hitFx}/${lastFrameStats.hanabiFx}`;
        const cursorInfo = panel.querySelector('#dbgCursorInfo');
        if (cursorInfo) {
            const c = debugState.lastCursorLogical;
            cursorInfo.textContent = `座標 (${c.x.toFixed(1)}, ${c.y.toFixed(1)}) | 感應器: ${c.sensor}`;
        }
    };

    rendererSelect.addEventListener('change', () => {
        debugState.rendererType = rendererSelect.value;
        activeRenderer = (debugState.rendererType === 'play') ? playRenderer : editorRenderer;
        rendererBadge.textContent = debugState.rendererType === 'play' ? 'PLAY' : 'EDITOR';
        resizeCanvas();
    });

    panel.querySelector('#dbgSnapshotBtn').addEventListener('click', () => {
        const url = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = `render-debug-${debugState.rendererType}-${Date.now()}.png`;
        a.click();
    });

    const togglePlayback = () => {
        debugState.playing = !debugState.playing;
        playBtn.textContent = debugState.playing ? '暫停' : '播放';
        playBtn.classList.toggle('is-primary', !debugState.playing);
        lastRafTs = null;
        if (debugState.playing && activeRenderer) activeRenderer.isPlaying = true;
    };
    playBtn.addEventListener('click', togglePlayback);

    const stepFrames = (deltaFrames) => {
        debugState.playing = false;
        playBtn.textContent = '播放';
        debugState.globalTime = clamp(debugState.globalTime + deltaFrames * (1 / 60), -1, decodedChart.endTime + 1);
        if (deltaFrames < 0) resetSlideRuntimeForScrub();
        syncTimeControls();
        renderNow();
        refreshDiagnostics();
    };
    panel.querySelector('#dbgStepBackBtn').addEventListener('click', () => stepFrames(-1));
    panel.querySelector('#dbgStepFwdBtn').addEventListener('click', () => stepFrames(1));
    panel.querySelector('#dbgResetTimeBtn').addEventListener('click', () => {
        debugState.globalTime = 0;
        manualHitEffects.length = 0;
        resetSlideRuntimeForScrub();
        if (activeRenderer) activeRenderer.clearJudgeEffects();
        syncTimeControls();
        renderNow();
        refreshDiagnostics();
    });

    loopCheck.addEventListener('change', () => { debugState.loop = loopCheck.checked; });
    forcePlayingCheck.addEventListener('change', () => {
        debugState.forceIsPlaying = forcePlayingCheck.checked;
        renderNow();
    });

    timeSlider.addEventListener('input', () => {
        const nextT = Number(timeSlider.value);
        if (nextT < debugState.globalTime) resetSlideRuntimeForScrub();
        debugState.globalTime = nextT;
        syncTimeControls();
        renderNow();
        refreshDiagnostics();
    });
    timeInput.addEventListener('change', () => {
        const val = Number(timeInput.value);
        if (!Number.isFinite(val)) return;
        if (val < debugState.globalTime) resetSlideRuntimeForScrub();
        debugState.globalTime = clamp(val, -1, decodedChart.endTime + 1);
        syncTimeControls();
        renderNow();
        refreshDiagnostics();
    });

    // --- Tab 切換 ---
    const renderActiveTab = () => {
        bodyEl.replaceChildren();
        if (debugState.activeTab === 'chart') renderChartTab(bodyEl);
        else if (debugState.activeTab === 'effects') renderEffectsTab(bodyEl);
        else renderSettingsTab(bodyEl);
    };

    panel.querySelectorAll('.dbg-tab').forEach(btn => {
        btn.addEventListener('click', () => {
            debugState.activeTab = btn.dataset.dbgTab;
            panel.querySelectorAll('.dbg-tab').forEach(b => b.classList.toggle('is-active', b === btn));
            renderActiveTab();
        });
    });

    function renderChartTab(container) {
        const presetOptions = Object.entries(CHART_PRESETS)
            .map(([k, v]) => `<option value="${k}">${v.label}</option>`)
            .join('');

        const sec1 = document.createElement('div');
        sec1.className = 'dbg-section';
        sec1.innerHTML = `
            <div class="dbg-section-title">快速預設譜面與 Simai 解碼</div>
            <div class="dbg-row">
                <select class="dbg-select" id="dbgPresetSelect" style="flex:1;">${presetOptions}</select>
                <button type="button" class="dbg-btn" id="dbgLoadPresetBtn">載入預設</button>
            </div>
            <textarea class="dbg-textarea" id="dbgChartTextarea"></textarea>
            <div class="dbg-row">
                <button type="button" class="dbg-btn is-primary" id="dbgApplyChartBtn">解碼並套用</button>
                <span id="dbgDecodeSummary" style="color:var(--dbg-muted);font-size:11px;"></span>
            </div>
            <div class="dbg-log" id="dbgDecodeErrors"></div>
        `;
        const textarea = sec1.querySelector('#dbgChartTextarea');
        const presetSelect = sec1.querySelector('#dbgPresetSelect');
        const summaryEl = sec1.querySelector('#dbgDecodeSummary');
        const errorsEl = sec1.querySelector('#dbgDecodeErrors');

        const updateDecodeSummary = () => {
            summaryEl.textContent = `Notes: ${decodedChart.notes.length} | 時長: ${decodedChart.endTime.toFixed(2)}s`;
            const msgs = [
                ...decodedChart.errs.map(e => `[ERR] ${e}`),
                ...decodedChart.warns.map(w => `[WARN] ${w}`),
            ];
            errorsEl.textContent = msgs.join('\n') || '解碼無錯誤或警告';
            errorsEl.style.color = decodedChart.errs.length ? '#ff99a4' : '#9be3b4';
        };

        textarea.value = textarea.dataset.lastText || CHART_PRESETS.slideShowcase.text;
        updateDecodeSummary();

        sec1.querySelector('#dbgLoadPresetBtn').addEventListener('click', () => {
            const p = CHART_PRESETS[presetSelect.value];
            if (!p) return;
            textarea.value = p.text;
            textarea.dataset.lastText = p.text;
            rebuildChartFromText(p.text, p.bpm);
            debugState.globalTime = 0;
            syncTimeControls();
            updateDecodeSummary();
            renderNow();
            refreshDiagnostics();
        });

        sec1.querySelector('#dbgApplyChartBtn').addEventListener('click', () => {
            textarea.dataset.lastText = textarea.value;
            rebuildChartFromText(textarea.value);
            syncTimeControls();
            updateDecodeSummary();
            renderNow();
            refreshDiagnostics();
        });
        container.appendChild(sec1);

        // Loading Intro 預覽區塊
        const secIntro = document.createElement('div');
        secIntro.className = 'dbg-section';
        secIntro.innerHTML = `
            <div class="dbg-section-title">開場資訊卡 (drawLoadingIntro) 測試</div>
            <label class="dbg-check">
                <span>啟用開場動畫預覽</span>
                <input type="checkbox" id="dbgIntroToggle" ${debugState.introPreviewEnabled ? 'checked' : ''}>
            </label>
            <div class="dbg-range-row">
                <div class="dbg-range-head"><span>動畫時間 t</span><b id="dbgIntroTimeVal">${debugState.introTime.toFixed(2)}s</b></div>
                <input type="range" id="dbgIntroTimeRange" min="0" max="5" step="0.02" value="${debugState.introTime}">
            </div>
            <div class="dbg-grid-2">
                <label class="dbg-field"><span>曲名</span><input class="dbg-input" id="dbgIntroTitle" value="${debugState.chartInfo.title}"></label>
                <label class="dbg-field"><span>難度</span>
                    <select class="dbg-select" id="dbgIntroDiff">
                        ${[1, 2, 3, 4, 5, 6, 7].map(d => `<option value="${d}" ${debugState.chartInfo.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}
                    </select>
                </label>
                <label class="dbg-field"><span>難度文字</span>
                    <input class="dbg-input" id="dbgIntroDiffText" value="14">
                    </input>
                </label>
            </div>
        `;
        secIntro.querySelector('#dbgIntroToggle').addEventListener('change', (e) => {
            debugState.introPreviewEnabled = e.target.checked;
            if (debugState.introPreviewEnabled) {
                debugState.apPreviewEnabled = false;
                debugState.apPlaying = false;
                const apToggle = container.querySelector('#dbgApToggle');
                if (apToggle) apToggle.checked = false;
                syncApControls();
            }
            renderNow();
        });
        secIntro.querySelector('#dbgIntroTimeRange').addEventListener('input', (e) => {
            debugState.introTime = Number(e.target.value);
            secIntro.querySelector('#dbgIntroTimeVal').textContent = `${debugState.introTime.toFixed(2)}s`;
            if (debugState.introPreviewEnabled) renderNow();
        });
        secIntro.querySelector('#dbgIntroTitle').addEventListener('input', (e) => {
            debugState.chartInfo.title = e.target.value;
            if (debugState.introPreviewEnabled) renderNow();
        });
        secIntro.querySelector('#dbgIntroDiff').addEventListener('change', (e) => {
            debugState.chartInfo.difficulty = Number(e.target.value);
            if (debugState.introPreviewEnabled) renderNow();
        });
        secIntro.querySelector('#dbgIntroDiffText').addEventListener('change', (e) => {
            debugState.chartInfo.lv = e.target.value;
            if (debugState.introPreviewEnabled) renderNow();
        });
        container.appendChild(secIntro);

        // ALL PERFECT 動畫預覽區塊
        const secAp = document.createElement('div');
        secAp.className = 'dbg-section';
        secAp.innerHTML = `
            <div class="dbg-section-title">ALL PERFECT 動畫 (drawAllPerfect) 測試</div>
            <label class="dbg-check">
                <span>啟用 AP 動畫預覽</span>
                <input type="checkbox" id="dbgApToggle" ${debugState.apPreviewEnabled ? 'checked' : ''}>
            </label>
            <label class="dbg-check">
                <span>顯示 PLUS (AP+)</span>
                <input type="checkbox" id="dbgApPlusCheck" ${debugState.apIsPlus ? 'checked' : ''}>
            </label>
            <div class="dbg-range-row">
                <div class="dbg-range-head"><span>動畫時間 t</span><b id="dbgApTimeVal">${debugState.apTime.toFixed(2)}s / ${debugState.apDuration.toFixed(2)}s</b></div>
                <input type="range" id="dbgApTimeRange" min="0" max="${debugState.apDuration}" step="0.01" value="${debugState.apTime}">
            </div>
            <div class="dbg-row">
                <button type="button" class="dbg-btn ${debugState.apPlaying ? '' : 'is-primary'}" id="dbgApPlayBtn">${debugState.apPlaying ? '暫停 AP' : '播放 AP'}</button>
                <button type="button" class="dbg-btn" id="dbgApResetBtn">重播 (0s)</button>
                <label class="dbg-check" style="margin-left:auto;gap:4px;">
                    <input type="checkbox" id="dbgApLoopCheck" ${debugState.apLoop ? 'checked' : ''}>
                    <span>循環</span>
                </label>
            </div>
        `;
        const enableApOnly = () => {
            debugState.apPreviewEnabled = true;
            debugState.introPreviewEnabled = false;
            const apToggle = secAp.querySelector('#dbgApToggle');
            const introToggle = secIntro.querySelector('#dbgIntroToggle');
            if (apToggle) apToggle.checked = true;
            if (introToggle) introToggle.checked = false;
        };
        secAp.querySelector('#dbgApToggle').addEventListener('change', (e) => {
            debugState.apPreviewEnabled = e.target.checked;
            if (debugState.apPreviewEnabled) {
                enableApOnly();
            } else {
                debugState.apPlaying = false;
                syncApControls();
            }
            renderNow();
        });
        secAp.querySelector('#dbgApPlusCheck').addEventListener('change', (e) => {
            debugState.apIsPlus = e.target.checked;
            if (debugState.apPreviewEnabled) renderNow();
        });
        secAp.querySelector('#dbgApTimeRange').addEventListener('input', (e) => {
            debugState.apTime = Number(e.target.value);
            if (!debugState.apPreviewEnabled) enableApOnly();
            syncApControls();
            renderNow();
        });
        secAp.querySelector('#dbgApPlayBtn').addEventListener('click', () => {
            debugState.apPlaying = !debugState.apPlaying;
            if (debugState.apPlaying) {
                enableApOnly();
                if (debugState.apTime >= debugState.apDuration) {
                    debugState.apTime = 0;
                }
            }
            syncApControls();
            renderNow();
        });
        secAp.querySelector('#dbgApResetBtn').addEventListener('click', () => {
            debugState.apTime = 0;
            debugState.apPlaying = true;
            enableApOnly();
            syncApControls();
            renderNow();
        });
        secAp.querySelector('#dbgApLoopCheck').addEventListener('change', (e) => {
            debugState.apLoop = e.target.checked;
        });
        container.appendChild(secAp);
    }

    function renderEffectsTab(container) {
        const jt = debugState.judgeTester;
        const secJudge = document.createElement('div');
        secJudge.className = 'dbg-section';
        secJudge.innerHTML = `
            <div class="dbg-section-title">判定圖片直接觸發 (spawnJudgeEffect)</div>
            <div class="dbg-grid-2">
                <label class="dbg-field"><span>Note 類型</span>
                    <select class="dbg-select" id="dbgJtNoteType">
                        ${['slide', 'tap', 'hold', 'touch'].map(v => `<option value="${v}" ${jt.noteType === v ? 'selected' : ''}>${v}</option>`).join('')}
                    </select>
                </label>
                <label class="dbg-field"><span>Slide 形狀</span>
                    <select class="dbg-select" id="dbgJtSlideType">
                        ${['-', '^', '<', '>', 'v', 'V', 'p', 'q', 'pp', 'qq', 's', 'z', 'w'].map(v => `<option value="${v}" ${jt.slideType === v ? 'selected' : ''}>${v}</option>`).join('')}
                    </select>
                </label>
                <label class="dbg-field"><span>起點 Start Pos</span>
                    <select class="dbg-select" id="dbgJtStart">
                        ${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}" ${jt.startPos === n ? 'selected' : ''}>${n}</option>`).join('')}
                    </select>
                </label>
                <label class="dbg-field"><span>終點 End Pos</span>
                    <select class="dbg-select" id="dbgJtEnd">
                        ${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}" ${jt.endPos === n ? 'selected' : ''}>${n}</option>`).join('')}
                    </select>
                </label>
                <label class="dbg-field"><span>判定等級 Grade</span>
                    <select class="dbg-select" id="dbgJtGrade">
                        ${['CRITICAL_PERFECT', 'PERFECT', 'GREAT', 'GOOD', 'MISS'].map(v => `<option value="${v}" ${jt.grade === v ? 'selected' : ''}>${v}</option>`).join('')}
                    </select>
                </label>
                <label class="dbg-field"><span>FAST / LATE</span>
                    <select class="dbg-select" id="dbgJtSubGrade">
                        ${['', 'FAST', 'LATE'].map(v => `<option value="${v}" ${jt.subGrade === v ? 'selected' : ''}>${v || '(無)'}</option>`).join('')}
                    </select>
                </label>
            </div>
            <label class="dbg-check">
                <span>Break 閃爍 / Break Slide</span>
                <input type="checkbox" id="dbgJtBreak" ${jt.isBreak ? 'checked' : ''}>
            </label>
            <label class="dbg-check">
                <span>持續釘選重觸發 (便於觀察角度/偏移)</span>
                <input type="checkbox" id="dbgPinJudge" ${debugState.pinJudgeEffect ? 'checked' : ''}>
            </label>
            <div class="dbg-row">
                <button type="button" class="dbg-btn is-primary" id="dbgSpawnOneBtn">觸發單一判定</button>
                <button type="button" class="dbg-btn" id="dbgSpawnAll8Btn">觸發 8 方位</button>
                <button type="button" class="dbg-btn" id="dbgBurstHitBtn">爆破 Hit 特效</button>
                <button type="button" class="dbg-btn is-danger" id="dbgClearFxBtn">清除特效</button>
            </div>
        `;
        secJudge.querySelector('#dbgJtNoteType').addEventListener('change', e => { jt.noteType = e.target.value; });
        secJudge.querySelector('#dbgJtSlideType').addEventListener('change', e => { jt.slideType = e.target.value; });
        secJudge.querySelector('#dbgJtStart').addEventListener('change', e => { jt.startPos = Number(e.target.value); });
        secJudge.querySelector('#dbgJtEnd').addEventListener('change', e => { jt.endPos = Number(e.target.value); });
        secJudge.querySelector('#dbgJtGrade').addEventListener('change', e => { jt.grade = e.target.value; });
        secJudge.querySelector('#dbgJtSubGrade').addEventListener('change', e => { jt.subGrade = e.target.value; });
        secJudge.querySelector('#dbgJtBreak').addEventListener('change', e => { jt.isBreak = e.target.checked; });
        secJudge.querySelector('#dbgPinJudge').addEventListener('change', e => {
            debugState.pinJudgeEffect = e.target.checked;
            renderNow();
        });
        secJudge.querySelector('#dbgSpawnOneBtn').addEventListener('click', () => {
            spawnConfiguredJudgeEffect();
            renderNow();
            refreshDiagnostics();
        });
        secJudge.querySelector('#dbgSpawnAll8Btn').addEventListener('click', () => {
            for (let p = 1; p <= 8; p++) spawnConfiguredJudgeEffect(p);
            renderNow();
            refreshDiagnostics();
        });
        secJudge.querySelector('#dbgBurstHitBtn').addEventListener('click', () => {
            if (!activeRenderer) return;
            const triggerTime = debugState.globalTime - 0.02;
            const res = makeJudgeTestResult();
            for (let p = 1; p <= 8; p++) {
                manualHitEffects.push({
                    kind: 'hit',
                    pos: p,
                    judge: res,
                    x: null,
                    y: null,
                    rot: null,
                    triggerTime,
                });
            }
            const cPos = touchRefPos.C?.[0] || { x: 0, y: 0 };
            manualHitEffects.push({
                kind: 'touch',
                pos: null,
                judge: res,
                x: cPos.x,
                y: cPos.y,
                rot: 0,
                triggerTime,
            });
            renderNow();
            refreshDiagnostics();
        });
        secJudge.querySelector('#dbgClearFxBtn').addEventListener('click', () => {
            debugState.pinJudgeEffect = false;
            manualHitEffects.length = 0;
            const pinEl = secJudge.querySelector('#dbgPinJudge');
            if (pinEl) pinEl.checked = false;
            activeRenderer?.clearJudgeEffects?.();
            if (activeRenderer?.hitEffects) activeRenderer.hitEffects.length = 0;
            renderNow();
            refreshDiagnostics();
        });
        container.appendChild(secJudge);

        // 感應器 & 虛擬手指測試
        const secSensor = document.createElement('div');
        secSensor.className = 'dbg-section';
        secSensor.innerHTML = `
            <div class="dbg-section-title">感應區高亮與虛擬手指 (Sensors & Virtual Fingers)</div>
            <div id="dbgCursorInfo" style="font:11px/1.4 'mono',Consolas,monospace;color:var(--dbg-muted);">點擊左側畫布可切換感應區高亮</div>
            <label class="dbg-check">
                <span>顯示動態虛擬手指測試圓點</span>
                <input type="checkbox" id="dbgMockVfCheck" ${debugState.useMockVirtualFingers ? 'checked' : ''}>
            </label>
            <div class="dbg-row">
                <button type="button" class="dbg-btn" id="dbgPresetK">亮起 K1~K8</button>
                <button type="button" class="dbg-btn" id="dbgPresetA">亮起 A1~A8</button>
                <button type="button" class="dbg-btn" id="dbgPresetC">亮起 B1~B8 + C</button>
                <button type="button" class="dbg-btn is-danger" id="dbgClearSensors">清空感應器</button>
            </div>
        `;
        secSensor.querySelector('#dbgMockVfCheck').addEventListener('change', e => {
            debugState.useMockVirtualFingers = e.target.checked;
            renderNow();
        });
        secSensor.querySelector('#dbgPresetK').addEventListener('click', () => {
            for (let i = 1; i <= 8; i++) debugState.activeSensors.add(`K${i}`);
            renderNow();
        });
        secSensor.querySelector('#dbgPresetA').addEventListener('click', () => {
            for (let i = 1; i <= 8; i++) debugState.activeSensors.add(`A${i}`);
            renderNow();
        });
        secSensor.querySelector('#dbgPresetC').addEventListener('click', () => {
            for (let i = 1; i <= 8; i++) debugState.activeSensors.add(`B${i}`);
            debugState.activeSensors.add('C');
            renderNow();
        });
        secSensor.querySelector('#dbgClearSensors').addEventListener('click', () => {
            debugState.activeSensors.clear();
            renderNow();
        });
        container.appendChild(secSensor);
    }

    function addRangeControl(parent, label, key, min, max, step, onAfter = null) {
        const row = document.createElement('div');
        row.className = 'dbg-range-row';
        const val = Number(settings[key] ?? 0);
        row.innerHTML = `
            <div class="dbg-range-head"><span>${label}</span><b>${val}</b></div>
            <input type="range" min="${min}" max="${max}" step="${step}" value="${val}">
        `;
        const input = row.querySelector('input');
        const badge = row.querySelector('b');
        input.addEventListener('input', () => {
            const num = Number(input.value);
            settings[key] = num;
            badge.textContent = String(num);
            onAfter?.(num);
            renderNow();
        });
        parent.appendChild(row);
    }

    function addCheckboxControl(parent, label, key, onAfter = null) {
        const lbl = document.createElement('label');
        lbl.className = 'dbg-check';
        lbl.innerHTML = `<span>${label}</span><input type="checkbox" ${settings[key] ? 'checked' : ''}>`;
        lbl.querySelector('input').addEventListener('change', (e) => {
            settings[key] = e.target.checked;
            onAfter?.(e.target.checked);
            renderNow();
        });
        parent.appendChild(lbl);
    }

    function renderSettingsTab(container) {
        const secSpeed = document.createElement('div');
        secSpeed.className = 'dbg-section';
        secSpeed.innerHTML = `<div class="dbg-section-title">速度與畫布縮放</div>`;
        addRangeControl(secSpeed, '音符流速 speed', 'speed', 1, 20, 0.25);
        addRangeControl(secSpeed, 'Touch 流速 touchSpeed', 'touchSpeed', 1, 20, 0.25);
        addRangeControl(secSpeed, 'Slide 流速補償 slideSpeed', 'slideSpeed', -1, 1, 0.05);
        addRangeControl(secSpeed, '播放倍速 playbackSpeed', 'playbackSpeed', 0.1, 2.0, 0.05, (v) => { debugState.playbackSpeed = v; });

        const canvasRow = document.createElement('div');
        canvasRow.className = 'dbg-grid-2';
        canvasRow.innerHTML = `
            <label class="dbg-field"><span>長寬比 AspectRatio</span>
                <select class="dbg-select" id="dbgAspectSelect">
                    ${['auto', '16:9', '9:16', '4:3', '1:1'].map(v => `<option value="${v}" ${(settings.canvasAspectRatio || 'auto') === v ? 'selected' : ''}>${v}</option>`).join('')}
                </select>
            </label>
            <label class="dbg-field"><span>DPR 解析度</span>
                <select class="dbg-select" id="dbgDprSelect">
                    ${['auto', '0.25', '0.5', '0.75', '1', '1.25', '1.5', '2'].map(v => `<option value="${v}" ${debugState.dprMode === v ? 'selected' : ''}>${v}</option>`).join('')}
                </select>
            </label>
        `;
        canvasRow.querySelector('#dbgAspectSelect').addEventListener('change', (e) => {
            settings.canvasAspectRatio = e.target.value;
            resizeCanvas();
        });
        canvasRow.querySelector('#dbgDprSelect').addEventListener('change', (e) => {
            debugState.dprMode = e.target.value;
            resizeCanvas();
        });
        secSpeed.appendChild(canvasRow);
        container.appendChild(secSpeed);

        const secRender = document.createElement('div');
        secRender.className = 'dbg-section';
        secRender.innerHTML = `<div class="dbg-section-title">音符、判定與特效開關</div>`;
        addCheckboxControl(secRender, '顯示外框輪廓 showOutline', 'showOutline');
        addCheckboxControl(secRender, '顯示 Tap / Hold (showTapHold)', 'showTapHold');
        addCheckboxControl(secRender, '顯示 Touch (showTouch)', 'showTouch');
        addCheckboxControl(secRender, '顯示 Slide 軌道 (showSlideTrack)', 'showSlideTrack');
        addCheckboxControl(secRender, '顯示音符引導線 (showNoteArc)', 'showNoteArc');
        addCheckboxControl(secRender, '顯示邊框底圖 showBorder', 'showBorder');
        addCheckboxControl(secRender, '顯示感應區 showSensor', 'showSensor');
        addCheckboxControl(secRender, '暫停顯示感應區文字', 'showSensorTextWhenPaused');
        addCheckboxControl(secRender, '觸發感應區高亮 sensorHighlight', 'sensorHighlight');
        addCheckboxControl(secRender, '旋轉星星 rotateStars', 'rotateStars');
        addCheckboxControl(secRender, '粉紅星星 pinkStars', 'pinkStars');
        addCheckboxControl(secRender, '滑星依感應器隱藏 slideArrowHideBySensor', 'slideArrowHideBySensor');
        addCheckboxControl(secRender, '顯示判定文字 showJudge', 'showJudge');
        addCheckboxControl(secRender, '顯示 CP 判定 showCriticalPerfect', 'showCriticalPerfect');
        addCheckboxControl(secRender, '顯示 Break CP 閃爍', 'showBreakCriticalPerfect');
        addCheckboxControl(secRender, '顯示 FAST/LATE 標籤 showFastLate', 'showFastLate');
        addCheckboxControl(secRender, '渲染煙火特效 drawHanabiEffect', 'drawHanabiEffect');
        addCheckboxControl(secRender, '華麗煙火 richHanabi', 'richHanabi');
        addCheckboxControl(secRender, '啟用虛擬手指 simplayVirtualFinger', 'simplayVirtualFinger');
        addCheckboxControl(secRender, '顯示虛擬手指 simplayShowVirtualFinger', 'simplayShowVirtualFinger');
        addRangeControl(secRender, '虛擬手指半徑', 'simplayVirtualFingerRadius', 0, 10, 0.2);

        const hitSel = document.createElement('label');
        hitSel.className = 'dbg-field';
        hitSel.innerHTML = `<span>打擊特效模式 richHitEffect</span>
            <select class="dbg-select">
                ${['wmcx', 'standard', 'off'].map(v => `<option value="${v}" ${settings.richHitEffect === v ? 'selected' : ''}>${v}</option>`).join('')}
            </select>`;
        hitSel.querySelector('select').addEventListener('change', (e) => {
            settings.richHitEffect = e.target.value;
            renderNow();
        });
        secRender.appendChild(hitSel);
        container.appendChild(secRender);

        const secHud = document.createElement('div');
        secHud.className = 'dbg-section';
        secHud.innerHTML = `<div class="dbg-section-title">HUD 與統計資訊</div>`;
        addCheckboxControl(secHud, '顯示 FPS 介面 showUI', 'showUI');
        addCheckboxControl(secHud, '顯示外圍計數/Rate 文字', 'renderSurroundingAuxiliaryText');
        const midSel = document.createElement('label');
        midSel.className = 'dbg-field';
        midSel.innerHTML = `<span>中央顯示 middleDisplay</span>
            <select class="dbg-select">
                <option value="0" ${settings.middleDisplay === 0 ? 'selected' : ''}>0: 關閉</option>
                <option value="1" ${settings.middleDisplay === 1 ? 'selected' : ''}>1: COMBO</option>
                <option value="2" ${settings.middleDisplay === 2 ? 'selected' : ''}>2: 分數 (101%+)</option>
                <option value="3" ${settings.middleDisplay === 3 ? 'selected' : ''}>3: 分數 (101%-)</option>
            </select>`;
        midSel.querySelector('select').addEventListener('change', (e) => {
            settings.middleDisplay = Number(e.target.value);
            renderNow();
        });
        secHud.appendChild(midSel);
        container.appendChild(secHud);
    }

    renderActiveTab();

    // 畫布點擊測試感應器與座標
    canvas.addEventListener('pointerdown', (e) => {
        if (!activeRenderer) return;
        const rect = canvas.getBoundingClientRect();
        const dpr = settings.lowRes ? 1 : getEffectiveDpr();
        const p = Math.min(canvas.width, canvas.height) / scaleBase * (activeRenderer.scale || 0.98);
        const rx = ((e.clientX - rect.left) * dpr - canvas.width * 0.5) / p;
        const ry = ((e.clientY - rect.top) * dpr - canvas.height * 0.5) / p;
        const centerR = Math.hypot(rx, ry);
        const outerRingStart = (scaleBase * 0.889 / 2) * 1.05;
        let sensor = null;
        if (centerR >= outerRingStart) {
            sensor = activeRenderer.getSensorIdAtPoint?.(rx, ry) || null;
        } else {
            sensor = activeRenderer.getTouchSensorIdAtPoint?.(rx, ry) || activeRenderer.getSensorIdAtPoint?.(rx, ry) || null;
        }
        debugState.lastCursorLogical = { x: rx, y: ry, sensor: sensor || '-' };
        if (debugState.clickSensorToggle && sensor) {
            if (debugState.activeSensors.has(sensor)) debugState.activeSensors.delete(sensor);
            else debugState.activeSensors.add(sensor);
            renderNow();
        }
        refreshDiagnostics();
    });

    // 快捷鍵：空白鍵播放/暫停、左右方向鍵單幀步進
    window.addEventListener('keydown', (e) => {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
        if (e.code === 'Space') {
            e.preventDefault();
            togglePlayback();
        } else if (e.code === 'ArrowLeft') {
            e.preventDefault();
            stepFrames(-1);
        } else if (e.code === 'ArrowRight') {
            e.preventDefault();
            stepFrames(1);
        }
    });

    return { syncTimeControls, syncApControls, refreshDiagnostics };
}

// ============================================================
// 主迴圈與啟動
// ============================================================
(async () => {
    editorRenderer = new SimaiRenderer(canvas, settings);
    playRenderer = new PlaySimaiRenderer(canvas, settings);
    activeRenderer = playRenderer;

    rebuildChartFromText(CHART_PRESETS.slideShowcase.text, CHART_PRESETS.slideShowcase.bpm);
    const ui = createDebugPanel();

    images = await loadAllImages();
    editorRenderer.setImages(images);
    playRenderer.setImages(images);
    if (typeof document !== 'undefined' && document.fonts) {
        Promise.all([
            document.fonts.load('10px combo'),
            document.fonts.load('10px mono'),
            document.fonts.load('10px title'),
            document.fonts.load('10px ending'),
        ]).then(() => resizeCanvas()).catch(() => { });
    }

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    // 方便於 DevTools Console 直接存取測試實例
    window.__renderDebug = {
        get state() { return debugState; },
        get settings() { return settings; },
        get editorRenderer() { return editorRenderer; },
        get playRenderer() { return playRenderer; },
        get activeRenderer() { return activeRenderer; },
        get decodedChart() { return decodedChart; },
        renderNow,
        spawnJudge: spawnConfiguredJudgeEffect,
    };

    let lastStatsUiMs = 0;
    const tick = (ts) => {
        requestAnimationFrame(tick);
        if (lastRafTs === null) {
            lastRafTs = ts;
            debugState.dt = 0;
        } else {
            const rawDt = (ts - lastRafTs) / 1000;
            lastRafTs = ts;
            debugState.dt = (rawDt > 0 && rawDt <= 0.5) ? rawDt : 0;
            if (debugState.dt > 0) {
                const instFps = 1 / debugState.dt;
                fpsSmoothed = fpsSmoothed > 0 ? (fpsSmoothed * 0.85 + instFps * 0.15) : instFps;
            }
        }

        let needRender = false;
        if (debugState.playing) {
            debugState.globalTime += debugState.dt * debugState.playbackSpeed;
            if (debugState.globalTime > decodedChart.endTime + 1) {
                if (debugState.loop) {
                    debugState.globalTime = -0.5;
                    resetSlideRuntimeForScrub();
                    activeRenderer?.clearJudgeEffects?.();
                } else {
                    debugState.playing = false;
                }
            }
            ui.syncTimeControls();
            needRender = true;
        } else if (debugState.pinJudgeEffect || debugState.useMockVirtualFingers) {
            needRender = true;
        }

        if (debugState.apPreviewEnabled && debugState.apPlaying) {
            debugState.apTime += debugState.dt * debugState.playbackSpeed;
            if (debugState.apTime >= debugState.apDuration) {
                if (debugState.apLoop) {
                    debugState.apTime = 0;
                } else {
                    debugState.apTime = debugState.apDuration;
                    debugState.apPlaying = false;
                }
            }
            ui.syncApControls();
            needRender = true;
        }

        if (needRender) {
            renderNow();
        }

        if (ts - lastStatsUiMs >= 100) {
            lastStatsUiMs = ts;
            ui.refreshDiagnostics();
        }
    };
    requestAnimationFrame(tick);
})();
