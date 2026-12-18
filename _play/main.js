import { idbGet, idbSet, idbGetProject, idbSetProject, projectList, migrateFromLegacy } from '../Scripts/indexDB.js';
import { saveProjectFilesToIDB } from '../Scripts/features/fileHandler.js';
import { normalizeAndMigrateSettings, normalizeTimeDisplayCapsuleMode, isSimplayVirtualFingerEnabled } from '../Scripts/core/settingsConfig.js';
import { applySyncedSettingsPatch, createSettingsSync } from '../Scripts/core/settingsSync.js';
import { appContext } from '../Scripts/core/appContext.js';
import { openSettingsModal } from '../Scripts/modals/settingsModal.js';
import { getPlayDefaultSettings, createPlaySettingsConfig, PLAY_SETTING_KEYS } from './settingsConfig.js';
import { applyThemeSettings, applyThemeFromBackup, DEFAULT_THEME_MODE, DEFAULT_ACCENT_COLOR } from '../Scripts/core/themeManager.js';
import { syncBootPrefsFromSettings } from '../Scripts/core/bootCache.js';
import { openProjectManager } from '../Scripts/modals/projectManager.js';
import { SimaiRenderer } from '../Scripts/render/playRenderer.js';
import { clearGlobalSpriteCaches } from '../Scripts/render/simaiRenderer.js';
import { simaiDecode } from '../Scripts/decode.js';
import { buildPlayScoreRes } from '../Scripts/core/noteScore.js';
import { parseMaidata, disableNavigationGestures, loadAllImages, scaleBase, noteRefPos, touchRefPos, audioManager, debounce, popupWindow, simpleToast, formatCapsuleTime, clamp, imgNotExists } from '../Scripts/helper.js';
import { parseCanvasAspectRatio, fitRectToAspectRatio } from '../Scripts/core/panelLayout.js';
import { t, getLangSetting, onLanguageChange, setLang } from '../Scripts/i18n.js';
import { SimulatedPlayController } from '../Scripts/engine/simplay.js';
import { getSlideStepState, getSlideBranchPath } from '../Scripts/engine/slidetables.js';
import { toggleSlideDebug, isSlideDebugEnabled, renderSlideDebugOverlay, updateSlideDebugPanel, setSlideDebugToggleCallback } from './slideDebug.js';
import {
    shouldUseImmersiveFullscreenFallback,
    isStandaloneDisplayMode,
    isNativeFullscreenActive,
} from './fullscreenHelper.js';
import {
    FRAME_SEC,
    JUDGE_WINDOWS,
    upperBound,
    linkChainSlides,
    linkTouchGroups,
    preparePlayNotesIndex,
    resetPlayRuntimeCursors,
    makeCriticalPerfectResult,
    resetNotesForSeek as engineResetNotesForSeek,
    triggerManualHit as engineTriggerManualHit,
    isNoteFinishedForPlayState,
    ensureNoteSlideQueues,
    finishSlideNote,
    updateManualPlayState as engineUpdateManualPlayState,
    evaluatePlayFrameScoreAndBuckets,
    createSimplayScrubState,
    resetSimplayScrubState,
    syncSimplayScrubState,
    stepSimplayLiveGrid,
} from '../Scripts/engine/judgeEngine.js';

disableNavigationGestures();
try { applyThemeFromBackup(); } catch (_) { }
audioManager.setPlayMode(true);
const simulatedPlayController = new SimulatedPlayController();
const simplayScrubState = createSimplayScrubState();
function resetPlaySimulationState() {
    simulatedPlayController.reset();
    resetSimplayScrubState(simplayScrubState);
}

const defaultSettings = getPlayDefaultSettings();

const activeKeyboardCodes = new Map(); // keyCode -> sensorId
const activeKeyboardSensors = new Set();
const activePointers = new Map(); // pointerId -> sensorId
const manualInputSensors = new Set();
const usedSensorsThisFrame = new Set();

const _pc = document.getElementById("playControls");
const playToolbar = document.getElementById("playToolbar");
const hideToolbarBtn = document.getElementById("hidePlayToolbar");
const showToolbarBtn = document.getElementById("showPlayToolbar");

function getControlButton(action) {
    const btn = document.querySelector(`#app [data-buttonAction="${action}"]`);
    if (!btn) console.warn(`no button ${action}`);
    return btn;
}

let datas = simaiDecode();
if (datas) {
    linkChainSlides(datas.notes);
    linkTouchGroups(datas.notes);
    preparePlayNotesIndex(datas);
}

const canvas = document.querySelector("#main");
const ctx = canvas.getContext("2d");

let settings = {};

let images;
let renderer;

function syncPlayRenderedSfx({ startAtCtxTime = null } = {}) {
    if (!audioManager) return false;
    const isSimMode = typeof getAutoPlayMode === 'function' && getAutoPlayMode() === 'simulate';
    if (!playing || timeControlSliding || !isSimMode || !audioManager.useRenderedSfx) {
        audioManager.stopRenderedSfx?.();
        return false;
    }
    const notes = datas?.notes || [];
    if (!audioManager.ensureRenderedSfx?.({ notes, settings, clockBpm: 60, answerOnly: true })) {
        return false;
    }
    const audioNow = typeof getAudioGlobalTime === 'function' ? getAudioGlobalTime(globalTime) : globalTime;
    audioManager.playRenderedSfx?.(audioNow, { startAtCtxTime, allowInPlayMode: true });
    return true;
}

function applyAudioSettings(s) {
    if (!audioManager || !s) return;
    if (s.globalVolume !== undefined) audioManager.setGlobalVolume(s.globalVolume);
    if (s.musicVolume !== undefined) audioManager.setBGMVolume(s.musicVolume);
    if (s.SfxVolume !== undefined) audioManager.setSFXVolume(s.SfxVolume);
    if (s.sfxVolumes) audioManager.setSFXVolumes(s.sfxVolumes);
    if (s.playbackSpeed !== undefined) audioManager.setPlaybackRate(s.playbackSpeed);
    if (s.useRenderedSfx !== undefined) audioManager.setUseRenderedSfx(Boolean(s.useRenderedSfx));
    if (s.minePlayAnswer !== undefined) audioManager.setMinePlayAnswer(Boolean(s.minePlayAnswer));
}

images = await loadAllImages();
if (audioManager && audioManager.soundFiles) {
    for (const key in audioManager.soundFiles) {
        audioManager.soundFiles[key] = new URL(`../${audioManager.soundFiles[key].replace(/^\.\//, '')}`, import.meta.url).href;
    }
    try {
        await audioManager.init();
    } catch (err) {
        console.warn('音效載入失敗:', err);
    }
}

let savedSettings = await idbGet('simai_settings');
if (!savedSettings || savedSettings === '{}') {
    try {
        savedSettings = localStorage.getItem('simai_settings_backup');
    } catch (_) { }
}
let parsedSavedSettings = null;
if (savedSettings) {
    try {
        const parsed = JSON.parse(savedSettings);
        if (parsed && typeof parsed === 'object') {
            parsedSavedSettings = parsed;
        }
    } catch (e) {
        console.warn('解析已儲存設定失敗:', e);
    }
}
settings = normalizeAndMigrateSettings(parsedSavedSettings, { defaults: defaultSettings }).settings;
appContext.settings = settings;
applyThemeSettings({
    themeMode: settings.themeMode ?? DEFAULT_THEME_MODE,
    accentColor: settings.accentColor ?? DEFAULT_ACCENT_COLOR,
});
applyAudioSettings(settings);
if (settings.slideDebug) {
    toggleSlideDebug(true);
}
setSlideDebugToggleCallback((state) => {
    settings.slideDebug = state;
    persistPlaySettings();
});
renderer = new SimaiRenderer(canvas, settings);
renderer.setImages(images);

let globalTime = 0;
let realTime = 0;
let lastObservedTime = 0;
let musicDelay = 0;
let buckets = {
    slide: [],
    tapnhold: [],
    touch: [],
};
let dt = 0;
let lastFrameTimestamp = null;
let playCombo = 0;
let playScore = 0;
let noteQuantity = {
    slide: 0,
    tap: 0,
    hold: 0,
    touch: 0,
    break: 0,
};
let playScoreRes = 0;
let nowIndex = 0;
let playing = false;
let pausedTime = 0;

let rawdata;
let startTime = 0;
let selectedDifficulty = 5;
let hidden = false;

let backgroundImage, backgroundVideo;

let playStartTimestamp = null;
let playStartRealTime = 0;
let lastVideoSeekTime = 0;
const VIDEO_SEEK_THRESHOLD = 0.3;
const VIDEO_MIN_SEEK_INTERVAL = 0.8;

let timeControlSliding = false;
let _lastPlayTimeUiUpdate = 0;
let _lastPlayTimelineMax = -1;
let _lastPlaySliderRatio = -1;
let _lastPlayCapsuleText = '';

// --- A判 / B判 時序偏移輔助函式 ---
function getAdjustOffsetSec() {
    return (Number(settings?.adjustTiming) || 0) * FRAME_SEC;
}

function getJudgeOffsetSec() {
    return (Number(settings?.judgeTiming) || 0) * FRAME_SEC;
}

function getAudioGlobalTime(visualTime = globalTime) {
    return visualTime + getAdjustOffsetSec();
}

function getJudgeGlobalTime(visualTime = globalTime) {
    return visualTime - getJudgeOffsetSec();
}

const canvasContainer = document.getElementById("canvasContainer");

function applyPlayCanvasAspectRatio() {
    if (!canvasContainer) return;
    const ratioVal = settings?.canvasAspectRatio || 'auto';
    if (!parseCanvasAspectRatio(ratioVal)) {
        canvasContainer.classList.remove('aspect-ratio-constrained');
        canvasContainer.style.left = '';
        canvasContainer.style.top = '';
        canvasContainer.style.width = '';
        canvasContainer.style.height = '';
        return;
    }
    const appRect = canvasContainer.parentElement?.getBoundingClientRect()
        || { width: window.innerWidth, height: window.innerHeight };
    const playH = _pc.offsetHeight;
    const toolbarHeight = playToolbar.inert ? 0 : playToolbar.offsetHeight;
    const rect = fitRectToAspectRatio({
        left: 0,
        top: toolbarHeight,
        width: Math.max(1, appRect.width),
        height: Math.max(1, appRect.height - playH - toolbarHeight),
    }, ratioVal);
    canvasContainer.classList.add('aspect-ratio-constrained');
    canvasContainer.style.left = `${rect.left}px`;
    canvasContainer.style.top = `${rect.top}px`;
    canvasContainer.style.width = `${rect.width}px`;
    canvasContainer.style.height = `${rect.height}px`;
}

