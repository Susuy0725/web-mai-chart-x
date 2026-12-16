import { simaiDecode } from '../decode.js';
import { SimaiLogicControler } from '../core/simaiLogicControler.js';
import { buildPlayScoreRes } from '../core/noteScore.js';
import { parseMaidata } from './renderPrimitives.js';
import { normalizeRenderSettings } from './defaultRenderSettings.js';
import { loadSkinImages, DEFAULT_SKIN_BASE_URL } from './skinLoader.js';
import { SimaiRenderer } from './simaiRenderer.js';
import { SimaiRenderer as PlaySimaiRenderer } from '../../_play/renderer.js';

function resolveDecodedChart(chart = '', maidata = null, difficulty = 5) {
    let parsedMaidata = null;
    if (typeof maidata === 'string' && maidata.trim()) {
        parsedMaidata = parseMaidata(maidata);
    } else if (maidata && typeof maidata === 'object') {
        parsedMaidata = maidata;
    }

    let chartText = typeof chart === 'string' ? chart : '';
    let musicDelay = 0;
    if (parsedMaidata) {
        if (!chartText) {
            const diffKey = `inote_${difficulty}`;
            chartText = parsedMaidata[diffKey] || '';
        }
        const firstVal = parseFloat(parsedMaidata.first);
        if (Number.isFinite(firstVal)) {
            musicDelay = firstVal;
        }
    }

    const datas = chartText ? simaiDecode(chartText, 0) : {
        notes: [],
        endTime: 0,
        tags: [],
        bpm: 120,
        baseOffset: 0,
        notesCounts: { tap: 0, hold: 0, slide: 0, touch: 0, break: 0 },
    };
    const playScoreRes = buildPlayScoreRes(datas?.notesCounts);
    return {
        datas,
        maidata: parsedMaidata,
        playScoreRes,
        musicDelay,
    };
}

/**
 * 高階一鍵式譜面圓盤播放器封裝（支援 DOM Canvas、OffscreenCanvas 與純離屏 Node 渲染）。
 * @param {Object} options
 * @param {HTMLCanvasElement|OffscreenCanvas} options.canvas 目標畫布
 * @param {string} [options.chart=''] simai 單難度譜面文字
 * @param {string|Object|null} [options.maidata=null] 完整 maidata 文字或已解析物件
 * @param {number} [options.difficulty=5] 當傳入 maidata 時使用的難度編號 (1~7)
 * @param {string} [options.skinBaseUrl] 皮膚根目錄 URL
 * @param {string} [options.skinName='Default'] 皮膚名稱
 * @param {Record<string, any>|null} [options.images=null] 預載完成的圖片字典（略過自動 fetch）
 * @param {'background'|'eager'|'none'} [options.loadSecondary='background'] 次要素材載入模式
 * @param {Function|null} [options.onSkinProgress=null] 皮膚載入進度回調
 * @param {Object} [options.settings={}] 渲染設定覆寫
 * @param {'standard'|'play'} [options.mode='standard'] 使用標準或 Play 圓盤渲染器
 * @param {boolean} [options.autoResize=true] 是否透過 ResizeObserver 自動追蹤容器尺寸
 * @param {Object} [options.rendererOptions={}] 傳遞給渲染器的進階 DI 選項（如 createCanvas、overlayRegistry）
 * @param {Object|null} [options.audioManager=null] 可選音效控制器（不傳時僅進行視覺渲染）
 */