function getPlayDPR(win = window) {
    if (settings?.lowRes) return 1;
    const raw = win.devicePixelRatio || 1;
    const isCoarseMobile = typeof win.matchMedia === 'function'
        && win.matchMedia('(pointer: coarse)').matches
        && Math.min(win.innerWidth || 0, win.innerHeight || 0) <= 900;
    return Math.min(raw, isCoarseMobile ? 1.5 : 2);
}

function resize() {
    applyPlayCanvasAspectRatio();
    const dpr = getPlayDPR();
    const w = (canvasContainer ? canvasContainer.clientWidth : window.innerWidth) * dpr;
    const h = (canvasContainer ? canvasContainer.clientHeight : window.innerHeight) * dpr;

    const scaleValue = renderer?.scale ?? 0.98;
    const p = Math.min(w, h) / scaleBase * scaleValue;

    canvas.width = w;
    canvas.height = h;
    ctx.setTransform(p, 0, 0, p, w / 2, h / 2);
    draw();
}


if (typeof document !== 'undefined' && document.fonts) {
    Promise.all([
        document.fonts.load('10px combo'),
        document.fonts.load('10px mono'),
        document.fonts.load('10px title'),
        document.fonts.load('10px ending'),
    ]).then(() => {
        if (renderer) {
            renderer._sensorCacheParams = { w: 0, h: 0, scale: 0 };
            renderer._middleDisplayCacheParams = { w: 0, h: 0, scale: 0 };
        }
        if (typeof draw === 'function') {
            draw();
        }
    });
}

resize();

window.addEventListener('resize', resize);

function setToolbarCollapsed(collapsed) {
    playToolbar.inert = collapsed;
    showToolbarBtn.hidden = !collapsed;
    (collapsed ? showToolbarBtn : hideToolbarBtn).focus({ preventScroll: true });
    resize();
}

hideToolbarBtn.addEventListener('click', () => setToolbarCollapsed(true));
showToolbarBtn.addEventListener('click', () => setToolbarCollapsed(false));

const playPauseBtn = getControlButton("play/pause");
const restartBtn = getControlButton("reset");
const autoPlayBtn = getControlButton("autoPlay");
const hideBtn = getControlButton("hide");
const hideShowBtn = document.getElementById("showPlayControlsBtn");
const projectBtn = getControlButton("openProject");
const reloadProjectBtn = getControlButton("reloadProject");
const difficultySelect = document.getElementById("playDifficulty");
const settingsBtn = getControlButton("settings");
const fullscreenBtn = getControlButton("fullscreen");

const speedControlButton = getControlButton("speed");
const speedPopover = document.getElementById("speedPopover");
const playbackSpeedInput = document.getElementById("speedPopoverInput");
const playbackSpeedBtn = document.getElementById("speedPopoverReset");
const playbackSpeedMinusBtn = document.getElementById("speedPopoverMinus");
const playbackSpeedAddBtn = document.getElementById("speedPopoverAdd");
const playCapsules = document.getElementById("playCapsulesContainer");
const timeDisplayCapsule = document.getElementById("timeDisplayCapsule");
const speedDisplayCapsule = document.getElementById("speedDisplayCapsule");
function updatePlayCapsules() {
    const mode = normalizeTimeDisplayCapsuleMode(settings.timeDisplayCapsule);
    const showTime = mode === 'both' || mode === 'time';
    const showSpeed = mode === 'both' || mode === 'speed';
    playCapsules.hidden = !showTime && !showSpeed;
    if (timeDisplayCapsule) timeDisplayCapsule.style.display = showTime ? '' : 'none';
    if (speedDisplayCapsule) speedDisplayCapsule.style.display = showSpeed ? '' : 'none';
    const position = settings.timeDisplayCapsulePosition;
    playCapsules.dataset.position = position === 'left' || position === 'right' ? position : 'center';
}
updatePlayCapsules();
const slideDebugBtn = getControlButton("slideDebug");

const gameBackgroundImage = document.getElementById("backgroundImage");
const gameBackgroundVideo = document.getElementById("backgroundVideo");
if (gameBackgroundVideo) {
    gameBackgroundVideo.playsInline = true;
    gameBackgroundVideo.defaultMuted = true;
    gameBackgroundVideo.muted = true;
    gameBackgroundVideo.setAttribute('playsinline', '');
    gameBackgroundVideo.setAttribute('webkit-playsinline', '');
    gameBackgroundVideo.setAttribute('x5-playsinline', '');
    gameBackgroundVideo.setAttribute('disablePictureInPicture', '');
    gameBackgroundVideo.setAttribute('disableRemotePlayback', '');
    gameBackgroundVideo.addEventListener('webkitbeginfullscreen', (e) => {
        e.preventDefault();
        try {
            if (typeof gameBackgroundVideo.webkitExitFullscreen === 'function') {
                gameBackgroundVideo.webkitExitFullscreen();
            }
        } catch (_) { }
    });
    gameBackgroundVideo.addEventListener('webkitpresentationmodechanged', () => {
        if (gameBackgroundVideo.webkitPresentationMode === 'fullscreen' && typeof gameBackgroundVideo.webkitSetPresentationMode === 'function') {
            gameBackgroundVideo.webkitSetPresentationMode('inline');
        }
    });
}
const canvasOutline = document.getElementById("canvasOutline");

const timeControl = document.getElementById("timeControl");

function updateOutlineUI() {
    if (canvasOutline) {
        canvasOutline.style.display = settings.showOutline === false ? 'none' : '';
    }
}
updateOutlineUI();

function getAutoPlayMode() {
    if (settings.autoPlay === true || settings.autoPlay === 'computer') return 'computer';
    if (settings.autoPlay === 'simulate') return 'simulate';
    return 'off';
}

function updateAutoPlayUI() {
    if (!autoPlayBtn) return;
    const mode = getAutoPlayMode();
    autoPlayBtn.dataset.autoplay = mode;
    const icons = { computer: 'computer', simulate: 'smart_toy', off: 'touch_app' };
    autoPlayBtn.children[0].textContent = icons[mode];
    autoPlayBtn.title = t(`settings.autoPlayOpts.${mode}`);
}

if (autoPlayBtn) {
    autoPlayBtn.addEventListener("click", () => {
        const currentMode = getAutoPlayMode();
        let nextMode = 'computer';
        if (currentMode === 'computer') {
            nextMode = 'simulate';
        } else if (currentMode === 'simulate') {
            nextMode = 'off';
        } else {
            nextMode = 'computer';
        }
        settings.autoPlay = nextMode;
        resetPlaySimulationState();
        activeKeyboardCodes.clear();
        activeKeyboardSensors.clear();
        activePointers.clear();
        manualInputSensors.clear();
        updateAutoPlayUI();
        syncPlayRenderedSfx();
        persistPlaySettings();

        simpleToast({ content: t(`settings.autoPlayOpts.${nextMode}`), type: 'info', timeout: 1000 });
    });
}
onLanguageChange(updateAutoPlayUI);
updateAutoPlayUI();

// 手動遊玩輸入與鍵盤/觸控對應 (Manual Play Controls)
// 外鍵 (Buttons): K1~K8 (只能判定一般外圈 tap/hold/star，不能觸發觸控螢幕內部的 A 區 Touch 感應器)
// 觸控感應區 (Touch Sensors): A1~A8, B1~B8, C, D1~D8, E1~E8
const KEY_TO_SENSOR = {
    '1': 'K1', '2': 'K2', '3': 'K3', '4': 'K4', '5': 'K5', '6': 'K6', '7': 'K7', '8': 'K8',
    'a': 'K1', 's': 'K2', 'd': 'K3', 'f': 'K4', 'j': 'K5', 'k': 'K6', 'l': 'K7', ';': 'K8',
    'A': 'K1', 'S': 'K2', 'D': 'K3', 'F': 'K4', 'J': 'K5', 'K': 'K6', 'L': 'K7',
    'q': 'K8', 'w': 'K1', 'e': 'K2', 'r': 'K3', 'u': 'K4', 'i': 'K5', 'o': 'K6', 'p': 'K7',
    ' ': 'C', 'c': 'C', 'C': 'C',
    'Numpad1': 'K5', 'Numpad2': 'K6', 'Numpad3': 'K7', 'Numpad4': 'K4',
    'Numpad5': 'C', 'Numpad6': 'K8', 'Numpad7': 'K3', 'Numpad8': 'K2', 'Numpad9': 'K1'
};

function syncKeyboardSensorsFromCodes() {
    activeKeyboardSensors.clear();
    for (const sensor of activeKeyboardCodes.values()) {
        activeKeyboardSensors.add(sensor);
    }
}

function updateManualSensors() {
    manualInputSensors.clear();
    for (const s of activeKeyboardSensors) manualInputSensors.add(s);
    for (const s of activePointers.values()) {
        if (s instanceof Set) {
            for (const id of s) manualInputSensors.add(id);
        } else if (s) {
            manualInputSensors.add(s);
        }
    }
}

window.addEventListener('blur', () => {
    activeKeyboardCodes.clear();
    activeKeyboardSensors.clear();
    activePointers.clear();
    manualInputSensors.clear();
});

window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.repeat) return;

    if (e.ctrlKey || e.metaKey) {
        switch (e.key.toLowerCase()) {
            case 'f': {
                e.preventDefault();
                fullscreenBtn?.click();
                return;
            }
            case 'o': {
                e.preventDefault();
                let sp = (settings.playbackSpeed || 1) - 0.25;
                if (sp <= 0.25) sp = 0.25;
                setPlaybackSpeed(sp);
                simpleToast({ content: t('toast.setPlaybackSpeed', { speed: sp.toFixed(2) }), type: 'success', timeout: 1800 });
                return;
            }
            case 'p': {
                e.preventDefault();
                let sp = (settings.playbackSpeed || 1) + 0.25;
                if (sp >= 2.0) sp = 2.0;
                setPlaybackSpeed(sp);
                simpleToast({ content: t('toast.setPlaybackSpeed', { speed: sp.toFixed(2) }), type: 'success', timeout: 1800 });
                return;
            }
            case 'd': {
                e.preventDefault();
                const nextState = toggleSlideDebug();
                settings.slideDebug = nextState;
                persistPlaySettings();
                simpleToast({ content: t(nextState ? 'toast.slideDebugOpened' : 'toast.slideDebugClosed'), type: 'info', timeout: 1200 });
                return;
            }
        }
        switch (e.code) {
            case 'Space': {
                e.preventDefault();
                togglePlay();
                return;
            }
            case 'Backspace': {
                e.preventDefault();
                restart();
                return;
            }
        }
        return;
    }

    const sensor = KEY_TO_SENSOR[e.key] || KEY_TO_SENSOR[e.code];
    if (sensor) {
        activeKeyboardCodes.set(e.code || e.key, sensor);
        syncKeyboardSensorsFromCodes();
        updateManualSensors();
        triggerManualHit(sensor);
    }
});

window.addEventListener('keyup', (e) => {
    const codeKey = e.code || e.key;
    if (activeKeyboardCodes.has(codeKey)) {
        activeKeyboardCodes.delete(codeKey);
        syncKeyboardSensorsFromCodes();
        updateManualSensors();
        return;
    }
    const sensor = KEY_TO_SENSOR[e.key] || KEY_TO_SENSOR[e.code];
    if (sensor) {
        activeKeyboardSensors.delete(sensor);
        updateManualSensors();
    }
});

function spawnJudgeEffect(note, judgeResult, time = globalTime) {
    if (!renderer) return;
    renderer.spawnJudgeEffect(note, judgeResult, time);
}

function resetNotesForSeek(targetGlobalTime, opts = {}) {
    resetSimplayScrubState(simplayScrubState);
    engineResetNotesForSeek(datas, targetGlobalTime, {
        usedSensorsThisFrame,
        audioManager,
        simplayController: simulatedPlayController,
        forceResetPast: Boolean(opts.forceResetPast),
    });
}

function isHoldLockUnlocked(mode = getAutoPlayMode()) {
    if (Number(selectedDifficulty) === 7) return true;
    return mode === 'simulate' && Boolean(settings.simplayUnlockHoldLock);
}

function triggerManualHit(sensorInput, forceDiffSec = null) {
    engineTriggerManualHit(sensorInput, forceDiffSec, {
        datas,
        globalTime,
        judgeNow: getJudgeGlobalTime(globalTime),
        audioNow: getAudioGlobalTime(globalTime),
        playing,
        usedSensorsThisFrame,
        renderer,
        audioManager,
        spawnJudgeEffect,
        judgePolicy: settings.judgePolicy ?? 'permissive',
        unlockHoldLock: isHoldLockUnlocked(),
    });
}

function areSetsEqual(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.size !== b.size) return false;
    for (const item of a) {
        if (!b.has(item)) return false;
    }
    return true;
}

function resolvePlayZoneRadii(settingsObj, pointerEvent = null, dpr = 1, p = 1) {
    if (!settingsObj || settingsObj.fatFinger === false) return 0;
    const src = settingsObj.fatFingerRadii;
    const fallback = (typeof settingsObj.fatFingerRadius === 'number' && Number.isFinite(settingsObj.fatFingerRadius))
        ? Math.max(0, settingsObj.fatFingerRadius)
        : 4.2;
    const touchR = (pointerEvent?.width && pointerEvent.width > 0 && p > 0)
        ? Math.min(8.0, (pointerEvent.width * dpr * 0.5) / p)
        : 0;
    const radii = {};
    for (const zone of ['A', 'B', 'C', 'D', 'E']) {
        const val = (src && typeof src[zone] === 'number' && Number.isFinite(src[zone]))
            ? Math.max(0, src[zone])
            : fallback;
        radii[zone] = (val > 0 && touchR > val) ? touchR : val;
    }
    return radii;
}

function getSensorsFromPointer(e) {
    if (!renderer) return new Set();
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const dpr = getPlayDPR();
    const p = Math.min(canvas.width, canvas.height) / scaleBase * renderer.scale;
    const rx = (x * dpr - canvas.width * 0.5) / p;
    const ry = (y * dpr - canvas.height * 0.5) / p;

    const radiusSpec = resolvePlayZoneRadii(settings, e, dpr, p);

    const centerR = Math.hypot(rx, ry);
    const outerRingStart = (scaleBase * 0.889 / 2) * 1.05;
    if (centerR >= outerRingStart) {
        const keyId = renderer.getSensorIdAtPoint(rx, ry);
        return keyId ? new Set([keyId]) : new Set();
    }
    return renderer.getTouchSensorsAtPointWithRadius
        ? renderer.getTouchSensorsAtPointWithRadius(rx, ry, radiusSpec)
        : renderer.getSensorsAtPointWithRadius(rx, ry, radiusSpec);
}

if (canvas) {
    canvas.addEventListener('pointerdown', (e) => {
        if (!renderer) return;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) { }
        const sensors = getSensorsFromPointer(e);
        activePointers.set(e.pointerId, sensors);
        updateManualSensors();
        if (sensors.size > 0 && playing) {
            triggerManualHit(sensors);
        }
        if (!playing) draw();
    });

    canvas.addEventListener('pointermove', (e) => {
        if (!renderer) return;
        if (!activePointers.has(e.pointerId) && e.buttons === 0) return;
        const sensors = getSensorsFromPointer(e);
        const prevSensors = activePointers.get(e.pointerId);

        if (!areSetsEqual(sensors, prevSensors)) {
            activePointers.set(e.pointerId, sensors);
            updateManualSensors();
            if (sensors.size > 0 && playing) {
                const newlyAdded = new Set();
                for (const s of sensors) {
                    if (!prevSensors || !prevSensors.has(s)) {
                        newlyAdded.add(s);
                    }
                }
                if (newlyAdded.size > 0) {
                    triggerManualHit(newlyAdded);
                }
            }
            if (!playing) draw();
        }
    });

    const handlePointerUp = (e) => {
        try { canvas.releasePointerCapture(e.pointerId); } catch (_) { }
        if (activePointers.has(e.pointerId)) {
            activePointers.delete(e.pointerId);
            updateManualSensors();
            if (!playing) draw();
        }
    };
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerUp);
}

if (restartBtn) {
    restartBtn.addEventListener("click", restart);
}

function setSpeedPopoverOpen(open) {
    speedControlButton.setAttribute('aria-expanded', String(open));
    speedControlButton.classList.toggle('is-active', open);
    speedPopover.classList.toggle('is-open', open);
    speedPopover.inert = !open;
    speedPopover.setAttribute('aria-hidden', String(!open));
}

speedControlButton.addEventListener('click', () => setSpeedPopoverOpen(speedPopover.inert));
document.addEventListener('pointerdown', (event) => {
    if (!speedPopover.inert && !speedControlButton.parentElement.contains(event.target)) {
        setSpeedPopoverOpen(false);
    }
});
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !speedPopover.inert) {
        if (document.activeElement === playbackSpeedInput) {
            playbackSpeedInput.value = speedDisplayCapsule.textContent;
        }
        speedControlButton.focus();
        setSpeedPopoverOpen(false);
    }
});

playbackSpeedInput.addEventListener('focus', () => playbackSpeedInput.select());
playbackSpeedInput.addEventListener('change', () => {
    const speed = Number(playbackSpeedInput.value.trim().replace(/x$/i, ''));
    if (!Number.isFinite(speed) || speed <= 0) {
        simpleToast({ content: t('toast.invalidPlaybackSpeed'), type: 'warning', timeout: 1800 });
        playbackSpeedInput.value = speedDisplayCapsule.textContent;
        return;
    }
    setPlaybackSpeed(speed);
    simpleToast({ content: t('toast.setPlaybackSpeed', { speed: settings.playbackSpeed.toFixed(2) }), type: 'success', timeout: 1800 });
});
playbackSpeedInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') speedControlButton.focus();
});

if (playbackSpeedBtn) {
    playbackSpeedBtn.addEventListener('click', () => {
        setPlaybackSpeed(1);
        simpleToast({ content: t('toast.resetPlaybackSpeed'), type: 'success', timeout: 1800 });
    });
}

if (playbackSpeedAddBtn) {
    playbackSpeedAddBtn.addEventListener('click', () => {
        let sp = (settings.playbackSpeed || 1) + 0.25;
        if (sp >= 2.0) sp = 2.0;
        setPlaybackSpeed(sp);
        simpleToast({ content: t('toast.setPlaybackSpeed', { speed: sp.toFixed(2) }), type: 'success', timeout: 1800 });
    });
}

if (playbackSpeedMinusBtn) {
    playbackSpeedMinusBtn.addEventListener('click', () => {
        let sp = (settings.playbackSpeed || 1) - 0.25;
        if (sp <= 0.25) sp = 0.25;
        setPlaybackSpeed(sp);
        simpleToast({ content: t('toast.setPlaybackSpeed', { speed: sp.toFixed(2) }), type: 'success', timeout: 1800 });
    });
}

if (slideDebugBtn) {
    slideDebugBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const nextState = toggleSlideDebug();
        settings.slideDebug = nextState;
        persistPlaySettings();
        simpleToast({ content: t(nextState ? 'toast.slideDebugOpened' : 'toast.slideDebugClosed'), type: 'info', timeout: 1200 });
    });
}

if (hideBtn) {
    hideBtn.addEventListener('click', toggleHide);
}

if (hideShowBtn) {
    hideShowBtn.addEventListener('click', toggleHide);
}

if (projectBtn) {
    projectBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openProjectManager({
            getCurrentProjectId: () => currentProjectId,
            loadProject,
            getFileHandlerCtx,
            images,
        });
    });
}

if (reloadProjectBtn) {
    let isReloadingProject = false;
    reloadProjectBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (isReloadingProject) return;
        isReloadingProject = true;
        reloadProjectBtn.disabled = true;
        try {
            const list = await projectList();
            let targetProjectId = currentProjectId || localStorage.getItem('simai_lastProjectId');
            if (!targetProjectId || !list.some(p => p.id === targetProjectId)) {
                targetProjectId = list[0]?.id || null;
            }
            if (!targetProjectId) {
                simpleToast({ content: t('toast.noProjectToReload'), type: 'warning', timeout: 1800 });
                return;
            }
            const proj = await loadProject(targetProjectId);
            if (proj) {
                simpleToast({ content: t('toast.projectReloaded'), type: 'success', timeout: 1500 });
            }
        } catch (err) {
            console.error('重新載入專案失敗:', err);
            simpleToast({ content: t('toast.projectReloadFailed'), type: 'error', timeout: 2200 });
        } finally {
            isReloadingProject = false;
            reloadProjectBtn.disabled = false;
        }
    });
}

if (settingsBtn) {
    settingsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openSettings();
    });
}