export async function createChartPlayer({
    canvas,
    chart = '',
    maidata = null,
    difficulty = 5,
    skinBaseUrl = DEFAULT_SKIN_BASE_URL,
    skinName = 'Default',
    images = null,
    loadSecondary = 'background',
    onSkinProgress = null,
    settings = {},
    mode = 'standard',
    autoResize = true,
    rendererOptions = {},
    audioManager = null,
} = {}) {
    if (!canvas) {
        throw new Error('createChartPlayer requires a canvas');
    }

    const activeSettings = normalizeRenderSettings(settings);
    const RendererClass = (mode === 'play') ? PlaySimaiRenderer : SimaiRenderer;
    const renderer = new RendererClass(canvas, activeSettings, rendererOptions);
    const logicController = new SimaiLogicControler();
    const playedClock = [false, false, false, false];

    let state = resolveDecodedChart(chart, maidata, difficulty);
    logicController.prepare(state.datas?.notes || [], state.playScoreRes);

    const resolvedImages = images || await loadSkinImages({
        baseUrl: skinBaseUrl,
        skinName,
        loadSecondary,
        onProgress: onSkinProgress,
    });
    renderer.setImages(resolvedImages);

    let destroyed = false;
    let playing = false;
    let currentTimeSec = 0;
    let lastTickMs = null;
    let rafId = null;
    let resizeObserver = null;

    const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function')
        ? performance.now()
        : Date.now();

    const syncDomCanvasSize = () => {
        if (!canvas || typeof canvas.clientWidth !== 'number' || typeof canvas.clientHeight !== 'number') {
            return false;
        }
        const cw = canvas.clientWidth;
        const ch = canvas.clientHeight;
        if (cw <= 0 || ch <= 0) return false;
        const rawDpr = (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1;
        const dpr = activeSettings.lowRes ? 1 : Math.min(rawDpr, 2);
        return renderer.resize(cw, ch, dpr, false);
    };

    const renderAt = (timeSec = currentTimeSec, extraState = {}) => {
        if (destroyed) return;
        currentTimeSec = Number.isFinite(timeSec) ? timeSec : 0;
        const dt = Number.isFinite(extraState.dt) ? extraState.dt : 0;
        const globalTime = currentTimeSec - (state.musicDelay || 0);
        const notes = state.datas?.notes || [];
        const clockBpm = state.datas?.bpm || 120;

        const logicResult = logicController.get({
            renderer,
            globalTime,
            realTime: currentTimeSec,
            musicDelay: state.musicDelay || 0,
            playing: Boolean(extraState.playing ?? playing),
            timeControlSliding: Boolean(extraState.timeControlSliding),
            readyBeat: Boolean(activeSettings.readyBeat),
            clockBpm,
            playedClock,
            settings: activeSettings,
            visualHeight: 0,
            notes,
            decodedTags: state.datas?.tags || [],
            nowIndex: 0,
            skipAudioQueue: !audioManager || Boolean(extraState.skipAudioQueue),
            audioManager,
        });

        renderer.drawFrame({
            globalTime,
            buckets: logicResult.buckets,
            dt,
            showSensor: Boolean(activeSettings.showSensor),
            showSensorText: Boolean(activeSettings.showSensorTextWhenPaused && !playing),
            activeSensors: extraState.activeSensors || null,
            virtualFingers: extraState.virtualFingers || null,
            playCombo: extraState.playCombo ?? logicResult.playCombo,
            playScore: extraState.playScore ?? logicResult.playScore,
            playScoreMinus: extraState.playScoreMinus,
            noteQuantity: extraState.noteQuantity ?? logicResult.noteQuantity,
            playScoreRes: state.playScoreRes,
            nowIndex: logicResult.nowIndex,
            isPlaying: Boolean(extraState.isPlaying ?? playing),
            skipClear: Boolean(extraState.skipClear),
        });
    };

    const stopLoop = () => {
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(rafId);
        }
        rafId = null;
        lastTickMs = null;
    };

    const tick = () => {
        if (destroyed || !playing) return;
        const t = nowMs();
        const rawDt = lastTickMs === null ? 0 : Math.max(0, (t - lastTickMs) / 1000);
        const dt = Math.min(0.1, rawDt);
        lastTickMs = t;
        const rate = Number.isFinite(activeSettings.playbackSpeed) ? activeSettings.playbackSpeed : 1;
        currentTimeSec += dt * rate;
        renderAt(currentTimeSec, { dt, playing: true, isPlaying: true });
        if (typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(tick);
        }
    };

    const play = (startTimeSec = null) => {
        if (destroyed) return;
        if (Number.isFinite(startTimeSec)) {
            currentTimeSec = startTimeSec;
        }
        playing = true;
        lastTickMs = nowMs();
        renderAt(currentTimeSec, { dt: 0, playing: true, isPlaying: true });
        if (rafId === null && typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(tick);
        }
    };

    const pause = () => {
        playing = false;
        stopLoop();
        if (!destroyed) {
            renderAt(currentTimeSec, { dt: 0, playing: false, isPlaying: false });
        }
    };

    const setChart = (nextChartOrMaidata, nextDifficulty = difficulty) => {
        if (destroyed) return;
        if (typeof nextChartOrMaidata === 'string' && !nextChartOrMaidata.includes('&inote_')) {
            state = resolveDecodedChart(nextChartOrMaidata, null, nextDifficulty);
        } else {
            state = resolveDecodedChart('', nextChartOrMaidata, nextDifficulty);
        }
        logicController.prepare(state.datas?.notes || [], state.playScoreRes);
        renderAt(currentTimeSec, { skipAudioQueue: true });
    };

    const updateSettings = (patch = {}) => {
        if (destroyed || !patch || typeof patch !== 'object') return;
        const effect = renderer.updateSettings(patch);
        if (renderer.settings !== activeSettings) {
            Object.assign(activeSettings, patch);
        }
        if (effect.needsResize) {
            syncDomCanvasSize();
        }
        if (effect.needsResize || effect.needsRedraw) {
            renderAt(currentTimeSec, { skipAudioQueue: true });
        }
    };

    const resize = (width, height, dpr = 1, force = false) => {
        if (destroyed) return false;
        const resized = renderer.resize(width, height, dpr, force);
        if (resized) {
            renderAt(currentTimeSec, { skipAudioQueue: true });
        }
        return resized;
    };

    if (autoResize && typeof ResizeObserver !== 'undefined' && typeof Element !== 'undefined' && canvas instanceof Element) {
        syncDomCanvasSize();
        resizeObserver = new ResizeObserver(() => {
            if (syncDomCanvasSize()) {
                renderAt(currentTimeSec, { skipAudioQueue: true });
            }
        });
        resizeObserver.observe(canvas);
    } else if (canvas.width > 0 && canvas.height > 0) {
        renderer.resize(canvas.width, canvas.height, 1, true);
    }

    const destroy = () => {
        if (destroyed) return;
        destroyed = true;
        playing = false;
        stopLoop();
        if (resizeObserver) {
            resizeObserver.disconnect();
            resizeObserver = null;
        }
        renderer.destroy();
    };

    return {
        renderer,
        logicController,
        getData: () => state.datas,
        getImages: () => resolvedImages,
        getTime: () => currentTimeSec,
        isPlaying: () => playing,
        setChart,
        updateSettings,
        resize,
        renderAt,
        play,
        pause,
        destroy,
    };
}