if (fullscreenBtn) {
    let isImmersiveFullscreen = false;
    let hasShownIosFullscreenTip = false;
    let prevToolbarCollapsedBeforeImmersive = false;
    let prevControlsHiddenBeforeImmersive = false;

    const updateFullscreenIcon = () => {
        const isFullscreen = isNativeFullscreenActive(document) || isImmersiveFullscreen;
        const iconSpan = fullscreenBtn.querySelector('.material-symbols-outlined');
        if (iconSpan) {
            iconSpan.textContent = isFullscreen ? 'fullscreen_exit' : 'fullscreen';
        }
        const labelKey = isFullscreen ? 'menu.exitFullscreen' : 'menu.fullscreen';
        fullscreenBtn.dataset.i18nTitle = labelKey;
        fullscreenBtn.dataset.i18nAriaLabel = labelKey;
        const titleText = t(labelKey);
        fullscreenBtn.title = titleText;
        fullscreenBtn.setAttribute('aria-label', titleText);
        setTimeout(resize, 100);
    };

    const exitNativeFullscreenIfActive = () => {
        if (!isNativeFullscreenActive(document)) return;
        if (document.exitFullscreen) {
            document.exitFullscreen().catch(err => console.warn('退出全螢幕失敗:', err));
        } else if (document.webkitExitFullscreen) {
            document.webkitExitFullscreen();
        } else if (document.msExitFullscreen) {
            document.msExitFullscreen();
        }
    };

    fullscreenBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (shouldUseImmersiveFullscreenFallback(window, navigator)) {
            exitNativeFullscreenIfActive();
            isImmersiveFullscreen = !isImmersiveFullscreen;
            if (isImmersiveFullscreen) {
                prevToolbarCollapsedBeforeImmersive = Boolean(playToolbar?.inert);
                prevControlsHiddenBeforeImmersive = Boolean(hidden);
                if (!playToolbar?.inert) setToolbarCollapsed(true);
                if (!hidden) toggleHide();
                if (!hasShownIosFullscreenTip && !isStandaloneDisplayMode(window, navigator)) {
                    hasShownIosFullscreenTip = true;
                    simpleToast({
                        content: t('toast.iosFullscreenFallback'),
                        type: 'info',
                        timeout: 5000,
                    });
                }
            } else {
                if (!prevControlsHiddenBeforeImmersive && hidden) toggleHide();
                if (!prevToolbarCollapsedBeforeImmersive && playToolbar?.inert) setToolbarCollapsed(false);
            }
            updateFullscreenIcon();
            return;
        }

        if (!isNativeFullscreenActive(document)) {
            const docEl = document.documentElement;
            if (docEl.requestFullscreen) {
                docEl.requestFullscreen().catch(err => console.warn('進入全螢幕失敗:', err));
            } else if (docEl.webkitRequestFullscreen) {
                docEl.webkitRequestFullscreen();
            } else if (docEl.msRequestFullscreen) {
                docEl.msRequestFullscreen();
            }
        } else {
            exitNativeFullscreenIfActive();
        }
    });

    document.addEventListener('fullscreenchange', updateFullscreenIcon);
    document.addEventListener('webkitfullscreenchange', updateFullscreenIcon);
    document.addEventListener('msfullscreenchange', updateFullscreenIcon);
    onLanguageChange(updateFullscreenIcon);
}

difficultySelect.addEventListener('change', () => {
    restart();
    selectedDifficulty = Number(difficultySelect.value);
    getResult();
    updateTimeControlUI(true);
    draw();
    if (currentProjectId) idbSetProject(currentProjectId, 'now_difficulty', selectedDifficulty);
});

update();

function maidataProcess(e) {
    musicDelay = 0;
    rawdata = typeof e === 'string' ? parseMaidata(e) : (e || {});
    if (rawdata["first"]) {
        musicDelay = (() => {
            const val = parseFloat(rawdata["first"]);
            if (isNaN(val)) {
                console.warn("偏移值無效，請輸入數字");
                return 0;
            }
            return val;
        })();
    }
    updateDifficultyOptions();
    getResult();
}

function setDataEmpty() {
    pause();
    restart();
    rawdata = null;
    updateDifficultyOptions();
    datas = null;
    playScoreRes = buildPlayScoreRes();
    playCombo = 0;
    playScore = 0;
    if (renderer) {
        renderer.clearJudgeEffects();
        renderer.judgeOffsetStats = null;
        renderer.judgeGradeQuantity = null;
    }

    if (audioManager) {
        audioManager.removeBackgroundMusic().catch(() => { });
    }

    backgroundImage = null;
    if (gameBackgroundImage) {
        gameBackgroundImage.src = '';
        gameBackgroundImage.style.display = 'none';
    }

    backgroundVideo = null;
    if (gameBackgroundVideo) {
        gameBackgroundVideo.src = '';
        gameBackgroundVideo.style.display = 'none';
    }

    updateTimeControlUI(true);
}

function tryUpdateBackgroundBrightness() {
    const b = Math.max(0, 1 + 0.1875 * (Number(settings.moviebrightness) || 0));
    const applyDim = (el) => {
        if (!el) return;
        if (b <= 1) {
            el.style.filter = 'none';
            el.style.opacity = String(b);
        } else {
            el.style.opacity = '1';
            el.style.filter = `brightness(${b})`;
        }
    };
    applyDim(gameBackgroundImage);
    applyDim(gameBackgroundVideo);
}

function calculatePlayScoreRes(datas) {
    return buildPlayScoreRes(datas?.notesCounts);
}

function getResult() {
    resetPlaySimulationState();
    if (renderer) {
        renderer.clearJudgeEffects();
        renderer.clearHitEffects();
    }
    const chartData = rawdata?.[`inote_${selectedDifficulty}`] || "";
    datas = simaiDecode(chartData, 0);
    if (datas) {
        linkChainSlides(datas.notes);
        linkTouchGroups(datas.notes);
        preparePlayNotesIndex(datas);
        playScoreRes = calculatePlayScoreRes(datas);
        audioManager?.invalidateRenderedSfx?.();
    }
}

function getTotalTime() {
    return Math.max(datas?.endTime || 0, 0) + 1;
}

function updateTimeControlUI(force = false) {
    if (!timeControl) return;
    const now = performance.now();
    if (!force && playing && !timeControlSliding && (now - _lastPlayTimeUiUpdate) < 66) {
        return;
    }
    _lastPlayTimeUiUpdate = now;

    const totalTime = getTotalTime();
    if (force || totalTime !== _lastPlayTimelineMax) {
        _lastPlayTimelineMax = totalTime;
        timeControl.max = totalTime;
    }

    const rawRatio = Math.max(0, Math.min(1, totalTime > 0 ? (realTime / totalTime) : 0));
    const quantized = Math.round(rawRatio * 500) / 500;
    if (force || quantized !== _lastPlaySliderRatio) {
        _lastPlaySliderRatio = quantized;
        if (!timeControlSliding) {
            timeControl.value = realTime;
        }
        const thumbWidth = 16;
        const stopPos = `calc(${thumbWidth * 0.5}px + ${quantized} * (100% - ${thumbWidth}px))`;
        timeControl.style.setProperty('--timeline-progress', stopPos);
    }

    if (!hidden && !playCapsules.hidden) {
        const text = `${formatCapsuleTime(Math.min(realTime, totalTime))} / ${formatCapsuleTime(totalTime)}`;
        if (force || _lastPlayCapsuleText !== text) {
            _lastPlayCapsuleText = text;
            timeDisplayCapsule.textContent = text;
        }
    }
}

const videoSeekDebounce = debounce((time) => {
    if (gameBackgroundVideo && gameBackgroundVideo.readyState >= 1) {
        if (Math.abs(gameBackgroundVideo.currentTime - time) > 0.05) {
            try { gameBackgroundVideo.currentTime = time; } catch (_) { }
        }
    }
}, 50);

if (timeControl) {
    let bgmPausedByScrub = false;

    const handleSeek = () => {
        const newTime = parseFloat(timeControl.value);
        pausedTime = newTime;
        realTime = newTime;
        globalTime = realTime - musicDelay - getAdjustOffsetSec();
        playStartTimestamp = null;

        const isSimMode = getAutoPlayMode() === 'simulate';
        if (!isSimMode) {
            // 非模擬模式：拖拽/跳轉時直接重置 Note 音效播放、劃軌進度與遊玩 Hit/判定狀態記錄
            resetNotesForSeek(globalTime);
            if (renderer) {
                renderer.clearJudgeEffects();
                renderer.clearHitEffects();
            }
        }

        videoSeekDebounce(realTime);

        if (playing) {
            const speed = settings.playbackSpeed || 1;
            startTime = performance.now() - (pausedTime * 1000 / speed);
            audioManager.stopAllLongSounds();
            audioManager.clearSoundQueue();
            if (timeControlSliding) {
                audioManager.stopBGM();
                bgmPausedByScrub = true;
            } else {
                bgmPausedByScrub = false;
                audioManager.setPlaybackRate(speed);
                audioManager.playBGM(realTime);
                syncPlayRenderedSfx({ startAtCtxTime: audioManager.bgmStartTime ?? null });
            }
        } else {
            bgmPausedByScrub = false;
            audioManager.stopAllLongSounds();
            audioManager.clearSoundQueue();
            audioManager.stopBGM();
        }
        updateTimeControlUI(true);
        draw();
    };

    const finishPointerScrub = () => {
        if (!timeControlSliding) return;
        timeControlSliding = false;
        if (playing && bgmPausedByScrub) {
            bgmPausedByScrub = false;
            const speed = settings.playbackSpeed || 1;
            startTime = performance.now() - (pausedTime * 1000 / speed);
            audioManager.setPlaybackRate(speed);
            audioManager.playBGM(realTime);
            syncPlayRenderedSfx({ startAtCtxTime: audioManager.bgmStartTime ?? null });
        }
    };

    timeControl.addEventListener("input", () => {
        timeControlSliding = true;
        handleSeek();
    });

    timeControl.addEventListener("change", () => {
        timeControlSliding = false;
        handleSeek();
    });

    timeControl.addEventListener("pointerdown", () => {
        timeControlSliding = true;
        if (playing) {
            audioManager.stopBGM();
            audioManager.stopAllLongSounds();
            bgmPausedByScrub = true;
        }
    });

    timeControl.addEventListener("pointerup", finishPointerScrub);
    timeControl.addEventListener("pointercancel", finishPointerScrub);
}

function play() {
    if (playing) return;
    playing = true;
    playStartTimestamp = null;

    const speed = settings.playbackSpeed || 1;
    startTime = performance.now() - (pausedTime * 1000 / speed);

    if (playPauseBtn) {
        playPauseBtn.classList.add("playing");
        if (playPauseBtn.children[0]) playPauseBtn.children[0].innerText = "pause";
    }

    const hasImage = !!(gameBackgroundImage && gameBackgroundImage.complete && gameBackgroundImage.naturalWidth !== 0);
    const showVideo = !!(gameBackgroundVideo && gameBackgroundVideo.src && gameBackgroundVideo.readyState >= 2);
    if (gameBackgroundVideo) {
        if (gameBackgroundVideo._onPlayLoadedData && typeof gameBackgroundVideo.removeEventListener === 'function') {
            gameBackgroundVideo.removeEventListener('loadeddata', gameBackgroundVideo._onPlayLoadedData);
            gameBackgroundVideo._onPlayLoadedData = null;
        }
        gameBackgroundVideo.style.display = showVideo ? 'block' : 'none';
        if (!showVideo && gameBackgroundVideo.src && typeof gameBackgroundVideo.addEventListener === 'function') {
            gameBackgroundVideo._onPlayLoadedData = () => {
                gameBackgroundVideo._onPlayLoadedData = null;
                if (playing) {
                    gameBackgroundVideo.style.display = 'block';
                    if (gameBackgroundImage) gameBackgroundImage.style.display = 'none';
                }
            };
            gameBackgroundVideo.addEventListener('loadeddata', gameBackgroundVideo._onPlayLoadedData, { once: true });
        }
    }
    if (gameBackgroundImage) {
        gameBackgroundImage.style.display = (!showVideo && hasImage) ? 'block' : 'none';
    }
    if (gameBackgroundVideo && gameBackgroundVideo.readyState >= 1) {
        gameBackgroundVideo.currentTime = realTime;
        gameBackgroundVideo.playbackRate = speed;
    }
    if (gameBackgroundVideo && gameBackgroundVideo.paused && gameBackgroundVideo.readyState >= 1) {
        gameBackgroundVideo.play().catch(() => { });
    }

    audioManager.setPlaybackRate(speed);
    audioManager.playBGM(realTime);
    syncPlayRenderedSfx({ startAtCtxTime: audioManager.haveBGM() ? (audioManager.bgmStartTime ?? null) : null });
}

function restart() {
    pause();
    if (renderer) {
        renderer.clearJudgeEffects();
        renderer.clearHitEffects();
    }

    activePointers.clear();
    activeKeyboardCodes.clear();
    activeKeyboardSensors.clear();
    manualInputSensors.clear();
    resetPlaySimulationState();

    playStartTimestamp = null;
    pausedTime = 0;
    realTime = 0;
    globalTime = realTime - musicDelay - getAdjustOffsetSec();

    if (datas && datas.notes) {
        datas.notes.forEach(n => {
            n._startEffectPlayed = false;
            n._endEffectPlayed = false;
            n._riserActive = false;
            n.triggered = false;
            n.isHolding = false;
            n.holdFinish = false;
            n.slideProgress = 0;
            n.slideFinish = false;
            n.chainFinished = false;
            n.hideStar = false;
            n._slideJudged = false;
            n._judgeEffectSpawned = false;
            n.unlocked = false;
            n.headTriggered = false;
            n.judgeQueue = null;
            n.judgeQueues = null;
            n._totalAreasCount = 0;
            n._checkedCps = null;
            n._holdPressed = false;
            n._releaseDuration = 0;
            n.judgeResult = null;
            n._headJudge = null;
            n._headMiss = false;
            n._missReported = false;
            n._mineTouched = false;
            n._mineHeadPassed = false;
            n._mineBarsHidden = false;
            n._settledCommitted = false;
            n._simplayAutoCompleted = false;
            n._seekAutoCompleted = false;
            if (n.touchGroup) {
                n.touchGroup.isResolved = false;
                n.touchGroup.lastJudgeResult = null;
            }
        });
        resetPlayRuntimeCursors(datas);
    }
    usedSensorsThisFrame.clear();

    if (gameBackgroundVideo && gameBackgroundVideo.readyState >= 1) {
        gameBackgroundVideo.currentTime = 0;
    }

    updateTimeControlUI(true);
    draw();
}

function updatePauseBackgroundDisplay() {
    const hideBg = settings.showBackgroundWhenPaused === false;
    const showCover = !!settings.showCoverWhenPaused;

    const hasVideo = !!(gameBackgroundVideo && gameBackgroundVideo.src && gameBackgroundVideo.readyState >= 1);
    const hasImage = !!(gameBackgroundImage && gameBackgroundImage.complete && gameBackgroundImage.naturalWidth !== 0);

    if (hideBg) {
        // [v] 暫停時隱藏背景 -> 以隱藏為優先
        gameBackgroundImage.style.display = 'none';
        gameBackgroundVideo.style.display = 'none';
    } else if (showCover) {
        // [ ] 隱藏 + [v] 顯示封面圖 -> 優先顯示封面圖
        gameBackgroundImage.style.display = hasImage ? 'block' : 'none';
        gameBackgroundVideo.style.display = 'none';
    } else {
        // [ ] 隱藏 + [ ] 顯示封面圖 -> 顯示影片，無影片直接全部隱藏
        gameBackgroundImage.style.display = 'none';
        gameBackgroundVideo.style.display = hasVideo ? 'block' : 'none';
    }
}

function pause() {
    if (!playing) return;
    playing = false;
    playStartTimestamp = null;

    pausedTime = realTime;

    if (playPauseBtn) {
        playPauseBtn.classList.remove("playing");
        if (playPauseBtn.children[0]) playPauseBtn.children[0].innerText = "play_arrow";
    }

    updatePauseBackgroundDisplay();
    gameBackgroundVideo.pause();

    audioManager.stopAllLongSounds();
    audioManager.clearSoundQueue();
    audioManager.stopBGM();

    const isSimMode = getAutoPlayMode() === 'simulate';
    if (!isSimMode && renderer) {
        renderer.clearJudgeEffects();
        renderer.clearHitEffects();
    }

    if (datas && datas.notes) {
        datas.notes.forEach(n => {
            n._riserActive = false;
            if (!isSimMode) {
                n.isHolding = false;
            }
        });
    }

    draw();
}

function togglePlay() {
    if (playing) {
        pause();
    } else {
        play();
    }
    tryUpdateBackgroundBrightness();
}

const settingsSync = createSettingsSync({
    onReceive: (incoming) => {
        if (!settings || typeof settings !== 'object') return;
        const changedKeys = applySyncedSettingsPatch(settings, incoming, {
            excludeKeys: ['simplayCheckMode', 'visualSelectedModifier'],
        });
        if (changedKeys.length === 0) return;

        let needsBrightness = false;
        let needsPauseBg = false;
        let needsCapsules = false;
        let needsAudio = false;
        let needsTheme = false;
        let needsResize = false;
        const rendererPatch = {};

        for (const key of changedKeys) {
            const val = settings[key];
            rendererPatch[key] = val;
            if (key === 'themeMode' || key === 'accentColor') needsTheme = true;
            if (key === 'globalVolume' || key === 'musicVolume' || key === 'SfxVolume' || key === 'sfxVolumes' || key === 'useRenderedSfx' || key === 'minePlayAnswer') needsAudio = true;
            if (key === 'playHoldEnd') audioManager?.invalidateRenderedSfx?.();
            if (key === 'playbackSpeed') setPlaybackSpeed(val || 1, { skipSave: true });
            if (key === 'autoPlay') {
                resetPlaySimulationState();
                updateAutoPlayUI();
                syncPlayRenderedSfx();
            }
            if (key === 'moviebrightness') needsBrightness = true;
            if (key === 'showBackgroundWhenPaused' || key === 'showCoverWhenPaused') needsPauseBg = true;
            if (key === 'showOutline') updateOutlineUI();
            if (key === 'timeDisplayCapsule' || key === 'timeDisplayCapsulePosition') needsCapsules = true;
            if (key === 'slideDebug') toggleSlideDebug(Boolean(val));
            if (key === 'adjustTiming') {
                globalTime = realTime - musicDelay - getAdjustOffsetSec();
                resetNotesForSeek(globalTime);
                syncPlayRenderedSfx();
            }
            if (key === 'lang' && val !== getLangSetting()) setLang(val);
        }

        const renderEffect = (renderer && typeof renderer.updateSettings === 'function')
            ? renderer.updateSettings(rendererPatch)
            : null;
        if (!renderEffect && renderer?.settings) {
            Object.assign(renderer.settings, rendererPatch);
        }
        if (renderEffect?.needsResize || Object.prototype.hasOwnProperty.call(rendererPatch, 'canvasAspectRatio')) {
            needsResize = true;
        }

        if (needsTheme) {
            applyThemeSettings({
                themeMode: settings.themeMode ?? DEFAULT_THEME_MODE,
                accentColor: settings.accentColor ?? DEFAULT_ACCENT_COLOR,
            });
            syncBootPrefsFromSettings(settings);
        }
        if (needsAudio) {
            applyAudioSettings(settings);
            syncPlayRenderedSfx();
        }
        if (needsBrightness) tryUpdateBackgroundBrightness();
        if (needsPauseBg && !playing) updatePauseBackgroundDisplay();
        if (needsCapsules) {
            updatePlayCapsules();
            updateTimeControlUI(true);
        }
        if (needsResize) {
            resize();
        } else {
            draw();
        }
    }
});

function persistPlaySettings() {
    appContext.settings = settings;
    const settingsStr = JSON.stringify(settings);
    idbSet('simai_settings', settingsStr).catch((error) => {
        console.error('儲存設定到 IndexedDB 失敗:', error);
    });
    try {
        localStorage.setItem('simai_settings_backup', settingsStr);
    } catch (err) {
        console.warn('寫入 Play 設定備份快取失敗:', err);
    }
    syncBootPrefsFromSettings(settings);
    settingsSync.broadcast(settings);
}

const saveSettingsDebounce = debounce(persistPlaySettings, 300);

const flushPlaySettingsSave = () => {
    if (typeof saveSettingsDebounce?.flush === 'function') {
        saveSettingsDebounce.flush();
    }
};
let _wasPlayTabHidden = false;
let _playCanvasRecoveryRafId = null;

const invalidatePlayRenderCaches = () => {
    try { clearGlobalSpriteCaches(); } catch (_) { }
    try { renderer?.invalidateCaches?.(); } catch (_) { }
};

const schedulePlayCanvasRecovery = () => {
    invalidatePlayRenderCaches();
    if (_playCanvasRecoveryRafId !== null) {
        cancelAnimationFrame(_playCanvasRecoveryRafId);
        _playCanvasRecoveryRafId = null;
    }
    _playCanvasRecoveryRafId = requestAnimationFrame(() => {
        _playCanvasRecoveryRafId = null;
        if (document.hidden) return;
        invalidatePlayRenderCaches();
        if (!playing) {
            try { updatePauseBackgroundDisplay(); } catch (_) { }
        }
        try {
            if (typeof resize === 'function') {
                resize();
            } else {
                draw();
            }
        } catch (_) { }
    });
};

window.addEventListener('beforeunload', flushPlaySettingsSave);
window.addEventListener('pagehide', flushPlaySettingsSave);
window.addEventListener('pageshow', (e) => {
    if (e.persisted || _wasPlayTabHidden) {
        _wasPlayTabHidden = false;
        schedulePlayCanvasRecovery();
    }
});
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
        _wasPlayTabHidden = true;
        flushPlaySettingsSave();
        invalidatePlayRenderCaches();
    } else if (_wasPlayTabHidden) {
        _wasPlayTabHidden = false;
        schedulePlayCanvasRecovery();
    }
});
if (canvas && typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('contextlost', (e) => {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        invalidatePlayRenderCaches();
    });
    canvas.addEventListener('contextrestored', () => {
        schedulePlayCanvasRecovery();
    });
}

function setPlaybackSpeed(speed, { skipSave = false } = {}) {
    typeof speed === 'string' && (speed = parseFloat(speed));
    speed = clamp(speed, 0.01, 4); // 限制速度在 0.01x 到 4x 之間

    settings.playbackSpeed = speed;
    const label = `${speed.toFixed(2)}x`;
    playbackSpeedInput.value = label;
    speedDisplayCapsule.textContent = label;
    speedDisplayCapsule.classList.toggle('is-modified', label !== '1.00x');

    audioManager.setPlaybackRate(speed);
    if (playing) {
        startTime = performance.now() - (realTime * 1000 / speed);
        playStartTimestamp = performance.now();
        playStartRealTime = realTime;
        audioManager.playBGM(realTime);
        syncPlayRenderedSfx({ startAtCtxTime: audioManager.haveBGM() ? (audioManager.bgmStartTime ?? null) : null });
    }
    if (gameBackgroundVideo && gameBackgroundVideo.src) {
        gameBackgroundVideo.playbackRate = speed;
    }
    if (!skipSave) {
        saveSettingsDebounce();
    }
}

// 根據目前 settings 初始化播放速度與 UI
setPlaybackSpeed(settings.playbackSpeed || 1, { skipSave: true });

const _cssroot = document.querySelector(':root');

function toggleHide() {
    if (hidden) {
        _pc.classList.remove("hide");
        hideBtn.classList.remove("hide");
        hidden = false;
        _cssroot.style.setProperty('--playControls-height', 'var(--playControls-height-max)');
        updateTimeControlUI(true);
    } else {
        setSpeedPopoverOpen(false);
        _pc.classList.add("hide");
        hideBtn.classList.add("hide");
        hidden = true;
        _cssroot.style.setProperty('--playControls-height', '0px');
    }
    resize();
}

// 綁定點擊事件
if (playPauseBtn) {
    playPauseBtn.addEventListener("click", togglePlay);
}

// --- update 邏輯 ---
function update() {
    requestAnimationFrame(update);

    const now = performance.now();

    if (playing && !timeControlSliding) {
        if (lastFrameTimestamp === null) {
            dt = 0;
        } else {
            const rawDt = (now - lastFrameTimestamp) / 1000;
            // 避免切換分頁或長時間暫停恢復時的極端間隔污染 Avg FPS 與 1% Low 統計
            dt = (rawDt > 0 && rawDt <= 0.5) ? rawDt : 0;
        }
        lastFrameTimestamp = now;
        const speed = settings.playbackSpeed || 1;
        let timeUpdatedByBgm = false;

        // 1. 優先使用音訊 AudioContext 硬體時脈同步，避免主線程計時器產生時間對不上
        if (audioManager && typeof audioManager.getBGMTime === 'function') {
            const bgmTime = audioManager.getBGMTime();
            if (bgmTime !== null && bgmTime !== undefined) {
                realTime = bgmTime;
                globalTime = realTime - musicDelay - getAdjustOffsetSec();
                timeUpdatedByBgm = true;
                playStartTimestamp = now;
                playStartRealTime = realTime;
            }
        }

        // 2. 音訊無時脈輸出時使用 Timer Fallback
        if (!timeUpdatedByBgm) {
            if (playStartTimestamp === null) {
                playStartTimestamp = now;
                playStartRealTime = realTime;
            }
            const elapsed = (now - playStartTimestamp) * 0.001;
            realTime = playStartRealTime + elapsed * speed;
            globalTime = realTime - musicDelay - getAdjustOffsetSec();
        }

        // 3. 背景 PV 影片同步（設置 0.3s 閾值避防無效流轉卡頓）
        if (gameBackgroundVideo && gameBackgroundVideo.src && gameBackgroundVideo.readyState >= 2) {
            const nowSec = now * 0.001;
            const diff = Math.abs(gameBackgroundVideo.currentTime - realTime);
            if (diff > VIDEO_SEEK_THRESHOLD && (nowSec - lastVideoSeekTime) >= VIDEO_MIN_SEEK_INTERVAL) {
                try {
                    gameBackgroundVideo.currentTime = realTime;
                    lastVideoSeekTime = nowSec;
                } catch (e) {
                    console.warn('背景影片 seek 失敗', e);
                }
            }
        }
    } else {
        dt = 0;
        lastFrameTimestamp = null;
        realTime = pausedTime;
        globalTime = realTime - musicDelay - getAdjustOffsetSec();
        playStartTimestamp = null;
    }

    if (realTime < lastObservedTime - 0.05 && getAutoPlayMode() !== 'simulate') {
        resetNotesForSeek(globalTime);
    }
    lastObservedTime = realTime;

    updateTimeControlUI();
    draw();
}

// 已統一抽出至 Scripts/engine/judgeEngine.js

// Slide 佇列共用 helper 已抽出至 Scripts/engine/judgeEngine.js

/**
 * 電腦自動播放 (Computer Autoplay)
 * 就像譜面純播放展示一樣，無論如何全部音符結算為 CRITICAL_PERFECT (All Perfect)
 */
function updateComputerPlayState({ globalTime, notes, renderer, playing, timeControlSliding, dt = 0.016 }) {
    const compSensors = new Set();
    if (!playing || timeControlSliding || !notes) return compSensors;

    const audioNow = getAudioGlobalTime(globalTime);
    const rt = datas?._playRuntime;
    if (rt && globalTime < rt.lastStateTime - 0.05) {
        rt.stateCursor = 0;
        rt.stateActiveLongs.length = 0;
        rt.stateLongSet.clear();
    }

    const handleNote = (note) => {
        if (isNoteFinishedForPlayState(note, globalTime)) return;

        const noteT = note.time - globalTime;
        const noteType = note.type;
        const isHold = (noteType === 'hold' || note.isHold || (noteType === 'touch' && ((note.holdDuration ?? 0) > 0 || note.isHold)));
        const holdDuration = note.holdDuration ?? 0;
        const slideDelay = note.slideDelay ?? 0;
        const slideDuration = note.slideDuration ?? 0;

        // 1. Tap & Star 音符 (非 Hold, 非 Slide, 非 Touch)
        if (!isHold && noteType === 'tap') {
            const tapReached = note.isMine ? (-noteT > JUDGE_WINDOWS.TAP.PERFECT_3RD) : (noteT <= 0);
            if (tapReached) {
                if (!note.triggered) {
                    note.triggered = true;
                    note.triggeredTime = note.isMine ? (note.time + JUDGE_WINDOWS.TAP.PERFECT_3RD) : note.time;
                    note.judgeResult = makeCriticalPerfectResult(note);
                    spawnJudgeEffect(note, note.judgeResult);
                    if (!note.isMine) {
                        audioManager.queueHitSound(note, audioNow, 'CRITICAL_PERFECT');
                    }
                    note._startEffectPlayed = true;
                }
                if (!note.isMine && -noteT <= 0.06) {
                    compSensors.add(note._aSensor || (note._aSensor = 'A' + note.pos));
                }
            }
        }
        // 2. Touch 音符 (非 TouchHold)
        else if (!isHold && noteType === 'touch') {
            const touchReached = note.isMine ? (-noteT > 0) : (noteT <= 0);
            if (touchReached) {
                if (!note.triggered) {
                    note.triggered = true;
                    note.triggeredTime = note.time;
                    note.judgeResult = makeCriticalPerfectResult(note);
                    spawnJudgeEffect(note, note.judgeResult);
                    if (!note.isMine) {
                        audioManager.queueHitSound(note, audioNow, 'CRITICAL_PERFECT');
                    }
                    note._startEffectPlayed = true;

                    if (note.isHanabi && !note._hanabiSoundPlayed) {
                        note._hanabiSoundPlayed = true;
                        audioManager.queueSoundSingle('hanabi', audioNow);
                        //renderer.triggerHanabiEffect(note, globalTime);
                    }
                }
                if (!note.isMine && -noteT <= 0.06) {
                    const normSensor = note._touchSensor || (note._touchSensor = (note.touchPos === 'C') ? 'C' : (note.touchPos + note.pos));
                    compSensors.add(normSensor);
                }
            }
        }
        // 3. Hold & TouchHold 音符
        else if (isHold) {
            const rawSensor = noteType === 'touch' ? (note.touchPos + note.pos) : ('A' + note.pos);
            const sensorId = (rawSensor === 'C1' || rawSensor === 'C2') ? 'C' : rawSensor;

            if (note.isMine) {
                const headPassSec = (noteType === 'touch') ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD;
                const mineEndTiming = Math.max(note.time + holdDuration, note.time + headPassSec);
                if (!note._mineHeadPassed && -noteT > headPassSec) {
                    note._mineHeadPassed = true;
                    note.triggered = true;
                    note.triggeredTime = note.time + headPassSec;
                    note._headJudge = makeCriticalPerfectResult(note);
                }
                if (globalTime >= mineEndTiming && !note.holdFinish) {
                    note.triggered = true;
                    note._mineHeadPassed = true;
                    note.triggeredTime = mineEndTiming;
                    note.isHolding = false;
                    note.holdFinish = true;
                    note.judgeResult = makeCriticalPerfectResult(note);
                    spawnJudgeEffect(note, note.judgeResult);
                    note._startEffectPlayed = true;
                    if (note.isHanabi && !note._hanabiSoundPlayed) {
                        note._hanabiSoundPlayed = true;
                        audioManager.queueSoundSingle('hanabi', audioNow);
                    }
                }
            } else if (noteT <= 0) {
                // 起手觸發
                if (!note.triggered) {
                    note.triggered = true;
                    note.triggeredTime = note.time;
                    note.isHolding = true;
                    note._holdPressed = true;
                    note._headJudge = makeCriticalPerfectResult(note);
                    audioManager.queueHitSound(note, audioNow, 'CRITICAL_PERFECT');
                    note._startEffectPlayed = true;
                }

                // 長按期間
                if (globalTime < note.time + holdDuration) {
                    note.isHolding = true;
                    compSensors.add(sensorId);
                } else {
                    note.isHolding = false;
                    // 結束結算
                    if (!note.holdFinish) {
                        note.holdFinish = true;
                        note.judgeResult = makeCriticalPerfectResult(note);
                        spawnJudgeEffect(note, note.judgeResult);

                        if (note.isHanabi && !note._hanabiSoundPlayed) {
                            note._hanabiSoundPlayed = true;
                            audioManager.queueSoundSingle('hanabi', audioNow);
                            //renderer.triggerHanabiEffect(note, globalTime);
                        }
                    }
                    if (-noteT - holdDuration <= 0.04) {
                        compSensors.add(sensorId);
                    }
                }
            }
        }
        // 4. Slide 音符
        else if (noteType === 'slide') {
            // A. 頭部 Tap/Star 點擊
            const isHead = note.firstSlide || !note.prevSlide;
            if (!note.isMine && isHead && noteT <= 0) {
                if (!note.triggered) {
                    note.triggered = true;
                    note.headTriggered = true;
                    note.triggeredTime = note.time;
                    note._startEffectPlayed = true;
                    audioManager.queueHitSound(note, audioNow, 'CRITICAL_PERFECT');
                }
                if (-noteT <= 0.06) {
                    compSensors.add(note._aSensor || (note._aSensor = 'A' + note.pos));
                }
            }

            // B. 劃軌軌跡推進與結算
            const startTiming = note.time + slideDelay;
            const endTiming = startTiming + slideDuration;

            if (note.isMine) {
                const isGroupPartEnd = note.lastSlide || !note.nextSlide;
                ensureNoteSlideQueues(note, renderer, false);
                const tableConst = note.tableConst ?? 0.18;
                const judgeTiming = startTiming + slideDuration * (1 - tableConst);

                if (!note.slideFinish) {
                    if (isGroupPartEnd) {
                        if (!note._slideJudged && globalTime >= judgeTiming) {
                            note._slideJudged = true;
                            note._mineBarsHidden = true;
                            note._judgeSettleTime = endTiming;
                            note.judgeResult = makeCriticalPerfectResult(note);
                            if (settings.majdataMineSlide) {
                                note.slideProgress = 1;
                            }
                        } else if (settings.majdataMineSlide && globalTime > startTiming && slideDuration > 0) {
                            note.slideProgress = Math.min(1, Math.max(0, (globalTime - startTiming) / slideDuration));
                        }
                        if (globalTime >= endTiming) {
                            finishSlideNote(note);
                            if (!settings.majdataMineSlide) {
                                note.slideProgress = 0;
                            }
                            if (!note._slideJudged) {
                                note._slideJudged = true;
                                note._mineBarsHidden = true;
                                note._judgeSettleTime = endTiming;
                                note.judgeResult = makeCriticalPerfectResult(note);
                            }
                            if (!note._judgeEffectSpawned) {
                                note._judgeEffectSpawned = true;
                                spawnJudgeEffect(note, note.judgeResult);
                            }
                        }
                    } else {
                        if (globalTime >= endTiming) {
                            note._slideJudged = true;
                            note._mineBarsHidden = true;
                            note.slideFinish = true;
                            note.slideProgress = settings.majdataMineSlide ? 1 : 0;
                            if (note.nextSlide) {
                                note.nextSlide.unlocked = true;
                            }
                        } else if (settings.majdataMineSlide && globalTime > startTiming && slideDuration > 0) {
                            note.slideProgress = Math.min(1, Math.max(0, (globalTime - startTiming) / slideDuration));
                        }
                    }
                }
            } else if (globalTime >= startTiming) {
                note.slideStart = true;
                const p = slideDuration > 0 ? Math.min(1, Math.max(0, (globalTime - startTiming) / slideDuration)) : 1;
                note.slideProgress = p;

                // Slide 啟動音效：第一個步驟剛完成時播放
                const leader = note.chainLeader || note;
                const firstStepRatio = 1 / Math.max(2, (note._totalAreasCount || 4));
                if (!leader._slideStartPlayed && !leader.isMine && (p >= firstStepRatio || slideDuration === 0)) {
                    leader._slideStartPlayed = true;
                    audioManager.queueSound(leader, audioNow, { includeAnswer: false });
                    const chainList = leader.chainList || [leader];
                    for (let k = 0; k < chainList.length; k++) {
                        chainList[k]._slideStartPlayed = true;
                        chainList[k]._startEffectPlayed = true;
                    }
                }

                // 滑動過程中的感應區反饋：僅在劃軌期間以及到達終點後的短暫停留窗口內高亮，逾期徹底放手不殘留
                const touchHoldEnd = (note.lastSlide || !note.nextSlide) ? 0.08 : 0.02;
                if (globalTime <= endTiming + touchHoldEnd) {
                    ensureNoteSlideQueues(note, renderer, true);
                    const fullQueues = note._fullJudgeQueues && note._fullJudgeQueues.length > 0
                        ? note._fullJudgeQueues
                        : (note._fullJudgeQueue ? [note._fullJudgeQueue] : []);
                    if (fullQueues.length > 0) {
                        const branchCount = fullQueues.length;
                        for (let b = 0; b < branchCount; b++) {
                            const fullQ = fullQueues[b];
                            if (!fullQ || fullQ.length === 0) continue;
                            const bPath = getSlideBranchPath(note, b, branchCount);
                            const { curIdx } = getSlideStepState(fullQ, bPath, p);
                            const curArea = fullQ[curIdx];
                            if (curArea && curArea.areas) {
                                for (let s = 0; s < curArea.areas.length; s++) {
                                    compSensors.add(curArea.areas[s]);
                                }
                            }
                        }
                    } else {
                        const currentPos = (p >= 1) ? (note.slideEnd || note.pos) : note.pos;
                        compSensors.add('A' + currentPos);
                    }
                }

                // 到達結尾時刻，結算劃軌
                if (globalTime >= endTiming) {
                    note.slideProgress = 1.0;
                    if (!note.slideFinish) {
                        finishSlideNote(note);
                        note._slideJudged = true;
                        note._judgeSettleTime = endTiming;
                        note.judgeResult = makeCriticalPerfectResult(note);
                        const isGroupPartEnd = note.lastSlide || !note.nextSlide;
                        if (isGroupPartEnd) {
                            spawnJudgeEffect(note, note.judgeResult);
                            if (note.isBreak && !note._endEffectPlayed) {
                                note._startEffectPlayed = true;
                                audioManager.queueSound(note, audioNow, { includeAnswer: false, grade: 'CRITICAL_PERFECT' });
                                note._endEffectPlayed = true;
                            }
                        }
                    }
                }
            }
        }
    };

    if (rt && datas?._isSorted !== false) {
        for (let idx = rt.stateActiveLongs.length - 1; idx >= 0; idx--) {
            const ln = rt.stateActiveLongs[idx];
            if (isNoteFinishedForPlayState(ln, globalTime)) {
                rt.stateLongSet.delete(ln);
                rt.stateActiveLongs.splice(idx, 1);
            } else {
                handleNote(ln);
            }
        }

        let canAdvance = true;
        const notesLength = notes.length;
        for (let i = rt.stateCursor; i < notesLength; i++) {
            const note = notes[i];
            const noteT = note.time - globalTime;
            if (noteT > 0.5) break;

            handleNote(note);

            if (canAdvance) {
                if (isNoteFinishedForPlayState(note, globalTime)) {
                    rt.stateCursor = i + 1;
                } else if (noteT < -0.65) {
                    if (!rt.stateLongSet.has(note)) {
                        rt.stateLongSet.add(note);
                        rt.stateActiveLongs.push(note);
                    }
                    rt.stateCursor = i + 1;
                } else {
                    canAdvance = false;
                }
            }
        }
        rt.lastStateTime = globalTime;
    } else {
        for (let i = 0; i < notes.length; i++) {
            if (notes[i].time - globalTime > 0.5) break;
            handleNote(notes[i]);
        }
    }

    return compSensors;
}

function updateManualPlayState({ globalTime: judgeTime, notes, renderer, playing, timeControlSliding, dt = 0.016, sensors = null, audioTime = null }) {
    engineUpdateManualPlayState({
        globalTime: judgeTime,
        visualGlobalTime: globalTime,
        audioTime: (audioTime !== null && audioTime !== undefined) ? audioTime : getAudioGlobalTime(globalTime),
        datas,
        notes,
        renderer,
        playing,
        timeControlSliding,
        dt,
        sensors: sensors || manualInputSensors,
        audioManager,
        settings,
        isAuto: getAutoPlayMode() !== 'off',
        // 保持 Slide 以真實完成時機判定，避免撞尾提前觸發仍被強制洗為 CRITICAL_PERFECT，與拖動模擬及主編輯器一致
        simplayPerfect: false,
        spawnJudgeEffect,
    });
}

function draw() {
    if (!datas || !datas.notes) return;
    const notes = datas.notes;

    const maxSlideCount = settings.maxSlideCount;
    const notesLength = notes.length;

    let activeSensors = null;

    const autoMode = getAutoPlayMode();
    const isSimMode = (autoMode === 'simulate');
    const isLivePlayback = Boolean(playing && !timeControlSliding);
    const audioNow = getAudioGlobalTime(globalTime);
    const judgeNow = getJudgeGlobalTime(globalTime);

    if (renderer) {
        renderer.preserveJudgeEffectsWhenPaused = isSimMode;
    }

    if (autoMode === 'computer') {
        // 電腦模式：就像譜面播放展示一樣，無論如何 All Perfect
        resetPlaySimulationState();
        const compSensors = updateComputerPlayState({ globalTime, notes, renderer, playing, timeControlSliding, dt });
        activeSensors = new Set(compSensors);
        for (const s of manualInputSensors) {
            activeSensors.add(s);
        }
    } else if (isSimMode) {
        // 模擬模式：即時播放與拖動／暫停一律共用 60Hz 絕對格線模擬，確保跨幀率／跨倍速穩定復現相同結果
        const unlockHoldLock = isHoldLockUnlocked('simulate');

        if (isLivePlayback) {
            stepSimplayLiveGrid({
                datas,
                simplayController: simulatedPlayController,
                scrubState: simplayScrubState,
                targetJudgeTime: judgeNow,
                targetVisualTime: globalTime,
                targetAudioTime: audioNow,
                renderer,
                settings,
                audioManager,
                usedSensorsThisFrame,
                unlockHoldLock,
                spawnJudgeEffect,
                extraSensors: manualInputSensors,
            });
        } else {
            syncSimplayScrubState({
                datas,
                simplayController: simulatedPlayController,
                scrubState: simplayScrubState,
                targetJudgeTime: judgeNow,
                targetVisualTime: globalTime,
                renderer,
                settings,
                usedSensorsThisFrame,
                unlockHoldLock,
            });
        }

        activeSensors = new Set(simulatedPlayController.activeSensors);
        for (const s of manualInputSensors) {
            activeSensors.add(s);
        }
    } else {
        // 手動模式：使用玩家鍵盤/觸控實時按壓 Sensor
        resetPlaySimulationState();
        activeSensors = manualInputSensors;
        updateManualPlayState({ globalTime: judgeNow, audioTime: audioNow, notes, renderer, playing, timeControlSliding, dt, sensors: activeSensors });
    }

    // 初始化 nowIndex (使用預編譯 _nonSlideTimes 進行 O(log N) 二分搜尋)
    if (notesLength > 0 && notes[0] && realTime < notes[0].time) {
        nowIndex = 0;
    } else if (datas._nonSlideTimes && datas._nonSlideTimes.length > 0) {
        const nsIdx = upperBound(datas._nonSlideTimes, realTime - musicDelay) - 1;
        nowIndex = (nsIdx >= 0) ? datas._nonSlideIndexes[nsIdx] : 0;
    }

    const scoreNow = (isSimMode && simplayScrubState.hasSimulated)
        ? simplayScrubState.lastSimTime
        : ((autoMode === 'computer') ? globalTime : judgeNow);
    const skipAnswerAudio = isSimMode && Boolean(audioManager?.useRenderedSfx && audioManager.isRenderedSfxReady?.('answerOnly'));

    const frameStats = evaluatePlayFrameScoreAndBuckets({
        datas,
        globalTime,
        scoreNow,
        audioNow,
        getAudioGlobalTime,
        playing: isLivePlayback,
        timeControlSliding: !isLivePlayback,
        renderer,
        audioManager: isLivePlayback ? audioManager : null,
        settings,
        playScoreRes,
        buckets,
        maxSlideCount,
        spawnJudgeEffect,
        skipAnswerAudio,
    });
    playCombo = frameStats.playCombo;
    playScore = frameStats.playScore;
    const playScoreMinus = frameStats.playScoreMinus;
    noteQuantity = frameStats.noteQuantity;

    renderer.drawFrame({
        globalTime,
        buckets,
        dt,
        showSensor: settings.showSensor,
        showSensorText: (settings.showSensorTextWhenPaused && !playing),
        activeSensors,
        virtualFingers: isSimMode ? simulatedPlayController.virtualFingers : null,
        playCombo,
        playScore,
        playScoreMinus,
        noteQuantity,
        playScoreRes,
        judgeGradeQuantity: frameStats.gradeQuantity,
        judgeOffsetStats: frameStats.offsetStats,
        nowIndex,
        isPlaying: playing,
        preserveJudgeEffectsWhenPaused: isSimMode,
    });

    if (isSlideDebugEnabled()) {
        renderSlideDebugOverlay(ctx, {
            globalTime,
            notes,
            renderer,
            activeSensors
        });
        updateSlideDebugPanel({
            globalTime,
            notes,
            renderer,
            activeSensors,
            playing
        });
    }

    audioManager.update(audioNow);
    usedSensorsThisFrame.clear();
}

// ============================================================
// 專案管理與專案載入 (Project Manager & Load Project)
// ============================================================

let currentProjectId = null;

const difficultyNames = ['EASY', 'BASIC', 'ADVANCED', 'EXPERT', 'MASTER', 'Re:MASTER', '宴'];

function updateDifficultyOptions() {
    difficultySelect.replaceChildren();
    for (let difficulty = difficultyNames.length; difficulty > 0; difficulty--) {
        if (!rawdata?.[`inote_${difficulty}`]?.trim()) continue;
        const name = difficultyNames[difficulty - 1];
        const level = rawdata[`lv_${difficulty}`];
        difficultySelect.add(new Option(level ? `${name} · ${level}` : name, String(difficulty)));
    }
    difficultySelect.disabled = difficultySelect.options.length === 0;
    if (difficultySelect.disabled) return;
    difficultySelect.value = String(selectedDifficulty);
    if (difficultySelect.selectedIndex < 0) difficultySelect.selectedIndex = 0;
    selectedDifficulty = Number(difficultySelect.value);
}

async function loadProject(projectId) {
    if (!projectId) return null;

    setDataEmpty();

    currentProjectId = projectId;
    localStorage.setItem('simai_lastProjectId', projectId);

    try {
        const [
            savedBgm,
            savedMaiData,
            savedDifficulty,
            bg,
            bgVideo
        ] = await Promise.all([
            idbGetProject(projectId, 'resource_bgm'),
            idbGetProject(projectId, 'maidata'),
            idbGetProject(projectId, 'now_difficulty'),
            idbGetProject(projectId, 'background_image'),
            idbGetProject(projectId, 'background_video')
        ]);

        if (currentProjectId !== projectId) return null;
        selectedDifficulty = Number(savedDifficulty) || 5;
        if (savedMaiData) {
            maidataProcess(savedMaiData);
        }

        if (bgVideo) {
            backgroundVideo = bgVideo;
            gameBackgroundVideo.src = URL.createObjectURL(bgVideo);
            gameBackgroundVideo.style.display = 'none';
        }

        if (bg) {
            backgroundImage = bg;
            gameBackgroundImage.src = URL.createObjectURL(bg);
            gameBackgroundImage.style.display = settings.showBackgroundWhenPaused === false ? 'none' : 'block';
        }

        tryUpdateBackgroundBrightness();

        if (savedBgm) {
            const url = URL.createObjectURL(savedBgm);
            await audioManager.setBackgroundMusic(url, savedBgm);
            audioManager.setPlaybackRate(settings.playbackSpeed || 1);
        }

        resize();
        draw();
        updateTimeControlUI(true);

        const list = await projectList();
        const proj = list.find(p => p.id === projectId);
        return proj;
    } catch (err) {
        console.error('載入專案失敗:', err);
        simpleToast({ content: '載入專案失敗：' + (err.message || err), type: 'error' });
        return null;
    }
}

function getFileHandlerCtx() {
    return {
        audioManager,
        getMaidata: () => rawdata,
        getBackgroundImage: () => backgroundImage,
        getBackgroundVideo: () => backgroundVideo,
        getCurrentProjectId: () => currentProjectId,
        importProjectFiles: async (files, name, targetId) => {
            const previousId = currentProjectId;
            const { projectId } = await saveProjectFilesToIDB(files, name, targetId, { replaceMissing: true });
            if (currentProjectId === previousId) await loadProject(projectId);
        },
    };
}

// ============================================================
// 設定面板 (Settings Popup)
// ============================================================

function openSettings(initialTab = 0) {
    appContext.settings = settings;
    const playSettingsConfig = createPlaySettingsConfig({
        settings,
        getRenderer: () => renderer,
        audioManager,
        draw,
        resize,
        setPlaybackSpeed,
        getAutoPlayMode,
        resetPlaySimulation: () => {
            resetPlaySimulationState();
            syncPlayRenderedSfx();
        },
        syncPlayRenderedSfx,
        updateAutoPlayUI,
        updateOutlineUI,
        applyThemeSettings,
        tryUpdateBackgroundBrightness,
        updatePauseBackgroundDisplay,
        getIsPlaying: () => playing,
        resetNotesForAdjustTiming: () => {
            globalTime = realTime - musicDelay - getAdjustOffsetSec();
            resetNotesForSeek(globalTime);
            syncPlayRenderedSfx();
            draw();
        },
        updatePlayCapsules,
        updateTimeControlUI,
        toggleSlideDebug,
    });

    openSettingsModal({
        settings,
        audioManager,
        saveSettingsDebounce,
        draw,
        initialTab,
        config: playSettingsConfig,
        resetButtonText: t('popup.restorePlayDefaults'),
        onReset: ({ reopenModal }) => {
            if (!confirm(t('popup.confirmRestorePlayDefaults'))) return;
            const playDefaults = getPlayDefaultSettings();
            for (const key of PLAY_SETTING_KEYS) {
                if (key === 'sfxVolumes') {
                    settings.sfxVolumes = { ...playDefaults.sfxVolumes };
                } else {
                    settings[key] = playDefaults[key];
                }
            }
            appContext.settings = settings;
            applyThemeSettings({
                themeMode: settings.themeMode ?? DEFAULT_THEME_MODE,
                accentColor: settings.accentColor ?? DEFAULT_ACCENT_COLOR,
            });
            applyAudioSettings(settings);
            syncPlayRenderedSfx();
            setPlaybackSpeed(settings.playbackSpeed || 1, { skipSave: true });
            toggleSlideDebug(false);
            if (renderer) renderer.settings = settings;
            updateOutlineUI();
            updatePlayCapsules();
            updateTimeControlUI(true);
            updateAutoPlayUI();
            tryUpdateBackgroundBrightness();
            resize();
            persistPlaySettings();
            simpleToast({ content: t('toast.playDefaultsRestored'), type: 'info', timeout: 1500 });
            reopenModal();
        },
    });
}

let lastPlayQuotaToastAt = 0;
window.addEventListener('wmc:storage-quota-exceeded', () => {
    const now = Date.now();
    if (now - lastPlayQuotaToastAt < 10000) return;
    lastPlayQuotaToastAt = now;
    simpleToast({
        content: t('toast.storageQuotaExceeded'),
        type: 'warning',
        timeout: 4500,
    });
});

// ============================================================
// 初始自動載入最後使用的專案
// ============================================================
(async () => {
    try {
        let lastId = localStorage.getItem('simai_lastProjectId');
        const list = await projectList();
        if (lastId && list.some(p => p.id === lastId)) {
            await loadProject(lastId);
        } else if (list.length > 0) {
            await loadProject(list[0].id);
        } else {
            const migratedId = await migrateFromLegacy();
            if (migratedId) {
                await loadProject(migratedId);
            }
        }
    } catch (e) {
        console.warn('初始化載入專案失敗:', e);
    }
})();

