import { createVisualNoteCallbacks, initVisualScroller, openDivisionInputModal } from './features/visualEditor.js';
import { EditorHighlightOverlay } from './features/editorHighlightOverlay.js';
import { VirtualHighlightLayer } from './features/virtualHighlightLayer.js';
import { showFloatingMenu, hideFloatingMenu, showBoxFloatingMenu, hideBoxFloatingMenu, showTagFloatingMenu, showPasteFloatingMenu } from './features/visualFloatingMenu.js';
import { openNoteDurationModal } from './modals/noteDurationModal.js';
import { openSlideEditorModal } from './modals/slideEditorModal.js';
import { openTouchGroupModal } from './modals/touchGroupModal.js';
import { VisualSubMenu } from './features/visualSubMenu.js';
import {
    defaultSettings,
    normalizeTimeDisplayCapsuleMode,
    normalizeRenderResolution,
    resolveRenderDPR,
} from './core/settingsConfig.js';
import { createSettingsSync, applySyncedSettingsPatch } from './core/settingsSync.js';
import { applyThemeSettings, applyThemeFromBackup, onThemeChange, DEFAULT_THEME_MODE, DEFAULT_ACCENT_COLOR } from './core/themeManager.js';
import { readBootPrefs, writeBootPrefs, syncBootPrefsFromSettings } from './core/bootCache.js';
import { resolveKeybindingMatch, KEYBINDING_DEF_MAP } from './core/keybindings.js';
import { QUICK_PANEL_EXT_PREFIX } from './core/quickPanelConfig.js';
export { defaultSettings };
import {
    LAYOUT_DIRECTIONS,
    normalizeLayoutDirection,
    getSplitterPositionRatio,
    computeDraggedSplitRatio,
    computeEditorSlideAnimation,
    computeFloatingToolbarDock,
    computeCanvasAnimationRect,
    parseCanvasAspectRatio,
} from './core/panelLayout.js';
import { buildBpmTimeline, quantizeTimeToGrid } from './core/chartGeometry.js';
import { scanTopLevelCommas, findCommaCharIndex } from './core/simaiTextScan.js';
import { eventBus, EVENTS } from './core/eventBus.js';
import { appContext } from './core/appContext.js';
import { commandRegistry } from './core/commandRegistry.js';
import { extensionManager } from './core/extensionManager.js';
import { extensionOverrideRegistry } from './core/extensionOverrideRegistry.js';
import { loadStoredExtensions } from './core/extensionLoader.js';
import { initExtensionMenu } from './features/extensionMenu.js';
import { PlaybackEngine } from './core/playbackEngine.js';
import { serializeMaidata } from './core/wmcxExtract.js';
import { SyncManager } from './sync/syncManager.js';
import { applyFeatureVisibility, isFeatureEnabled } from './core/featureFlags.js';
import { initServiceWorker, checkForAppUpdate } from './core/swManager.js';
import { runInitModal } from './core/init.js';
import { SecondaryWindowManager } from './features/secondaryWindow.js';
import { PlaybackController } from './features/playbackController.js';
import { frameProfiler } from './core/frameProfiler.js';
import { initFileHandlers, saveProjectFilesToIDB, decideImportTarget } from './features/fileHandler.js';
import {
    DIRECT_EDIT_KEYS,
    isDirectEditSupported,
    syncDirectEditKey,
    clearDirectEditMeta,
    triggerOpenDirectFolder,
} from './services/directEdit.js';
import { initQuickPanel } from './features/quickPanel.js';
import { openHelpModal } from './modals/helpModal.js';
import { openAboutModal } from './modals/aboutModal.js';
import { openChangelogModal } from './modals/changelogModal.js';
import { openChartInfoModal } from './modals/chartInfoModal.js';
import { openResourceManager } from './modals/resourceManagerModal.js';
import { openSettingsModal } from './modals/settingsModal.js';
import { idbGet, idbSet, idbSetProject, idbGetProject, projectList, projectCreate, projectTouch, projectUpdateName, storeImportedProject, migrateFromLegacy } from './indexDB.js';
import {
    getButton, disableNavigationGestures, debounce, throttle,
    parseMaidata, popupWindow, loadAllImages,
    simpleToast,
    formatCapsuleTime,
    clamp,
    defaultSyntaxColors,
    applySyntaxColors,
    syncDifficultySelectIndicators
} from './helper.js';
import { SimaiLogicControler } from './core/simaiLogicControler.js';
import { SimPlayCheckController } from './core/simplayCheckController.js';
import { ImpossibleCheckController } from './core/impossibleCheckController.js';
import { buildPlayScoreRes } from './core/noteScore.js';
import { SimaiRenderer, SimaiVisualEditor, SimaiPreviewRenderer } from './renderer.js';
import { clearGlobalSpriteCaches } from './render/simaiRenderer.js';
import { clearSpectrogramCanvasCache } from './core/audioSpectrogram.js';
import './decode.js';
import { decodeWorkerManager } from './core/decodeWorkerManager.js';
import { t, setLang, getCurrentLang, getLangSetting, i18nReady, onLanguageChange } from './i18n.js';
import { audioManager } from './audioManager.js';
import { majdataWs } from './majdataWs.js';
import { openTapBpm } from './modals/bgmEditor.js';
import { openMainoteFetcher } from './modals/mainoteFetcher.js';
import { openProjectManager } from './modals/projectManager.js';
import { checkAndHandleDriveOpenWith } from './services/driveOpenWith.js';
import { openRecordVideoModal } from './modals/recordVideoModal.js';
import { initFindReplace, openFindBar, clampFindBarPosition } from './features/findReplace.js';
import { initEditorAutocomplete } from './features/editorAutocomplete.js';
import { toggleNoteFlag, handleToggleBkEx, applySelectedRotation, applyVerticalFlip, applyHorizontalFlip } from './features/noteModifier.js';
import { showWelcomeModal } from './modals/welcomeModal.js';
import { showLegalUpdateModal } from './modals/legalUpdateModal.js';
import { openSubdivisionModal, applyQuickSubdivisionPreset } from './modals/subdivisionModal.js';
import { handleFormatDocument, formatDocument } from './features/formatter.js';
import { configureInlineVideo } from './core/dom.js';
export { toggleNoteFlag };

majdataWs.setToastHandler(simpleToast);

initServiceWorker();
disableNavigationGestures();

let
    isInitComplete = false,
    isImagesLoaded = false,
    isDatabaseEmpty = false,
    images = {},
    maidata = {},
    nowDifficulty = 5,
    backgroundImage,
    backgroundVideo,
    currentBgBlobUrl = null,
    currentBgVideoBlobUrl = null,
    loadGeneration = 0,
    renderer,
    visualEditorRenderer,
    previewRender,
    settings = {},
    isContextEdited = false,
    isVerticalMode = (document.documentElement.clientWidth / document.documentElement.clientHeight) <= 0.587,
    currentProjectId = null,
    lastEditorValue = '',
    globalTime = 0,
    realTime = 0,
    lastStartTime = 0;

function revokeBlobUrls() {
    if (currentBgBlobUrl) {
        try { URL.revokeObjectURL(currentBgBlobUrl); } catch (_) { }
        currentBgBlobUrl = null;
    }
    if (currentBgVideoBlobUrl) {
        try { URL.revokeObjectURL(currentBgVideoBlobUrl); } catch (_) { }
        currentBgVideoBlobUrl = null;
    }
}

// 正由匯入流程整批覆寫的專案。期間暫停該專案的自動儲存，避免舊內容蓋回剛匯入的資料
let replacingProjectId = null;
const isCurrentProjectReplacing = () => replacingProjectId !== null && replacingProjectId === currentProjectId;

// 專案命名空間化的讀寫包裝（啟用直接編輯模式時，同步將譜面與素材寫回已連結的本機資料夾）
const projSet = (key, value) => {
    if (isCurrentProjectReplacing()) return Promise.resolve(false);
    const projectId = currentProjectId;
    const idbPromise = idbSetProject(projectId, key, value);
    if (isFeatureEnabled('directEdit') && isDirectEditSupported() && DIRECT_EDIT_KEYS.includes(key)) {
        syncDirectEditKey(projectId, key, value).catch(() => { });
    }
    return idbPromise;
};
const projGet = (key) => idbGetProject(currentProjectId, key);

window.popupWindow = popupWindow;
window.simpleToast = simpleToast;

try { applyThemeFromBackup(); } catch (_) { }
try { applySyntaxColors(readBootPrefs().syntaxColors || defaultSyntaxColors); } catch (_) { }

const simaiLogicControler = new SimaiLogicControler(audioManager);
audioManager.onSoundLoaded = (key, audioBuffer) => {
    extensionOverrideRegistry.applyDefaultSoundBuffer(key, audioBuffer);
};
audioManager.onSfxBuffersReady = () => {
    const pe = appContext.playbackEngine;
    if (pe?.isPlaying && !simPlayCheckController.enabled) {
        pe.syncRenderedSfx();
    }
};

const isVisualMode = () => settings.displayMode === 'visual';

const BACKUP_SETTINGS_KEY = 'simai_settings_backup';

const settingsSync = createSettingsSync({
    onReceive: (incoming) => {
        if (!isInitComplete || !settings || typeof settings !== 'object') return;
        const changedKeys = applySyncedSettingsPatch(settings, incoming, {
            excludeKeys: ['visualSelectedModifier', 'simplayCheckMode'],
        });
        if (changedKeys.length === 0) return;

        for (const key of changedKeys) {
            const val = settings[key];
            appContext.setSetting(key, val, true);
            if (key === 'playbackSpeed') {
                setPlaybackSpeed(val, { skipSave: true });
            } else if (key === 'lang' && typeof getLangSetting === 'function' && val !== getLangSetting()) {
                setLang(val);
            } else if (key === 'displayMode') {
                setDisplayModeUI(val);
                setEditorCss(editorContainer.dataset.hidden !== 'true');
                writeBootPrefs({ displayMode: val });
            }
            eventBus.emit(EVENTS.SETTINGS_CHANGED, { key, value: val, source: 'externalSync' });
        }
        draw();
    }
});

const saveSettingsDebounce = debounce(() => {
    if (appContext.state.isClearingAllData) return;
    // 效能與防覆寫保護：在初始化完成且設定已完整載入前，嚴禁回寫 IndexedDB，避免以空物件覆寫既有設定
    if (!isInitComplete || !settings || Object.keys(settings).length < 5) {
        return;
    }
    const cleanSettings = extensionOverrideRegistry.getCleanSettings(settings);
    if (majdataWs.isConnected()) {
        majdataWs.sendSetting(cleanSettings);
    }
    const settingsStr = JSON.stringify(cleanSettings);
    idbSet('simai_settings', settingsStr).catch((error) => {
        console.error('儲存設定到 IndexedDB 失敗:', error);
    });
    try {
        localStorage.setItem(BACKUP_SETTINGS_KEY, settingsStr);
    } catch (_) { }
    syncBootPrefsFromSettings(cleanSettings, { lang: cleanSettings.lang || getLangSetting() });
    settingsSync.broadcast(cleanSettings);
}, 300);



if (typeof document !== 'undefined' && document.fonts) {
    Promise.all([
        document.fonts.load('10px combo'),
        document.fonts.load('10px mono'),
        document.fonts.load('10px title'),
        document.fonts.load('10px ending'),
    ]).then(() => {
        simPlayCheckController.invalidateCaches();
        renderer?.onFontsLoaded();
        if (typeof draw === 'function') {
            draw();
        }
    });
}

const canvas = document.getElementById('main');
const canvasContainer = document.getElementById('canvasContainer');
const timeline = document.getElementById('timeControl');
const playCapsulesContainer = document.getElementById('playCapsulesContainer');
const timeDisplayCapsule = document.getElementById('timeDisplayCapsule');
const speedDisplayCapsule = document.getElementById('speedDisplayCapsule');
const speedControlButton = getButton("speed", "control");
const speedPopover = document.getElementById('speedPopover');
const speedPopoverMinus = document.getElementById('speedPopoverMinus');
const speedPopoverAdd = document.getElementById('speedPopoverAdd');
const speedPopoverReset = document.getElementById('speedPopoverReset');
const speedPopoverInput = document.getElementById('speedPopoverInput');
const playButton = getButton("play/pause", "control");
const hideButton = getButton("hide", "control");
const stopButton = getButton("stop", "control");
const resetButton = getButton("reset", "control");
const hideEditorButton = getButton("hideEditor", "utility");
const hideUtilityButton = getButton("hideUtility", "utility");
const showUtilityButton = document.getElementById("showUtilityBtn");
const offsetInput = getButton("offset", "utility").children[0];
const changeDifficulty = getButton("changeDifficulty", "utility").children[0];
const addMusicButton = getButton("addMusic", "utility");
const addVideoButton = getButton("addVideo", "utility");
const importFromVideoButton = getButton("importFromVideo", "utility");
const readMaidataButton = getButton("readMaidata", "utility");
const chartInfoButton = getButton("chartInfo", "utility");
const settingsButton = getButton("settings", "utility");
const popup = getButton("popup", "utility");
const getNowNoteIndex = getButton("getNowNoteIndex", "utility");
const visualToolBarEl = document.getElementById('visualToolBar');
const visualToolBarScrollEl = document.getElementById('visualToolBarScroll');
const visualNotePaletteEl = document.getElementById('visualNotePalette');
const visualToolCollapseBtn = document.getElementById('visualToolCollapseBtn');
const toolPlaceLabel = document.getElementById('toolPlaceLabel');
const currentNoteIcon = document.getElementById('currentNoteIcon');
const visualToolRadios = document.querySelectorAll('input[name="visualTool"]');
const visualUndoBtn = document.getElementById('visualUndoBtn');
const visualRedoBtn = document.getElementById('visualRedoBtn');
const visualCopyBtn = document.getElementById('visualCopyBtn');
const visualPasteBtn = document.getElementById('visualPasteBtn');
const visualZoomInBtn = document.getElementById('visualZoomInBtn');
const visualZoomOutBtn = document.getElementById('visualZoomOutBtn');
const visualModifierBtn = document.getElementById('visualModifierBtn');
const visualModifierPaletteEl = document.getElementById('visualModifierPalette');
const currentModifierIcon = document.getElementById('currentModifierIcon');
const visualDivisionBtn = document.getElementById('visualDivisionBtn');
const visualDivisionPaletteEl = document.getElementById('visualDivisionPalette');
const currentDivisionText = document.getElementById('currentDivisionText');
const visualGridDivBtn = document.getElementById('visualGridDivBtn');
const visualGridDivPaletteEl = document.getElementById('visualGridDivPalette');
const currentGridDivText = document.getElementById('currentGridDivText');
const currentNoteIconContainer = document.getElementById('currentNoteIconContainer');
const visualLayerBtn = document.getElementById('visualLayerBtn');
const visualLayerPaletteEl = document.getElementById('visualLayerPalette');
const visualLayerCurrentIcon = document.getElementById('visualLayerCurrentIcon');
const visualTouchGroupBtn = document.getElementById('visualTouchGroupBtn');
const visualTouchGroupPaletteEl = document.getElementById('visualTouchGroupPalette');
const currentTouchGroupText = document.getElementById('currentTouchGroupText');
let visualClipboard = null;

const setVisualToolUI = (mode) => {
    hideFloatingMenu();
    const radioVal = (mode === 'edit') ? 'place' : mode;
    const radio = document.querySelector(`input[name="visualTool"][value="${radioVal}"]`);
    if (radio) radio.checked = true;
};
const displayModeBtn = document.querySelector('.utilityButton[data-buttonAction="displayMode"]');
const displayModeSelect = displayModeBtn ? displayModeBtn.querySelector('select[name="displayMode"]') : null;
const simplayCheckBtn = getButton("simplayCheck", "control");
const simPlayCheckController = new SimPlayCheckController();
const applySimplayCheckMode = (enabled) => {
    const next = Boolean(enabled);
    if (!renderer) {
        simPlayCheckController.syncButtonUI(simplayCheckBtn, next);
        return;
    }
    simPlayCheckController.setEnabled(next, {
        canvas,
        settings,
        images,
        notes,
        globalTime,
        audioManager,
        secondCtx,
        playbackEngine,
        setRenderer: (val) => { renderer = val; },
        buttonEl: simplayCheckBtn,
        resize,
    });
    if (playbackEngine?.isPlaying) {
        playbackEngine.syncRenderedSfx();
    }
    if (typeof draw === 'function') {
        draw();
    }
};
const setDisplayModeUI = (mode) => {
    if (displayModeSelect) displayModeSelect.value = mode;
    updateGridDivisionVisibility();
};
const getCursorNoteIndex = getButton("getCursorNoteIndex", "utility");
const visualEditor = document.getElementById('visualEditor');
const downloadButton = getButton("download", "utility");
const warnEl = document.querySelector("#utilityContainer .warnbtn");
const rCwiseButton = getButton("rotateClockwise", "utility");
const rCCwiseButton = getButton("rotateCounterClockwise", "utility");
const r180Button = getButton("rotate180", "utility");
const fVerticalButton = getButton("flipVertical", "utility");
const fHorizontalButton = getButton("flipHorizontal", "utility");
const subdivisionButton = getButton("subdivisionTool", "utility");
const formatDocumentButton = getButton("formatDocument", "utility");
const editorBackgroundImage = document.getElementById('backgroundImage');
const editorBackgroundVideo = document.getElementById('backgroundVideo');
configureInlineVideo(editorBackgroundVideo);
const tapBpmButton = getButton("tapBpm", "utility");
const manageResourcesButton = getButton("manageResources", "utility");
const undoButton = getButton("undo", "utility");
const redoButton = getButton("redo", "utility");
const helpBasicButton = getButton("helpBasic", "utility");
const helpWikiButton = getButton("helpWiki", "utility");
const changelogButton = getButton("changelog", "utility");
const aboutButton = getButton("about", "utility");
const checkUpdateButton = getButton("checkUpdate", "utility");
const fullscreenButton = getButton("fullscreen", "utility");
const findReplaceButton = getButton("findReplace", "utility");
const toggleBkButton = getButton("toggleBk", "utility");
const toggleExButton = getButton("toggleEx", "utility");
const connectMajdataViewButton = getButton("connectMajdataView", "utility");
const recordVideoButton = getButton("recordVideo", "utility");
const fetchFromMainoteButton = getButton("fetchFromMainote", "utility");
const miniPreviewDock = document.getElementById('miniPreviewDock');
const previewContainer = document.getElementById('miniPreviewContainer');
const previewZoomContainer = previewContainer?.querySelector('.zoomContainer') || null;
const previewHeightResizer = document.getElementById('previewHeightResizer');
const previewHeightResizerToolbar = document.getElementById('previewHeightResizerToolbar');
const previewHeightPositionBtn = document.getElementById('previewHeightPositionBtn');
const previewHeightLockBtn = document.getElementById('previewHeightLockBtn');
const previewCanvas = document.getElementById('miniPreview');
const DEFAULT_MINI_PREVIEW_HEIGHT = 60;
const MIN_MINI_PREVIEW_HEIGHT = 36;
const MAX_MINI_PREVIEW_HEIGHT = 300;
const previewZoomInButton = document.getElementById('mpzoomIn');
const previewZoomOutButton = document.getElementById('mpzoomOut');
const editorContainer = document.getElementById('editorContainer');
const panelSplitter = document.getElementById('panelSplitter');
const panelSplitterToolbar = document.getElementById('panelSplitterToolbar');
const splitterDirectionBtn = document.getElementById('splitterDirectionBtn');
const splitterDragHandle = document.getElementById('splitterDragHandle');
const splitterSwapBtn = document.getElementById('splitterSwapBtn');
const splitterLockBtn = document.getElementById('splitterLockBtn');
const editorInput = document.getElementById('editor-input');
const editorZoomStatus = document.getElementById('editor-zoom-status');
const highlightLayer = document.getElementById('highlight-layer');
const virtualHighlightLayer = new VirtualHighlightLayer(highlightLayer, editorInput);
const editorHighlightCanvas = document.getElementById('editor-highlight-canvas');
const findReplaceBar = document.getElementById('findReplaceBar');
const findInput = document.getElementById('findInput');
const replaceInput = document.getElementById('replaceInput');
const findToggleReplaceBtn = document.getElementById('findToggleReplaceBtn');
const findCaseToggleBtn = document.getElementById('findCaseToggleBtn');
const findRegexToggleBtn = document.getElementById('findRegexToggleBtn');
const findMatchCount = document.getElementById('findMatchCount');
const findPrevBtn = document.getElementById('findPrevBtn');
const findNextBtn = document.getElementById('findNextBtn');
const findCloseBtn = document.getElementById('findCloseBtn');
const replaceRow = document.getElementById('replaceRow');
const replaceOneBtn = document.getElementById('replaceOneBtn');
const replaceAllBtn = document.getElementById('replaceAllBtn');
const showPlayControlsBtn = document.getElementById('showPlayControlsBtn');
const quickPanel = document.getElementById('quick-panel');
const timebaseButton = document.querySelector('.utilityButton[data-buttonAction="timebase"]');
const canvasOutline = document.getElementById('canvasOutline');
const backgroundContainer = document.querySelector('#canvasContainer .backgroundContainer');
const visualToolModeBtn = document.querySelector('.utilityButton[data-buttonAction="visualToolMode"]');
const visualToolModeSelect = visualToolModeBtn ? visualToolModeBtn.querySelector('select[name="visualToolMode"]') : null;

let playStartTimestamp = null;
let secondCtx = null;
let externalWindow = null;
let timeControlSliding = false; // 新增滑動狀態標記
let keepRenderingWhilePause = false; // 是否在暫停時繼續渲染（保持畫面更新）
let nowIndex = 0;
let lastCursorIndex = -1;
let visualCtx = null;
let errors = [], errorPositions = [], errorItems = [];
let warnings = [], warningPositions = [], warningPositionsConst = [], warningItems = [];
let isDecodeParsing = false;
let isImpossibleParsing = false;
const impossibleCheckController = new ImpossibleCheckController((busy) => {
    isImpossibleParsing = busy;
    refreshParsingIndicator();
});
let impossibleItems = [], impossiblePositions = [];
let decodedTags = [];
let cachedChartSnapshot = null;
let playScoreRes = buildPlayScoreRes();


function getWorkspaceRect() {
    const appEl = document.getElementById('app');
    const topUtilityEl = document.getElementById('topUtilityBtns');
    const playEl = document.getElementById('playControls');
    const appRect = appEl
        ? appEl.getBoundingClientRect()
        : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

    const isExpanded = canvasContainer?.classList.contains('expanded') || panelSplitter?.classList.contains('expanded');
    let top = 0;
    if (!isExpanded) {
        const measuredUtilityH = topUtilityEl ? topUtilityEl.getBoundingClientRect().height : 0;
        if (measuredUtilityH > 0) {
            top = measuredUtilityH;
        } else {
            const cssUtilityH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--utility-height'));
            top = Number.isFinite(cssUtilityH) && cssUtilityH > 0 ? cssUtilityH : 40;
        }
    }
    const topPreviewH = (miniPreviewDock && miniPreviewDock.classList.contains('is-top') && miniPreviewDock.style.display !== 'none')
        ? miniPreviewDock.getBoundingClientRect().height
        : 0;
    top += topPreviewH;
    const isPlayHidden = hideButton?.dataset.hidden === 'true';
    const playH = isPlayHidden ? 0 : (playEl ? playEl.getBoundingClientRect().height : 150);
    const height = Math.max(1, appRect.height - top - playH);
    return {
        left: 0,
        top,
        width: Math.max(1, appRect.width),
        height,
        appLeft: appRect.left,
        appTop: appRect.top,
    };
}

function applyPanelSwapState() {
    const direction = normalizeLayoutDirection(settings.layoutDirection);
    const isVertical = direction === LAYOUT_DIRECTIONS.VERTICAL;
    const swapped = Boolean(settings.panelSwapped);

    document.body.classList.toggle('layout-vertical', isVertical);
    document.body.classList.toggle('panels-swapped', swapped);

    if (panelSplitter) {
        panelSplitter.classList.toggle('orientation-vertical', isVertical);
        panelSplitter.classList.toggle('orientation-horizontal', !isVertical);
    }
    if (splitterSwapBtn) {
        const swapIcon = splitterSwapBtn.querySelector('.splitter-swap-icon');
        if (swapIcon) {
            swapIcon.textContent = isVertical ? 'swap_vert' : 'swap_horiz';
        }
    }
    syncPanelLockUI();
}

function setToolbarButtonDisabled(btn, disabled) {
    if (!btn) return;
    const isDisabled = Boolean(disabled);
    btn.disabled = isDisabled;
    btn.setAttribute('aria-disabled', String(isDisabled));
}

function syncPanelLockUI() {
    const lockSplit = Boolean(settings?.lockSplitRatio);
    if (panelSplitter) {
        panelSplitter.classList.toggle('is-locked', lockSplit);
    }
    setToolbarButtonDisabled(splitterDirectionBtn, lockSplit);
    setToolbarButtonDisabled(splitterSwapBtn, lockSplit);
    if (splitterLockBtn) {
        splitterLockBtn.classList.toggle('is-active', lockSplit);
        splitterLockBtn.setAttribute('aria-pressed', String(lockSplit));
        const iconEl = splitterLockBtn.querySelector('.splitter-lock-icon');
        if (iconEl) {
            iconEl.textContent = lockSplit ? 'lock' : 'lock_open';
        }
    }
    const lockPreview = Boolean(settings?.lockMiniPreviewHeight);
    if (previewHeightResizer) {
        previewHeightResizer.classList.toggle('is-locked', lockPreview);
        previewHeightResizer.setAttribute('aria-disabled', String(lockPreview));
    }
    setToolbarButtonDisabled(previewHeightPositionBtn, lockPreview);
    if (previewHeightLockBtn) {
        previewHeightLockBtn.classList.toggle('is-active', lockPreview);
        previewHeightLockBtn.setAttribute('aria-pressed', String(lockPreview));
        const iconEl = previewHeightLockBtn.querySelector('.splitter-lock-icon');
        if (iconEl) {
            iconEl.textContent = lockPreview ? 'lock' : 'lock_open';
        }
    }
}

function updateSplitterToolbarDock() {
    if (!panelSplitter || !panelSplitterToolbar) return;
    const direction = normalizeLayoutDirection(settings.layoutDirection);
    const isVertical = direction === LAYOUT_DIRECTIONS.VERTICAL;
    const swapped = Boolean(settings.panelSwapped);
    const ws = getWorkspaceRect();
    const viewportSizePx = isVertical ? ws.height : ws.width;
    if (!viewportSizePx) return;

    const splitterCenterPx = canvasSnapped
        ? (swapped ? viewportSizePx - 5 : 5)
        : getSplitterPositionRatio({ splitRatio: settings.splitRatio ?? 0.5, swapped }) * viewportSizePx;

    const toolbarCrossSizePx = isVertical
        ? (panelSplitterToolbar.offsetHeight || 48)
        : (panelSplitterToolbar.offsetWidth || 48);

    const { dockedSide, offsetPx } = computeFloatingToolbarDock({
        splitterCenterPx,
        viewportSizePx,
        toolbarCrossSizePx,
        edgePadding: 0,
    });

    panelSplitter.style.setProperty('--toolbar-dock-offset', `${offsetPx}px`);
    panelSplitterToolbar.classList.toggle('docked-start', dockedSide === 'start');
    panelSplitterToolbar.classList.toggle('docked-end', dockedSide === 'end');
}

function applySnappedEditorLayout() {
    const isVertical = normalizeLayoutDirection(settings.layoutDirection) === LAYOUT_DIRECTIONS.VERTICAL;
    const swapped = Boolean(settings.panelSwapped);

    if (isVertical) {
        editorContainer.style.left = '';
        editorContainer.style.width = '';
        editorContainer.style.marginLeft = '';
        editorContainer.style.marginRight = '';
        editorContainer.style.top = 'var(--workspace-top)';
        editorContainer.style.height = 'calc(var(--workspace-height) - 10px)';
        editorContainer.style.marginTop = swapped ? '0' : '10px';
        editorContainer.style.marginBottom = swapped ? '10px' : '0';
    } else {
        editorContainer.style.top = '';
        editorContainer.style.height = '';
        editorContainer.style.marginTop = '';
        editorContainer.style.marginBottom = '';
        editorContainer.style.left = '0';
        editorContainer.style.width = 'calc(100% - 10px)';
        editorContainer.style.marginLeft = swapped ? '0' : '10px';
        editorContainer.style.marginRight = swapped ? '10px' : '0';
    }
}

function clearSnappedEditorLayout() {
    editorContainer.style.left = '';
    editorContainer.style.width = '';
    editorContainer.style.marginLeft = '';
    editorContainer.style.marginRight = '';
    editorContainer.style.top = '';
    editorContainer.style.height = '';
    editorContainer.style.marginTop = '';
    editorContainer.style.marginBottom = '';
}

function applyCanvasContainerAspectRatio() {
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
    const ws = getWorkspaceRect();
    const editorHidden = document.body.classList.contains('editor-hidden');
    const rect = computeCanvasAnimationRect({
        direction: normalizeLayoutDirection(settings.layoutDirection),
        swapped: Boolean(settings.panelSwapped),
        visible: !editorHidden,
        splitRatio: settings.splitRatio ?? 0.5,
        workspaceRect: ws,
        aspectRatio: ratioVal,
    });
    canvasContainer.classList.add('aspect-ratio-constrained');
    canvasContainer.style.left = rect.left;
    canvasContainer.style.top = rect.top;
    canvasContainer.style.width = rect.width;
    canvasContainer.style.height = rect.height;
}

function applySplitRatio(ratio) {
    applyPanelSwapState();
    document.documentElement.style.setProperty('--split-ratio', ratio);
    applyCanvasContainerAspectRatio();
    updateSplitterToolbarDock();
}

let canvasSnapped = false, noRender = false;

function snapHideCanvas() {
    canvasSnapped = true;
    noRender = true;
    canvasContainer.style.display = 'none';
    applyPanelSwapState();
    applySnappedEditorLayout();
    if (panelSplitter) {
        panelSplitter.style.display = 'block';
        panelSplitter.classList.add('snapped');
    }
    updateSplitterToolbarDock();
    resize(true);
    settings.canvasSnapped = true;
    saveSettingsDebounce();
}

function snapRestoreCanvas() {
    canvasSnapped = false;
    noRender = false;
    canvasContainer.style.display = '';
    clearSnappedEditorLayout();
    if (panelSplitter) {
        panelSplitter.classList.remove('snapped');
    }
    applySplitRatio(settings.splitRatio ?? 0.5);
    resize(true);
    settings.canvasSnapped = false;
    saveSettingsDebounce();
}

if (fullscreenButton) {
    fullscreenButton.addEventListener('click', () => {
        if (!document.fullscreenElement && !document.webkitFullscreenElement && !document.msFullscreenElement) {
            const docEl = document.documentElement;
            if (docEl.requestFullscreen) {
                docEl.requestFullscreen().catch(err => console.warn('進入全螢幕失敗:', err));
            } else if (docEl.webkitRequestFullscreen) {
                docEl.webkitRequestFullscreen();
            } else if (docEl.msRequestFullscreen) {
                docEl.msRequestFullscreen();
            }
        } else {
            if (document.exitFullscreen) {
                document.exitFullscreen().catch(err => console.warn('退出全螢幕失敗:', err));
            } else if (document.webkitExitFullscreen) {
                document.webkitExitFullscreen();
            } else if (document.msExitFullscreen) {
                document.msExitFullscreen();
            }
        }
    });

    const updateFullscreenIcon = () => {
        const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
        const iconSpan = fullscreenButton.querySelector('.material-symbols-outlined');
        if (iconSpan) {
            iconSpan.textContent = isFullscreen ? 'fullscreen_exit' : 'fullscreen';
        }
        const i18nKey = isFullscreen ? 'menu.exitFullscreen' : 'menu.fullscreen';
        const labelText = t(i18nKey);
        fullscreenButton.setAttribute('data-i18n-title', i18nKey);
        fullscreenButton.setAttribute('data-i18n-aria-label', i18nKey);
        fullscreenButton.title = labelText;
        fullscreenButton.setAttribute('aria-label', labelText);
        emitViewModeChanged();
    };

    document.addEventListener('fullscreenchange', updateFullscreenIcon);
    document.addEventListener('webkitfullscreenchange', updateFullscreenIcon);
    document.addEventListener('msfullscreenchange', updateFullscreenIcon);
}

// ==========================================
// 1. 切換 Break (bk) 與 EX (ex) 音符旗標
// ==========================================
if (toggleBkButton) {
    toggleBkButton.addEventListener('click', () => handleToggleBkEx('bk', { editorInput }));
}
if (toggleExButton) {
    toggleExButton.addEventListener('click', () => handleToggleBkEx('ex', { editorInput }));
}

// ==========================================
// 2. 尋找與取代 (Find & Replace)
// ==========================================
initFindReplace({
    findReplaceBar,
    findInput,
    replaceInput,
    findToggleReplaceBtn,
    findCaseToggleBtn,
    findRegexToggleBtn,
    findMatchCount,
    findPrevBtn,
    findNextBtn,
    findCloseBtn,
    replaceRow,
    replaceOneBtn,
    replaceAllBtn,
    findReplaceButton,
    editorInput,
    editorContainer,
    boundsContainer: document.getElementById('app'),
    topToolbar: document.getElementById('utilityContainer'),
    topPreviewBar: miniPreviewDock,
    bottomToolbar: document.getElementById('playControls'),
    scrollToRange: (start, end, { focus = false } = {}) => {
        if (!editorInput) return;
        if (focus) {
            editorInput.focus({ preventScroll: true });
        }
        editorInput.setSelectionRange(start, end);

        const viewH = editorInput.clientHeight;
        if (viewH > 0) {
            const text = editorInput.value;
            let noteTop = null;
            let rects = editorHighlightOverlay.measureContentRects(start, Math.max(start + 1, end), 2, false);
            if ((!rects || rects.length === 0) && text.length > 0) {
                const anchor = Math.min(Math.max(0, start), Math.max(0, text.length - 1));
                rects = editorHighlightOverlay.measureContentRects(anchor, anchor + 1, 2, false);
            }
            if (rects && rects.length > 0) {
                noteTop = rects[0].y;
            } else {
                const style = getComputedStyle(editorInput);
                const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.4) || 20;
                const lineIdx = text.slice(0, start).split('\n').length - 1;
                noteTop = lineIdx * lineHeight;
            }
            const maxScroll = Math.max(0, editorInput.scrollHeight - viewH);
            const targetTop = Math.max(0, Math.min(maxScroll, noteTop - viewH * 0.35));
            cancelEditorAutoScroll();
            editorInput.scrollTop = targetTop;
            syncHighlightLayerScroll();
        }
        updateUnfocusedSelectionHighlight(true);
    },
    onHighlightSync: () => {
        updateUnfocusedSelectionHighlight(true);
        syncHighlightLayerScroll();
    },
});

let lastValidFloatingToolbarButtonDown = null;
function bindFloatingToolbarButton(btn, containerEl, toolbarEl, onAction) {
    if (!btn || !containerEl || !toolbarEl) return;
    btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (btn.disabled) {
            lastValidFloatingToolbarButtonDown = null;
            return;
        }
        const cs = window.getComputedStyle(toolbarEl);
        if (cs.pointerEvents === 'none') {
            lastValidFloatingToolbarButtonDown = null;
            return;
        }
        const opacity = parseFloat(cs.opacity);
        // 非滑鼠指標（觸控 / 觸控筆）必須先顯式開啟 toolbar-active 且按鈕已顯現，避免同一次點擊剛喚出工具列就誤觸按鈕
        const ready = (e.pointerType && e.pointerType !== 'mouse')
            ? (containerEl.classList.contains('toolbar-active') && Number.isFinite(opacity) && opacity >= 0.5)
            : (!Number.isFinite(opacity) || opacity > 0.01);
        lastValidFloatingToolbarButtonDown = ready ? btn : null;
    });
    btn.addEventListener('pointercancel', () => {
        if (lastValidFloatingToolbarButtonDown === btn) lastValidFloatingToolbarButtonDown = null;
    });
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isKeyboardActivate = (e.detail === 0);
        const isValid = isKeyboardActivate || (lastValidFloatingToolbarButtonDown === btn);
        lastValidFloatingToolbarButtonDown = null;
        if (!isValid || btn.disabled) return;
        onAction(e);
    });
}

if (panelSplitter) {
    let isDraggingSplitter = false;
    let hasDraggedDistance = false;
    let dragStartCoord = 0;
    let dragStartRatio = 0.5;
    let dragStartTarget = null;
    let lastHandleTapTime = 0;
    let pendingRatio = null;
    let resizeRafId = null;

    bindFloatingToolbarButton(splitterDirectionBtn, panelSplitter, panelSplitterToolbar, () => {
        if (settings.lockSplitRatio) return;
        const isVertical = normalizeLayoutDirection(settings.layoutDirection) === LAYOUT_DIRECTIONS.VERTICAL;
        settings.layoutDirection = isVertical ? LAYOUT_DIRECTIONS.HORIZONTAL : LAYOUT_DIRECTIONS.VERTICAL;
        applyPanelSwapState();
        if (canvasSnapped) {
            applySnappedEditorLayout();
        }
        updateSplitterToolbarDock();
        saveSettingsDebounce();
        resize(true);
    });

    bindFloatingToolbarButton(splitterSwapBtn, panelSplitter, panelSplitterToolbar, () => {
        if (settings.lockSplitRatio) return;
        settings.panelSwapped = !settings.panelSwapped;
        applyPanelSwapState();
        if (canvasSnapped) {
            applySnappedEditorLayout();
        }
        updateSplitterToolbarDock();
        saveSettingsDebounce();
        resize(true);
    });

    bindFloatingToolbarButton(splitterLockBtn, panelSplitter, panelSplitterToolbar, () => {
        const nextLocked = !settings.lockSplitRatio;
        settings.lockSplitRatio = nextLocked;
        syncPanelLockUI();
        saveSettingsDebounce();
        eventBus.emit(EVENTS.SETTINGS_CHANGED, { key: 'lockSplitRatio', value: nextLocked, source: 'splitter' });
    });

    panelSplitter.addEventListener('pointerenter', (e) => {
        if (document.body.classList.contains('editor-pointer-active') || (e.buttons !== 0 && !isDraggingSplitter)) {
            return;
        }
        updateSplitterToolbarDock();
    });

    panelSplitter.addEventListener('pointerleave', () => {
        panelSplitter.classList.remove('suppress-toolbar');
    });

    panelSplitter.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (settings.lockSplitRatio) {
            panelSplitter.classList.remove('suppress-toolbar');
            updateSplitterToolbarDock();
            if (e.pointerType === 'mouse') {
                panelSplitter.classList.remove('toolbar-active');
            } else {
                panelSplitter.classList.toggle('toolbar-active');
            }
            e.preventDefault();
            return;
        }
        panelSplitter.classList.remove('suppress-toolbar');
        const isVertical = normalizeLayoutDirection(settings.layoutDirection) === LAYOUT_DIRECTIONS.VERTICAL;
        isDraggingSplitter = true;
        hasDraggedDistance = false;
        dragStartTarget = e.target;
        dragStartCoord = isVertical ? e.clientY : e.clientX;

        if (canvasSnapped) {
            // 從 snap 狀態開始拖動：先還原 canvas，從 0 開始計算 ratio
            snapRestoreCanvas();
            dragStartRatio = 0;
        } else {
            dragStartRatio = settings.splitRatio ?? 0.5;
            applyCanvasContainerAspectRatio();
        }

        document.body.classList.add('resizing-panels');
        panelSplitter.classList.add('dragging');
        panelSplitter.setPointerCapture(e.pointerId);
        e.preventDefault();
    });

    panelSplitter.addEventListener('pointermove', (e) => {
        if (!isDraggingSplitter) return;
        const isVertical = normalizeLayoutDirection(settings.layoutDirection) === LAYOUT_DIRECTIONS.VERTICAL;
        const ws = getWorkspaceRect();
        const containerSizePx = isVertical ? ws.height : ws.width;
        if (containerSizePx <= 0) return;

        const currentCoord = isVertical ? e.clientY : e.clientX;
        const deltaPx = currentCoord - dragStartCoord;
        if (Math.abs(deltaPx) >= 4) {
            hasDraggedDistance = true;
        }

        pendingRatio = computeDraggedSplitRatio({
            dragStartRatio,
            deltaPx,
            containerSizePx,
            swapped: Boolean(settings.panelSwapped),
        });

        if (!resizeRafId) {
            resizeRafId = requestAnimationFrame(() => {
                resizeRafId = null;
                if (pendingRatio !== null) {
                    settings.splitRatio = pendingRatio;
                    applySplitRatio(pendingRatio);
                    resize(false);
                }
            });
        }
    });

    const stopDraggingSplitter = (e) => {
        if (!isDraggingSplitter) return;
        isDraggingSplitter = false;
        document.body.classList.remove('resizing-panels');
        panelSplitter.classList.remove('dragging');
        if (resizeRafId) {
            cancelAnimationFrame(resizeRafId);
            resizeRafId = null;
        }
        if (e.pointerId !== undefined && panelSplitter.hasPointerCapture(e.pointerId)) {
            try { panelSplitter.releasePointerCapture(e.pointerId); } catch (_) { }
        }
        if (pendingRatio !== null) {
            settings.splitRatio = pendingRatio;
            applySplitRatio(pendingRatio);
            pendingRatio = null;
        }
        if ((settings.splitRatio ?? 0.5) < 0.15) {
            snapHideCanvas();
        } else {
            saveSettingsDebounce();
            resize(true);
        }

        // 未拖曳僅點擊分割線時：藍線與雙線手把皆支援雙擊置中，單擊切換浮動工具列顯示狀態
        if (!hasDraggedDistance && e.type === 'pointerup') {
            const clickedResetTarget = dragStartTarget === panelSplitter
                || Boolean(dragStartTarget?.closest?.('#splitterDragHandle'));
            if (clickedResetTarget) {
                const now = performance.now();
                if (now - lastHandleTapTime < 350) {
                    lastHandleTapTime = 0;
                    if (canvasSnapped) {
                        snapRestoreCanvas();
                    }
                    settings.splitRatio = 0.5;
                    applySplitRatio(0.5);
                    updateSplitterToolbarDock();
                    saveSettingsDebounce();
                    resize(true);
                    dragStartTarget = null;
                    return;
                }
                lastHandleTapTime = now;
            } else {
                lastHandleTapTime = 0;
            }
            updateSplitterToolbarDock();
            if (e.pointerType === 'mouse') {
                panelSplitter.classList.remove('toolbar-active');
            } else {
                panelSplitter.classList.toggle('toolbar-active');
            }
        } else {
            lastHandleTapTime = 0;
        }
        dragStartTarget = null;
    };

    panelSplitter.addEventListener('pointerup', stopDraggingSplitter);
    panelSplitter.addEventListener('pointercancel', stopDraggingSplitter);

    document.addEventListener('pointerdown', (e) => {
        if (!panelSplitter.contains(e.target)) {
            panelSplitter.classList.remove('toolbar-active');
        }
        if (e.target === editorInput || editorContainer?.contains?.(e.target)) {
            document.body.classList.add('editor-pointer-active');
        }
    });

    const clearEditorPointerActive = (e) => {
        if (!document.body.classList.contains('editor-pointer-active')) return;
        document.body.classList.remove('editor-pointer-active');
        if (e && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
            const rect = panelSplitter.getBoundingClientRect();
            if (
                e.clientX >= rect.left && e.clientX <= rect.right &&
                e.clientY >= rect.top && e.clientY <= rect.bottom
            ) {
                panelSplitter.classList.add('suppress-toolbar');
            }
        }
    };

    window.addEventListener('pointerup', clearEditorPointerActive);
    window.addEventListener('pointercancel', clearEditorPointerActive);
    window.addEventListener('blur', () => {
        document.body.classList.remove('editor-pointer-active');
        panelSplitter.classList.remove('suppress-toolbar');
    });

    window.addEventListener('resize', () => {
        updateSplitterToolbarDock();
    });
}

function syncGridDivMenuSelection(val) {
    const numVal = parseInt(val, 10);
    if (isNaN(numVal) || numVal <= 0 || numVal > 384) return;
    const valStr = String(numVal);
    if (typeof gridDivSubMenu !== 'undefined' && gridDivSubMenu) {
        if (!gridDivSubMenu.hasDefinition(valStr)) {
            gridDivSubMenu.ensureItem({
                value: valStr,
                label: `1/${valStr}`,
                title: `1/${valStr}`,
                render: () => `<span class="division-text-btn" translate="no">1/${valStr}</span>`
            }, 'custom');
        }
        gridDivSubMenu.setValue(valStr, true);
    }
}

function updateTimebase() {
    const v1 = parseInt(timebaseButton.querySelector('input[name="tb1"]').value, 10) || 4;
    const v2 = parseInt(timebaseButton.querySelector('input[name="tb2"]').value, 10) || 4;
    projSet('tb1', v1).catch(console.error);
    projSet('tb2', v2).catch(console.error);
    visualEditorRenderer?.setTimebase(v1, v2);
    previewRender?.setTimebase(v1, v2);
}
function restoreTimebase(t1 = 4, t2 = 4) {
    const v1 = parseInt(t1, 10) || 4;
    const v2 = parseInt(t2, 10) || 4;
    timebaseButton.querySelector('input[name="tb1"]').value = v1;
    timebaseButton.querySelector('input[name="tb2"]').value = v2;
    visualEditorRenderer?.setTimebase(v1, v2);
    previewRender?.setTimebase(v1, v2);
}
timebaseButton.addEventListener('input', function () {
    updateTimebase();
    draw();
});

function updateGridDivisionVisibility() {
    const isVis = isVisualMode();
    const isEditorCollapsed = editorContainer?.dataset?.hidden === 'true';
    if (visualToolModeBtn) {
        visualToolModeBtn.style.display = isVis ? '' : 'none';
    }
    if (visualToolBarEl) {
        visualToolBarEl.style.display = (isVis && !isEditorCollapsed) ? 'flex' : 'none';
        if (!isVis || isEditorCollapsed) {
            VisualSubMenu.hideAllPalettes();
        }
    }
}

function setGridDivisionUI(val, { save = false } = {}) {
    const numVal = parseInt(val, 10);
    if (!isNaN(numVal) && numVal > 0 && numVal <= 384) {
        settings.gridDivision = numVal;
        syncGridDivMenuSelection(numVal);
        if (settings.visualLayerMode === 'bpm' && settings.visualSelectedTiming !== 'bpm') {
            divisionSubMenu?.setValue('custom', true);
        }
        if (save) {
            saveSettingsDebounce?.();
        }
        if (typeof visualEditorRenderer !== 'undefined' && visualEditorRenderer) {
            draw();
        }
    }
}

if (displayModeSelect) {
    displayModeSelect.addEventListener('change', (e) => {
        settings.displayMode = e.target.value;
        writeBootPrefs({ displayMode: settings.displayMode });
        updateGridDivisionVisibility();
        visualEditorRenderer?.setZoom(settings.visualZoom);
        previewRender?.setZoom(settings.visualZoom);
        saveSettingsDebounce();
        setEditorCss(editorContainer.dataset.hidden !== 'true');
        draw();
    });
}

if (simplayCheckBtn) {
    const handleSimplayToggle = () => {
        const nextVal = !settings.simplayCheckMode;
        settings.simplayCheckMode = nextVal;
        applySimplayCheckMode(nextVal);
        saveSettingsDebounce();
        eventBus.emit(EVENTS.SETTINGS_CHANGED, { key: 'simplayCheckMode', value: nextVal, source: 'toolbar' });
    };
    simplayCheckBtn.addEventListener('click', handleSimplayToggle);
    simplayCheckBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleSimplayToggle();
        }
    });
    onLanguageChange(() => {
        simPlayCheckController.syncButtonUI(simplayCheckBtn, settings.simplayCheckMode);
    });
}

// 視覺工具切換 (place / select / eraser)
visualToolRadios.forEach(radio => {
    radio.addEventListener('change', (e) => {
        if (e.target.checked) {
            const tool = e.target.value;
            const editMode = (tool === 'place') ? 'edit' : tool;
            settings.visualToolMode = editMode;
            if (visualEditorRenderer && typeof visualEditorRenderer.setEditMode === 'function') {
                visualEditorRenderer.setEditMode(editMode);
            }
            if (tool !== 'place' && tool !== 'modifier') {
                VisualSubMenu.closeAll();
            }
            saveSettingsDebounce();
            draw();
        }
    });
});

// --- 可復用子選單組件 (音符種類、效果附加、BPM與網格切分) ---
const touchCompositeIconUrls = {
    touch: '',
    touchhold: '',
    touch_break: '',
    touch_mine: ''
};

function isTouchAssetReady(img) {
    return Boolean(img && img.complete && img.naturalWidth > 0);
}

function buildCompositeTouchIcon(type, imgMap) {
    if (!imgMap) return '';
    const touchPoint = (type === 'touch_break')
        ? (imgMap.touch_break_point || imgMap.touch_point_break || imgMap.touch_point)
        : (type === 'touch_mine' ? (imgMap.touch_point_mine || imgMap.touch_point) : imgMap.touch_point);
    if (!isTouchAssetReady(touchPoint)) return '';

    const canvasEl = document.createElement('canvas');
    const canvasSize = 64;
    canvasEl.width = canvasSize;
    canvasEl.height = canvasSize;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return '';

    ctx.save();
    ctx.translate(canvasSize / 2, canvasSize / 2);

    if (type === 'touchhold') {
        const petals = [imgMap.touchhold_0, imgMap.touchhold_1, imgMap.touchhold_2, imgMap.touchhold_3];
        if (petals.some((p) => !isTouchAssetReady(p))) {
            ctx.restore();
            return '';
        }
        const size = 24;
        ctx.rotate(Math.PI * -0.75);
        for (let i = 0; i < 4; i++) {
            ctx.drawImage(petals[i], -size * 1.365 * 0.5, 0, size * 1.365, size);
            ctx.rotate(Math.PI / 2);
        }
        ctx.drawImage(touchPoint, -size * 0.2, -size * 0.2, size * 0.4, size * 0.4);
    } else {
        const touchImg = (type === 'touch_break')
            ? imgMap.touch_break
            : (type === 'touch_mine' ? imgMap.touch_mine : imgMap.touch);
        if (!isTouchAssetReady(touchImg)) {
            ctx.restore();
            return '';
        }
        const size = 28;
        for (let i = 0; i < 4; i++) {
            ctx.drawImage(touchImg, -size * 1.365 * 0.5, 0, size * 1.365, size);
            ctx.rotate(Math.PI / 2);
        }
        ctx.drawImage(touchPoint, -size * 0.2, -size * 0.2, size * 0.4, size * 0.4);
    }

    ctx.restore();
    return canvasEl.toDataURL('image/png');
}

function getModifierIconUrl(modType) {
    const isTouch = (settings.visualLayerMode === 'touch');
    if (modType === 'break') {
        if (isTouch && !touchCompositeIconUrls.touch_break) {
            touchCompositeIconUrls.touch_break = buildCompositeTouchIcon('touch_break', images) || '';
        }
        return isTouch
            ? (touchCompositeIconUrls.touch_break || './Skin/Shared/TouchSkins/touch_break.png')
            : './Skin/Default/TapSkins/tap_break.png';
    }
    if (modType === 'mine') {
        if (isTouch && !touchCompositeIconUrls.touch_mine) {
            touchCompositeIconUrls.touch_mine = buildCompositeTouchIcon('touch_mine', images) || '';
        }
        return isTouch
            ? (touchCompositeIconUrls.touch_mine || './Skin/Shared/TouchSkins/touch_mine.png')
            : './Skin/Default/TapSkins/tap_mine.png';
    }
    return '';
}

function syncModifierPaletteIcons() {
    if (!visualModifierPaletteEl) return;
    const breakImg = visualModifierPaletteEl.querySelector('[data-modifier-type="break"] img');
    if (breakImg) breakImg.src = getModifierIconUrl('break');
    const mineImg = visualModifierPaletteEl.querySelector('[data-modifier-type="mine"] img');
    if (mineImg) mineImg.src = getModifierIconUrl('mine');
}

let touchMineIconRetryTimer = null;

function refreshTouchToolbarIcons(imgMap = images) {
    if (touchMineIconRetryTimer) {
        clearTimeout(touchMineIconRetryTimer);
        touchMineIconRetryTimer = null;
    }

    const defaultTouchUrl = './Skin/Shared/TouchSkins/touch.png';
    const defaultTouchHoldUrl = './Skin/Shared/TouchHoldSkins/touchhold_1.png';
    const touchUrl = buildCompositeTouchIcon('touch', imgMap);
    const touchHoldUrl = buildCompositeTouchIcon('touchhold', imgMap);

    touchCompositeIconUrls.touch = touchUrl || '';
    const touchPaletteImg = visualNotePaletteEl?.querySelector('[data-note-type="touch"] img');
    if (touchPaletteImg) touchPaletteImg.src = touchUrl || defaultTouchUrl;
    const touchLayerPaletteImg = visualLayerPaletteEl?.querySelector('[data-layer-mode="touch"] img');
    if (touchLayerPaletteImg) touchLayerPaletteImg.src = touchUrl || defaultTouchUrl;

    touchCompositeIconUrls.touchhold = touchHoldUrl || '';
    const touchHoldPaletteImg = visualNotePaletteEl?.querySelector('[data-note-type="touchhold"] img');
    if (touchHoldPaletteImg) touchHoldPaletteImg.src = touchHoldUrl || defaultTouchHoldUrl;

    touchCompositeIconUrls.touch_break = buildCompositeTouchIcon('touch_break', imgMap) || '';
    touchCompositeIconUrls.touch_mine = buildCompositeTouchIcon('touch_mine', imgMap) || '';
    syncModifierPaletteIcons();

    if (settings.visualLayerMode !== 'bpm' && (settings.visualSelectedNoteType === 'touch' || settings.visualSelectedNoteType === 'touchhold')) {
        noteTypeSubMenu?.setValue(settings.visualSelectedNoteType, true);
    }
    if (settings.visualLayerMode === 'touch') {
        layerSubMenu?.setValue('touch', true);
        if (settings.visualSelectedModifier === 'break' || settings.visualSelectedModifier === 'mine') {
            modifierSubMenu?.setValue(settings.visualSelectedModifier, true);
        }
    }

    // touch_mine 位於背景次要載入清單，若首屏完成時尚未就緒則有限次數等待補建
    if (!touchCompositeIconUrls.touch_mine && imgMap) {
        let retries = 0;
        const pollMineIcon = () => {
            touchMineIconRetryTimer = null;
            if (imgMap !== images) return;
            const builtMineUrl = buildCompositeTouchIcon('touch_mine', imgMap);
            if (builtMineUrl) {
                touchCompositeIconUrls.touch_mine = builtMineUrl;
                syncModifierPaletteIcons();
                if (settings.visualLayerMode === 'touch' && settings.visualSelectedModifier === 'mine') {
                    modifierSubMenu?.setValue('mine', true);
                }
                return;
            }
            if (++retries < 24) {
                touchMineIconRetryTimer = setTimeout(pollMineIcon, 250);
            }
        };
        touchMineIconRetryTimer = setTimeout(pollMineIcon, 250);
    }
}

const isTouchNoteType = (type) => (type === 'touch' || type === 'touchhold');
let lastNoteLayerType = isTouchNoteType(settings.visualSelectedNoteType) ? 'tap' : (settings.visualSelectedNoteType || 'tap');
let lastTouchLayerType = isTouchNoteType(settings.visualSelectedNoteType) ? settings.visualSelectedNoteType : 'touch';

const noteTypeSubMenu = new VisualSubMenu({
    id: 'noteType',
    triggerEl: toolPlaceLabel,
    paletteEl: visualNotePaletteEl,
    iconContainerEl: currentNoteIconContainer || toolPlaceLabel,
    defaultValue: 'tap',
    isEnabled: () => (settings.visualLayerMode !== 'bpm'),
    itemDefinitions: {
        tap: { render: () => `<img id="currentNoteIcon" src="./Skin/Default/TapSkins/tap.png" alt="${t('visualToolbar.currentNote')}" class="current-note-img" style="width: 20px; height: 20px; object-fit: contain;">` },
        hold: { render: () => `<img id="currentNoteIcon" src="./Skin/Default/HoldSkins/hold.png" alt="${t('visualToolbar.currentNote')}" class="current-note-img" style="width: 20px; height: 20px; object-fit: contain;">` },
        slide: { render: () => `<img id="currentNoteIcon" src="./Skin/Default/StarSkins/star.png" alt="${t('visualToolbar.currentNote')}" class="current-note-img" style="width: 20px; height: 20px; object-fit: contain;">` },
        touch: { render: () => `<img id="currentNoteIcon" src="${touchCompositeIconUrls.touch || './Skin/Shared/TouchSkins/touch.png'}" alt="${t('visualToolbar.currentNote')}" class="current-note-img" style="width: 20px; height: 20px; object-fit: contain;">` },
        touchhold: { render: () => `<img id="currentNoteIcon" src="${touchCompositeIconUrls.touchhold || './Skin/Shared/TouchHoldSkins/touchhold_1.png'}" alt="${t('visualToolbar.currentNote')}" class="current-note-img" style="width: 20px; height: 20px; object-fit: contain;">` }
    },
    onSelect: (noteType) => {
        settings.visualSelectedNoteType = noteType;
        if (isTouchNoteType(noteType)) {
            lastTouchLayerType = noteType;
        } else {
            lastNoteLayerType = noteType;
        }
        if (noteType !== 'hold' && noteType !== 'touchhold' && typeof visualEditorRenderer?.cancelHoldPlacement === 'function') {
            visualEditorRenderer.cancelHoldPlacement();
        }
        const placeRadio = document.getElementById('tool-mode-place');
        if (placeRadio && !placeRadio.checked) {
            placeRadio.checked = true;
            placeRadio.dispatchEvent(new Event('change'));
        }
        saveSettingsDebounce();
    }
});

const modifierSubMenu = new VisualSubMenu({
    id: 'modifier',
    triggerEl: toolModifierLabel,
    paletteEl: visualModifierPaletteEl,
    iconContainerEl: currentModifierIcon,
    defaultValue: 'none',
    highlightNonDefault: false,
    autoActivateRadio: false,
    onToggle: (isOpen) => {
        if (isOpen) syncModifierPaletteIcons();
    },
    itemDefinitions: {
        none: { render: () => '<span class="material-symbols-outlined mod-block-icon" translate="no" style="font-size: 20px;">block</span>' },
        ex: { render: () => '<span class="modifier-text-btn" translate="no">EX</span>' },
        break: { render: () => `<img src="${getModifierIconUrl('break')}" alt="Break" style="width: 20px; height: 20px; object-fit: contain;">` },
        mine: { render: () => `<img src="${getModifierIconUrl('mine')}" alt="${t('visualToolbar.modMine')}" style="width: 20px; height: 20px; object-fit: contain;">` },
        firework: { render: () => '<span class="modifier-text-btn" translate="no">FW</span>' }
    },
    onSelect: (modType) => {
        settings.visualSelectedModifier = modType;
        if (settings.visualToolMode !== 'edit') {
            settings.visualToolMode = 'edit';
            setVisualToolUI('edit');
            if (visualToolModeSelect) visualToolModeSelect.value = 'edit';
            if (visualEditorRenderer && typeof visualEditorRenderer.setEditMode === 'function') {
                visualEditorRenderer.setEditMode('edit', { preserveSelection: true });
            }
        }
        saveSettingsDebounce();
        draw();
    }
});

if (toolModifierLabel) {
    toolModifierLabel.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toolModifierLabel.click();
        }
    });
}

const divisionSubMenu = new VisualSubMenu({
    id: 'division',
    triggerEl: toolPlaceLabel,
    paletteEl: visualDivisionPaletteEl,
    iconContainerEl: currentNoteIconContainer || toolPlaceLabel,
    defaultValue: 'custom',
    itemValueAttr: 'divisionVal',
    highlightNonDefault: false,
    isEnabled: () => (settings.visualLayerMode === 'bpm'),
    itemDefinitions: {
        bpm: {
            render: () => '<span class="modifier-text-btn" translate="no" style="font-size: 11px; font-weight: 800;">BPM</span>'
        },
        custom: {
            render: () => '<span class="division-text-btn" translate="no" style="font-size: 11px; font-weight: 800;">{...}</span>'
        }
    },
    onSelect: (divVal) => {
        if (divVal === 'bpm') {
            settings.visualSelectedTiming = 'bpm';
        } else {
            settings.visualSelectedTiming = 'custom';
        }
        const placeRadio = document.getElementById('tool-mode-place');
        if (placeRadio && !placeRadio.checked) {
            placeRadio.checked = true;
            placeRadio.dispatchEvent(new Event('change'));
        }
        saveSettingsDebounce();
    }
});

const GRID_DIV_PRESETS = [4, 8, 12, 16, 24, 32, 48, 64];
const gridDivDefinitions = {};
for (const d of GRID_DIV_PRESETS) {
    gridDivDefinitions[String(d)] = {
        label: `1/${d}`,
        render: () => `<span class="division-text-btn" translate="no">1/${d}</span>`
    };
}
gridDivDefinitions.custom = {
    isAction: true,
    action: () => {
        openDivisionInputModal({
            currentDiv: settings.gridDivision || 4,
            onApply: (rawVal) => {
                const parsed = parseInt(String(rawVal || '').replace(/^1\//i, '').trim(), 10);
                if (!isNaN(parsed) && parsed > 0 && parsed <= 384) {
                    setGridDivisionUI(parsed, { save: true });
                } else {
                    simpleToast({ content: t('visualEditor.gridDivisionInvalid') || '請輸入有效的正整數切分 (1-384)', type: 'warning', timeout: 1500 });
                }
            }
        });
    }
};

const gridDivSubMenu = new VisualSubMenu({
    id: 'gridDivision',
    triggerEl: visualGridDivBtn,
    paletteEl: visualGridDivPaletteEl,
    iconContainerEl: currentGridDivText || visualGridDivBtn,
    defaultValue: String(settings.gridDivision || 4),
    itemValueAttr: 'divisionVal',
    highlightNonDefault: false,
    itemDefinitions: gridDivDefinitions,
    onSelect: (divVal) => {
        const numVal = parseInt(divVal, 10);
        if (!isNaN(numVal) && numVal > 0 && numVal <= 384) {
            setGridDivisionUI(numVal, { save: true });
        }
    }
});

const TOUCH_GROUPS = ['A', 'B', 'C', 'D', 'E'];
const touchGroupDefinitions = {};
for (const g of TOUCH_GROUPS) {
    touchGroupDefinitions[g] = {
        label: g,
        render: () => g
    };
}

const setTouchGroupUI = (group, { save = false, enterTouchView = false } = {}) => {
    const normalized = String(group || 'A').toUpperCase();
    const validGroup = TOUCH_GROUPS.includes(normalized) ? normalized : 'A';
    settings.visualTouchGroup = validGroup;
    if (visualEditorRenderer && typeof visualEditorRenderer.setTouchGroup === 'function') {
        visualEditorRenderer.setTouchGroup(validGroup);
    }
    if (currentTouchGroupText) {
        currentTouchGroupText.textContent = validGroup;
    }
    if (enterTouchView && settings.visualLayerMode !== 'touch') {
        setVisualLayerUI('touch', false);
    }
    if (save) {
        saveSettingsDebounce();
    }
    draw();
};

const touchGroupSubMenu = (visualTouchGroupBtn && visualTouchGroupPaletteEl) ? new VisualSubMenu({
    id: 'touchGroup',
    triggerEl: visualTouchGroupBtn,
    paletteEl: visualTouchGroupPaletteEl,
    iconContainerEl: currentTouchGroupText || visualTouchGroupBtn,
    defaultValue: settings.visualTouchGroup || 'A',
    itemValueAttr: 'touchGroup',
    highlightNonDefault: false,
    isEnabled: () => (settings.visualLayerMode === 'touch'),
    itemDefinitions: touchGroupDefinitions,
    onSelect: (groupVal) => {
        setTouchGroupUI(groupVal, { save: true, enterTouchView: true });
    }
}) : null;

const layerSubMenu = (visualLayerBtn && visualLayerPaletteEl) ? new VisualSubMenu({
    id: 'layerMode',
    triggerEl: visualLayerBtn,
    paletteEl: visualLayerPaletteEl,
    iconContainerEl: visualLayerCurrentIcon || visualLayerBtn,
    defaultValue: settings.visualLayerMode || 'note',
    itemValueAttr: 'layerMode',
    highlightNonDefault: false,
    itemDefinitions: {
        note: {
            render: () => '<img src="./Skin/Default/TapSkins/tap.png" alt="Tap" class="layer-tap-img" width="20" height="20" style="width: 20px; height: 20px; object-fit: contain; display: block;">'
        },
        touch: {
            render: () => `<img src="${touchCompositeIconUrls.touch || './Skin/Shared/TouchSkins/touch.png'}" alt="Touch" class="layer-tap-img" width="20" height="20" style="width: 20px; height: 20px; object-fit: contain; display: block;">`
        },
        bpm: {
            render: () => '<span class="modifier-text-btn layer-bpm-text" translate="no" style="font-size: 11px; font-weight: 800;">BPM</span>'
        }
    },
    onSelect: (mode) => {
        if (mode !== settings.visualLayerMode) {
            setVisualLayerUI(mode, true);
        }
    }
}) : null;

const setVisualLayerUI = (mode, showNotice = false) => {
    const validMode = (mode === 'bpm' || mode === 'touch') ? mode : 'note';
    const isBpm = (validMode === 'bpm');
    const isTouchView = (validMode === 'touch');
    settings.visualLayerMode = validMode;
    if (visualEditorRenderer && typeof visualEditorRenderer.setLayerMode === 'function') {
        visualEditorRenderer.setLayerMode(validMode);
    }
    if (visualToolBarEl) {
        visualToolBarEl.classList.toggle('layer-mode-bpm', isBpm);
        visualToolBarEl.classList.toggle('layer-mode-touch', isTouchView);
    }
    layerSubMenu?.setValue(validMode, true);
    if (!isTouchView) {
        touchGroupSubMenu?.close();
    }
    if (visualLayerBtn) {
        visualLayerBtn.title = t('visualToolbar.layerSwitch') || '切換圖層 (音符 / Touch / BPM)';
        visualLayerBtn.setAttribute('aria-label', visualLayerBtn.title);
    }
    if (toolPlaceLabel) {
        toolPlaceLabel.title = isBpm ? (t('visualToolbar.toolPlaceTiming') || '放置 BPM / 時值') : (t('visualToolbar.toolPlace') || '放置音符');
        toolPlaceLabel.setAttribute('aria-label', toolPlaceLabel.title);
    }
    if (!isBpm) {
        if (isTouchView && !isTouchNoteType(settings.visualSelectedNoteType)) {
            settings.visualSelectedNoteType = lastTouchLayerType || 'touch';
            visualEditorRenderer?.cancelHoldPlacement?.();
        } else if (!isTouchView && isTouchNoteType(settings.visualSelectedNoteType)) {
            settings.visualSelectedNoteType = lastNoteLayerType || 'tap';
            visualEditorRenderer?.cancelHoldPlacement?.();
        }
        noteTypeSubMenu?.close();
        if (isTouchView && settings.visualSelectedModifier === 'ex') {
            settings.visualSelectedModifier = 'none';
        } else if (!isTouchView && settings.visualSelectedModifier === 'firework') {
            settings.visualSelectedModifier = 'none';
        }
        modifierSubMenu?.close();
        syncModifierPaletteIcons();
        modifierSubMenu?.setValue(settings.visualSelectedModifier || 'none', true);
    }
    if (currentNoteIconContainer) {
        if (isBpm) {
            const activeTiming = (settings.visualSelectedTiming === 'bpm') ? 'bpm' : 'custom';
            divisionSubMenu?.setValue(activeTiming, true);
        } else {
            noteTypeSubMenu?.setValue(settings.visualSelectedNoteType || 'tap', true);
        }
    }
    const toolModifierLabel = document.getElementById('toolModifierLabel');
    const toolModifierRadio = document.getElementById('tool-mode-modifier');
    const visualModifierPalette = document.getElementById('visualModifierPalette');
    if (toolModifierLabel) {
        toolModifierLabel.style.display = isBpm ? 'none' : '';
    }
    if (toolModifierRadio) {
        toolModifierRadio.style.display = 'none';
    }
    if (visualModifierPalette && isBpm) {
        visualModifierPalette.style.display = 'none';
    }

    if (isBpm) {
        VisualSubMenu.closeAll();
        if (toolModifierRadio && toolModifierRadio.checked) {
            const placeRadio = document.getElementById('tool-mode-place');
            if (placeRadio) {
                placeRadio.checked = true;
                placeRadio.dispatchEvent(new Event('change'));
            }
        }
    }
    saveSettingsDebounce();
    draw();
    updateVisualToolbarScrollState();
    syncVisualClipboardUI();
};

if (visualLayerBtn) {
    visualLayerBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            visualLayerBtn.click();
        }
    });
}

// 根據目前設定初始化子選單項目與主按鈕外觀
const syncVisualSubMenus = () => {
    if (settings.visualSelectedNoteType === 'break' || settings.visualSelectedNoteType === 'bpm') {
        settings.visualSelectedNoteType = 'tap';
    }
    if (settings.visualSelectedNoteType) {
        noteTypeSubMenu.setValue(settings.visualSelectedNoteType, true);
    }
    if (settings.visualSelectedModifier) {
        modifierSubMenu.setValue(settings.visualSelectedModifier, true);
    }
    const activeTiming = (settings.visualSelectedTiming === 'bpm') ? 'bpm' : 'custom';
    divisionSubMenu.setValue(activeTiming, true);
    syncGridDivMenuSelection(settings.gridDivision || 4);
    touchGroupSubMenu?.setValue(settings.visualTouchGroup || 'A', true);
    if (currentTouchGroupText) {
        currentTouchGroupText.textContent = settings.visualTouchGroup || 'A';
    }
    setVisualLayerUI(settings.visualLayerMode || 'note', false);
};
syncVisualSubMenus();

// 縮放按鈕 (+ / -)
const handleVisualZoom = (factor) => {
    const MIN_ZOOM = 50, MAX_ZOOM = 1000;
    const currentZoom = (visualEditorRenderer && visualEditorRenderer.zoom) || settings.visualZoom || 100;
    const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, currentZoom * factor));
    settings.visualZoom = newZoom;
    if (visualEditorRenderer && typeof visualEditorRenderer.setZoom === 'function') {
        visualEditorRenderer.setZoom(newZoom);
    }
    saveSettingsDebounce();
    draw();
};

if (visualZoomInBtn) {
    visualZoomInBtn.addEventListener('click', () => handleVisualZoom(1.25));
}
if (visualZoomOutBtn) {
    visualZoomOutBtn.addEventListener('click', () => handleVisualZoom(1 / 1.25));
}

// 復原 / 重作按鈕 (Undo / Redo)
if (visualUndoBtn) {
    visualUndoBtn.addEventListener('click', () => {
        if (undoButton && !undoButton.classList.contains('disabled')) {
            undoButton.click();
        }
    });
}
if (visualRedoBtn) {
    visualRedoBtn.addEventListener('click', () => {
        if (redoButton && !redoButton.classList.contains('disabled')) {
            redoButton.click();
        }
    });
}
if (visualCopyBtn) {
    visualCopyBtn.addEventListener('click', () => {
        visualCopySelection(visualEditorRenderer?.selectedNotes);
    });
    visualCopyBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            visualCopySelection(visualEditorRenderer?.selectedNotes);
        }
    });
}
if (visualPasteBtn) {
    visualPasteBtn.addEventListener('click', () => {
        visualPasteClipboard(globalTime);
    });
    visualPasteBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            visualPasteClipboard(globalTime);
        }
    });
}

// 最底端展開/收納按鈕 (通用控制所有 .visual-tool-group 群組，支援按住固定)
let isVisualToolPinned = false;
let collapseHoldTimer = null;
let isHoldTriggered = false;
let holdPointerStartX = 0;
let holdPointerStartY = 0;
const HOLD_DURATION = 500; // 按住 500ms 觸發固定

function updateVisualCollapseBtnTooltip() {
    if (!visualToolCollapseBtn) return;
    if (isVisualToolPinned) {
        visualToolCollapseBtn.setAttribute('data-i18n-title', 'visualToolbar.unpinToolbar');
        visualToolCollapseBtn.setAttribute('data-i18n-aria-label', 'visualToolbar.unpinToolbar');
        const text = t('visualToolbar.unpinToolbar');
        visualToolCollapseBtn.title = text;
        visualToolCollapseBtn.setAttribute('aria-label', text);
    } else if (visualToolCollapseBtn.classList.contains('collapsed')) {
        visualToolCollapseBtn.setAttribute('data-i18n-title', 'visualToolbar.expandToolbar');
        visualToolCollapseBtn.setAttribute('data-i18n-aria-label', 'visualToolbar.expandToolbar');
        const text = t('visualToolbar.expandToolbar');
        visualToolCollapseBtn.title = text;
        visualToolCollapseBtn.setAttribute('aria-label', text);
    } else {
        visualToolCollapseBtn.setAttribute('data-i18n-title', 'visualToolbar.collapseToolbar');
        visualToolCollapseBtn.setAttribute('data-i18n-aria-label', 'visualToolbar.collapseToolbar');
        const text = t('visualToolbar.collapseToolbar');
        visualToolCollapseBtn.title = text;
        visualToolCollapseBtn.setAttribute('aria-label', text);
    }
}

function setVisualToolPinned(pinned) {
    isVisualToolPinned = pinned;
    if (visualToolCollapseBtn) {
        visualToolCollapseBtn.classList.toggle('pinned', pinned);
        const icon = visualToolCollapseBtn.querySelector('.material-symbols-outlined');
        visualToolCollapseBtn.style.removeProperty('background');
        visualToolCollapseBtn.style.removeProperty('color');
        if (icon) {
            icon.style.removeProperty('color');
        }
        updateVisualCollapseBtnTooltip();
    }
}

function setVisualToolCollapsed(isCollapsed) {
    if (!visualToolCollapseBtn) return;
    if (isCollapsed) {
        setVisualToolPinned(false);
    }
    visualToolCollapseBtn.classList.toggle('collapsed', isCollapsed);
    visualToolBarEl?.classList.toggle('collapsed', isCollapsed);
    document.querySelectorAll('.visual-tool-group').forEach(group => {
        group.classList.toggle('collapsed', isCollapsed);
    });
    if (isCollapsed) {
        VisualSubMenu.closeAll();
    }
    updateVisualCollapseBtnTooltip();
    updateVisualToolbarScrollState();
}

function updateVisualToolbarScrollState() {
    if (!visualToolBarScrollEl) return;
    const hasOverflow = visualToolBarScrollEl.scrollHeight > visualToolBarScrollEl.clientHeight + 1;
    const canScrollUp = hasOverflow && visualToolBarScrollEl.scrollTop > 1;
    const canScrollDown = hasOverflow && (visualToolBarScrollEl.scrollTop + visualToolBarScrollEl.clientHeight < visualToolBarScrollEl.scrollHeight - 1);
    visualToolBarScrollEl.classList.toggle('can-scroll-up', canScrollUp);
    visualToolBarScrollEl.classList.toggle('can-scroll-down', canScrollDown);
}

if (visualToolBarScrollEl) {
    visualToolBarScrollEl.addEventListener('scroll', () => {
        VisualSubMenu.repositionOpenPalettes();
        updateVisualToolbarScrollState();
    }, { passive: true });
    visualToolBarScrollEl.addEventListener('transitionend', () => {
        updateVisualToolbarScrollState();
    });
    if (typeof ResizeObserver === 'function') {
        const toolbarScrollResizeObserver = new ResizeObserver(() => {
            updateVisualToolbarScrollState();
        });
        toolbarScrollResizeObserver.observe(visualToolBarScrollEl);
    }
    window.addEventListener('resize', updateVisualToolbarScrollState);
    requestAnimationFrame(updateVisualToolbarScrollState);
    visualToolBarScrollEl.addEventListener('wheel', (e) => {
        e.stopPropagation();
    }, { passive: true });

    // 支援滑鼠拖曳垂直捲動（超過 4px 位移時阻斷放開後的誤點）
    let isToolbarMouseDown = false;
    let hasToolbarDragged = false;
    let toolbarStartY = 0;
    let toolbarStartScrollTop = 0;

    visualToolBarScrollEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (visualToolBarScrollEl.scrollHeight <= visualToolBarScrollEl.clientHeight + 1) return;
        isToolbarMouseDown = true;
        hasToolbarDragged = false;
        toolbarStartY = e.clientY;
        toolbarStartScrollTop = visualToolBarScrollEl.scrollTop;
    });

    window.addEventListener('mousemove', (e) => {
        if (!isToolbarMouseDown) return;
        const dy = e.clientY - toolbarStartY;
        if (!hasToolbarDragged && Math.abs(dy) > 4) {
            hasToolbarDragged = true;
            visualToolBarScrollEl.classList.add('is-dragging');
        }
        if (hasToolbarDragged) {
            e.preventDefault();
            visualToolBarScrollEl.scrollTop = toolbarStartScrollTop - dy;
        }
    });

    window.addEventListener('mouseup', () => {
        if (!isToolbarMouseDown) return;
        isToolbarMouseDown = false;
        visualToolBarScrollEl.classList.remove('is-dragging');
        if (hasToolbarDragged) {
            const suppressClick = (ev) => {
                ev.stopPropagation();
                ev.preventDefault();
            };
            visualToolBarScrollEl.addEventListener('click', suppressClick, { capture: true, once: true });
            setTimeout(() => {
                visualToolBarScrollEl.removeEventListener('click', suppressClick, { capture: true });
                hasToolbarDragged = false;
            }, 60);
        }
    });
}

function clearCollapseHoldTimer() {
    if (collapseHoldTimer) {
        clearTimeout(collapseHoldTimer);
        collapseHoldTimer = null;
    }
}

if (visualToolCollapseBtn) {
    // 防止右鍵選單干擾長按
    visualToolCollapseBtn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
    });

    visualToolCollapseBtn.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        clearCollapseHoldTimer();
        isHoldTriggered = false;
        holdPointerStartX = e.clientX;
        holdPointerStartY = e.clientY;

        collapseHoldTimer = setTimeout(() => {
            isHoldTriggered = true;
            if (visualToolCollapseBtn.classList.contains('collapsed')) {
                setVisualToolCollapsed(false);
            }
            setVisualToolPinned(true);
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
                navigator.vibrate(40);
            }
        }, HOLD_DURATION);
    });

    visualToolCollapseBtn.addEventListener('pointermove', (e) => {
        if (!collapseHoldTimer) return;
        const dx = e.clientX - holdPointerStartX;
        const dy = e.clientY - holdPointerStartY;
        if (Math.hypot(dx, dy) > 10) {
            clearCollapseHoldTimer();
        }
    });

    const cancelHold = () => {
        clearCollapseHoldTimer();
    };

    visualToolCollapseBtn.addEventListener('pointerup', cancelHold);
    visualToolCollapseBtn.addEventListener('pointercancel', cancelHold);
    visualToolCollapseBtn.addEventListener('pointerleave', cancelHold);

    visualToolCollapseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        clearCollapseHoldTimer();

        // 若剛觸發長按固定，放開時忽略 click 事件
        if (isHoldTriggered) {
            isHoldTriggered = false;
            return;
        }

        // 若處於固定狀態，再輕點一下解除固定並收起面板
        if (isVisualToolPinned) {
            setVisualToolPinned(false);
            setVisualToolCollapsed(true);
            return;
        }

        // 一般點擊切換展開/收納
        const willCollapse = !visualToolCollapseBtn.classList.contains('collapsed');
        setVisualToolCollapsed(willCollapse);
    });

    // 鍵盤無障礙支援 (Enter / 空白鍵)
    visualToolCollapseBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (isVisualToolPinned) {
                setVisualToolPinned(false);
                setVisualToolCollapsed(true);
            } else {
                const willCollapse = !visualToolCollapseBtn.classList.contains('collapsed');
                setVisualToolCollapsed(willCollapse);
            }
        }
    });

    // 點擊到工具欄外的地方時把工具欄收起來 (固定狀態時不收起)
    document.addEventListener('pointerdown', (e) => {
        if (!visualToolBarEl || visualToolBarEl.style.display === 'none') return;
        if (visualToolCollapseBtn.classList.contains('collapsed')) return;
        if (isVisualToolPinned) return;

        // 若點擊目標在 visualToolBarEl 之內，不收合
        if (visualToolBarEl.contains(e.target)) return;

        // 若點擊目標為彈窗或上下文選單相關元素，避免誤關閉
        if (e.target.closest && (e.target.closest('.wmc-floating-note-menu') || e.target.closest('.wmc-box-floating-menu') || e.target.closest('.popup-container') || e.target.closest('.popup-window'))) {
            return;
        }

        setVisualToolCollapsed(true);
    }, true);

    // 監聽語言切換
    onLanguageChange(() => {
        updateVisualCollapseBtnTooltip();
    });
}

if (visualToolModeSelect) {
    visualToolModeSelect.addEventListener('change', (e) => {
        const mode = e.target.value;
        settings.visualToolMode = mode;
        setVisualToolUI(mode);
        if (visualEditorRenderer && typeof visualEditorRenderer.setEditMode === 'function') {
            visualEditorRenderer.setEditMode(mode);
        }
        saveSettingsDebounce();
        draw();
    });
}

function switchVisualTool(mode, persist = true) {
    settings.visualToolMode = mode;
    setVisualToolUI(mode);
    if (visualToolModeSelect) visualToolModeSelect.value = mode;
    if (visualEditorRenderer && typeof visualEditorRenderer.setEditMode === 'function') {
        visualEditorRenderer.setEditMode(mode);
    }
    if (persist) {
        saveSettingsDebounce();
        draw();
    }
}

let notes = [], endTime = 1, musicDelay = 0, rawData = [], dataIndexToTime = [];
let rawCharOffsets = new Int32Array(0);
let _rawOffsetsFresh = false;
let _lastDecodedText = '';

const updateRawCharOffsets = (sourceText = null) => {
    const len = rawData.length;
    if (rawCharOffsets.length !== len + 1) {
        rawCharOffsets = new Int32Array(len + 1);
    }
    let acc = 0;
    rawCharOffsets[0] = 0;
    for (let i = 0; i < len; i++) {
        acc += (rawData[i]?.length || 0);
        rawCharOffsets[i + 1] = acc;
        acc += 1;
    }
    if (typeof sourceText === 'string') {
        _lastDecodedText = sourceText;
        _rawOffsetsFresh = true;
    } else {
        _rawOffsetsFresh = false;
    }
};

const binarySearchRawCharIndex = (point) => {
    const len = rawData.length;
    if (len === 0 || point <= 0) return 0;
    let lo = 0;
    let hi = len - 1;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (rawCharOffsets[mid + 1] < point) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    return lo;
};

const getCharOffsetAtIndex = (idx) => {
    if (idx < 0) return 0;
    const target = idx + 1;
    if (target < rawCharOffsets.length) {
        return rawCharOffsets[target];
    }
    return rawData.slice(0, idx + 1).join(',').length;
};

const getNoteRangeAtIndex = (idx) => {
    if (idx < 0 || rawData.length === 0) return { start: 0, end: 0 };
    const safeIdx = Math.min(idx, rawData.length - 1);
    const start = safeIdx === 0 ? 0 : (rawCharOffsets[safeIdx] ?? 0) + 1;
    const end = rawCharOffsets[safeIdx + 1] ?? start;
    return { start, end };
};

let ctx = canvas.getContext('2d');

//-----Quick panel-----
initQuickPanel({
    quickPanel,
    settings,
    getSettings: () => settings,
    isInitComplete: () => isInitComplete,
    isVisualMode: () => isVisualMode(),
    onExecuteAction: (actionId) => executeQuickPanelAction(actionId),
});

const scale = 0.98;
const
    MAX_ZOOM = 1000,
    MIN_ZOOM = 15,
    ZOOM_STEP = 10;

function applyAudioSettings(s) {
    if (!audioManager || !s) return;
    if (s.globalVolume !== undefined) audioManager.setGlobalVolume(s.globalVolume);
    if (s.musicVolume !== undefined) audioManager.setBGMVolume(s.musicVolume);
    if (s.SfxVolume !== undefined) audioManager.setSFXVolume(s.SfxVolume);
    if (s.sfxVolumes) audioManager.setSFXVolumes(s.sfxVolumes);
    if (s.useRenderedSfx !== undefined) audioManager.setUseRenderedSfx(Boolean(s.useRenderedSfx));
    if (s.minePlayAnswer !== undefined) audioManager.setMinePlayAnswer(Boolean(s.minePlayAnswer));
}

function applyPopupBackdropBlur(val = settings?.popupBackdropBlur) {
    const num = Number(val);
    const px = Number.isFinite(num) ? Math.round(clamp(num, 0, 24)) : 6;
    document.documentElement.style.setProperty('--popup-backdrop-blur', `${px}px`);
}

const EDITOR_FONT_SIZE_MIN = 10;
const EDITOR_FONT_SIZE_MAX = 32;
const EDITOR_FONT_SIZE_DEFAULT = 14;

function isTextEditorVisible() {
    return Boolean(
        !isVisualMode() &&
        editorContainer &&
        editorContainer.style.display !== 'none' &&
        editorContainer.dataset.hidden !== 'true'
    );
}

function isTextEditorFocused() {
    return isTextEditorVisible() && document.activeElement === editorInput;
}

let _editorZoomAnnounceRafId = null;

function announceEditorFontSize(px) {
    if (!editorZoomStatus) return;
    if (_editorZoomAnnounceRafId !== null) {
        cancelAnimationFrame(_editorZoomAnnounceRafId);
        _editorZoomAnnounceRafId = null;
    }
    editorZoomStatus.textContent = '';
    _editorZoomAnnounceRafId = requestAnimationFrame(() => {
        _editorZoomAnnounceRafId = null;
        editorZoomStatus.textContent = t('a11y.editorFontSizeStatus', { size: px });
    });
}

function applyEditorFontSize(val = settings?.editorFontSize) {
    const num = Number(val);
    const px = Number.isFinite(num)
        ? Math.round(clamp(num, EDITOR_FONT_SIZE_MIN, EDITOR_FONT_SIZE_MAX))
        : EDITOR_FONT_SIZE_DEFAULT;
    document.documentElement.style.setProperty('--editor-font-size', `${px / 16}rem`);
    virtualHighlightLayer?.invalidateMetrics?.();
    virtualHighlightLayer?.refreshViewport?.();
    editorHighlightOverlay?.invalidateText?.({ clearRects: true });
    if (editorInput && highlightLayer) {
        syncHighlightLayerScroll();
    }
    if (typeof updateCurrentNoteHighlight === 'function') {
        updateCurrentNoteHighlight(true);
    }
    if (typeof updateUnfocusedSelectionHighlight === 'function') {
        updateUnfocusedSelectionHighlight(true);
    }
    editorAutocomplete?.refresh?.();
    return px;
}

function adjustEditorFontSize(nextSize) {
    const num = Number(nextSize);
    const clamped = Number.isFinite(num)
        ? Math.round(clamp(num, EDITOR_FONT_SIZE_MIN, EDITOR_FONT_SIZE_MAX))
        : EDITOR_FONT_SIZE_DEFAULT;
    settings.editorFontSize = clamped;
    appContext.setSetting('editorFontSize', clamped, true);
    applyEditorFontSize(clamped);
    saveSettingsDebounce();
    eventBus.emit(EVENTS.SETTINGS_CHANGED, { key: 'editorFontSize', value: clamped, source: 'editorZoom' });
    announceEditorFontSize(clamped);
    return clamped;
}


function applyMovieBrightness(val) {
    const raw = (val !== undefined && val !== null) ? val : settings.moviebrightness;
    const num = parseFloat(raw);
    const b = Math.max(0, 1 + 0.1875 * (isNaN(num) ? -3 : num));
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
    applyDim(editorBackgroundImage);
    applyDim(editorBackgroundVideo);
    if (secondCtx && externalWindow && typeof syncSecondWindowBackground === 'function') {
        syncSecondWindowBackground();
    }
}


let clockBpm = 60;

const previewVisible = () => (
    previewContainer.style.display !== 'none'
    && miniPreviewDock?.style.display !== 'none'
    && hideButton?.dataset.hidden !== 'true'
);

let cachedTimelineMin = 0;
let cachedTimelineMax = 100;
let cachedTimelineWidth = 300;
let lastSliderRatio = -1;
let lastSliderValue = -1;
let lastSliderUpdateTime = 0;
let lastTimelineStopRatio = -1;

const updateCachedTimelineWidth = () => {
    if (timeline && timeline.style.display !== 'none') {
        cachedTimelineWidth = timeline.clientWidth || 300;
    }
};
window.addEventListener('resize', updateCachedTimelineWidth, { passive: true });

const setEndtime = (e) => {
    endTime = Math.max(e + 1, audioManager.getBGMDuration() + 1);
    cachedTimelineMax = endTime + musicDelay;
    timeline.max = cachedTimelineMax;
    lastTimelineStopRatio = -1;
    updateCachedTimelineWidth();
    updateSlider(realTime, true);
};

let lastTimeCapsuleText = '';

/**
 * 更新播放控制器上方懸浮時間膠囊文字，僅於內容變化時寫入 DOM。
 * @param {number} time
 */
let lastTimeCapsuleUpdateTime = 0;
const updateTimeCapsule = (time, force = false, now = performance.now()) => {
    const capsuleMode = normalizeTimeDisplayCapsuleMode(settings.timeDisplayCapsule);
    if (!timeDisplayCapsule || (capsuleMode !== 'both' && capsuleMode !== 'time')) return;
    const minInterval = (playbackEngine?.isPlaying && !isTimelineDragging) ? 100 : 33;
    if (!force && now - lastTimeCapsuleUpdateTime < minInterval) return;
    lastTimeCapsuleUpdateTime = now;
    const clampedCurrent = Math.max(cachedTimelineMin, Math.min(cachedTimelineMax, Number(time) || 0));
    const text = `${formatCapsuleTime(clampedCurrent)} / ${formatCapsuleTime(cachedTimelineMax)}`;
    if (text !== lastTimeCapsuleText) {
        lastTimeCapsuleText = text;
        timeDisplayCapsule.textContent = text;
    }
};

/**
 * 更新播放控制器上方懸浮倍率膠囊文字。
 * @param {number} speed
 */
let lastSpeedCapsuleText = '';
const updateSpeedCapsule = (speed) => {
    if (!speedDisplayCapsule) return;
    const numericSpeed = Number(speed);
    const validSpeed = Number.isFinite(numericSpeed) && numericSpeed > 0 ? numericSpeed : 1;
    const text = `${validSpeed.toFixed(2)}x`;
    if (text !== lastSpeedCapsuleText) {
        lastSpeedCapsuleText = text;
        speedDisplayCapsule.textContent = text;
    }
    speedDisplayCapsule.classList.toggle('is-modified', text !== '1.00x');
};

let isCapsulePointerHover = false;
const setCapsulePointerHover = (next) => {
    const normalized = Boolean(next);
    if (normalized === isCapsulePointerHover) return;
    isCapsulePointerHover = normalized;
    playCapsulesContainer?.classList.toggle('is-pointer-hover', isCapsulePointerHover);
};

const applyPlayCapsuleHoverOpacity = (value) => {
    if (!playCapsulesContainer) return;
    const numeric = Number(value);
    const clamped = Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 0.25;
    playCapsulesContainer.style.setProperty('--play-capsule-hover-opacity', String(clamped));
    if (clamped >= 1) {
        setCapsulePointerHover(false);
    }
};

if (playCapsulesContainer) {
    window.addEventListener('pointermove', (e) => {
        if (playCapsulesContainer.style.display === 'none' || normalizeTimeDisplayCapsuleMode(settings.timeDisplayCapsule) === 'off') {
            setCapsulePointerHover(false);
            return;
        }
        const numeric = Number(settings.timeDisplayCapsuleHoverOpacity);
        const hoverOpacity = Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 0.25;
        if (hoverOpacity >= 1) {
            setCapsulePointerHover(false);
            return;
        }
        const rect = playCapsulesContainer.getBoundingClientRect();
        const isInside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
        setCapsulePointerHover(isInside);
    }, { passive: true });
    document.addEventListener('pointerleave', () => setCapsulePointerHover(false));
    window.addEventListener('blur', () => setCapsulePointerHover(false));
}

let isTimelineDragging = false;

const syncTimelineProgress = (time, force = false) => {
    if (!timeline) return 0;
    const min = cachedTimelineMin;
    const max = cachedTimelineMax;
    const rawRatio = Math.max(0, Math.min(1, max > min ? (time - min) / (max - min) : 0));
    const ratio = Math.round(rawRatio * 500) / 500;
    if (force || ratio !== lastTimelineStopRatio) {
        lastTimelineStopRatio = ratio;
        const thumbWidth = 16;
        const stopPos = `calc(${thumbWidth * 0.5}px + ${ratio} * (100% - ${thumbWidth}px))`;
        timeline.style.setProperty('--timeline-progress', stopPos);
    }
    return rawRatio;
};

const updateSlider = (time, force = false) => {
    const now = performance.now();
    updateTimeCapsule(time, force, now);
    if (!timeline || timeline.style.display === 'none') {
        return;
    }
    if (!force && !isTimelineDragging) {
        const minInterval = playbackEngine?.isPlaying ? 100 : 33;
        if (now - lastSliderUpdateTime < minInterval) {
            return;
        }
        if (Math.abs(time - lastSliderValue) < 0.02) {
            return;
        }
    }
    lastSliderUpdateTime = now;
    lastSliderValue = time;
    const min = cachedTimelineMin;
    const max = cachedTimelineMax;
    const ratio = Math.max(0, Math.min(1, max > min ? (time - min) / (max - min) : 0));

    // 使用快取寬度，避免在修改 DOM 後立即讀取 clientWidth 引發強制同步重排 (Forced Layout)
    const roundedRatio = Math.round(ratio * cachedTimelineWidth);
    if (force || roundedRatio !== lastSliderRatio) {
        lastSliderRatio = roundedRatio;
        if (!isTimelineDragging) {
            timeline.value = time;
        }
        syncTimelineProgress(isTimelineDragging ? parseFloat(timeline.value) : time, force);
    }
};

if (manageResourcesButton) {
    manageResourcesButton.addEventListener('click', () => {
        openResourceManager();
    });
}

function openTapBpmModal(extraOptions = {}) {
    openTapBpm({
        audioManager,
        settings,
        getMusicDelay: () => musicDelay,
        setMusicDelay: (val) => { musicDelay = val; },
        getClockBpm: () => clockBpm,
        getTimebase: () => ({
            tb1: Number(timebaseButton?.querySelector('input[name="tb1"]')?.value) || 4,
            tb2: Number(timebaseButton?.querySelector('input[name="tb2"]')?.value) || 4
        }),
        getDecodedTags: () => decodedTags,
        getDataIndexToTime: () => dataIndexToTime,
        findCommaCharIndex: (...args) => findCommaCharIndex(...args),
        updateEditorAndSave: (content, options) => updateEditorAndSave(content, options),
        offsetInput,
        offsetInputDebounce,
        editorInput,
        applyHighlight,
        inputDebounce,
        setEditorCss,
        draw,
        projSet,
        onAudioChanged: () => {
            setEndtime(endTime);
            draw();
        },
        ...extraOptions
    });
}

tapBpmButton.addEventListener('click', () => openTapBpmModal());

/**
 * 清空編輯器畫面與播放狀態，不影響資料庫內容
 */
function setDataEmpty() {
    if (playbackEngine) {
        playbackEngine.stop();
    } else {
        playButton.dataset.playing = 'false';
        playButton.children[0].innerText = "play_arrow";
        playStartTimestamp = null;
    }
    maidata = {};
    cachedChartSnapshot = null;
    nowDifficulty = 5;
    backgroundImage = null;
    backgroundVideo = null;
    revokeBlobUrls();
    getres('');
    applyHighlight('');
    musicDelay = 0;
    playbackEngine?.setTime(0);
    cachedTimelineMax = 1;
    timeline.max = cachedTimelineMax;
    timeline.value = 0;
    updateSlider(0, true);
    offsetInput.value = 0;
    editorInput.value = '';
    // 清除編輯歷史（新譜面應該重新開始）
    undoStack = [];
    redoStack = [];
    historyMap = {};
    lastEditorValue = '';
    updateUndoRedoUI();
    audioManager.removeBackgroundMusic().catch(() => { });
    changeDifficulty.value = nowDifficulty;
    updateDifficultyIndicators();
    editorBackgroundImage.src = "";
    editorBackgroundImage.style.display = 'none';
    editorBackgroundVideo.src = "";
    editorBackgroundVideo.style.display = 'none';
    applyMovieBrightness(settings.moviebrightness);
    renderer?.clearJudgeEffects();
    renderer?.clearHitEffects();
}

fetchFromMainoteButton.addEventListener('click', () => {
    openMainoteFetcher(getProjectImportCtx());
});

const PROP_TAG_STICKY_RE = /<[A-Za-z]+\*[^>]*>/y;

// 以逗號切分，支援 Simai 新語法（多行註解、單行註解、屬性標籤 <SIZE*(1.5,2)> 等內部的逗號不分割，且完整保留所有字元）
const splitSimaiPreservingAll = (text) => {
    if (!text) return [];
    const out = [];
    let segStart = 0;
    let inBracket = 0;
    let inParen = 0;
    let inBrace = 0;
    const len = text.length;

    for (let i = 0; i < len;) {
        const code = text.charCodeAt(i);

        // 1. 單行註解 || 與多行註解 |* ... *|
        if (code === 124 /* | */) {
            const nextCode = text.charCodeAt(i + 1);
            if (nextCode === 124 /* | */) {
                i += 2;
                while (i < len) {
                    const nc = text.charCodeAt(i);
                    if (nc === 10 || nc === 13) break;
                    i++;
                }
                if (i < len && text.charCodeAt(i) === 13) {
                    i++;
                    if (i < len && text.charCodeAt(i) === 10) i++;
                } else if (i < len && text.charCodeAt(i) === 10) {
                    i++;
                }
                continue;
            }
            if (nextCode === 42 /* * */) {
                const closeIdx = text.indexOf('*|', i + 2);
                i = closeIdx === -1 ? len : closeIdx + 2;
                continue;
            }
        }

        // 3. 屬性標籤 <[A-Za-z]+\*[^>]*>：使用 sticky RegExp 零切片比對
        if (code === 60 /* < */) {
            PROP_TAG_STICKY_RE.lastIndex = i;
            const propMatch = PROP_TAG_STICKY_RE.exec(text);
            if (propMatch) {
                i += propMatch[0].length;
                continue;
            }
        }

        // 4. 括號巢狀層級追蹤
        if (code === 91 /* [ */) inBracket++;
        else if (code === 93 /* ] */) { if (inBracket > 0) inBracket--; }
        else if (code === 40 /* ( */) inParen++;
        else if (code === 41 /* ) */) { if (inParen > 0) inParen--; }
        else if (code === 123 /* { */) inBrace++;
        else if (code === 125 /* } */) { if (inBrace > 0) inBrace--; }

        // 5. 頂層逗號分隔符
        if (code === 44 /* , */ && inBracket === 0 && inParen === 0 && inBrace === 0) {
            out.push(text.slice(segStart, i));
            i++;
            segStart = i;
            continue;
        }

        i++;
    }

    out.push(text.slice(segStart));
    return out;
};

const DECODE_BASE_OFFSET = 0;

/** 解碼出目前 notes 的文字與參數，供無理檢測在背景重新解碼 */
let decodedSource = null;

/**
 * 套用解碼結果至主線程狀態與渲染器
 */
function applyDecodeResult(result, simaiDataValue, decodeOptions) {
    if (!result || result._isStale) return;
    if (result.failed) {
        simpleToast({ content: t('toast.parseError') || '解析譜面失敗，請檢查格式是否正確', type: 'error', timeout: 2000 });
        return;
    }

    notes = result.notes;
    decodedSource = { chartText: simaiDataValue, baseOffset: DECODE_BASE_OFFSET, decodeOptions };
    decodedTags = result.tags || [];
    cachedChartSnapshot = null;
    renderer?.clearJudgeEffects();
    renderer?.clearHitEffects();

    setEndtime(result.endTime);
    clockBpm = result.bpm;

    dataIndexToTime = result.indexToTime || [];

    playScoreRes = buildPlayScoreRes(result.notesCounts);
    rawData = splitSimaiPreservingAll(simaiDataValue);
    updateRawCharOffsets(simaiDataValue);
    lastCursorIndex = -1;

    // 預先計算二分搜尋結構與前綴和，確保播放無冷啟動延遲
    simaiLogicControler.prepare(notes, playScoreRes);
    simPlayCheckController.invalidateNotes(notes, globalTime, audioManager);
    audioManager?.invalidateRenderedSfx?.();
    if (playbackEngine?.isPlaying && !simPlayCheckController.enabled) {
        playbackEngine.syncRenderedSfx();
    }

    const syntaxCheckEnabled = settings.enableSyntaxCheck !== false;
    errors = syntaxCheckEnabled ? (result.errors || []) : [];
    errorPositions = syntaxCheckEnabled ? (result.errorPositions || []) : [];
    errorItems = syntaxCheckEnabled ? (result.errorItems || []) : [];
    warnings = syntaxCheckEnabled ? (result.warnings || []) : [];
    warningPositions = syntaxCheckEnabled ? (result.warningPositions || result.errpositions || []) : [];
    warningPositionsConst = warningPositions;
    warningItems = syntaxCheckEnabled ? (result.warningItems || []) : [];

    clearImpossibleDiagnostics({ redraw: false });
    updateDiagnosticBadge(errors.length, warnings.length, impossibleItems.length);
    if (visualEditorRenderer && typeof visualEditorRenderer.remapSelection === 'function') {
        visualEditorRenderer.remapSelection(notes);
    }
    draw();
    // 立即以 Worker/同步解析出的最新 errorPositions / warningPositions 重新繪製編輯器紅/橘底線
    applyHighlight(editorInput.value, true);
    runImpossibleCheckIfEnabled(notes);
    eventBus.emit(EVENTS.CHART_DECODED, {
        difficulty: nowDifficulty,
        noteCount: Array.isArray(notes) ? notes.length : 0
    });
}

function clearImpossibleDiagnostics({ redraw = false } = {}) {
    impossibleCheckController.cancel();
    const hadAny = impossibleItems.length > 0 || impossiblePositions.length > 0;
    impossibleItems = [];
    impossiblePositions = [];
    if (redraw) {
        updateDiagnosticBadge(errors.length, warnings.length, 0);
        if (hadAny) {
            applyHighlight(editorInput.value, true);
        }
    }
}

function runImpossibleCheckIfEnabled(targetNotes = notes, options = {}) {
    if (!settings.enableImpossibleCheck) {
        clearImpossibleDiagnostics({ redraw: Boolean(options.redrawOnDisable) });
        return;
    }
    if (!Array.isArray(targetNotes) || targetNotes.length === 0) {
        clearImpossibleDiagnostics({ redraw: true });
        return;
    }
    const unlockHoldLock = (Number(nowDifficulty) === 7) || Boolean(settings.simplayUnlockHoldLock);
    impossibleCheckController.schedule(
        {
            notes: targetNotes,
            ...decodedSource,
            settings,
            unlockHoldLock,
            delayMs: options.immediate ? 0 : undefined,
        },
        (res) => {
            if (!settings.enableImpossibleCheck || targetNotes !== notes) return;
            impossibleItems = res.items || [];
            impossiblePositions = res.positions || [];
            updateDiagnosticBadge(errors.length, warnings.length, impossibleItems.length);
            applyHighlight(editorInput.value, true);
        }
    );
}

let lastBadgeCounts = { err: 0, warn: 0, impossible: 0 };

/**
 * 依「譜面解析中」與「無理檢測中」狀態更新徽章上的解析中提示
 */
function refreshParsingIndicator() {
    if (!warnEl) return;
    const parsingGroup = warnEl.querySelector('.parsingGroup');
    const busy = isDecodeParsing || isImpossibleParsing;
    if (parsingGroup) {
        parsingGroup.style.display = busy ? 'inline-flex' : 'none';
    }
    const { err, warn, impossible } = lastBadgeCounts;
    warnEl.style.visibility = (busy || err > 0 || warn > 0 || impossible > 0) ? 'visible' : 'hidden';
}

function updateDiagnosticBadge(errCount, warnCount, impossibleCount = impossibleItems.length) {
    if (!warnEl) return;
    lastBadgeCounts = { err: errCount, warn: warnCount, impossible: impossibleCount };
    const errGroup = warnEl.querySelector('.errGroup');
    const warnGroup = warnEl.querySelector('.warnGroup');
    const impossibleGroup = warnEl.querySelector('.impossibleGroup');
    const errCountEl = warnEl.querySelector('.errCount');
    const warnCountEl = warnEl.querySelector('.warnCount');
    const impossibleCountEl = warnEl.querySelector('.impossibleCount');

    if (errGroup && errCountEl) {
        errGroup.style.display = errCount > 0 ? 'inline-flex' : 'none';
        errCountEl.textContent = errCount;
    }
    if (warnGroup && warnCountEl) {
        warnGroup.style.display = warnCount > 0 ? 'inline-flex' : 'none';
        warnCountEl.textContent = warnCount;
    }
    if (impossibleGroup && impossibleCountEl) {
        impossibleGroup.style.display = impossibleCount > 0 ? 'inline-flex' : 'none';
        impossibleCountEl.textContent = impossibleCount;
    }

    refreshParsingIndicator();
}

function escapeDiagHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatDiagnosticItem(item, fallbackText) {
    if (!item || !item.code) return fallbackText || '';
    const params = { ...(item.params || {}) };
    if (item.reasonCode) {
        params.reason = t(item.reasonCode, item.reasonParams || {});
    }
    return t(item.code, params);
}

function getSnippetAtCommaIndex(text, commaIndex) {
    if (!text || typeof commaIndex !== 'number' || !Number.isFinite(commaIndex) || commaIndex < 0) return '';
    const start = findCommaCharIndex(text, commaIndex);
    const next = findCommaCharIndex(text, commaIndex + 1);
    const end = next > start ? next : text.length;
    return text.slice(start, end).replace(/,\s*$/, '').replace(/\s+/g, ' ').trim();
}

function getDiagnosticDisplayParts(item, fallbackText, errpos, level, editorText) {
    let reason = '';
    if (level === 'impossible' && item?.reasonCode) {
        reason = t(item.reasonCode, item.reasonParams || {});
    } else {
        reason = formatDiagnosticItem(item, fallbackText);
    }

    let snippet = item?.snippet !== undefined
        ? String(item.snippet).replace(/\s+/g, ' ').trim()
        : '';
    if (!snippet && typeof errpos === 'number' && Number.isFinite(errpos)) {
        snippet = getSnippetAtCommaIndex(editorText, errpos);
    }
    if (!snippet && item?.params) {
        snippet = String(
            item.params.slide
            ?? item.params.note
            ?? item.params.tag
            ?? item.params.value
            ?? ''
        ).replace(/\s+/g, ' ').trim();
    }
    if (!snippet) {
        snippet = '—';
    }
    return { reason, snippet };
}

/**
 * 譜面解析進入點：支援 Web Worker 背景非同步解析與主線程同步降級
 */
let decodeParseSeq = 0;
const getres = async (simaiDataValue, options = {}) => {
    renderer?.clearJudgeEffects();
    renderer?.clearHitEffects();

    const decodeOpts = { enableSyntaxCheck: settings.enableSyntaxCheck !== false, ...options };
    const myDecodeSeq = ++decodeParseSeq;
    isDecodeParsing = true;
    refreshParsingIndicator();
    try {
        return await getresInner(simaiDataValue, options, decodeOpts);
    } finally {
        if (myDecodeSeq === decodeParseSeq) {
            isDecodeParsing = false;
            refreshParsingIndicator();
        }
    }
};

const getresInner = async (simaiDataValue, options, decodeOpts) => {

    // 若指定同步或 Worker 不可用，直接同步解析 (維持最高相容性)
    if (options.sync || !decodeWorkerManager.isAvailable()) {
        try {
            const result = decodeWorkerManager.decodeSync(simaiDataValue, DECODE_BASE_OFFSET, decodeOpts);
            applyDecodeResult(result, simaiDataValue, decodeOpts);
            return result;
        } catch (e) {
            console.error("解析失敗", e);
            return null;
        }
    }

    // 預設採用背景 Worker 非同步解析，主線程 0 卡頓
    try {
        const result = await decodeWorkerManager.decodeAsync(simaiDataValue, DECODE_BASE_OFFSET, decodeOpts);
        applyDecodeResult(result, simaiDataValue, decodeOpts);
        return result;
    } catch (e) {
        console.error("Worker 解析失敗，降級同步解析", e);
        try {
            const fallbackResult = decodeWorkerManager.decodeSync(simaiDataValue, DECODE_BASE_OFFSET, decodeOpts);
            applyDecodeResult(fallbackResult, simaiDataValue, decodeOpts);
            return fallbackResult;
        } catch (err) {
            console.error("同步解析降級亦失敗", err);
            return null;
        }
    }
};

warnEl.addEventListener('click', () => {
    const editorText = editorInput?.value || '';
    const buildDiagnosticRows = (items, fallbackList, posList, level, emptyKey) => {
        const len = Math.max(items.length, fallbackList.length);
        if (len === 0) {
            return `<div class="diagnostic-empty"><span class="material-symbols-outlined" translate="no">check_circle</span><span>${escapeDiagHtml(t(emptyKey))}</span></div>`;
        }
        const rows = [];
        const cls = level === 'error'
            ? 'warning-item is-error'
            : (level === 'impossible' ? 'warning-item is-impossible' : 'warning-item is-warning');
        for (let i = 0; i < len; i++) {
            const item = items[i];
            const errpos = item?.errpos !== undefined ? item.errpos : posList[i];
            const timeVal = (typeof item?.time === 'number' && Number.isFinite(item.time)) ? item.time : null;
            const { reason, snippet } = getDiagnosticDisplayParts(item, fallbackList[i], errpos, level, editorText);
            const titleText = escapeDiagHtml(snippet && snippet !== '—' ? `${reason}\n${snippet}` : reason);
            const bodyHtml = `<div class="diag-row-body"><div class="diag-row-reason">${escapeDiagHtml(reason)}</div><div class="diag-row-snippet">${escapeDiagHtml(snippet)}</div></div>`;
            const hasPos = errpos !== undefined && errpos !== null;
            const dataAttrs = [
                hasPos ? `data-errpos="${errpos}"` : '',
                timeVal !== null ? `data-time="${timeVal}"` : '',
            ].filter(Boolean).join(' ');
            if (hasPos || timeVal !== null) {
                rows.push(`<div class="${cls} is-clickable" ${dataAttrs} title="${titleText}">${bodyHtml}</div>`);
            } else {
                rows.push(`<div class="${cls}" title="${titleText}">${bodyHtml}</div>`);
            }
        }
        return rows.join('');
    };

    const impossibleEnabled = Boolean(settings.enableImpossibleCheck);
    const defaultTab = errors.length > 0
        ? 'error'
        : (warnings.length > 0 ? 'warning' : (impossibleEnabled ? 'impossible' : 'warning'));
    const errorsTabLabel = escapeDiagHtml(t('popup.warning.errorsTab', { count: errors.length }));
    const warningsTabLabel = escapeDiagHtml(t('popup.warning.warningsTab', { count: warnings.length }));
    const impossibleTabLabel = escapeDiagHtml(t('popup.warning.impossibleTab', { count: impossibleItems.length }));
    const errorRowsHTML = buildDiagnosticRows(errorItems, errors, errorPositions, 'error', 'popup.warning.emptyErrors');
    const warningRowsHTML = buildDiagnosticRows(warningItems, warnings, warningPositionsConst, 'warning', 'popup.warning.emptyWarnings');
    // 無理分頁常駐顯示；檢測未開啟時以提示取代「沒有偵測到」，避免誤認為已通過檢測
    const impossibleRowsHTML = impossibleEnabled
        ? buildDiagnosticRows(impossibleItems, [], impossiblePositions, 'impossible', 'popup.warning.emptyImpossible')
        : `<div class="diagnostic-empty is-disabled"><span class="material-symbols-outlined" translate="no">shield_question</span><span>${escapeDiagHtml(t('popup.warning.impossibleDisabled'))}</span></div>`;

    const contentHTML =
        `<div class="diagnostic-popup">` +
        `<div class="pm-tab-bar diagnostic-tabs" role="tablist">` +
        `<button type="button" class="pm-tab-btn diagnostic-tab is-error${defaultTab === 'error' ? ' pm-tab-btn--active' : ''}" data-tab="error" role="tab" aria-selected="${defaultTab === 'error'}">` +
        `<span class="material-symbols-outlined errIcon" translate="no">dangerous</span>` +
        `<span>${errorsTabLabel}</span>` +
        `</button>` +
        `<button type="button" class="pm-tab-btn diagnostic-tab is-warning${defaultTab === 'warning' ? ' pm-tab-btn--active' : ''}" data-tab="warning" role="tab" aria-selected="${defaultTab === 'warning'}">` +
        `<span class="material-symbols-outlined warnIcon" translate="no">warning</span>` +
        `<span>${warningsTabLabel}</span>` +
        `</button>` +
        `<button type="button" class="pm-tab-btn diagnostic-tab is-impossible${defaultTab === 'impossible' ? ' pm-tab-btn--active' : ''}" data-tab="impossible" role="tab" aria-selected="${defaultTab === 'impossible'}">` +
        `<span class="material-symbols-outlined impossibleIcon" translate="no">shield_question</span>` +
        `<span>${impossibleTabLabel}</span>` +
        `</button>` +
        `</div>` +
        `<div class="diagnostic-tab-panels">` +
        `<div class="diagnostic-panel${defaultTab === 'error' ? ' active' : ''}" data-panel="error" role="tabpanel">${errorRowsHTML}</div>` +
        `<div class="diagnostic-panel${defaultTab === 'warning' ? ' active' : ''}" data-panel="warning" role="tabpanel">${warningRowsHTML}</div>` +
        `<div class="diagnostic-panel${defaultTab === 'impossible' ? ' active' : ''}" data-panel="impossible" role="tabpanel">${impossibleRowsHTML}</div>` +
        `</div>` +
        `</div>`;

    const popupCtx = popupWindow({
        title: t('popup.warning.title'),
        content: contentHTML,
        width: 440,
    });

    popupCtx.elements.content.addEventListener('click', (e) => {
        const tabBtn = e.target.closest('.diagnostic-tab');
        if (tabBtn) {
            const targetTab = tabBtn.dataset.tab;
            const root = popupCtx.elements.content;
            root.querySelectorAll('.diagnostic-tab').forEach(btn => {
                const isActive = btn.dataset.tab === targetTab;
                btn.classList.toggle('pm-tab-btn--active', isActive);
                btn.setAttribute('aria-selected', String(isActive));
            });
            root.querySelectorAll('.diagnostic-panel').forEach(panel => {
                panel.classList.toggle('active', panel.dataset.panel === targetTab);
            });
            return;
        }

        const item = e.target.closest('.warning-item.is-clickable');
        if (item) {
            // 需先關閉彈窗解除背景 inert，編輯器才能取得焦點
            popupCtx.close();
            const errpos = parseInt(item.dataset.errpos, 10);
            if (!isNaN(errpos)) {
                const charIdx = findCommaCharIndex(editorInput.value, errpos);
                editorInput.selectionStart = charIdx;
                editorInput.selectionEnd = charIdx;
                editorInput.focus();
            }
            const targetTime = parseFloat(item.dataset.time);
            if (Number.isFinite(targetTime)) {
                seekToTime(targetTime);
                if (simPlayCheckController.enabled) {
                    simPlayCheckController.onSeekOrReset(globalTime, audioManager, { forceReset: true });
                    draw();
                }
            }
        }
    });
});

const offsetInputDebounce = debounce(() => {
    cachedTimelineMax = endTime + musicDelay;
    timeline.max = cachedTimelineMax;
    updateSlider(realTime);

    globalTime = realTime - musicDelay;

    if (playButton.dataset.playing === 'true') {
        playbackEngine?.resyncPlaybackAudio?.(); // 調整音樂與預渲染音效偏移位置，讓它與節拍更貼合
    }
    maidata.first = musicDelay;
    saveMaidata();
    draw();
}, 500);

function saveMaidataImmediate() {
    if (appContext.state.isClearingAllData) return Promise.resolve();
    if (!maidata) return Promise.resolve();
    if (currentProjectId && !isCurrentProjectReplacing()) {
        const name = maidata?.title || null;
        projectTouch(currentProjectId).catch(() => { });
        if (name) projectUpdateName(currentProjectId, name).catch(() => { });
    }

    cachedChartSnapshot = null;
    eventBus.emit(EVENTS.MAIDATA_CHANGED, { ...maidata });

    return projSet('maidata', maidata).catch((error) => {
        console.error("儲存maidata到IndexedDB失敗:", error);
    });
}

const saveMaidata = debounce(() => saveMaidataImmediate(), 500);

const inputDebounce = (() => {
    let timer = null;
    const runInputUpdate = () => {
        // 記錄歷史 (diff)
        recordEditorHistory();
        const value = editorInput.value;
        // 解析 Note 邏輯
        getres(value);
        applyHighlight(value);
        maidata["inote_" + nowDifficulty] = value;
        updateDifficultyIndicators();
        saveMaidata();
    };

    const debounced = () => {
        if (timer) clearTimeout(timer);
        const parsedDelay = Number(settings.inputDebounceTime);
        const delay = Number.isFinite(parsedDelay) ? Math.max(0, parsedDelay) : 800;
        timer = setTimeout(() => {
            timer = null;
            runInputUpdate();
        }, delay);
    };

    debounced.cancel = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
    };

    debounced.flush = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
            runInputUpdate();
        }
    };

    return debounced;
})();

function setElementDisplay(element, visible, value = 'block') {
    element.style.display = visible ? value : 'none';
}

let currentCanvasAnimation = null;
let currentCanvasSyncRafId = null;

function stopCanvasSyncResize() {
    if (currentCanvasSyncRafId !== null) {
        cancelAnimationFrame(currentCanvasSyncRafId);
        currentCanvasSyncRafId = null;
    }
}

function animateCanvasWidth(visible, prevCanvasRect = null, wasCanvasHidden = false) {
    stopCanvasSyncResize();
    if (currentCanvasAnimation) {
        currentCanvasAnimation.cancel();
        currentCanvasAnimation = null;
    }

    if (!isInitComplete) {
        applyCanvasContainerAspectRatio();
        resize(true);
        return;
    }

    const direction = normalizeLayoutDirection(settings.layoutDirection);
    const swapped = Boolean(settings.panelSwapped);
    const targetRatio = settings.splitRatio ?? 0.5;
    const effectiveRatio = (visible && canvasSnapped) ? 0 : targetRatio;
    const aspectRatio = settings?.canvasAspectRatio || 'auto';
    const ws = getWorkspaceRect();

    const startFrame = (!wasCanvasHidden && prevCanvasRect && prevCanvasRect.width > 0 && prevCanvasRect.height > 0)
        ? {
            left: `${prevCanvasRect.left - ws.appLeft}px`,
            top: `${prevCanvasRect.top - ws.appTop}px`,
            width: `${prevCanvasRect.width}px`,
            height: `${prevCanvasRect.height}px`,
        }
        : computeCanvasAnimationRect({
            direction,
            swapped,
            visible: true,
            splitRatio: 0,
            workspaceRect: ws,
            aspectRatio,
        });

    const endFrame = computeCanvasAnimationRect({
        direction,
        swapped,
        visible,
        splitRatio: effectiveRatio,
        workspaceRect: ws,
        aspectRatio,
    });

    const canvasAnimation = canvasContainer.animate(
        [startFrame, endFrame],
        { duration: 400, fill: 'forwards', easing: 'ease' }
    );
    currentCanvasAnimation = canvasAnimation;

    let animationRunning = true;
    const throttledResize = throttle(() => resize(false), 16); // 限制每 16ms 最多调用一次（约 60fps）

    const stopSync = () => {
        animationRunning = false;
        stopCanvasSyncResize();
    };

    function syncResize() {
        if (!animationRunning || currentCanvasAnimation !== canvasAnimation) return;
        throttledResize();
        if (animationRunning && currentCanvasAnimation === canvasAnimation) {
            currentCanvasSyncRafId = requestAnimationFrame(syncResize);
        }
    }

    canvasAnimation.oncancel = () => {
        stopSync();
        if (currentCanvasAnimation === canvasAnimation) {
            currentCanvasAnimation = null;
        }
    };

    canvasAnimation.onfinish = () => {
        stopSync();
        if (currentCanvasAnimation === canvasAnimation) {
            currentCanvasAnimation = null;
        }
        canvasAnimation.cancel();
        applyCanvasContainerAspectRatio();
        if (visible && canvasSnapped) {
            noRender = true;
            canvasContainer.style.display = 'none';
        }
        resize(true);
    };

    syncResize();
}
let currentEditorAnimation = null;
let currentSplitterAnimation = null;

function animateEditorContainer(visible) {
    if (!editorContainer) return;

    let interruptedEditorTransform = null;
    if (currentEditorAnimation) {
        const computed = window.getComputedStyle(editorContainer).transform;
        if (computed && computed !== 'none') {
            interruptedEditorTransform = computed;
        }
        currentEditorAnimation.cancel();
        currentEditorAnimation = null;
    }

    let interruptedSplitterTransform = null;
    if (currentSplitterAnimation) {
        if (panelSplitter) {
            const computedS = window.getComputedStyle(panelSplitter).transform;
            if (computedS && computedS !== 'none') {
                interruptedSplitterTransform = computedS;
            }
        }
        currentSplitterAnimation.cancel();
        currentSplitterAnimation = null;
    }

    // 初始化尚未完成時，不播放過渡動畫，直接靜態設定
    if (!isInitComplete) {
        setElementDisplay(editorContainer, visible);
        if (panelSplitter) {
            setElementDisplay(panelSplitter, visible);
            panelSplitter.style.transform = '';
        }
        editorContainer.style.transform = '';
        return;
    }

    // 編輯器已處於收合狀態且無進行中動畫時，避免再次觸發「顯示後滑出」
    if (!visible && !interruptedEditorTransform && editorContainer.style.display === 'none') {
        setElementDisplay(editorContainer, false);
        editorContainer.style.transform = '';
        if (panelSplitter) {
            setElementDisplay(panelSplitter, false);
            panelSplitter.style.transform = '';
        }
        return;
    }

    setElementDisplay(editorContainer, true);
    if (panelSplitter) {
        setElementDisplay(panelSplitter, true);
    }

    const direction = normalizeLayoutDirection(settings.layoutDirection);
    const isVertical = direction === LAYOUT_DIRECTIONS.VERTICAL;
    const ws = getWorkspaceRect();
    const effectiveRatio = canvasSnapped ? 0 : (settings.splitRatio ?? 0.5);
    const fallbackSize = (isVertical ? ws.height : ws.width) * (1 - effectiveRatio);
    const editorSizePx = (isVertical ? editorContainer.offsetHeight : editorContainer.offsetWidth) || fallbackSize;

    const slideAnim = computeEditorSlideAnimation({
        direction,
        swapped: Boolean(settings.panelSwapped),
        visible,
        editorSizePx,
    });

    const editorStart = interruptedEditorTransform ?? slideAnim.editorStart;
    const splitterStart = interruptedSplitterTransform ?? slideAnim.splitterStart;
    const editorEnd = slideAnim.editorEnd;
    const splitterEnd = slideAnim.splitterEnd;

    currentEditorAnimation = editorContainer.animate(
        [
            { transform: editorStart },
            { transform: editorEnd }
        ],
        { duration: 400, fill: 'forwards', easing: 'ease' }
    );

    if (panelSplitter) {
        currentSplitterAnimation = panelSplitter.animate(
            [
                { transform: splitterStart },
                { transform: splitterEnd }
            ],
            { duration: 400, fill: 'forwards', easing: 'ease' }
        );
    }

    currentEditorAnimation.onfinish = () => {
        currentEditorAnimation?.cancel();
        currentEditorAnimation = null;
        if (!visible) {
            setElementDisplay(editorContainer, false);
        }
        editorContainer.style.transform = '';
        draw();
    };

    if (panelSplitter) {
        currentSplitterAnimation.onfinish = () => {
            currentSplitterAnimation?.cancel();
            currentSplitterAnimation = null;
            if (!visible) {
                setElementDisplay(panelSplitter, false);
            }
            panelSplitter.style.transform = '';
        };
    }
}


function getDPR(win = window) {
    return resolveRenderDPR(settings, win);
}

function ensureVisualEditorContext() {
    if (!visualCtx) {
        visualCtx = visualEditor.getContext('2d');
    }
    return visualCtx;
}

function resizeVisualEditor(force = false) {
    if (!editorContainer || !visualEditorRenderer) return false;
    const dpr = getDPR();
    const changed = visualEditorRenderer.resize(editorContainer.clientWidth, editorContainer.clientHeight, dpr, force);
    if (changed) draw();
    return changed;
}

function resizePreviewCanvas(force = false) {
    if (!previewContainer || !previewRender) return false;
    const dpr = getDPR();
    return previewRender.resize(previewContainer.clientWidth, previewContainer.clientHeight, dpr, force);
}

function setPlaybackSpeed(speed, { skipSave = false } = {}) {
    typeof speed === 'string' && (speed = parseFloat(speed));
    speed = clamp(speed, 0.01, 4); // 限制速度在 0.01x 到 4x 之間
    const playing = playButton.dataset.playing === 'true';

    settings.playbackSpeed = speed;
    editorSync?.sendSpeed(speed);
    if (speedPopoverInput && document.activeElement !== speedPopoverInput) {
        speedPopoverInput.value = `${speed.toFixed(2)}x`;
    }
    updateSpeedCapsule(speed);

    audioManager.setPlaybackRate(speed);
    if (playing) {
        playbackEngine?.resyncPlaybackAudio?.();
    }
    if (editorBackgroundVideo.src) {
        editorBackgroundVideo.playbackRate = speed;
    }
    if (!skipSave) {
        saveSettingsDebounce();
    }
}


let _lastProgrammaticScrollTop = null;
function syncHighlightLayerScroll() {
    const scrollTop = editorInput.scrollTop;
    const scrollLeft = editorInput.scrollLeft;
    if (
        _lastProgrammaticScrollTop !== null &&
        Math.abs(scrollTop - _lastProgrammaticScrollTop) < 0.5 &&
        highlightLayer.scrollTop === scrollTop
    ) {
        _lastProgrammaticScrollTop = null;
        return;
    }
    _lastProgrammaticScrollTop = null;
    _cachedEditorScrollTop = scrollTop;
    // 同步捲動位置與可視切片，消除 rAF 延遲 1 幀導致的視覺脫節
    highlightLayer.scrollTop = scrollTop;
    highlightLayer.scrollLeft = scrollLeft;
    virtualHighlightLayer.refreshViewport(scrollTop, highlightLayer.clientHeight);
    editorHighlightOverlay.render();
}

const getClampedMiniPreviewHeight = (rawHeight = settings.miniPreviewHeight) => {
    const parsed = Number(rawHeight);
    const base = Number.isFinite(parsed) ? parsed : DEFAULT_MINI_PREVIEW_HEIGHT;
    const winH = (typeof window !== 'undefined' && window.innerHeight > 0) ? window.innerHeight : 900;
    const viewportCap = Math.max(MIN_MINI_PREVIEW_HEIGHT, Math.floor(winH * 0.45));
    const maxAllowed = Math.min(MAX_MINI_PREVIEW_HEIGHT, viewportCap);
    return Math.round(clamp(base, MIN_MINI_PREVIEW_HEIGHT, maxAllowed));
};

const applyMiniPreviewHeight = (rawHeight = settings.miniPreviewHeight) => {
    const h = getClampedMiniPreviewHeight(rawHeight);
    const rootStyle = document.documentElement.style;
    const collapsedPx = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--const-collapsed-playControls-height')) || 90;
    rootStyle.setProperty('--mini-preview-height', `${h}px`);
    rootStyle.setProperty('--const-max-playControls-height', `${collapsedPx + h}px`);
    if (previewHeightResizer) {
        const winH = (typeof window !== 'undefined' && window.innerHeight > 0) ? window.innerHeight : 900;
        const maxAllowed = Math.min(MAX_MINI_PREVIEW_HEIGHT, Math.max(MIN_MINI_PREVIEW_HEIGHT, Math.floor(winH * 0.45)));
        previewHeightResizer.setAttribute('aria-valuemin', String(MIN_MINI_PREVIEW_HEIGHT));
        previewHeightResizer.setAttribute('aria-valuemax', String(maxAllowed));
        previewHeightResizer.setAttribute('aria-valuenow', String(h));
    }
    return h;
};

const normalizeMiniPreviewPosition = (pos) => (pos === 'top' ? 'top' : 'bottom');

function syncMiniPreviewLayout({
    isVisual = (isVisualMode() && editorContainer?.dataset?.hidden !== 'true'),
    isPlayHidden = (hideButton?.dataset.hidden === 'true')
} = {}) {
    const isTop = normalizeMiniPreviewPosition(settings?.miniPreviewPosition) === 'top';
    const clampedH = applyMiniPreviewHeight(settings?.miniPreviewHeight);
    const shouldHidePreview = isPlayHidden || isVisual || settings?.showMiniPreview === false;

    if (miniPreviewDock) {
        miniPreviewDock.classList.toggle('is-top', isTop);
        miniPreviewDock.style.display = shouldHidePreview ? 'none' : '';
    }
    if (previewContainer) {
        previewContainer.style.display = shouldHidePreview ? 'none' : 'block';
    }
    if (previewHeightResizer) {
        previewHeightResizer.style.display = shouldHidePreview ? 'none' : '';
    }
    if (previewHeightPositionBtn) {
        previewHeightPositionBtn.setAttribute('aria-pressed', String(isTop));
        const iconEl = previewHeightPositionBtn.querySelector('.preview-position-icon');
        if (iconEl) {
            iconEl.textContent = isTop ? 'vertical_align_bottom' : 'vertical_align_top';
        }
    }

    const rootComputed = window.getComputedStyle(document.documentElement);
    const rootStyle = document.documentElement.style;
    const collapsedH = rootComputed.getPropertyValue('--const-collapsed-playControls-height');
    const maxH = rootComputed.getPropertyValue('--const-max-playControls-height');

    if (isPlayHidden) {
        rootStyle.setProperty('--top-preview-height', '0px');
        rootStyle.setProperty('--playControls-height', '0px');
    } else if (shouldHidePreview) {
        rootStyle.setProperty('--top-preview-height', '0px');
        rootStyle.setProperty('--playControls-height', collapsedH);
    } else if (isTop) {
        rootStyle.setProperty('--top-preview-height', `${clampedH}px`);
        rootStyle.setProperty('--playControls-height', collapsedH);
    } else {
        rootStyle.setProperty('--top-preview-height', '0px');
        rootStyle.setProperty('--playControls-height', maxH);
    }
    return { isTop, clampedH, shouldHidePreview };
}

const setEditorCss = (visible = null) => {
    // 同步捲動永遠執行（透過 rAF 批次處理，避免頻繁 layout thrash）
    syncHighlightLayerScroll();

    const prevMiniHeight = document.documentElement.style.getPropertyValue('--mini-preview-height');
    const appliedMiniHeight = applyMiniPreviewHeight(settings.miniPreviewHeight);
    syncPanelLockUI();

    timeline.style.display = settings.globalTimeline ? 'block' : 'none';
    if (previewZoomContainer) {
        previewZoomContainer.dataset.position = settings.miniPreviewZoomPosition === 'right' ? 'right' : 'left';
    }
    if (playCapsulesContainer) {
        const pos = settings.timeDisplayCapsulePosition;
        playCapsulesContainer.dataset.position = (pos === 'left' || pos === 'right') ? pos : 'center';
        applyPlayCapsuleHoverOpacity(settings.timeDisplayCapsuleHoverOpacity);
        const capsuleMode = normalizeTimeDisplayCapsuleMode(settings.timeDisplayCapsule);
        const showTime = capsuleMode === 'both' || capsuleMode === 'time';
        const showSpeed = capsuleMode === 'both' || capsuleMode === 'speed';
        const showCapsule = hideButton.dataset.hidden !== 'true' && (showTime || showSpeed);
        playCapsulesContainer.style.display = showCapsule ? '' : 'none';
        if (timeDisplayCapsule) timeDisplayCapsule.style.display = showTime ? '' : 'none';
        if (speedDisplayCapsule) speedDisplayCapsule.style.display = showSpeed ? '' : 'none';
        if (showCapsule) {
            if (showTime) updateTimeCapsule(playbackEngine?.realTime ?? realTime);
            if (showSpeed) updateSpeedCapsule(settings.playbackSpeed);
        } else {
            setCapsulePointerHover(false);
        }
    }
    if (visible === null) {
        if (hideButton.dataset.hidden !== 'true') {
            const prevDisplay = previewContainer.style.display;
            const prevIsTop = Boolean(miniPreviewDock?.classList.contains('is-top'));
            const { isTop, clampedH, shouldHidePreview } = syncMiniPreviewLayout({
                isVisual: (isVisualMode() && editorContainer?.dataset?.hidden !== 'true'),
                isPlayHidden: false
            });
            if (prevDisplay !== previewContainer.style.display || prevIsTop !== isTop || (!shouldHidePreview && prevMiniHeight !== `${clampedH}px`)) {
                resize();
            }
        }
        return;
    }

    const visualMode = isVisualMode();
    const editorVisible = visible && !visualMode;
    const visualVisible = visible && visualMode;
    const isHidden = hideButton.dataset.hidden === 'true';

    // 必須在修改 body class、canvas display 與 playControls 高度前擷取畫布目前幾何尺寸，供動畫 startFrame 使用
    const wasCanvasHidden = canvasContainer.style.display === 'none';
    const prevCanvasRect = !wasCanvasHidden ? canvasContainer.getBoundingClientRect() : null;
    const wasEditorHidden = !editorContainer || editorContainer.style.display === 'none';

    if (visible) {
        setElementDisplay(editorInput, editorVisible);
        setElementDisplay(highlightLayer, editorVisible);
        setElementDisplay(editorHighlightCanvas, editorVisible);
        setElementDisplay(visualEditor, visualVisible);
        if (visualVisible) {
            resizeVisualEditor();
        }
        if (editorVisible) {
            virtualHighlightLayer.refreshViewport();
            editorHighlightOverlay.invalidateLayout();
            editorHighlightOverlay.render();
        }
        if (visualToolBarEl) {
            visualToolBarEl.style.display = visualVisible ? 'flex' : 'none';
            if (!visualVisible && visualNotePaletteEl) {
                visualNotePaletteEl.style.display = 'none';
            }
        }
    } else {
        if (visualToolBarEl) {
            visualToolBarEl.style.display = 'none';
            if (visualNotePaletteEl) {
                visualNotePaletteEl.style.display = 'none';
            }
        }
    }

    if (!visible) {
        // 當隱藏 Editor 時：Editor 隱藏，Canvas 必須顯示，分割線隱藏 (保留 canvasSnapped 狀態)
        canvasContainer.style.display = '';
        noRender = false;
        showPlayControlsBtn?.classList.add('editor-hidden');
        document.body.classList.add('editor-hidden');
    } else {
        showPlayControlsBtn?.classList.remove('editor-hidden');
        document.body.classList.remove('editor-hidden');
        // 當顯示 Editor 時：還原到目前的 Snap 狀態
        if (canvasSnapped) {
            applySnappedEditorLayout();
            setElementDisplay(panelSplitter, true);
            if (panelSplitter) panelSplitter.classList.add('snapped');
            if (!isInitComplete) {
                noRender = true;
                canvasContainer.style.display = 'none';
            } else {
                // 動畫期間保持畫布可見以便平滑收合，動畫結束後再隱藏
                noRender = false;
                canvasContainer.style.display = '';
            }
        } else {
            noRender = false;
            canvasContainer.style.display = '';
            clearSnappedEditorLayout();
            setElementDisplay(panelSplitter, true);
            if (panelSplitter) panelSplitter.classList.remove('snapped');
        }
    }

    updatePlaycontrol(visualVisible, !isHidden);

    const stayCollapsed = !visible && wasEditorHidden && !currentEditorAnimation && !currentSplitterAnimation;
    if (stayCollapsed) {
        if (editorContainer) {
            setElementDisplay(editorContainer, false);
            editorContainer.style.transform = '';
        }
        if (panelSplitter) {
            setElementDisplay(panelSplitter, false);
            panelSplitter.style.transform = '';
        }
        applyCanvasContainerAspectRatio();
        resize(true);
    } else {
        animateCanvasWidth(visible, prevCanvasRect, wasCanvasHidden);
        animateEditorContainer(visible);
    }
};

settingsButton.addEventListener('click', () => {
    openSettingsModal();
});

chartInfoButton.addEventListener('click', () => {
    openChartInfoModal();
});

// --- Undo/Redo 系統 ---
// --- Undo/Redo 系統 (使用差異 diff 儲存，避免完整字串複製) ---
let undoStack = []; // stores change objects: { start, removed, inserted }
let redoStack = [];
const maxHistorySize = 100;

const computeChange = (oldStr, newStr) => {
    if (oldStr === newStr) return null;
    let start = 0;
    const minLen = Math.min(oldStr.length, newStr.length);
    while (start < minLen && oldStr[start] === newStr[start]) start++;

    let endOld = oldStr.length - 1;
    let endNew = newStr.length - 1;
    while (endOld >= start && endNew >= start && oldStr[endOld] === newStr[endNew]) {
        endOld--;
        endNew--;
    }

    const removed = oldStr.slice(start, endOld + 1);
    const inserted = newStr.slice(start, endNew + 1);
    return { start, removed, inserted };
};

const applyChange = (text, change) => {
    if (!change) return text;
    const before = text.slice(0, change.start);
    const after = text.slice(change.start + (change.removed ? change.removed.length : 0));
    return before + (change.inserted || '') + after;
};

const invertChange = (change) => {
    if (!change) return null;
    return { start: change.start, removed: change.inserted, inserted: change.removed };
};

function updateUndoRedoUI() {
    const canUndo = Array.isArray(undoStack) && undoStack.length > 0;
    const canRedo = Array.isArray(redoStack) && redoStack.length > 0;
    if (undoButton) {
        undoButton.classList.toggle('disabled', !canUndo);
        undoButton.setAttribute('aria-disabled', String(!canUndo));
    }
    if (redoButton) {
        redoButton.classList.toggle('disabled', !canRedo);
        redoButton.setAttribute('aria-disabled', String(!canRedo));
    }
    if (visualUndoBtn) {
        visualUndoBtn.classList.toggle('disabled', !canUndo);
        visualUndoBtn.setAttribute('aria-disabled', String(!canUndo));
    }
    if (visualRedoBtn) {
        visualRedoBtn.classList.toggle('disabled', !canRedo);
        visualRedoBtn.setAttribute('aria-disabled', String(!canRedo));
    }
}

const pushUndoChange = (change) => {
    if (!change) return;
    // 新的使用者編輯會清空 redo
    redoStack = [];
    undoStack.push(change);
    if (undoStack.length > maxHistorySize) undoStack.shift();
    updateUndoRedoUI();
};

const pushUndo = (change) => {
    if (!change) return;
    undoStack.push(change);
    if (undoStack.length > maxHistorySize) undoStack.shift();
    updateUndoRedoUI();
};

const pushRedo = (change) => {
    if (!change) return;
    redoStack.push(change);
    if (redoStack.length > maxHistorySize) redoStack.shift();
    updateUndoRedoUI();
};

// 歷史記錄按難度分隔存放
let historyMap = {}; // { [difficulty]: { undo:[], redo:[], last: '' } }

const saveHistoryForDifficulty = (diff) => {
    // 將當前的 undo/redo 與 lastEditorValue 保存到 map
    if (diff === undefined || diff === null) return;
    historyMap[diff] = {
        undo: undoStack.slice(),
        redo: redoStack.slice(),
        last: lastEditorValue
    };
};

const loadHistoryForDifficulty = (diff) => {
    const h = historyMap[diff];
    if (h) {
        undoStack = h.undo.slice();
        redoStack = h.redo.slice();
        lastEditorValue = (typeof h.last === 'string') ? h.last : editorInput.value || '';
    } else {
        undoStack = [];
        redoStack = [];
        lastEditorValue = editorInput.value || '';
    }
    updateUndoRedoUI();
};

undoButton.addEventListener('click', () => {
    if (undoStack.length === 0) return;
    const change = undoStack.pop();
    const inverse = invertChange(change);
    const newContent = applyChange(editorInput.value, inverse);
    // 將原始 change 推到 redo，供重做時套用
    pushRedo(change);
    editorInput.value = newContent;
    applyHighlight(newContent);
    getres(newContent);
    inputDebounce();
    lastEditorValue = newContent;
    if (visualEditorRenderer && typeof visualEditorRenderer.clearSelection === 'function') {
        visualEditorRenderer.clearSelection();
    }
    updateUndoRedoUI();
});

redoButton.addEventListener('click', () => {
    if (redoStack.length === 0) return;
    const change = redoStack.pop();
    const newContent = applyChange(editorInput.value, change);
    pushUndo(change);
    editorInput.value = newContent;
    applyHighlight(newContent);
    getres(newContent);
    inputDebounce();
    lastEditorValue = newContent;
    if (visualEditorRenderer && typeof visualEditorRenderer.clearSelection === 'function') {
        visualEditorRenderer.clearSelection();
    }
    updateUndoRedoUI();
});

// 初始化按鈕禁用狀態
updateUndoRedoUI();

if (helpBasicButton) {
    helpBasicButton.addEventListener('click', () => {
        openHelpModal('basic');
    });
}

const WIKI_BASE_URL = 'https://seanangle666.github.io/WMCX-Demo-Extensions/';
const WIKI_SUBPATH_LANGS = new Set(['zh-CN', 'en', 'ja', 'ko']);

if (helpWikiButton) {
    helpWikiButton.addEventListener('click', () => {
        const lang = getCurrentLang();
        const url = WIKI_SUBPATH_LANGS.has(lang) ? `${WIKI_BASE_URL}${lang}/` : WIKI_BASE_URL;
        window.open(url, '_blank', 'noopener,noreferrer');
    });
}

if (changelogButton) {
    changelogButton.addEventListener('click', () => {
        openChangelogModal();
    });
}

if (aboutButton) {
    aboutButton.addEventListener('click', () => {
        openAboutModal();
    });
}

if (checkUpdateButton) {
    const handleCheckUpdate = async () => {
        if (checkUpdateButton.getAttribute('aria-disabled') === 'true') {
            simpleToast({ content: t('toast.swCheckingUpdate'), type: 'info', timeout: 1500 });
            return;
        }

        checkUpdateButton.setAttribute('aria-disabled', 'true');
        try {
            const result = await checkForAppUpdate();
            switch (result.status) {
                case 'checking':
                    simpleToast({ content: t('toast.swCheckingUpdate'), type: 'info', timeout: 1500 });
                    break;
                case 'downloading':
                case 'update-found':
                    simpleToast({ content: t('toast.swDownloading'), type: 'info', timeout: 2000 });
                    break;
                case 'ready':
                    simpleToast({ content: t('toast.swUpdateAvailable'), type: 'info', timeout: 3000 });
                    break;
                case 'up-to-date':
                    simpleToast({ content: t('toast.swUpToDate'), type: 'success', timeout: 2000 });
                    break;
                case 'unsupported':
                    simpleToast({ content: t('toast.swCheckUpdateUnsupported'), type: 'info', timeout: 2000 });
                    break;
                default:
                    simpleToast({ content: t('toast.swCheckUpdateFailed'), type: 'error', timeout: 3000 });
                    break;
            }
        } finally {
            checkUpdateButton.removeAttribute('aria-disabled');
        }
    };

    checkUpdateButton.addEventListener('click', handleCheckUpdate);
    checkUpdateButton.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handleCheckUpdate();
        }
    });
}

const quantizeTime = (time) => {
    if (time === null || time === undefined || isNaN(time) || !isFinite(time)) return null;
    const globalGridDiv = Math.max(1, parseInt(settings.gridDivision, 10) || 4);
    const fallbackBpm = (clockBpm && clockBpm > 0) ? clockBpm : 60;
    const timeline = buildBpmTimeline(decodedTags, fallbackBpm);
    return quantizeTimeToGrid(timeline, time, globalGridDiv);
};

function updateEditorAndSave(newContent, options = {}) {
    recordEditorHistory();
    editorInput.value = newContent;
    recordEditorHistory();

    applyHighlight(newContent);
    getres(newContent, options);

    maidata["inote_" + nowDifficulty] = newContent;
    saveMaidata();
}

const {
    getOrCreateCommaIndex,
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
} = createVisualNoteCallbacks({
    quantizeTime,
    getRawData: () => rawData,
    setRawData: (v) => { rawData = v; updateRawCharOffsets(); },
    getDataIndexToTime: () => dataIndexToTime,
    setDataIndexToTime: (v) => { dataIndexToTime = v; },
    getClockBpm: () => clockBpm,
    getSettings: () => settings,
    getDecodedTags: () => decodedTags,
    updateEditorAndSave
});

const onVisualTagSelect = (tag, screenPos) => {
    hideFloatingMenu();
    if (!tag || !screenPos) {
        visualEditorRenderer?.clearSelectedTag();
        return;
    }
    visualEditorRenderer?.setSelectedTag(tag);
    showTagFloatingMenu(tag, screenPos, {
        onEdit: (t) => {
            visualEditTag(t);
        },
        onDelete: (t) => {
            visualDeleteTag(t);
            visualEditorRenderer?.clearSelectedTag();
        },
        onClose: () => {
            visualEditorRenderer?.clearSelectedTag();
        }
    });
};

function syncVisualClipboardUI() {
    const isBpmLayer = (settings.visualLayerMode === 'bpm');
    const hasSelection = Boolean(visualEditorRenderer?.selectedNotes?.size > 0);
    const hasClipboard = Boolean(visualClipboard?.items?.length > 0);
    if (visualCopyBtn) {
        const disabled = isBpmLayer || !hasSelection;
        visualCopyBtn.classList.toggle('disabled', disabled);
        visualCopyBtn.setAttribute('aria-disabled', String(disabled));
    }
    if (visualPasteBtn) {
        const disabled = isBpmLayer || !hasClipboard;
        visualPasteBtn.classList.toggle('disabled', disabled);
        visualPasteBtn.setAttribute('aria-disabled', String(disabled));
    }
}

function visualCopySelection(notesToCopy = visualEditorRenderer?.selectedNotes) {
    if (settings.visualLayerMode === 'bpm') return false;
    const list = notesToCopy instanceof Set ? Array.from(notesToCopy) : (Array.isArray(notesToCopy) ? notesToCopy : []);
    if (list.length === 0) return false;
    const copied = visualCopyNotes(list);
    if (!copied || copied.count === 0) return false;
    visualClipboard = copied;
    syncVisualClipboardUI();
    return true;
}

function visualPasteClipboard(anchorTime = globalTime) {
    if (settings.visualLayerMode === 'bpm') {
        simpleToast({ content: t('visualEditor.pasteDisabledInBpmLayer') || 'BPM 與時值圖層無法貼上音符', type: 'warning', timeout: 1400 });
        return false;
    }
    if (!visualClipboard?.items?.length) {
        simpleToast({ content: t('visualEditor.clipboardEmpty') || '剪貼簿內沒有可貼上的音符', type: 'warning', timeout: 1400 });
        return false;
    }
    let skippedCount = 0;
    const targets = visualPasteNotes({
        clipboardItems: visualClipboard.items,
        anchorTime,
        onBeforeCommit: (pastedTargets) => {
            visualEditorRenderer?.clearBoxAnchorOnly?.();
            visualEditorRenderer?.setPendingSelectionRemap?.(pastedTargets);
        },
        onResult: (res) => {
            skippedCount = res?.skippedCount || 0;
        }
    });
    if (!targets || targets.length === 0) {
        if (skippedCount > 0) {
            simpleToast({ content: t('visualEditor.pasteSkippedComments', { count: skippedCount }) || `已略過 ${skippedCount} 個位於註解區段的音符`, type: 'warning', timeout: 1800 });
        }
        return false;
    }
    syncVisualClipboardUI();
    draw();
    if (skippedCount > 0) {
        simpleToast({ content: t('visualEditor.pasteSkippedComments', { count: skippedCount }) || `已略過 ${skippedCount} 個位於註解區段的音符`, type: 'warning', timeout: 1800 });
    }
    return true;
}

function visualTransformSelection(kind, direction = 1, notesOverride = null) {
    const source = notesOverride ?? visualEditorRenderer?.selectedNotes;
    const list = source instanceof Set ? Array.from(source) : (Array.isArray(source) ? source : []);
    if (list.length === 0) {
        simpleToast({ content: t('visualEditor.noSelectionToTransform') || '請先選取要旋轉或反轉的音符', type: 'warning', timeout: 1400 });
        return false;
    }
    const res = visualTransformNotes(list, kind, direction, {
        onBeforeCommit: (transformedTargets) => {
            const keepMenuOpen = Boolean(visualEditorRenderer?.isGroupMenuOpen);
            visualEditorRenderer?.clearBoxAnchorOnly?.();
            visualEditorRenderer?.setPendingSelectionRemap?.(transformedTargets, { keepMenuOpen });
        }
    });
    if (res.changedCount > 0) {
        draw();
    }
    return true;
}

const onVisualApplyModifierToGroup = (notesList, modType) => {
    const list = Array.isArray(notesList) ? notesList : [];
    if (list.length === 0) return;
    const targets = list.map(n => ({
        time: n.time,
        pos: n.pos,
        touchPos: n.touchPos || null,
        type: n.type,
        hitPart: n.hitPart,
        slideEnd: n.slideEnd,
        slideMid: n.slideMid,
        slideType: n.slideType,
        chainIndex: n.chainIndex,
        slideDelay: n.slideDelay
    }));
    visualEditorRenderer?.setPendingSelectionRemap?.(targets, { keepMenuOpen: false });
    const appliedCount = visualApplyModifierToNotes(list, modType);
    if (!appliedCount) {
        visualEditorRenderer?.setPendingSelectionRemap?.(null);
    }
    draw();
};

const onVisualEmptyContextMenu = (ctxPos) => {
    if (settings.visualLayerMode === 'bpm') return;
    if (!ctxPos || !visualClipboard?.items?.length) return;
    hideBoxFloatingMenu();
    showPasteFloatingMenu({ clientX: ctxPos.clientX, clientY: ctxPos.clientY }, visualClipboard.count, {
        onPaste: () => {
            visualPasteClipboard(ctxPos.time);
        }
    });
};

const onVisualSelectionChange = (selectedNotes, meta = {}) => {
    syncVisualClipboardUI();
    const preservePosition = Boolean(meta?.isRemap);
    const groupMenuOpen = Boolean(meta?.groupMenuOpen ?? visualEditorRenderer?.isGroupMenuOpen);
    const buildSelectionActionCallbacks = (notesArg) => {
        const list = Array.isArray(notesArg) ? notesArg : [];
        const canEditDuration = list.length > 0 && list.every(n => (
            n && (n.type === 'hold' || n.type === 'slide' || (n.type === 'touch' && n.holdDuration !== undefined && n.holdDuration !== null))
        ));
        const callbacks = {
            onCopy: () => {
                visualCopySelection(list);
                visualEditorRenderer?.setGroupMenuOpen?.(false);
            },
            onRotate: (dir) => {
                visualTransformSelection('rotate', dir);
            },
            onFlipVertical: () => {
                visualTransformSelection('flipV', 1);
            },
            onFlipHorizontal: () => {
                visualTransformSelection('flipH', 1);
            },
            onDelete: () => {
                visualDeleteNote(list);
                visualEditorRenderer?.clearActiveBox();
                draw();
            }
        };
        if (canEditDuration) {
            callbacks.onChangeDuration = () => {
                const firstNote = list[0];
                const propsList = list.map(n => getNoteCurrentProperties(n) || {});
                const firstDur = propsList[0]?.duration || '';
                const sameDur = propsList.every(p => (p?.duration || '') === firstDur);
                const allSlide = list.every(n => n.type === 'slide');
                openNoteDurationModal({
                    note: firstNote,
                    currentDuration: sameDur ? firstDur : '',
                    isSlide: allSlide,
                    onApply: (newDurationStr) => {
                        const targets = list.map(n => ({
                            time: n.time,
                            pos: n.pos,
                            touchPos: n.touchPos || null,
                            type: n.type,
                            hitPart: n.hitPart,
                            slideEnd: n.slideEnd,
                            slideMid: n.slideMid,
                            slideType: n.slideType,
                            chainIndex: n.chainIndex,
                            slideDelay: n.slideDelay
                        }));
                        visualEditorRenderer?.setPendingSelectionRemap?.(targets, { keepMenuOpen: true });
                        visualUpdateNotesDuration(list, newDurationStr);
                        draw();
                    }
                });
            };
        }
        return callbacks;
    };

    // 1. 框選或群組多選：只有在點一下 group 時選項才出現
    const isGroup = Boolean(
        selectedNotes &&
        selectedNotes.size > 0 &&
        (visualEditorRenderer?.hasMultiGroupSelection?.() || visualEditorRenderer?.getBoxScreenRect())
    );
    if (isGroup) {
        hideFloatingMenu();
        if (!groupMenuOpen) {
            hideBoxFloatingMenu();
            return;
        }
        const boxRect = visualEditorRenderer?.getBoxScreenRect() || visualEditorRenderer?.getSelectionScreenRect();
        if (boxRect) {
            showBoxFloatingMenu(boxRect, selectedNotes.size, buildSelectionActionCallbacks(Array.from(selectedNotes)), { preservePosition });
            return;
        }
    }
    hideBoxFloatingMenu();

    if (meta?.suppressAutoMenu) {
        hideFloatingMenu();
        return;
    }

    // 2. 單一音符選取 (支援 Tap、Hold、Slide、連鎖 Chain Slide、Touch 等單選音符選單與刪除)
    const resolveSingleLogicalNote = (notesSet) => {
        if (!notesSet || notesSet.size === 0) return null;
        const arr = Array.from(notesSet);
        if (arr.length === 1) return arr[0];
        const firstChain = arr[0]?.chainGroup;
        if (Array.isArray(firstChain) && firstChain.length > 1 && arr.every(n => n?.chainGroup === firstChain)) {
            return firstChain[0];
        }
        return null;
    };
    const singleNote = resolveSingleLogicalNote(selectedNotes);
    if (singleNote) {
        hideBoxFloatingMenu();
        const note = singleNote;
        const props = getNoteCurrentProperties(note) || {};
        const screenPos = visualEditorRenderer?.getNoteScreenPos(note);
        if (screenPos) {
            const logicalList = Array.from(selectedNotes);
            showFloatingMenu(note, screenPos, props, {
                onChangeDuration: () => {
                    hideFloatingMenu();
                    openNoteDurationModal({
                        note,
                        currentDuration: props.duration || '',
                        isSlide: props.isSlide,
                        onApply: (newDurationStr) => {
                            visualUpdateNoteProperty(note, { duration: newDurationStr });
                            draw();
                        }
                    });
                },
                onChangePattern: () => {
                    hideFloatingMenu();
                    openSlideEditorModal({
                        note,
                        rawPart: props.fullPart || props.part,
                        initialBranchIndex: props.branchIndex ?? 0,
                        renderer,
                        settings,
                        images,
                        onApply: (newSlideStr) => {
                            visualUpdateNoteProperty(note, { fullSlideString: newSlideStr });
                            draw();
                        }
                    });
                },
                onEditTouchGroup: () => {
                    hideFloatingMenu();
                    const groupData = getNoteTouchGroup(note);
                    if (!groupData) {
                        simpleToast({ content: t('visualEditor.touchGroupLoadFailed'), type: 'error', timeout: 1500 });
                        return;
                    }
                    openTouchGroupModal({
                        note,
                        touchGroupData: groupData,
                        renderer,
                        settings,
                        images,
                        bpm: clockBpm,
                        onApply: ({ touchNotes }) => {
                            visualUpdateTouchGroup(groupData.commaIndex, {
                                leadingTags: groupData.leadingTags,
                                nonTouchParts: groupData.nonTouchParts,
                                touchNotes
                            });
                            draw();
                        }
                    });
                },
                onCopy: () => {
                    visualCopySelection(logicalList);
                },
                onRotate: (dir) => {
                    visualTransformSelection('rotate', dir);
                },
                onFlipVertical: () => {
                    visualTransformSelection('flipV', 1);
                },
                onFlipHorizontal: () => {
                    visualTransformSelection('flipH', 1);
                },
                onDelete: () => {
                    hideFloatingMenu();
                    visualDeleteNote(note);
                    visualEditorRenderer?.clearSelection();
                    draw();
                }
            }, { preservePosition });
            return;
        }
    }
    hideFloatingMenu();
};

function recordEditorHistory() {
    if (editorInput.value !== lastEditorValue) {
        const change = computeChange(lastEditorValue, editorInput.value);
        if (change) {
            pushUndoChange(change);
            console.log("記錄歷史狀態（diff）:", change);
        }
        lastEditorValue = editorInput.value;
    }
}

let cursorLastIndexTime = 0;
document.addEventListener('selectionchange', () => {
    // 確保只有在編輯器獲得焦點時才執行邏輯
    if (document.activeElement === editorInput) {
        const point = editorInput.selectionStart;
        const cursorIdx = (_rawOffsetsFresh && rawCharOffsets.length === rawData.length + 1 && editorInput.textLength === _lastDecodedText.length)
            ? binarySearchRawCharIndex(point)
            : indexFromCursor(editorInput.value, point);
        cursorLastIndexTime = dataIndexToTime[cursorIdx] ?? 0;

        const playing = playButton.dataset.playing === 'true';
        const previewVisibleFlag = previewVisible();
        const isVisualModeFlag = isVisualMode();
        const shouldDrawPreview = (!isVisualModeFlag || editorContainer.style.display === 'none') && previewVisibleFlag && !playing;

        if (shouldDrawPreview) {
            const visualHeight = (previewRender?.getCanvasWH()?.width || 0) / 2;
            const visualBuckets = { slide: [], tapnhold: [], touch: [], tags: [] };
            const V = (visualHeight || 0) / (settings.visualZoom || 1);
            const minTime = globalTime - V;
            const maxTime = globalTime + V;

            if (simaiLogicControler?._canOptimize && simaiLogicControler._isSorted && simaiLogicControler._noteTimes.length === notes.length) {
                // O(log N + visible) 二分搜尋視窗，避免在數十萬音符譜面中每次選取變動全量遍歷
                const noteTimes = simaiLogicControler._noteTimes;
                const searchMin = minTime - (simaiLogicControler._maxRetain || 10);
                let lo = 0;
                let hi = notes.length;
                while (lo < hi) {
                    const mid = (lo + hi) >>> 1;
                    if (noteTimes[mid] < searchMin) lo = mid + 1;
                    else hi = mid;
                }
                const startIdx = lo;
                lo = startIdx;
                hi = notes.length;
                while (lo < hi) {
                    const mid = (lo + hi) >>> 1;
                    if (noteTimes[mid] <= maxTime) lo = mid + 1;
                    else hi = mid;
                }
                const endIdx = lo;
                for (let i = endIdx - 1; i >= startIdx; i--) {
                    const note = notes[i];
                    const skipT = (note.holdDuration ?? 0) + (note.slideDuration ?? 0) + (note.slideDelay ?? 0);
                    if (note.time <= maxTime && (note.time + skipT) >= minTime) {
                        const noteType = note.type;
                        if (noteType === 'slide') visualBuckets.slide.push(note);
                        else if (noteType === 'hold' || noteType === 'tap') visualBuckets.tapnhold.push(note);
                        else if (noteType === 'touch') visualBuckets.touch.push(note);
                    }
                }
            } else {
                for (let i = notes.length - 1; i >= 0; i--) {
                    const note = notes[i];
                    const skipT = (note.holdDuration ?? 0) + (note.slideDuration ?? 0) + (note.slideDelay ?? 0);
                    if ((note.time <= maxTime) && ((note.time + skipT) >= minTime)) {
                        const noteType = note.type;
                        if (noteType === 'slide') visualBuckets.slide.push(note);
                        else if (noteType === 'hold' || noteType === 'tap') visualBuckets.tapnhold.push(note);
                        else if (noteType === 'touch') visualBuckets.touch.push(note);
                    }
                }
            }

            const tagsLength = decodedTags.length;
            for (let i = 0; i < tagsLength; i++) {
                visualBuckets.tags.push(decodedTags[i]);
            }

            previewRender.drawFrame({
                globalTime,
                visualBuckets,
                audioBuffer: audioManager.bgmBuffer,
                offset: musicDelay,
                indexTime: dataIndexToTime[nowIndex],
                cursorIndexTime: cursorLastIndexTime,
                isPlaying: false,
            });
        }
    }
    updateUnfocusedSelectionHighlight();
});

editorInput.addEventListener('input', () => {
    _rawOffsetsFresh = false;
    renderer?.clearJudgeEffects();
    renderer?.clearHitEffects();
    const value = editorInput.value;
    isContextEdited = true;

    // 同步捲動位置（避免打字時呼叫 setEditorCss 反覆寫入 :root CSS 變數與重算版面）
    syncHighlightLayerScroll();

    // 立即更新顏色高亮 (視覺上達到打字立刻出現)
    applyHighlight(value);
    updateDifficultyIndicators();

    // 延遲處理重解析與存檔 (避免打字時解析幾萬行導致卡頓)
    inputDebounce();
});

offsetInput.addEventListener('input', () => {
    musicDelay = (() => {
        const val = parseFloat(offsetInput.value);
        if (isNaN(val)) {
            console.warn("偏移值無效，請輸入數字");
            return 0;
        }
        return val;
    })();
    offsetInputDebounce();
});

/**
 * 以 maidata.txt 的內容取代目前專案的譜面，音樂與背景維持不變
 * @param {string} e - maidata.txt 文字內容
 */
function maidataProcess(e) {
    playbackEngine?.stop();
    maidata = null; // 先清空舊譜面資料，避免讀取失敗時殘留舊資料干擾
    editorInput.value = "";
    offsetInput.value = 0;
    musicDelay = 0;
    applyHighlight("");
    const content = parseMaidata(e);
    maidata = content;
    saveMaidata();
    console.log(content);
    if (content["first"]) {
        console.log("成功讀取 first");
        musicDelay = (() => {
            const val = parseFloat(content["first"]);
            if (isNaN(val)) {
                console.warn("偏移值無效，請輸入數字");
                return 0;
            }
            return val;
        })();
        offsetInput.value = musicDelay;
        offsetInputDebounce();
    }
    playbackEngine?.setTime(0);
    updateSlider(0, true);
    nowDifficulty = 5; // 預設讀取 inote_5，實際可依需求調整
    projSet('now_difficulty', nowDifficulty).then(() => {
        console.log("已儲存當前難度到 IndexedDB:", nowDifficulty);
    }).catch((error) => {
        console.error("儲存當前難度到 IndexedDB 失敗:", error);
    });
    changeDifficulty.value = nowDifficulty;
    if (content["inote_5"]) {
        editorInput.value = content["inote_5"] || "";
    } else {
        console.warn("maidata 中未找到 inote_5，編輯器將保持空白");
    }
    getres(editorInput.value);
    applyHighlight(editorInput.value);
    updateDifficultyIndicators();
    // 載入譜面時，重置編輯歷史與 lastEditorValue
    undoStack = [];
    redoStack = [];
    historyMap = {};
    lastEditorValue = editorInput.value || '';
    updateUndoRedoUI();
}

initFileHandlers({
    readMaidataButton,
    addMusicButton,
    addVideoButton,
    importFromVideoButton,
    downloadButton,
    audioManager,
    getMaidata: () => maidata,
    setMaidata: (val) => {
        maidata = val;
        updateDifficultyIndicators();
    },
    maidataProcess,
    resize,
    setEndtime,
    getEndTime: () => endTime,
    getBackgroundImage: () => backgroundImage,
    getBackgroundVideo: () => backgroundVideo,
    setBackgroundVideo: (val) => { backgroundVideo = val; },
    editorBackgroundVideo,
    getSettings: () => settings,
    applyMovieBrightness,
    projSet,
    openTapBpm: openTapBpmModal,
    onAudioChanged: () => {
        if (!editorSync?.isConnected()) return;
        lastSyncedChartSignature = null;
        editorSync.pushProject()
            .then(() => {
                if (editorSync?.isConnected()) {
                    lastSyncedChartSignature = getChartSyncSignature();
                }
            })
            .catch(error => console.warn('[Sync] Project transfer failed', error));
    }
});

hideEditorButton.addEventListener('click', () => {
    // 檢查目前是否為隱藏狀態
    const currentlyHidden = editorContainer.dataset.hidden === 'true';
    hideEditorButton.children[0].innerText = currentlyHidden ? 'right_panel_close' : 'right_panel_open';

    // 儲存的是 "是否隱藏" 的狀態
    projSet('hide_editor', !currentlyHidden).then(() => {
        //console.log("已儲存編輯器顯示狀態到 IndexedDB:", !nextStateVisible);
    }).catch((error) => {
        console.error("儲存編輯器顯示狀態到 IndexedDB 失敗:", error);
    });

    if (currentlyHidden) {
        delete editorContainer.dataset.hidden;
    } else {
        editorContainer.dataset.hidden = 'true';
    }
    setEditorCss(currentlyHidden);
    emitViewModeChanged();
    console.log(`編輯器已${currentlyHidden ? '顯示' : '隱藏'}`);
});

const difficultyInputDebounce = debounce(() => {
    const difficulty = changeDifficulty.value;
    projSet('now_difficulty', difficulty).then(() => {
        console.log("已儲存難度到 IndexedDB:", difficulty);
    }).catch((error) => {
        console.error("儲存難度到 IndexedDB 失敗:", error);
    });
}, 500);

function updateDifficultyIndicators() {
    syncDifficultySelectIndicators(changeDifficulty, maidata, nowDifficulty, editorInput?.value);
}

changeDifficulty.addEventListener('pointerdown', updateDifficultyIndicators);
changeDifficulty.addEventListener('focus', updateDifficultyIndicators);

changeDifficulty.addEventListener('change', (e) => {
    renderer?.clearJudgeEffects();
    renderer?.clearHitEffects();
    console.log("難度變更為:", e.target.value);
    const oldDiff = nowDifficulty;
    const nowEditorContent = editorInput.value;

    // 立即紀錄尚未 debounce 的變更
    try {
        const pendingChange = computeChange(lastEditorValue, nowEditorContent);
        if (pendingChange) {
            pushUndoChange(pendingChange);
            lastEditorValue = nowEditorContent;
        }
    } catch (err) { /* ignore */ }

    // 儲存目前難度的編輯內容
    maidata['inote_' + oldDiff] = nowEditorContent;

    // 保存當前難度的歷史狀態，並切換到新難度後載入對應歷史
    saveHistoryForDifficulty(oldDiff);

    nowDifficulty = e.target.value;

    const newContent = maidata['inote_' + nowDifficulty] ?? "";
    editorInput.value = newContent;
    applyHighlight(editorInput.value);
    editorAutocomplete?.close(false);

    // 載入新難度的歷史（若有）並同步 lastEditorValue
    loadHistoryForDifficulty(nowDifficulty);

    inputDebounce();
    difficultyInputDebounce();
    updateDifficultyIndicators();
    syncChartIfChanged();
});


function setupZoomButton(button, isZoomIn) {
    let timeoutId = null;
    let intervalId = null;
    let isPressed = false;

    const performZoom = () => {
        const step = isZoomIn ? ZOOM_STEP : -ZOOM_STEP;
        settings.visualZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, settings.visualZoom + step));
        visualEditorRenderer.setZoom(settings.visualZoom);
        previewRender.setZoom(settings.visualZoom);
        saveSettingsDebounce();
        draw();
    };

    const stopZoom = () => {
        if (!isPressed) return;
        isPressed = false;
        if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
        }
        if (intervalId) {
            clearInterval(intervalId);
            intervalId = null;
        }
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', stopZoom);
        window.removeEventListener('pointercancel', stopZoom);
    };

    const handlePointerMove = (e) => {
        if (!isPressed) return;
        const rect = button.getBoundingClientRect();
        const isInBounds = (
            e.clientX >= rect.left &&
            e.clientX <= rect.right &&
            e.clientY >= rect.top &&
            e.clientY <= rect.bottom
        );
        if (!isInBounds) {
            stopZoom();
        }
    };

    button.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return; // Only primary button (left click) or touch
        isPressed = true;
        e.preventDefault();

        performZoom();

        timeoutId = setTimeout(() => {
            if (!isPressed) return;
            intervalId = setInterval(() => {
                performZoom();
            }, 50);
        }, 400);

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', stopZoom);
        window.addEventListener('pointercancel', stopZoom);
    });

    button.addEventListener('click', (e) => {
        e.preventDefault();
    });
}

setupZoomButton(previewZoomInButton, true);
setupZoomButton(previewZoomOutButton, false);


const topUtilityBtnsEl = document.getElementById('topUtilityBtns');
const utilityContainerEl = document.getElementById('utilityContainer');

function getUtilityRowHeight() {
    const val = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--utility-row-height'));
    return Number.isFinite(val) && val > 0 ? val : 40;
}

function getExpectedUtilityRows() {
    const val = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--utility-rows'));
    return Number.isFinite(val) && val > 0 ? val : 1;
}

function calculateUtilityRows() {
    const rowHeight = getUtilityRowHeight();
    if (!topUtilityBtnsEl || topUtilityBtnsEl.offsetHeight <= 0) {
        return getExpectedUtilityRows();
    }
    return Math.max(1, Math.round(topUtilityBtnsEl.offsetHeight / rowHeight));
}

function updateUtilityHeight() {
    const rowHeight = getUtilityRowHeight();
    const rows = calculateUtilityRows();
    const expectedRows = getExpectedUtilityRows();

    if (rows > expectedRows) {
        document.documentElement.style.setProperty('--utility-rows', rows);
    } else {
        document.documentElement.style.removeProperty('--utility-rows');
        document.documentElement.style.removeProperty('--utility-height');
    }

    return rows * rowHeight;
}

if (window.ResizeObserver && topUtilityBtnsEl) {
    let lastObservedRows = getExpectedUtilityRows();
    const utilityObserver = new ResizeObserver(() => {
        const isHidden = utilityContainerEl?.classList.contains('expanded');

        if (!isHidden && topUtilityBtnsEl.style.display !== 'none') {
            const currentRows = calculateUtilityRows();
            if (currentRows !== lastObservedRows) {
                lastObservedRows = currentRows;
                updateUtilityHeight();
                resize();
            }
        }
    });

    utilityObserver.observe(topUtilityBtnsEl);
}

/**
 * 增強工具列水平滑動體驗 (支援滑鼠滾輪直接橫向滾動、滑鼠拖曳滑動、觸控防誤觸與邊界陰影指示)
 */
function setupUtilityHorizontalScroll() {
    if (!topUtilityBtnsEl) return;

    const utilityContainer = utilityContainerEl || document.getElementById('utilityContainer');
    const rows = Array.from(topUtilityBtnsEl.querySelectorAll('.utility-row'));

    // 取得當前真正具有橫向滾動能力的容器
    function getScrollContainer(target) {
        if (target) {
            const row = target.closest('.utility-row');
            if (row && window.getComputedStyle(row).display !== 'contents') {
                return row;
            }
        }
        return topUtilityBtnsEl;
    }

    // 更新邊界陰影指示器與可拖曳樣式
    function updateScrollIndicators() {
        const isMobile = window.matchMedia('(max-aspect-ratio: 1/1)').matches;
        let canLeft = false;
        let canRight = false;

        const checkEl = (el) => {
            if (!el || window.getComputedStyle(el).display === 'contents') return;
            const maxScroll = el.scrollWidth - el.clientWidth;
            if (maxScroll > 1) {
                el.classList.add('is-draggable');
                if (el.scrollLeft > 2) canLeft = true;
                if (el.scrollLeft < maxScroll - 2) canRight = true;
            } else {
                el.classList.remove('is-draggable');
            }
        };

        if (isMobile && rows.length > 0) {
            rows.forEach(checkEl);
        } else {
            checkEl(topUtilityBtnsEl);
        }

        if (utilityContainer) {
            utilityContainer.classList.toggle('can-scroll-left', canLeft);
            utilityContainer.classList.toggle('can-scroll-right', canRight);
        }
    }

    // 1. 滑鼠滾輪直接橫向滾動 (Wheel to Horizontal Scroll)
    topUtilityBtnsEl.addEventListener('wheel', (e) => {
        const container = getScrollContainer(e.target);
        if (!container) return;

        const maxScroll = container.scrollWidth - container.clientWidth;
        if (maxScroll <= 0) return;

        // 若垂直 deltaY 佔主導，將其轉換為水平滾動；若本身就是橫向 deltaX 則直接使用
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (delta === 0) return;

        // 單位標準化 (處理 line deltaMode)
        const step = (e.deltaMode === 1) ? delta * 33 : (e.deltaMode === 2 ? delta * 100 : delta);

        const canScrollLeft = container.scrollLeft > 0;
        const canScrollRight = container.scrollLeft < maxScroll - 1;

        if ((step < 0 && canScrollLeft) || (step > 0 && canScrollRight)) {
            e.preventDefault();
            container.scrollLeft += step;
            updateScrollIndicators();
        }
    }, { passive: false });

    // 2. 滑鼠拖曳滑動 (Mouse Drag-to-Scroll)
    let isMouseDown = false;
    let startX = 0;
    let startScrollLeft = 0;
    let hasDragged = false;
    let activeDragContainer = null;

    topUtilityBtnsEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        // 若點擊的是輸入框或下拉選單，不觸發拖曳以保證正常輸入/選取
        if (e.target.closest('input, select')) return;

        const container = getScrollContainer(e.target);
        if (!container || container.scrollWidth <= container.clientWidth) return;

        isMouseDown = true;
        hasDragged = false;
        activeDragContainer = container;
        startX = e.clientX;
        startScrollLeft = container.scrollLeft;
    });

    window.addEventListener('mousemove', (e) => {
        if (!isMouseDown || !activeDragContainer) return;

        const dx = e.clientX - startX;
        if (!hasDragged && Math.abs(dx) > 4) {
            hasDragged = true;
            activeDragContainer.classList.add('is-dragging');
            topUtilityBtnsEl.classList.add('is-dragging');
        }

        if (hasDragged) {
            e.preventDefault();
            activeDragContainer.scrollLeft = startScrollLeft - dx;
            updateScrollIndicators();
        }
    });

    window.addEventListener('mouseup', () => {
        if (!isMouseDown) return;
        isMouseDown = false;

        if (activeDragContainer) {
            activeDragContainer.classList.remove('is-dragging');
            topUtilityBtnsEl.classList.remove('is-dragging');
            activeDragContainer = null;
        }

        if (hasDragged) {
            // 在 capture 階段阻斷下一個 click 事件，防止拖曳放開時誤點按鈕
            const suppressClick = (ev) => {
                ev.stopPropagation();
                ev.preventDefault();
            };
            window.addEventListener('click', suppressClick, { capture: true, once: true });
            setTimeout(() => {
                window.removeEventListener('click', suppressClick, { capture: true });
                hasDragged = false;
            }, 60);
        }
    });

    // 3. 觸控滑動防誤觸 (Touch swipe click suppression)
    let touchStartX = 0;
    let touchStartY = 0;
    let touchHasMoved = false;

    topUtilityBtnsEl.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 1) {
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            touchHasMoved = false;
        }
    }, { passive: true });

    topUtilityBtnsEl.addEventListener('touchmove', (e) => {
        if (e.touches && e.touches.length === 1) {
            const dx = Math.abs(e.touches[0].clientX - touchStartX);
            if (dx > 7) {
                touchHasMoved = true;
            }
        }
    }, { passive: true });

    topUtilityBtnsEl.addEventListener('touchend', () => {
        if (touchHasMoved) {
            const suppressClick = (ev) => {
                ev.stopPropagation();
                ev.preventDefault();
            };
            window.addEventListener('click', suppressClick, { capture: true, once: true });
            setTimeout(() => {
                window.removeEventListener('click', suppressClick, { capture: true });
                touchHasMoved = false;
            }, 80);
        }
    }, { passive: true });

    // 監聽滾動以即時更新陰影指示器
    topUtilityBtnsEl.addEventListener('scroll', updateScrollIndicators, { passive: true });
    rows.forEach(r => r.addEventListener('scroll', updateScrollIndicators, { passive: true }));
    window.addEventListener('resize', updateScrollIndicators, { passive: true });

    // 初始化與變更觀察
    updateScrollIndicators();
    if (window.ResizeObserver) {
        new ResizeObserver(updateScrollIndicators).observe(topUtilityBtnsEl);
    }
}

setupUtilityHorizontalScroll();

function toggleTopUtilityBar(forceExpand = null) {
    const utilityBtns = topUtilityBtnsEl;
    const utilityContainer = utilityContainerEl;
    if (!utilityBtns || !utilityContainer) return;

    const isHidden = utilityContainer.classList.contains('expanded');
    const shouldExpand = forceExpand !== null ? Boolean(forceExpand) : isHidden;

    if (shouldExpand) {
        if (showUtilityButton) showUtilityButton.style.display = 'none';
        utilityBtns.style.display = 'flex';
        utilityBtns.style.height = 'auto';

        const targetHeight = updateUtilityHeight();

        utilityBtns.animate([
            { opacity: 0, height: '0px', minHeight: '0px', padding: '0 5px' },
            { opacity: 1, height: `${targetHeight}px`, minHeight: '0px', padding: '5px' }
        ], {
            duration: 200,
            easing: 'ease'
        }).onfinish = () => {
            utilityBtns.style.height = '';
        };

        canvasContainer.classList.remove('expanded');
        editorContainer.classList.remove('expanded');
        panelSplitter?.classList.remove('expanded');
        miniPreviewDock?.classList.remove('expanded');
        utilityContainer.classList.remove('expanded');
    } else {
        const currentHeight = updateUtilityHeight();

        utilityBtns.animate([
            { opacity: 1, height: `${currentHeight}px`, minHeight: '0px', padding: '5px' },
            { opacity: 0, height: '0px', minHeight: '0px', padding: '0 5px' }
        ], {
            duration: 200,
            easing: 'ease'
        }).onfinish = () => {
            utilityBtns.style.display = 'none';
            utilityBtns.style.height = '';
            if (showUtilityButton && utilityContainer.classList.contains('expanded')) {
                showUtilityButton.style.display = 'flex';
            }
        };

        canvasContainer.classList.add('expanded');
        editorContainer.classList.add('expanded');
        panelSplitter?.classList.add('expanded');
        miniPreviewDock?.classList.add('expanded');
        utilityContainer.classList.add('expanded');
    }

    resize();
}

hideUtilityButton?.addEventListener('click', () => toggleTopUtilityBar(false));
showUtilityButton?.addEventListener('click', () => toggleTopUtilityBar(true));

const utilityDropdowns = document.querySelectorAll('.utilityDropdown');
const DROPDOWN_VIEWPORT_MARGIN = 8;

function getDropdownViewportSize() {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.visualViewport
        ? Math.min(window.innerHeight, window.visualViewport.height)
        : (document.documentElement.clientHeight || window.innerHeight);
    return { vw, vh };
}

function getSubmenuElement(menuTitle) {
    if (!menuTitle) return null;
    if (!menuTitle._submenu) {
        menuTitle._submenu = menuTitle.querySelector('.utilitySubmenu');
    }
    return menuTitle._submenu;
}

function closeSubmenu(menuTitle) {
    if (!menuTitle) return;
    if (menuTitle._hoverCloseTimer) {
        clearTimeout(menuTitle._hoverCloseTimer);
        menuTitle._hoverCloseTimer = null;
    }
    menuTitle.classList.remove('open');
    menuTitle.setAttribute('aria-expanded', 'false');
    delete menuTitle.dataset.hoverOpen;
    const submenu = getSubmenuElement(menuTitle);
    if (submenu) {
        // 保留在 utilityContainerEl 中，避免搬移 DOM 中斷關閉動畫
        submenu.classList.remove('open');
    }
}

function getVisibleMenuItems(container) {
    if (!container) return [];
    const isDropdownContent = container.classList.contains('utilityDropdown-content');
    const candidates = container.querySelectorAll('.utilityButton[tabindex="0"]');
    const items = [];
    for (const el of candidates) {
        if (isDropdownContent && el.closest('.utilitySubmenu')) continue;
        if (el.classList.contains('disabled')) continue;
        if (el.getAttribute('aria-disabled') === 'true') continue;
        if (el.closest('[hidden]')) continue;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        items.push(el);
    }
    return items;
}

function focusFirstMenuItem(container) {
    const items = getVisibleMenuItems(container);
    if (items.length > 0) {
        items[0].focus();
    }
}

function focusLastMenuItem(container) {
    const items = getVisibleMenuItems(container);
    if (items.length > 0) {
        items[items.length - 1].focus();
    }
}

function focusNextToolbarControlAfter(triggerBtn) {
    if (!triggerBtn) return false;
    const list = [];
    if (topUtilityBtnsEl) {
        const candidates = topUtilityBtnsEl.querySelectorAll('[tabindex="0"], button:not(:disabled), input:not(:disabled), select:not(:disabled)');
        for (const el of candidates) {
            if (el.closest('.utilityDropdown-content, .utilitySubmenu')) continue;
            if (el.classList.contains('disabled')) continue;
            if (el.getAttribute('aria-disabled') === 'true') continue;
            if (el.closest('[hidden]')) continue;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            list.push(el);
        }
    }
    if (utilityContainerEl) {
        const extras = utilityContainerEl.querySelectorAll('#swUpdateCapsule, .warnbtn');
        for (const el of extras) {
            if (el.classList.contains('disabled')) continue;
            if (el.getAttribute('aria-disabled') === 'true') continue;
            if (el.closest('[hidden]')) continue;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            list.push(el);
        }
    }
    const idx = list.indexOf(triggerBtn);
    if (idx !== -1 && idx + 1 < list.length) {
        list[idx + 1].focus();
        return true;
    }
    return false;
}

function handleMenuNavigationKeydown(event, container, { triggerBtn = null, parentMenuTitle = null, parentContent = null } = {}) {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const items = getVisibleMenuItems(container);
    if (items.length === 0) return;
    const current = event.target instanceof HTMLElement ? event.target.closest('.utilityButton[tabindex="0"]') : null;
    const idx = current ? items.indexOf(current) : -1;
    if (idx === -1) return;

    switch (event.key) {
        case 'ArrowDown':
            event.preventDefault();
            event.stopPropagation();
            items[(idx + 1) % items.length].focus();
            break;
        case 'ArrowUp':
            event.preventDefault();
            event.stopPropagation();
            items[(idx - 1 + items.length) % items.length].focus();
            break;
        case 'Home':
            event.preventDefault();
            event.stopPropagation();
            items[0].focus();
            break;
        case 'End':
            event.preventDefault();
            event.stopPropagation();
            items[items.length - 1].focus();
            break;
        case 'ArrowRight':
            if (!parentMenuTitle && current.classList.contains('utilityMenuTitle')) {
                event.preventDefault();
                event.stopPropagation();
                openSubmenu(current, container, false);
                const sub = getSubmenuElement(current);
                if (sub) {
                    requestAnimationFrame(() => focusFirstMenuItem(sub));
                }
            }
            break;
        case 'ArrowLeft':
            if (parentMenuTitle) {
                event.preventDefault();
                event.stopPropagation();
                closeSubmenu(parentMenuTitle);
                parentMenuTitle.focus();
            }
            break;
        case 'Tab':
            if (!event.shiftKey) {
                if (!parentMenuTitle && current.classList.contains('utilityMenuTitle') && current.classList.contains('open')) {
                    event.preventDefault();
                    event.stopPropagation();
                    const sub = getSubmenuElement(current);
                    focusFirstMenuItem(sub);
                } else if (idx < items.length - 1) {
                    event.preventDefault();
                    event.stopPropagation();
                    items[idx + 1].focus();
                } else if (parentMenuTitle && parentContent) {
                    closeSubmenu(parentMenuTitle);
                    const parentItems = getVisibleMenuItems(parentContent);
                    const pIdx = parentItems.indexOf(parentMenuTitle);
                    if (pIdx !== -1 && pIdx + 1 < parentItems.length) {
                        event.preventDefault();
                        event.stopPropagation();
                        parentItems[pIdx + 1].focus();
                    } else {
                        closeAllDropdowns();
                        if (focusNextToolbarControlAfter(triggerBtn)) {
                            event.preventDefault();
                            event.stopPropagation();
                        }
                    }
                } else {
                    closeAllDropdowns();
                    if (focusNextToolbarControlAfter(triggerBtn)) {
                        event.preventDefault();
                        event.stopPropagation();
                    }
                }
            } else if (idx > 0) {
                event.preventDefault();
                event.stopPropagation();
                items[idx - 1].focus();
            } else if (parentMenuTitle) {
                event.preventDefault();
                event.stopPropagation();
                closeSubmenu(parentMenuTitle);
                parentMenuTitle.focus();
            } else if (triggerBtn) {
                event.preventDefault();
                event.stopPropagation();
                closeAllDropdowns();
                triggerBtn.focus();
            }
            break;
    }
}

function closeSubmenusInContent(content, exceptMenuTitle = null) {
    if (!content) return;
    content.querySelectorAll('.utilityMenuTitle').forEach((m) => {
        if (m !== exceptMenuTitle) {
            closeSubmenu(m);
        }
    });
}

function ensureScrollIndicators(container) {
    if (!container) return null;
    let topInd = container._scrollTopIndicator;
    let bottomInd = container._scrollBottomIndicator;
    if (!topInd || !topInd.isConnected || topInd.parentElement !== container) {
        topInd = container.querySelector(':scope > .utility-scroll-indicator-top');
        if (!topInd) {
            topInd = document.createElement('div');
            topInd.className = 'utility-scroll-indicator utility-scroll-indicator-top';
            topInd.setAttribute('aria-hidden', 'true');
            const icon = document.createElement('span');
            icon.className = 'material-symbols-outlined';
            icon.setAttribute('translate', 'no');
            icon.textContent = 'keyboard_arrow_up';
            topInd.appendChild(icon);
            topInd.addEventListener('click', (event) => {
                event.stopPropagation();
                container.scrollBy({ top: -96, behavior: 'smooth' });
            });
            container.prepend(topInd);
        }
        container._scrollTopIndicator = topInd;
    }
    if (!bottomInd || !bottomInd.isConnected || bottomInd.parentElement !== container) {
        bottomInd = container.querySelector(':scope > .utility-scroll-indicator-bottom');
        if (!bottomInd) {
            bottomInd = document.createElement('div');
            bottomInd.className = 'utility-scroll-indicator utility-scroll-indicator-bottom';
            bottomInd.setAttribute('aria-hidden', 'true');
            const icon = document.createElement('span');
            icon.className = 'material-symbols-outlined';
            icon.setAttribute('translate', 'no');
            icon.textContent = 'keyboard_arrow_down';
            bottomInd.appendChild(icon);
            bottomInd.addEventListener('click', (event) => {
                event.stopPropagation();
                container.scrollBy({ top: 96, behavior: 'smooth' });
            });
            container.append(bottomInd);
        }
        container._scrollBottomIndicator = bottomInd;
    }
    return { topInd, bottomInd };
}

function updateScrollIndicatorState(container) {
    if (!container || !container.classList.contains('is-scrollable')) {
        container?.classList.remove('can-scroll-up', 'can-scroll-down');
        return;
    }
    const canUp = container.scrollTop > 2;
    const canDown = container.scrollTop + container.clientHeight < container.scrollHeight - 2;
    container.classList.toggle('can-scroll-up', canUp);
    container.classList.toggle('can-scroll-down', canDown);
}

function syncScrollableState(container) {
    if (!container) return;
    if (container.id === 'extensionsDropdownContent' || getComputedStyle(container).overflowY === 'hidden') {
        container.classList.remove('is-scrollable', 'can-scroll-up', 'can-scroll-down');
        container._scrollTopIndicator?.remove();
        container._scrollTopIndicator = null;
        container._scrollBottomIndicator?.remove();
        container._scrollBottomIndicator = null;
        return;
    }
    ensureScrollIndicators(container);
    container.classList.remove('is-scrollable', 'can-scroll-up', 'can-scroll-down');
    const needsScroll = container.scrollHeight > container.clientHeight + 1;
    if (needsScroll) {
        container.classList.add('is-scrollable');
        updateScrollIndicatorState(container);
    }
}

function positionSubmenu(menuTitle) {
    const submenu = getSubmenuElement(menuTitle);
    if (!menuTitle || !submenu) return;

    const { vw, vh } = getDropdownViewportSize();
    const isPortrait = window.matchMedia('(max-aspect-ratio: 1/1)').matches;
    const titleRect = menuTitle.getBoundingClientRect();

    const submenuWidth = submenu.offsetWidth || 155;
    let top = isPortrait ? titleRect.bottom : titleRect.top;
    let left = isPortrait ? titleRect.left : titleRect.right;

    if (!isPortrait) {
        if (left + submenuWidth > vw - DROPDOWN_VIEWPORT_MARGIN) {
            const leftSide = titleRect.left - submenuWidth;
            if (leftSide >= DROPDOWN_VIEWPORT_MARGIN) {
                left = leftSide;
            } else {
                left = Math.max(DROPDOWN_VIEWPORT_MARGIN, vw - submenuWidth - DROPDOWN_VIEWPORT_MARGIN);
            }
        }
    } else if (left + submenuWidth > vw - DROPDOWN_VIEWPORT_MARGIN) {
        left = Math.max(DROPDOWN_VIEWPORT_MARGIN, vw - submenuWidth - DROPDOWN_VIEWPORT_MARGIN);
    }

    const minVisibleHeight = Math.min(120, vh - DROPDOWN_VIEWPORT_MARGIN * 2);
    if (top + minVisibleHeight > vh - DROPDOWN_VIEWPORT_MARGIN) {
        top = Math.max(DROPDOWN_VIEWPORT_MARGIN, vh - minVisibleHeight - DROPDOWN_VIEWPORT_MARGIN);
    }

    const maxAvailableHeight = Math.max(80, vh - top - DROPDOWN_VIEWPORT_MARGIN);
    submenu.style.top = `${top}px`;
    submenu.style.left = `${left}px`;
    submenu.style.maxHeight = `${maxAvailableHeight}px`;
    syncScrollableState(submenu);
}

function ensureSubmenuListeners(menuTitle, submenu) {
    if (!submenu || submenu._listenersBound) return;
    submenu._listenersBound = true;

    submenu.addEventListener('click', (event) => {
        if (!event.target.closest('.utilityButton')) {
            event.stopPropagation();
        }
    });

    submenu.addEventListener('scroll', () => {
        updateScrollIndicatorState(submenu);
    }, { passive: true });

    submenu.addEventListener('mouseenter', () => {
        if (menuTitle._hoverCloseTimer) {
            clearTimeout(menuTitle._hoverCloseTimer);
            menuTitle._hoverCloseTimer = null;
        }
    });

    submenu.addEventListener('mouseleave', () => {
        const isPortrait = window.matchMedia('(max-aspect-ratio: 1/1)').matches;
        if (isPortrait || !window.matchMedia('(hover: hover)').matches) return;
        if (menuTitle._hoverCloseTimer) clearTimeout(menuTitle._hoverCloseTimer);
        menuTitle._hoverCloseTimer = setTimeout(() => {
            closeSubmenu(menuTitle);
        }, 100);
    });

    submenu.addEventListener('keydown', (event) => {
        handleMenuNavigationKeydown(event, submenu, {
            triggerBtn: submenu._parentContent?._triggerBtn || null,
            parentMenuTitle: menuTitle,
            parentContent: submenu._parentContent || null
        });
    });
}

function openSubmenu(menuTitle, content, byHover = false) {
    const submenu = getSubmenuElement(menuTitle);
    if (!menuTitle || !submenu) return;
    if (menuTitle._hoverCloseTimer) {
        clearTimeout(menuTitle._hoverCloseTimer);
        menuTitle._hoverCloseTimer = null;
    }

    closeSubmenusInContent(content, menuTitle);
    submenu._parentContent = content;
    ensureSubmenuListeners(menuTitle, submenu);

    if (byHover && !menuTitle.classList.contains('open')) {
        menuTitle.dataset.hoverOpen = 'true';
    }
    menuTitle.classList.add('open');
    menuTitle.setAttribute('aria-expanded', 'true');
    if (utilityContainerEl && submenu.parentElement !== utilityContainerEl) {
        utilityContainerEl.appendChild(submenu);
        // 剛搬移進 portal 容器時需強制重排，確保初始隱藏樣式生效後再觸發過渡動畫
        void submenu.offsetWidth;
    }
    positionSubmenu(menuTitle);
    submenu.classList.add('open');
}

function closeAllDropdowns() {
    utilityDropdowns.forEach((d) => {
        d.classList.remove('open');
        const btn = d.querySelector('.utilityDropdown-btn');
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
        }
        const content = d._dropdownContent || d.querySelector('.utilityDropdown-content');
        if (content) {
            closeSubmenusInContent(content);
            // 保留在 utilityContainerEl 中，避免搬回工具列導致關閉過渡動畫被強制中斷或裁切
            content.classList.remove('open');
        }
    });
}

function positionDropdownContent(dropdown) {
    const btn = dropdown.querySelector('.utilityDropdown-btn');
    const content = dropdown._dropdownContent || dropdown.querySelector('.utilityDropdown-content');
    if (!btn || !content) return;

    const { vw, vh } = getDropdownViewportSize();
    const btnRect = btn.getBoundingClientRect();
    const top = btnRect.bottom;
    content.style.top = `${top}px`;

    let left = btnRect.left;
    const contentWidth = content.offsetWidth || 120;
    if (left + contentWidth > vw - DROPDOWN_VIEWPORT_MARGIN) {
        left = Math.max(DROPDOWN_VIEWPORT_MARGIN, vw - contentWidth - DROPDOWN_VIEWPORT_MARGIN);
    }
    content.style.left = `${left}px`;

    const maxAvailableHeight = Math.max(80, vh - top - DROPDOWN_VIEWPORT_MARGIN);
    content.style.maxHeight = `${maxAvailableHeight}px`;
    if (content.id === 'extensionsDropdownContent') {
        content.style.overflowY = 'hidden';
        const extList = content.querySelector('#extensionsMenuList');
        if (extList) {
            extList.style.flex = '0 1 auto';
            extList.style.minHeight = '0';
            extList.style.overflowY = 'auto';
            extList.style.overflowX = 'hidden';
        }
    }
    syncScrollableState(content);

    content.querySelectorAll('.utilityMenuTitle.open').forEach((menuTitle) => {
        positionSubmenu(menuTitle);
    });
}

function updateOpenDropdownPositions() {
    utilityDropdowns.forEach((d) => {
        if (d.classList.contains('open')) {
            positionDropdownContent(d);
        }
    });
}

function handleUtilityBarScroll() {
    if (document.querySelector('.utilityDropdown.open')) {
        closeAllDropdowns();
    }
}

topUtilityBtnsEl?.addEventListener('scroll', handleUtilityBarScroll, { passive: true });
topUtilityBtnsEl?.querySelectorAll('.utility-row').forEach(r => r.addEventListener('scroll', handleUtilityBarScroll, { passive: true }));
window.addEventListener('resize', updateOpenDropdownPositions, { passive: true });
window.visualViewport?.addEventListener('resize', updateOpenDropdownPositions, { passive: true });

utilityDropdowns.forEach((utilityDropdown) => {
    const utilityDropdownBtn = utilityDropdown.querySelector('.utilityDropdown-btn');
    const content = utilityDropdown.querySelector('.utilityDropdown-content');
    if (!utilityDropdownBtn || !content) return;

    utilityDropdown._dropdownContent = content;
    content._triggerBtn = utilityDropdownBtn;
    utilityDropdownBtn.setAttribute('aria-expanded', 'false');

    // 初始化時即掛載到外層 utilityContainerEl（避免開關當下搬移 DOM 導致 CSS transition 失效）
    if (utilityContainerEl && content.parentElement !== utilityContainerEl) {
        utilityContainerEl.appendChild(content);
    }

    content.querySelectorAll('.utilityMenuTitle').forEach((menuTitle) => {
        menuTitle.setAttribute('aria-expanded', 'false');
        const sub = getSubmenuElement(menuTitle);
        if (utilityContainerEl && sub && sub.parentElement !== utilityContainerEl) {
            utilityContainerEl.appendChild(sub);
        }
    });

    utilityDropdownBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        const isOpen = utilityDropdown.classList.contains('open');
        // 關閉所有其他 dropdown 及子選單
        closeAllDropdowns();
        if (!isOpen) {
            utilityDropdown.classList.add('open');
            utilityDropdownBtn.setAttribute('aria-expanded', 'true');
            if (utilityContainerEl && content.parentElement !== utilityContainerEl) {
                utilityContainerEl.appendChild(content);
                void content.offsetWidth;
            }
            positionDropdownContent(utilityDropdown);
            content.classList.add('open');
            if (event.detail === 0) {
                requestAnimationFrame(() => focusFirstMenuItem(content));
            }
        }
    });

    utilityDropdownBtn.addEventListener('keydown', (event) => {
        if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (!utilityDropdown.classList.contains('open')) return;
        if ((event.key === 'Tab' && !event.shiftKey) || event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopPropagation();
            focusFirstMenuItem(content);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            focusLastMenuItem(content);
        }
    });

    const updateOpenSubmenus = () => {
        content.querySelectorAll('.utilityMenuTitle.open').forEach((menuTitle) => {
            positionSubmenu(menuTitle);
        });
    };

    content.addEventListener('scroll', () => {
        updateScrollIndicatorState(content);
        updateOpenSubmenus();
    }, { passive: true });

    content.querySelector('#extensionsMenuList')?.addEventListener('scroll', () => {
        updateOpenSubmenus();
    }, { passive: true });

    content.addEventListener('click', (event) => {
        if (event.target.closest('.utilitySubmenu .utilityButton')) {
            return;
        }
        const menuTitle = event.target.closest('.utilityMenuTitle');
        if (!menuTitle || !content.contains(menuTitle)) {
            if (!event.target.closest('.utilityButton')) {
                event.stopPropagation();
            }
            return;
        }
        event.stopPropagation();
        const isOpen = menuTitle.classList.contains('open');
        if (isOpen && menuTitle.dataset.hoverOpen === 'true') {
            delete menuTitle.dataset.hoverOpen;
            positionSubmenu(menuTitle);
            return;
        }
        if (isOpen) {
            closeSubmenu(menuTitle);
        } else {
            openSubmenu(menuTitle, content, false);
        }
    });

    content.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            if (event.target.closest('.utilitySubmenu .utilityButton')) return;
            const menuTitle = event.target.closest('.utilityMenuTitle');
            if (!menuTitle || !content.contains(menuTitle)) return;
            event.preventDefault();
            event.stopPropagation();
            if (menuTitle.classList.contains('open')) {
                closeSubmenu(menuTitle);
            } else {
                openSubmenu(menuTitle, content, false);
                const submenu = getSubmenuElement(menuTitle);
                if (submenu) {
                    requestAnimationFrame(() => focusFirstMenuItem(submenu));
                }
            }
            return;
        }
        handleMenuNavigationKeydown(event, content, { triggerBtn: utilityDropdownBtn });
    });

    content.addEventListener('mouseover', (event) => {
        const isPortrait = window.matchMedia('(max-aspect-ratio: 1/1)').matches;
        if (isPortrait || !window.matchMedia('(hover: hover)').matches) return;
        const menuTitle = event.target.closest('.utilityMenuTitle');
        if (!menuTitle || !content.contains(menuTitle)) return;
        openSubmenu(menuTitle, content, true);
    });

    content.addEventListener('mouseout', (event) => {
        const isPortrait = window.matchMedia('(max-aspect-ratio: 1/1)').matches;
        if (isPortrait || !window.matchMedia('(hover: hover)').matches) return;
        const menuTitle = event.target.closest('.utilityMenuTitle');
        if (!menuTitle || !content.contains(menuTitle)) return;
        if (menuTitle.contains(event.relatedTarget)) return;
        if (menuTitle._hoverCloseTimer) clearTimeout(menuTitle._hoverCloseTimer);
        menuTitle._hoverCloseTimer = setTimeout(() => {
            closeSubmenu(menuTitle);
        }, 100);
    });
});

document.addEventListener('click', () => {
    closeAllDropdowns();
});

document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (document.querySelector('.popup-backdrop, .popup-window, .wmc-welcome-overlay, [role="dialog"], dialog[open]')) return;
    const openMenuTitle = document.querySelector('.utilityMenuTitle.open');
    if (openMenuTitle) {
        event.preventDefault();
        closeSubmenu(openMenuTitle);
        openMenuTitle.focus();
        return;
    }
    const openDropdown = document.querySelector('.utilityDropdown.open');
    if (openDropdown) {
        event.preventDefault();
        const btn = openDropdown.querySelector('.utilityDropdown-btn');
        closeAllDropdowns();
        btn?.focus();
    }
});

// 統一處理主介面內非原生按鈕元素的 Enter 與 Space 確認鍵操作
const appRootEl = document.getElementById('app');
if (appRootEl) {
    appRootEl.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        const tag = target.tagName;
        if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
        const activator = target.closest('[role="button"], .visual-tool-group label[tabindex="0"], .palette-item[tabindex="0"]');
        if (!activator || activator !== target) return;
        if (activator.classList.contains('disabled') || activator.getAttribute('aria-disabled') === 'true' || activator.hasAttribute('disabled')) return;
        e.preventDefault();
        activator.click();
    });
}

editorInput.addEventListener('scroll', () => {
    syncHighlightLayerScroll();
});
editorInput.addEventListener('wheel', (e) => {
    cancelEditorAutoScroll();
    if (!(e.ctrlKey || e.metaKey) || !isTextEditorVisible()) return;
    e.preventDefault();
    if (e.deltaY === 0) return;
    const delta = e.deltaY < 0 ? 1 : -1;
    adjustEditorFontSize((Number(settings.editorFontSize) || EDITOR_FONT_SIZE_DEFAULT) + delta);
}, { passive: false });
editorInput.addEventListener('pointerdown', () => {
    cancelEditorAutoScroll();
}, { passive: true });
editorInput.addEventListener('touchmove', () => {
    syncHighlightLayerScroll();
}, { passive: true });
editorInput.addEventListener('touchstart', () => {
    cancelEditorAutoScroll();
    syncHighlightLayerScroll();
}, { passive: true });

/**
 * 2. 核心更新與慣性邏輯 (Unified Time & Scroller Pipeline)
 */
const updateVisualTime = (newTime) => {
    hideFloatingMenu();
    const min = cachedTimelineMin;
    const max = cachedTimelineMax;
    const clampedTime = Math.max(min, Math.min(max, newTime));

    playbackEngine.seekToRealTime(clampedTime);
    const hasSelection = editorInput && editorInput.selectionStart !== editorInput.selectionEnd;
    if (settings.cursorFollow && !playbackEngine.isPlaying && !hasSelection) {
        const point = getCharOffsetAtIndex(nowIndex);
        editorInput.selectionStart = point;
        editorInput.selectionEnd = point;
        cursorLastIndexTime = dataIndexToTime[nowIndex] ?? 0;
    }
};

const { visualScroller, startMomentum, stopSmoothWheel, bindScrollerEvents, cancelTrackScroll } = initVisualScroller({
    visualEditor,
    previewCanvas,
    getVisualEditorRenderer: () => visualEditorRenderer,
    getPreviewRender: () => previewRender,
    getRealTime: () => playbackEngine.realTime,
    updateVisualTime,
    slideInputDebounce: (...args) => slideInputDebounce(...args),
    getSettings: () => settings,
    saveSettingsDebounce: (...args) => saveSettingsDebounce(...args),
    draw,
    getPlaybackEngine: () => playbackEngine
});

const pairs = { '(': ')', '{': '}', '[': ']' };
const closingChars = new Set(Object.values(pairs));

// 🔴 新增一個全域防重疊鎖
let isBracketProcessing = false;
let editorAutocomplete = null;

// 括號補齊／跳過
editorInput.addEventListener('beforeinput', (e) => {
    const char = e.data;
    if (!char || char.length !== 1) return;

    // 🔴 如果此時鎖是鎖上的，說明是輸入法殘留的二次觸發，直接強制攔截並丟棄！
    if (isBracketProcessing) {
        e.preventDefault();
        return;
    }

    const { selectionStart: start, selectionEnd: end, value } = editorInput;

    if (pairs[char] && settings.autocomplete) { // 開括號：自動補齊並包住選取
        e.preventDefault();

        // 🔴 激活防護鎖
        isBracketProcessing = true;

        // 將 DOM 操作推遲到非同步佇列，讓輸入法緩衝區有時間消化
        setTimeout(() => {
            const currentVal = editorInput.value;

            // 1. 精準置換文字
            editorInput.setRangeText(char + currentVal.slice(start, end) + pairs[char], start, end, 'end');

            // 2. 將游標精準定位在成對括號的中央
            editorInput.selectionStart = editorInput.selectionEnd = start + 1;

            // 3. 觸發業務邏輯更新
            if (typeof applyHighlight === 'function') applyHighlight(editorInput.value);
            if (typeof inputDebounce === 'function') inputDebounce();
            editorAutocomplete?.refresh();

            // 🔴 釋放防護鎖
            isBracketProcessing = false;
        }, 0);

    } else if (closingChars.has(char) && start === end && value[start] === char) { // 閉括號：跳過
        e.preventDefault();
        editorInput.selectionStart = editorInput.selectionEnd = start + 1;
        editorAutocomplete?.refresh();
    }
});

// Backspace 成對刪除（這部分維持不變，keydown 不受輸入法組合字根干擾）
editorInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Backspace') return;
    const { selectionStart: start, selectionEnd: end, value } = editorInput;
    if (start === end && start > 0 && pairs[value[start - 1]] === value[start] && settings.autocomplete) {
        e.preventDefault();

        editorInput.setRangeText('', start - 1, start + 1, 'end');
        editorInput.selectionStart = editorInput.selectionEnd = start - 1;

        if (typeof applyHighlight === 'function') applyHighlight(editorInput.value);
        if (typeof inputDebounce === 'function') inputDebounce();
        editorAutocomplete?.refresh();
    }
});

let _highlightRafId = null;
let _pendingHighlightText = null;
let _lastRenderedHighlightText = null;
let _lastRenderedWarningKey = null;

const editorHighlightOverlay = new EditorHighlightOverlay({
    canvas: editorHighlightCanvas,
    highlightLayer,
    virtualLayer: virtualHighlightLayer,
    getDPR,
});

editorAutocomplete = initEditorAutocomplete({
    editorInput,
    editorContainer,
    highlightLayer,
    editorHighlightOverlay,
    getSettings: () => settings,
    getMaidata: () => maidata,
    isVisualMode,
    applyHighlight,
    inputDebounce,
    recordEditorHistory,
    openSettings: () => openSettingsModal({ initialTab: 'operation' }),
});
let _lastHighlightedNoteIndex = -1;
let _lastHighlightedVersion = -1;
let _lastHighlightedEnabled = null;
let _lastAutoScrollEnabled = null;
let _editorAutoScrollRafId = null;
let _editorAutoScrollTarget = null;
let _cachedEditorClientHeight = 0;
let _cachedEditorScrollTop = null;
let _lastAutoScrollStepMs = 0;
let _lastNoteHighlightUpdateMs = 0;
let _lastUnfocusedSelKey = '';

function cancelEditorAutoScroll() {
    if (_editorAutoScrollRafId !== null) {
        cancelAnimationFrame(_editorAutoScrollRafId);
        _editorAutoScrollRafId = null;
    }
    _editorAutoScrollTarget = null;
    _lastProgrammaticScrollTop = null;
    _cachedEditorScrollTop = null;
    _lastAutoScrollStepMs = 0;
}

function stepEditorAutoScroll(nowMs = performance.now()) {
    if (_editorAutoScrollTarget === null) return false;
    const isPlaying = Boolean(playbackEngine?.isPlaying);
    let dtMs = 16.67;
    if (isPlaying && _lastAutoScrollStepMs > 0) {
        dtMs = nowMs - _lastAutoScrollStepMs;
        if (dtMs < 32) {
            return true;
        }
    }
    _lastAutoScrollStepMs = nowMs;

    const cur = _cachedEditorScrollTop !== null ? _cachedEditorScrollTop : editorInput.scrollTop;
    const diff = _editorAutoScrollTarget - cur;
    if (Math.abs(diff) <= 1.2) {
        editorInput.scrollTop = _editorAutoScrollTarget;
        highlightLayer.scrollTop = _editorAutoScrollTarget;
        _lastProgrammaticScrollTop = _editorAutoScrollTarget;
        _cachedEditorScrollTop = _editorAutoScrollTarget;
        virtualHighlightLayer.refreshViewport(_editorAutoScrollTarget, _cachedEditorClientHeight || highlightLayer.clientHeight);
        editorHighlightOverlay.render();
        _editorAutoScrollTarget = null;
        return false;
    }
    const viewH = _cachedEditorClientHeight > 0 ? _cachedEditorClientHeight : editorInput.clientHeight;
    if (viewH > 0) _cachedEditorClientHeight = viewH;
    const baseFactor = Math.abs(diff) > viewH ? 0.35 : 0.22;
    const frames = isPlaying ? Math.max(1, Math.min(4, dtMs / 16.67)) : 1;
    const factor = frames === 1 ? baseFactor : (1 - Math.pow(1 - baseFactor, frames));
    const nextTop = cur + diff * factor;
    editorInput.scrollTop = nextTop;
    highlightLayer.scrollTop = nextTop;
    _lastProgrammaticScrollTop = nextTop;
    _cachedEditorScrollTop = nextTop;
    virtualHighlightLayer.refreshViewport(nextTop, viewH);
    editorHighlightOverlay.render();
    return true;
}

function smoothScrollEditorTo(targetTop) {
    const viewH = editorInput.clientHeight;
    if (viewH > 0) _cachedEditorClientHeight = viewH;
    const curTop = editorInput.scrollTop;
    _cachedEditorScrollTop = curTop;
    const maxScroll = Math.max(0, editorInput.scrollHeight - viewH);
    const clamped = Math.max(0, Math.min(maxScroll, targetTop));
    if (Math.abs(clamped - curTop) < 1) return;

    _editorAutoScrollTarget = clamped;
    // 播放期間合併至主渲染迴圈 draw() 同步推進，避免額外 rAF 競爭主執行緒
    if (playbackEngine?.isPlaying) {
        if (_editorAutoScrollRafId !== null) {
            cancelAnimationFrame(_editorAutoScrollRafId);
            _editorAutoScrollRafId = null;
        }
        return;
    }
    if (_editorAutoScrollRafId !== null) return;

    const step = (ts) => {
        _editorAutoScrollRafId = null;
        if (stepEditorAutoScroll(ts)) {
            _editorAutoScrollRafId = requestAnimationFrame(step);
        }
    };
    _editorAutoScrollRafId = requestAnimationFrame(step);
}

function getTrimmedNoteRange(text, start, end) {
    let s = Math.max(0, start);
    let e = Math.min(text.length, end);
    while (s < e) {
        if (/\s/.test(text[s])) {
            s++;
        } else if (text[s] === '|' && text[s + 1] === '|') {
            s += 2;
            while (s < e && text[s] !== '\n' && text[s] !== '\r') s++;
        } else if (text[s] === '|' && text[s + 1] === '*') {
            s += 2;
            while (s < e) {
                if (text[s] === '*' && text[s + 1] === '|') {
                    s += 2;
                    break;
                }
                s++;
            }
        } else {
            break;
        }
    }
    while (e > s && /\s/.test(text[e - 1])) {
        e--;
    }
    return { start: s, end: e };
}

function clearCurrentNoteHighlight() {
    editorHighlightOverlay.clearCurrentNoteRects();
    _lastHighlightedNoteIndex = -1;
}

function updateUnfocusedSelectionHighlight(force = false) {
    const editorShown = editorContainer && editorContainer.style.display !== 'none' && !isVisualMode();
    const isEditorFocused = document.activeElement === editorInput && (typeof document.hasFocus !== 'function' || document.hasFocus());
    const selStart = editorInput?.selectionStart ?? 0;
    const selEnd = editorInput?.selectionEnd ?? 0;
    const shouldShow = Boolean(editorShown && !isEditorFocused && selStart < selEnd);

    if (!shouldShow) {
        if (_lastUnfocusedSelKey !== '') {
            editorHighlightOverlay.clearSelectionRects();
            _lastUnfocusedSelKey = '';
        }
        return;
    }

    const key = `${selStart}:${selEnd}:${editorHighlightOverlay.textVersion}:${editorInput.textLength}`;
    if (!force && key === _lastUnfocusedSelKey) return;
    _lastUnfocusedSelKey = key;

    const rects = editorHighlightOverlay.measureContentRects(selStart, selEnd, 1, false);
    editorHighlightOverlay.setSelectionRects(rects);
}

editorInput.addEventListener('focus', () => updateUnfocusedSelectionHighlight(true));
editorInput.addEventListener('blur', () => updateUnfocusedSelectionHighlight(true));
window.addEventListener('focus', () => updateUnfocusedSelectionHighlight(true));
window.addEventListener('blur', () => updateUnfocusedSelectionHighlight(true));

function updateCurrentNoteHighlight(force = false) {
    const highlightEnabled = settings.highlightCurrentNote !== false;
    const autoScrollEnabled = settings.editorAutoScroll !== false && Boolean(playbackEngine?.isPlaying);
    const editorShown = editorContainer && editorContainer.style.display !== 'none' && !isVisualMode();
    if ((!highlightEnabled && !autoScrollEnabled) || !editorShown || notes.length === 0 || rawData.length === 0) {
        if (_lastHighlightedEnabled !== false || _lastAutoScrollEnabled !== false || _lastHighlightedNoteIndex !== -1) {
            clearCurrentNoteHighlight();
            cancelEditorAutoScroll();
            _lastHighlightedEnabled = false;
            _lastAutoScrollEnabled = false;
        }
        return;
    }

    const currentVersion = virtualHighlightLayer.version;
    if (
        !force &&
        _lastHighlightedEnabled === highlightEnabled &&
        _lastAutoScrollEnabled === autoScrollEnabled &&
        nowIndex === _lastHighlightedNoteIndex &&
        currentVersion === _lastHighlightedVersion
    ) {
        return;
    }

    // 播放期間節流文字高亮與 DOM 量測（~22Hz），避免高 BPM 極密譜面每幀觸發 getClientRects/getBoundingClientRect 同步排版重排
    const isPlaying = Boolean(playbackEngine?.isPlaying);
    if (!force && isPlaying && _lastHighlightedEnabled === highlightEnabled && _lastAutoScrollEnabled === autoScrollEnabled) {
        const nowMs = performance.now();
        if (_lastNoteHighlightUpdateMs > 0 && (nowMs - _lastNoteHighlightUpdateMs) < 45) {
            return;
        }
        _lastNoteHighlightUpdateMs = nowMs;
    } else {
        _lastNoteHighlightUpdateMs = isPlaying ? performance.now() : 0;
    }

    _lastHighlightedEnabled = highlightEnabled;
    _lastAutoScrollEnabled = autoScrollEnabled;
    _lastHighlightedNoteIndex = nowIndex;
    _lastHighlightedVersion = currentVersion;

    const text = virtualHighlightLayer.textLength > 0 ? virtualHighlightLayer.text : editorInput.value;

    const rawRange = getNoteRangeAtIndex(nowIndex);
    const rangeOffsets = getTrimmedNoteRange(text, rawRange.start, rawRange.end);
    const rects = editorHighlightOverlay.measureContentRects(rangeOffsets.start, rangeOffsets.end, 2, true);

    if (highlightEnabled) {
        editorHighlightOverlay.setCurrentNoteRects(rects);
    } else {
        editorHighlightOverlay.clearCurrentNoteRects();
    }

    if (autoScrollEnabled && rects && rects.length > 0) {
        const firstRect = rects[0];
        const noteTop = firstRect.y;
        const noteBottom = noteTop + firstRect.h;
        const viewTop = _editorAutoScrollTarget !== null
            ? _editorAutoScrollTarget
            : (_cachedEditorScrollTop !== null ? _cachedEditorScrollTop : editorInput.scrollTop);
        const viewH = _cachedEditorClientHeight > 0 ? _cachedEditorClientHeight : editorInput.clientHeight;
        if (viewH > 0) {
            _cachedEditorClientHeight = viewH;
            const topSafe = viewH * 0.15;
            const bottomSafe = viewH * 0.65;
            if (noteTop < viewTop + topSafe || noteBottom > viewTop + bottomSafe) {
                smoothScrollEditorTo(noteTop - viewH * 0.35);
            }
        }
    }
}

function renderHighlightNow(text) {
    const diagnosticRanges = [];
    if (settings.enableSyntaxCheck !== false) {
        for (let i = 0; i < errorPositions.length; i++) {
            const range = getNoteRangeAtIndex(errorPositions[i]);
            diagnosticRanges.push({ start: range.start, end: range.end, level: 'error' });
        }
        for (let i = 0; i < warningPositions.length; i++) {
            const range = getNoteRangeAtIndex(warningPositions[i]);
            diagnosticRanges.push({ start: range.start, end: range.end, level: 'warning' });
        }
    }
    if (settings.enableImpossibleCheck && impossiblePositions.length > 0) {
        for (let i = 0; i < impossiblePositions.length; i++) {
            const range = getNoteRangeAtIndex(impossiblePositions[i]);
            diagnosticRanges.push({ start: range.start, end: range.end, level: 'impossible' });
        }
    }
    const warningKey = diagnosticRanges.map(r => `${r.level}:${r.start}:${r.end}`).join(',');

    // 若文字與錯誤/警告範圍完全未變，直接跳過 DOM 重構以杜絕不必要的 Reflow
    if (text === _lastRenderedHighlightText && warningKey === _lastRenderedWarningKey) {
        return;
    }

    _lastRenderedHighlightText = text;
    _lastRenderedWarningKey = warningKey;
    const { textChanged } = virtualHighlightLayer.update(text, diagnosticRanges);
    // 確保文字高度變化後立刻與 editorInput 捲動位置對齊
    if (highlightLayer.scrollTop !== editorInput.scrollTop || highlightLayer.scrollLeft !== editorInput.scrollLeft) {
        highlightLayer.scrollTop = editorInput.scrollTop;
        highlightLayer.scrollLeft = editorInput.scrollLeft;
        virtualHighlightLayer.refreshViewport(editorInput.scrollTop, highlightLayer.clientHeight);
    }
    editorHighlightOverlay.invalidateText({ clearRects: textChanged });
    updateCurrentNoteHighlight(true);
    updateUnfocusedSelectionHighlight(true);
}

function applyHighlight(text, immediate = false) {
    if (text !== _lastDecodedText) {
        _rawOffsetsFresh = false;
    }
    _pendingHighlightText = text;

    if (immediate) {
        if (_highlightRafId !== null) {
            cancelAnimationFrame(_highlightRafId);
            _highlightRafId = null;
        }
        renderHighlightNow(text);
        return;
    }

    if (_highlightRafId !== null) return;

    _highlightRafId = requestAnimationFrame(() => {
        _highlightRafId = null;
        if (_pendingHighlightText !== null) {
            renderHighlightNow(_pendingHighlightText);
        }
    });
}

// === 實例化中央播放引擎 (PlaybackEngine) ===
const playbackEngine = new PlaybackEngine({
    appContext,
    audioManager,
    majdataWs,
    getSettings: () => settings,
    getRenderer: () => renderer,
    getNotes: () => notes,
    getEndTime: () => endTime,
    getMusicDelay: () => musicDelay,
    getClockBpm: () => clockBpm,
    getIsSimplayCheck: () => simPlayCheckController.enabled,
    getNowIndex: () => nowIndex,
    getRawData: () => rawData,
    getDataIndexToTime: () => dataIndexToTime,
    getCharOffsetAtIndex,
    getSecondaryWindow: () => secondaryWindow,
    getSecondCtx: () => secondCtx,
    getBackgroundImage: () => backgroundImage,
    getBackgroundVideo: () => backgroundVideo,
    editorBackgroundImage,
    editorBackgroundVideo,
    editorInput,
    changeDifficulty,
    getMaidata: () => maidata,
    draw: (dt) => draw(dt),
    updateSlider: (time, force = false) => updateSlider(time, force),
    projSet,
    stopSmoothWheel: () => stopSmoothWheel(),
    onTimeUpdate: (rt, gt, lst) => {
        realTime = rt;
        globalTime = gt;
        if (lst !== undefined) lastStartTime = lst;
    },
    onNotesReset: (targetGlobalTime, opts) => {
        simPlayCheckController.onSeekOrReset(targetGlobalTime, audioManager, opts);
    },
});

appContext.register('playbackEngine', playbackEngine);

const playbackController = new PlaybackController({
    engine: playbackEngine,
    onWaitStart: () => audioManager?.ensureContextSync(),
    onStartFailed: () => simpleToast({ content: t('toast.playbackStartFailed'), type: 'error' }),
});
playbackController.addStartCondition('assets', () => {
    if (isImagesLoaded) return true;
    simpleToast({ content: t('toast.loadingAssetsWait'), type: 'info' });
    return false;
});
appContext.register('playbackController', playbackController);
const syncButton = getButton('syncPlay', 'utility');
let lastSyncedChartSignature = null;
let resolveSyncPlayWait = null;
const cancelSyncPlayWait = () => {
    const settle = resolveSyncPlayWait;
    resolveSyncPlayWait = null;
    settle?.(false);
};
const getChartSyncSignature = () => {
    const snapshot = appContext.getProjectSnapshot();
    return JSON.stringify([
        snapshot.projectId,
        snapshot.selectedDifficulty,
        snapshot.fumen,
        snapshot.title,
        snapshot.artist,
        snapshot.musicDelay
    ]);
};
const editorSync = isFeatureEnabled('pairSync') ? new SyncManager({
    lockRole: 'host',
    pairServerUrl: settings?.pairServerUrl,
    getPlaybackState: () => ({
        playing: playbackEngine.isPlaying,
        time: playbackEngine.realTime,
        speed: settings.playbackSpeed || 1
    }),
    waitForAudio: async () => {
        await audioManager.bgmReady;
        if (!audioManager?.useRenderedSfx) return;
        const isSimplayCheck = Boolean(simPlayCheckController?.enabled);
        if (audioManager.isPlayMode && !isSimplayCheck) return;
        audioManager.ensureRenderedSfx?.({
            notes: notes || [],
            settings: settings || {},
            clockBpm: clockBpm || 60,
            answerOnly: isSimplayCheck,
        });
    },
    onStatusChange: () => {
        editorSync?.updateButtonUI(syncButton);
        if (!editorSync?.isConnected()) {
            lastSyncedChartSignature = null;
            cancelSyncPlayWait();
        }
    },
    onStartCancelled: () => cancelSyncPlayWait(),
    getProjectData: () => {
        const snapshot = appContext.getProjectSnapshot();
        return {
            chart: {
                projectKey: snapshot.projectId,
                fumen: snapshot.fumen,
                fullMaidata: snapshot.fullMaidata,
                title: snapshot.title,
                artist: snapshot.artist,
                musicDelay: snapshot.musicDelay,
                selectedDifficulty: snapshot.selectedDifficulty
            },
            audio: appContext.getProjectAsset('audio')
        };
    },
    onPlay: (time, speed) => {
        if (!isImagesLoaded) return;
        if (speed !== settings.playbackSpeed) setPlaybackSpeed(speed);
        playbackEngine.seekToRealTime(time);
        if (!playbackEngine.isPlaying) playbackEngine.play();
    },
    onPause: () => {
        cancelSyncPlayWait();
        if (playbackEngine.isPlaying) playbackEngine.pause();
    },
    onRestart: () => playbackEngine.reset(),
    onSeek: time => playbackEngine.seekToRealTime(time),
    onSpeed: setPlaybackSpeed
}) : null;
const syncChartIfChanged = () => {
    if (!editorSync?.isConnected()) return;
    const signature = getChartSyncSignature();
    if (signature === lastSyncedChartSignature) return;
    editorSync.pushChart()
        .then(() => {
            lastSyncedChartSignature = signature;
        })
        .catch(error => console.warn('[Sync] Chart transfer failed', error));
};
if (editorSync) {
    if (syncButton) {
        syncButton.addEventListener('click', () => {
            editorSync.openSyncModal({ titleKey: 'menu.toolsSyncPlay' });
        });
    }
    playbackController.addStartCondition('pairSync', ({ realTime, signal }) => {
        if (!editorSync.isConnected()) return true;
        const waiting = editorSync.requestPlay(realTime, settings.playbackSpeed || 1);
        if (!waiting) return true;
        return new Promise((resolve) => {
            const settle = (value) => {
                if (resolveSyncPlayWait === settle) resolveSyncPlayWait = null;
                resolve(value);
            };
            resolveSyncPlayWait = settle;
            if (signal.aborted) {
                editorSync.sendPause();
                settle(false);
                return;
            }
            signal.addEventListener('abort', () => {
                // 遠端起播前跳轉觸發 abort 時 _isRemoteTriggered 為 true，sendPause 會自動忽略
                editorSync.sendPause();
                settle(false);
            }, { once: true });
        });
    });
    eventBus.on(EVENTS.MAIDATA_CHANGED, syncChartIfChanged);
    eventBus.on(EVENTS.PLAYBACK_SEEK, ({ realTime }) => editorSync.sendSeek(realTime));
    eventBus.on(EVENTS.PLAYBACK_STATE_CHANGED, ({ isPlaying, realTime }) => {
        if (isPlaying) {
            editorSync.sendPlay(realTime, settings.playbackSpeed || 1);
        } else {
            editorSync.sendPause();
            editorSync.sendSeek(realTime);
        }
    });
    eventBus.on(EVENTS.PROJECT_LOADED, () => {
        lastSyncedChartSignature = null;
        editorSync.pushProject()
            .then(() => {
                if (editorSync.isConnected()) {
                    lastSyncedChartSignature = getChartSyncSignature();
                }
            })
            .catch(error => console.warn('[Sync] Project transfer failed', error));
    });
}
appContext.register('getIsImagesLoaded', () => isImagesLoaded);
appContext.register('getIsInitComplete', () => isInitComplete);

function updatePlayButton() {
    const { isPlaying } = playbackEngine;
    const { isPending } = playbackController;
    playButton.dataset.playing = String(isPlaying);
    playButton.dataset.pending = String(isPending);
    playButton.setAttribute('aria-busy', String(isPending));
    playButton.children[0].innerText = isPlaying ? 'pause' : (isPending ? 'sync' : 'play_arrow');
}

eventBus.on(EVENTS.PLAYBACK_PENDING_CHANGED, updatePlayButton);

// 監聽播放狀態變更，自動同步按鈕 UI
eventBus.on(EVENTS.PLAYBACK_STATE_CHANGED, ({ isPlaying, realTime }) => {
    hideFloatingMenu();
    updatePlayButton();
    updateSlider(realTime ?? playbackEngine.realTime, true);
    if (isPlaying) {
        updateCurrentNoteHighlight(true);
    } else {
        cancelEditorAutoScroll();
    }
});

// UI 控制按鈕綁定
playButton.addEventListener('click', () => playbackController.toggle());
resetButton.addEventListener('click', () => playbackEngine.reset());
stopButton.addEventListener('click', () => playbackEngine.stop());

timeline.addEventListener('pointerdown', () => {
    isTimelineDragging = true;
    playbackEngine.timeControlSliding = true;
    if (playbackEngine.isPlaying) {
        audioManager?.stopBGM();
    }
});
timeline.addEventListener('input', () => {
    playbackEngine.timeControlSliding = true;
    const val = parseFloat(timeline.value);
    syncTimelineProgress(val);
    updateVisualTime(val);
    slideInputDebounce();
});
timeline.addEventListener('pointerup', () => {
    isTimelineDragging = false;
    slideInputDebounce();
});
timeline.addEventListener('pointercancel', () => {
    isTimelineDragging = false;
    syncTimelineProgress(parseFloat(timeline.value));
    slideInputDebounce();
});
timeline.addEventListener('change', () => {
    isTimelineDragging = false;
    const val = parseFloat(timeline.value);
    syncTimelineProgress(val);
    slideInputDebounce();
    projSet('timeControl', playbackEngine.realTime).catch(() => { });
});

// 保持既有輔助函式簽名向後相容
function updatePauseBackgroundDisplay() {
    playbackEngine.updatePauseBackgroundDisplay();
}

function updateVideoBackgroundDisplay() {
    playbackEngine.updateVideoBackgroundDisplay();
}

function requestNextFrame(callback) {
    playbackEngine.requestNextFrame(callback);
}

function cancelNextFrame() {
    playbackEngine.cancelNextFrame();
}

const slideInputDebounce = () => playbackEngine.slideInputDebounce();
const videoSeekDebounce = (time) => playbackEngine.videoSeekDebounce(time);

if (connectMajdataViewButton) {
    connectMajdataViewButton.addEventListener('click', () => {
        const url = settings.majdataWsUrl || 'ws://127.0.0.1:8083/majdata';
        majdataWs.toggleConnection(url);
    });
}

const formatSpeedPopoverValue = (speed) => {
    const numericSpeed = Number(speed);
    const validSpeed = Number.isFinite(numericSpeed) && numericSpeed > 0 ? numericSpeed : 1;
    return `${validSpeed.toFixed(2)}x`;
};

const setSpeedPopoverOpen = (open) => {
    if (!speedPopover || !speedControlButton) return;
    const isOpen = Boolean(open);
    speedPopover.classList.toggle('is-open', isOpen);
    speedControlButton.classList.toggle('is-active', isOpen);
    speedControlButton.setAttribute('aria-expanded', String(isOpen));
    speedPopover.setAttribute('aria-hidden', String(!isOpen));
    speedPopover.inert = !isOpen;
    if (isOpen && speedPopoverInput) {
        speedPopoverInput.value = formatSpeedPopoverValue(settings.playbackSpeed);
    }
};

if (speedControlButton && speedPopover) {
    speedControlButton.addEventListener('click', (e) => {
        e.stopPropagation();
        setSpeedPopoverOpen(!speedPopover.classList.contains('is-open'));
    });

    speedPopover.addEventListener('click', (e) => {
        e.stopPropagation();
    });

    speedPopoverMinus?.addEventListener('click', () => {
        const sp = Math.max(0.25, (Number(settings.playbackSpeed) || 1) - 0.25);
        setPlaybackSpeed(sp);
    });

    speedPopoverAdd?.addEventListener('click', () => {
        const sp = Math.min(2.0, (Number(settings.playbackSpeed) || 1) + 0.25);
        setPlaybackSpeed(sp);
    });

    speedPopoverReset?.addEventListener('click', () => {
        setPlaybackSpeed(1);
    });

    if (speedPopoverInput) {
        speedPopoverInput.addEventListener('focus', () => {
            speedPopoverInput.select();
        });

        speedPopoverInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                speedPopoverInput.blur();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                speedPopoverInput.value = formatSpeedPopoverValue(settings.playbackSpeed);
                speedPopoverInput.blur();
                setSpeedPopoverOpen(false);
                speedControlButton.focus();
            }
        });

        speedPopoverInput.addEventListener('change', () => {
            const raw = speedPopoverInput.value.trim().replace(/x$/i, '');
            const speed = parseFloat(raw);
            if (isNaN(speed) || speed <= 0) {
                simpleToast({ content: t('toast.invalidPlaybackSpeed'), type: 'warning', timeout: 1800 });
                speedPopoverInput.value = formatSpeedPopoverValue(settings.playbackSpeed);
                return;
            }
            setPlaybackSpeed(speed);
            speedPopoverInput.value = formatSpeedPopoverValue(settings.playbackSpeed);
        });
    }

    document.addEventListener('click', (e) => {
        if (!speedPopover.classList.contains('is-open')) return;
        if (!speedPopover.contains(e.target) && !speedControlButton.contains(e.target)) {
            setSpeedPopoverOpen(false);
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && speedPopover.classList.contains('is-open')) {
            setSpeedPopoverOpen(false);
            speedControlButton.focus();
        }
    });
}

function updatePlaycontrol(visualVisible = false, isHidden = false) {
    const pc = document.querySelector('#playControlContainer');
    if (!isHidden) {
        setSpeedPopoverOpen(false);
        timeline.style.display = 'none';
        pc.style.display = 'none';
        if (playCapsulesContainer) {
            playCapsulesContainer.style.display = 'none';
            setCapsulePointerHover(false);
        }
        hideButton.dataset.hidden = 'true';
        syncMiniPreviewLayout({ isVisual: visualVisible, isPlayHidden: true });
        showPlayControlsBtn.style.display = 'flex';
    } else {
        showPlayControlsBtn.style.display = 'none';
        if (playCapsulesContainer) {
            const capsuleMode = normalizeTimeDisplayCapsuleMode(settings.timeDisplayCapsule);
            const showTime = capsuleMode === 'both' || capsuleMode === 'time';
            const showSpeed = capsuleMode === 'both' || capsuleMode === 'speed';
            const showCapsule = showTime || showSpeed;
            playCapsulesContainer.style.display = showCapsule ? '' : 'none';
            if (timeDisplayCapsule) timeDisplayCapsule.style.display = showTime ? '' : 'none';
            if (speedDisplayCapsule) speedDisplayCapsule.style.display = showSpeed ? '' : 'none';
            if (showCapsule) {
                if (showTime) updateTimeCapsule(playbackEngine?.realTime ?? realTime);
                if (showSpeed) updateSpeedCapsule(settings.playbackSpeed);
            } else {
                setCapsulePointerHover(false);
            }
        }
        hideButton.dataset.hidden = 'false';
        timeline.style.display = settings.globalTimeline ? 'block' : 'none';
        pc.style.display = 'flex';
        syncMiniPreviewLayout({ isVisual: visualVisible, isPlayHidden: false });
    }
}

if (previewHeightResizer) {
    let isDraggingPreviewResizer = false;
    let dragStartY = 0;
    let dragStartHeight = DEFAULT_MINI_PREVIEW_HEIGHT;
    let pendingPreviewHeight = null;
    let previewResizeRafId = null;
    let hasDraggedPreview = false;
    let previewDragStartTarget = null;
    let lastPreviewTapTime = 0;

    bindFloatingToolbarButton(previewHeightPositionBtn, previewHeightResizer, previewHeightResizerToolbar, () => {
        if (settings.lockMiniPreviewHeight) return;
        const nextPos = normalizeMiniPreviewPosition(settings.miniPreviewPosition) === 'top' ? 'bottom' : 'top';
        settings.miniPreviewPosition = nextPos;
        syncMiniPreviewLayout();
        saveSettingsDebounce();
        resize(true);
        eventBus.emit(EVENTS.SETTINGS_CHANGED, { key: 'miniPreviewPosition', value: nextPos, source: 'resizerToolbar' });
    });

    bindFloatingToolbarButton(previewHeightLockBtn, previewHeightResizer, previewHeightResizerToolbar, () => {
        const nextLocked = !settings.lockMiniPreviewHeight;
        settings.lockMiniPreviewHeight = nextLocked;
        syncPanelLockUI();
        saveSettingsDebounce();
        eventBus.emit(EVENTS.SETTINGS_CHANGED, { key: 'lockMiniPreviewHeight', value: nextLocked, source: 'resizerToolbar' });
    });

    const commitPreviewHeight = (heightPx, { forceResize = true, save = true, source = 'resizer' } = {}) => {
        settings.miniPreviewHeight = getClampedMiniPreviewHeight(heightPx);
        const { clampedH } = syncMiniPreviewLayout();
        settings.miniPreviewHeight = clampedH;
        resize(forceResize);
        if (save) {
            saveSettingsDebounce();
            eventBus.emit(EVENTS.SETTINGS_CHANGED, { key: 'miniPreviewHeight', value: clampedH, source });
        }
        return clampedH;
    };

    previewHeightResizer.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || previewContainer?.style.display === 'none' || hideButton.dataset.hidden === 'true') return;
        if (settings.lockMiniPreviewHeight) {
            if (e.pointerType === 'mouse') {
                previewHeightResizer.classList.remove('toolbar-active');
            } else {
                previewHeightResizer.classList.toggle('toolbar-active');
            }
            e.preventDefault();
            return;
        }
        isDraggingPreviewResizer = true;
        hasDraggedPreview = false;
        previewDragStartTarget = e.target;
        dragStartY = e.clientY;
        dragStartHeight = getClampedMiniPreviewHeight(settings.miniPreviewHeight);
        pendingPreviewHeight = null;
        document.body.classList.add('resizing-panels');
        previewHeightResizer.classList.add('dragging');
        previewHeightResizer.setPointerCapture(e.pointerId);
        e.preventDefault();
    });

    previewHeightResizer.addEventListener('pointermove', (e) => {
        if (!isDraggingPreviewResizer) return;
        const isTop = normalizeMiniPreviewPosition(settings.miniPreviewPosition) === 'top';
        const deltaY = isTop ? (e.clientY - dragStartY) : (dragStartY - e.clientY);
        if (Math.abs(deltaY) >= 3) {
            hasDraggedPreview = true;
        }
        pendingPreviewHeight = getClampedMiniPreviewHeight(dragStartHeight + deltaY);
        if (!previewResizeRafId) {
            previewResizeRafId = requestAnimationFrame(() => {
                previewResizeRafId = null;
                if (pendingPreviewHeight !== null) {
                    commitPreviewHeight(pendingPreviewHeight, { forceResize: false, save: false });
                }
            });
        }
    });

    const stopDraggingPreviewResizer = (e) => {
        if (!isDraggingPreviewResizer) return;
        isDraggingPreviewResizer = false;
        document.body.classList.remove('resizing-panels');
        previewHeightResizer.classList.remove('dragging');
        if (previewResizeRafId) {
            cancelAnimationFrame(previewResizeRafId);
            previewResizeRafId = null;
        }
        if (e.pointerId !== undefined && previewHeightResizer.hasPointerCapture(e.pointerId)) {
            try { previewHeightResizer.releasePointerCapture(e.pointerId); } catch (_) { }
        }
        if (pendingPreviewHeight !== null) {
            commitPreviewHeight(pendingPreviewHeight, { forceResize: true, save: true });
            pendingPreviewHeight = null;
        } else if (hasDraggedPreview) {
            commitPreviewHeight(settings.miniPreviewHeight, { forceResize: true, save: true });
        }
        if (!hasDraggedPreview && e.type === 'pointerup') {
            const clickedResetTarget = previewDragStartTarget === previewHeightResizer
                || Boolean(previewDragStartTarget?.closest?.('#previewHeightDragHandle'));
            if (clickedResetTarget) {
                const now = performance.now();
                if (now - lastPreviewTapTime < 350) {
                    lastPreviewTapTime = 0;
                    commitPreviewHeight(DEFAULT_MINI_PREVIEW_HEIGHT, { forceResize: true, save: true });
                    previewDragStartTarget = null;
                    return;
                }
                lastPreviewTapTime = now;
            } else {
                lastPreviewTapTime = 0;
            }
            if (e.pointerType === 'mouse') {
                previewHeightResizer.classList.remove('toolbar-active');
            } else {
                previewHeightResizer.classList.toggle('toolbar-active');
            }
        } else {
            lastPreviewTapTime = 0;
        }
        previewDragStartTarget = null;
    };

    previewHeightResizer.addEventListener('pointerup', stopDraggingPreviewResizer);
    previewHeightResizer.addEventListener('pointercancel', stopDraggingPreviewResizer);
    document.addEventListener('pointerdown', (e) => {
        if (!previewHeightResizer.contains(e.target)) {
            previewHeightResizer.classList.remove('toolbar-active');
        }
    });
    previewHeightResizer.addEventListener('keydown', (e) => {
        if (settings.lockMiniPreviewHeight || previewContainer?.style.display === 'none' || hideButton.dataset.hidden === 'true') return;
        const step = e.shiftKey ? 16 : 4;
        const isTop = normalizeMiniPreviewPosition(settings.miniPreviewPosition) === 'top';
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            commitPreviewHeight(getClampedMiniPreviewHeight(settings.miniPreviewHeight) + (isTop ? -step : step));
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            commitPreviewHeight(getClampedMiniPreviewHeight(settings.miniPreviewHeight) + (isTop ? step : -step));
        }
    });
}

showPlayControlsBtn.addEventListener('click', () => {
    hideButton.click();
});

hideButton.addEventListener('click', () => {
    const visualVisible = visualEditor.style.display !== 'none';
    const isHidden = hideButton.dataset.hidden === 'true';

    updatePlaycontrol(visualVisible, isHidden);
    resize();
});

/**
 * 選取指定索引音符並將編輯器捲動至對應位置（同步高亮層與誤差 fallback）。
 * @param {number} noteIdx
 */
function scrollEditorToIndex(noteIdx) {
    const range = getNoteRangeAtIndex(noteIdx);
    const text = editorInput.value;
    const trimmed = getTrimmedNoteRange(text, range.start, range.end);

    editorInput.focus({ preventScroll: true });
    editorInput.setSelectionRange(range.start, range.end);

    const viewH = editorInput.clientHeight;
    if (viewH <= 0) return;

    let noteTop = null;
    let rects = editorHighlightOverlay.measureContentRects(trimmed.start, trimmed.end, 2, true);
    if ((!rects || rects.length === 0) && text.length > 0) {
        const anchor = Math.min(Math.max(0, range.start), text.length - 1);
        rects = editorHighlightOverlay.measureContentRects(anchor, anchor + 1, 2, false);
    }

    if (rects && rects.length > 0) {
        noteTop = rects[0].y;
    } else {
        const style = getComputedStyle(editorInput);
        const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.4) || 20;
        const lineIdx = text.slice(0, range.start).split('\n').length - 1;
        noteTop = lineIdx * lineHeight;
    }

    const maxScroll = Math.max(0, editorInput.scrollHeight - viewH);
    const targetTop = Math.max(0, Math.min(maxScroll, noteTop - viewH * 0.35));
    cancelEditorAutoScroll();
    smoothScrollEditorTo(targetTop);
}

getNowNoteIndex.addEventListener('click', () => {
    scrollEditorToIndex(nowIndex);
});

function seekToTime(targetTime) {
    playbackEngine.seekToTime(targetTime);
}

function indexFromCursor(text, point) {
    if (!text || point <= 0) return 0;
    if (_rawOffsetsFresh && text === _lastDecodedText && rawCharOffsets.length === rawData.length + 1) {
        return binarySearchRawCharIndex(point);
    }
    return scanTopLevelCommas(text, Math.min(point, text.length)).count;
}

getCursorNoteIndex.addEventListener('click', () => {
    const point = editorInput.selectionStart;
    const noteIdx = indexFromCursor(editorInput.value, point);
    const targetTime = dataIndexToTime[noteIdx] ?? 0;
    seekToTime(targetTime);
    editorInput.focus();
});

const rotateSelection = (dir) => {
    if (isVisualMode()) {
        visualTransformSelection('rotate', dir);
        return;
    }
    applySelectedRotation(dir, { editorInput, applyHighlight, recordEditorHistory, inputDebounce });
};
const flipVertical = () => {
    if (isVisualMode()) {
        visualTransformSelection('flipV');
        return;
    }
    applyVerticalFlip({ editorInput, applyHighlight, recordEditorHistory, inputDebounce });
};
const flipHorizontal = () => {
    if (isVisualMode()) {
        visualTransformSelection('flipH');
        return;
    }
    applyHorizontalFlip({ editorInput, applyHighlight, recordEditorHistory, inputDebounce });
};

rCwiseButton.addEventListener('click', () => rotateSelection(1));
rCCwiseButton.addEventListener('click', () => rotateSelection(-1));
r180Button.addEventListener('click', () => rotateSelection(4));
fVerticalButton.addEventListener('click', flipVertical);
fHorizontalButton.addEventListener('click', flipHorizontal);
if (subdivisionButton) {
    subdivisionButton.addEventListener('click', () => {
        openSubdivisionModal({
            editorInput,
            applyHighlight,
            recordEditorHistory,
            inputDebounce
        });
    });
}
if (formatDocumentButton) {
    formatDocumentButton.addEventListener('click', () => {
        handleFormatDocument(editorInput, { simpleToast, t });
    });
}

function syncPlayTimer() {
    playbackEngine.syncPlayTimer();
}

function update(timestamp) {
    playbackEngine.update(timestamp);
}

function resize(force = false) {
    const prevMiniH = document.documentElement.style.getPropertyValue('--mini-preview-height');
    const clampedMiniH = applyMiniPreviewHeight(settings.miniPreviewHeight);
    if (prevMiniH !== `${clampedMiniH}px` && previewVisible()) {
        syncMiniPreviewLayout();
    }
    applyCanvasContainerAspectRatio();
    if (editorInput && editorInput.clientHeight > 0) {
        _cachedEditorClientHeight = editorInput.clientHeight;
    }
    const dpr = getDPR();

    if (secondCtx) {
        // 若外部視窗開啟中，主視窗 Canvas 僅繪製提示訊息，僅需更新物理像素尺寸
        if (canvasContainer) {
            const w = Math.round(canvasContainer.clientWidth * dpr);
            const h = Math.round(canvasContainer.clientHeight * dpr);
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
        }
    } else if (canvasContainer && renderer) {
        if (!renderer.isVideoMode && renderer.canvas === canvas) {
            renderer.resize(canvasContainer.clientWidth, canvasContainer.clientHeight, dpr, force);
        } else if (canvas) {
            const w = Math.round(canvasContainer.clientWidth * dpr);
            const h = Math.round(canvasContainer.clientHeight * dpr);
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
        }
    }

    if (editorContainer && visualEditorRenderer) {
        visualEditorRenderer.resize(editorContainer.clientWidth, editorContainer.clientHeight, dpr, force);
    }

    if (previewContainer && previewRender) {
        previewRender.resize(previewContainer.clientWidth, previewContainer.clientHeight, dpr, force);
    }

    draw();
    editorHighlightOverlay.invalidateLayout();
    editorHighlightOverlay.refreshAccentColor();
    updateCurrentNoteHighlight(true);
    updateUnfocusedSelectionHighlight(true);
    clampFindBarPosition();
    emitViewModeChanged();
}

const secondaryWindow = new SecondaryWindowManager();
popup.addEventListener('click', () => {
    secondaryWindow.open({
        canvas,
        renderer,
        getRenderer: () => renderer,
        backgroundContainer,
        canvasOutline,
        editorBackgroundImage,
        editorBackgroundVideo,
        playButton,
        togglePlayback: () => playbackController.toggle(),
        getSettings: () => settings,
        getRealTime: () => realTime,
        getDPR,
        resize,
        draw,
        updatePauseBackgroundDisplay,
        updateVideoBackgroundDisplay,
        onClose: () => {
            secondCtx = null;
            externalWindow = null;
            syncSecondWindowBackground = () => { };
            simPlayCheckController.syncContext(canvas?.getContext('2d'));
            if (typeof draw === 'function') draw();
        }
    });
    secondCtx = secondaryWindow.secondCtx;
    externalWindow = secondaryWindow.externalWindow;
    syncSecondWindowBackground = secondaryWindow.syncBackground;
    if (playButton.dataset.playing === 'true' || keepRenderingWhilePause) {
        requestNextFrame(update);
    }
});

recordVideoButton.addEventListener('click', () => {
    openRecordVideoModal({
        audioManager,
        canvas,
        getRenderer: () => renderer,
        pausePlayback: () => playbackController.pause(),
        getEndTime: () => endTime,
        getMusicDelay: () => musicDelay,
        editorBackgroundImage,
        editorBackgroundVideo,
        getNotes: () => notes,
        getPlayScoreRes: () => playScoreRes,
        getMaidata: () => maidata,
        getNowDifficulty: () => nowDifficulty,
        getSettings: () => settings,
        draw,
    });
});

window.addEventListener('resize', resize);

const KEYBINDING_HANDLERS = {
    'playback.toggle': () => playbackController.toggle(),
    'playback.reset': () => resetButton?.click(),
    'playback.stop': () => stopButton?.click(),
    'playback.speedUp': () => {
        const sp = Math.min(2.0, (settings.playbackSpeed || 1) + 0.25);
        setPlaybackSpeed(sp);
    },
    'playback.speedDown': () => {
        const sp = Math.max(0.25, (settings.playbackSpeed || 1) - 0.25);
        setPlaybackSpeed(sp);
    },
    'playback.speedReset': () => setPlaybackSpeed(1),
    'playback.seekBackward': () => {
        const rawStep = Number(settings.seekStepSeconds);
        const step = (Number.isFinite(rawStep) && rawStep > 0) ? rawStep : 5;
        const cur = playbackEngine?.realTime ?? realTime ?? 0;
        updateVisualTime(cur - step);
    },
    'playback.seekForward': () => {
        const rawStep = Number(settings.seekStepSeconds);
        const step = (Number.isFinite(rawStep) && rawStep > 0) ? rawStep : 5;
        const cur = playbackEngine?.realTime ?? realTime ?? 0;
        updateVisualTime(cur + step);
    },
    'playback.jumpToCursor': () => getCursorNoteIndex?.click(),
    'playback.cursorToPlayhead': () => getNowNoteIndex?.click(),
    'edit.save': () => {
        isContextEdited = false;
        simpleToast({ content: t('toast.saved'), type: 'success', timeout: 1200 });
        maidata['inote_' + nowDifficulty] = editorInput.value;
        saveMaidata();
    },
    'edit.find': () => openFindBar(false),
    'edit.replace': () => openFindBar(true),
    'edit.undo': () => {
        if (undoStack.length > 0) {
            undoButton.click();
        }
    },
    'edit.redo': () => {
        if (redoStack.length > 0) {
            redoButton.click();
        }
    },
    'edit.format': () => handleFormatDocument(editorInput, { simpleToast, t }),
    'edit.toggleBk': () => handleToggleBkEx('bk', { editorInput }),
    'edit.toggleEx': () => handleToggleBkEx('ex', { editorInput }),
    'edit.rotateClockwise': () => rotateSelection(1),
    'edit.rotateCounterClockwise': () => rotateSelection(-1),
    'edit.rotate180': () => rotateSelection(4),
    'edit.flipVertical': () => flipVertical(),
    'edit.flipHorizontal': () => flipHorizontal(),
    'edit.subdivision': () => openSubdivisionModal({ editorInput, applyHighlight, recordEditorHistory, inputDebounce }),
    'visual.toolPlace': () => switchVisualTool('edit'),
    'visual.toolSelect': () => switchVisualTool('select', false),
    'visual.toolBoxSelect': () => switchVisualTool('boxSelect'),
    'visual.deleteSelected': () => {
        if (visualEditorRenderer?.selectedNotes?.size > 0) {
            const selectedList = Array.from(visualEditorRenderer.selectedNotes);
            visualDeleteNote(selectedList);
            visualEditorRenderer.clearSelection();
        }
    },
    'visual.copySelected': () => {
        if (visualEditorRenderer?.selectedNotes?.size > 0) {
            visualCopySelection(visualEditorRenderer.selectedNotes);
            return true;
        }
        const domSelection = window.getSelection?.()?.toString();
        if (domSelection) return false;
        return true;
    },
    'visual.pasteNotes': () => {
        visualPasteClipboard(globalTime);
    },
    'visual.clearSelection': () => {
        if (visualEditorRenderer && typeof visualEditorRenderer.clearSelection === 'function') {
            visualEditorRenderer.clearSelection();
        }
    },
    'view.toggleEditor': () => hideEditorButton?.click(),
    'view.toggleMode': () => {
        if (!displayModeSelect) return;
        displayModeSelect.value = isVisualMode() ? 'simai' : 'visual';
        displayModeSelect.dispatchEvent(new Event('change'));
    },
    'view.togglePlayControls': () => hideButton?.click(),
    'view.fullscreen': () => fullscreenButton?.click(),
    'view.openSettings': () => openSettingsModal(),
    'view.editorZoomIn': () => {
        if (!isTextEditorFocused()) return false;
        adjustEditorFontSize((Number(settings.editorFontSize) || EDITOR_FONT_SIZE_DEFAULT) + 1);
    },
    'view.editorZoomOut': () => {
        if (!isTextEditorFocused()) return false;
        adjustEditorFontSize((Number(settings.editorFontSize) || EDITOR_FONT_SIZE_DEFAULT) - 1);
    },
    'view.editorZoomReset': () => {
        if (!isTextEditorFocused()) return false;
        adjustEditorFontSize(defaultSettings.editorFontSize ?? EDITOR_FONT_SIZE_DEFAULT);
    },
};

function executeQuickPanelAction(actionOrEntry) {
    const actionId = typeof actionOrEntry === 'string' ? actionOrEntry : actionOrEntry?.id;
    const rawParam = typeof actionOrEntry === 'object' && actionOrEntry !== null ? actionOrEntry.param : undefined;
    if (!actionId || typeof actionId !== 'string') return;
    if (actionId.startsWith(QUICK_PANEL_EXT_PREFIX)) {
        const cmdId = actionId.slice(QUICK_PANEL_EXT_PREFIX.length);
        if (cmdId && commandRegistry.has(cmdId)) {
            commandRegistry.execute(cmdId);
        }
        return;
    }
    const def = KEYBINDING_DEF_MAP.get(actionId);
    if (!def) return;
    if (def.visualOnly && !isVisualMode()) return;

    switch (actionId) {
        case 'playback.speedUp': {
            const delta = Number(rawParam);
            const step = Number.isFinite(delta) && delta > 0 ? delta : 0.25;
            const sp = Math.min(4.0, Math.round(((settings.playbackSpeed || 1) + step) * 100) / 100);
            setPlaybackSpeed(sp);
            return;
        }
        case 'playback.speedDown': {
            const delta = Number(rawParam);
            const step = Number.isFinite(delta) && delta > 0 ? delta : 0.25;
            const sp = Math.max(0.05, Math.round(((settings.playbackSpeed || 1) - step) * 100) / 100);
            setPlaybackSpeed(sp);
            return;
        }
        case 'playback.seekForward': {
            const sec = rawParam && rawParam !== 'default' ? Number(rawParam) : Number(settings.seekStepSeconds);
            const step = Number.isFinite(sec) && sec > 0 ? sec : 5;
            const cur = playbackEngine?.realTime ?? realTime ?? 0;
            updateVisualTime(cur + step);
            return;
        }
        case 'playback.seekBackward': {
            const sec = rawParam && rawParam !== 'default' ? Number(rawParam) : Number(settings.seekStepSeconds);
            const step = Number.isFinite(sec) && sec > 0 ? sec : 5;
            const cur = playbackEngine?.realTime ?? realTime ?? 0;
            updateVisualTime(cur - step);
            return;
        }
        case 'edit.rotateClockwise': {
            const steps = Number(rawParam);
            rotateSelection(Number.isInteger(steps) && steps >= 1 && steps <= 3 ? steps : 1);
            return;
        }
        case 'edit.rotateCounterClockwise': {
            const steps = Number(rawParam);
            rotateSelection(-(Number.isInteger(steps) && steps >= 1 && steps <= 3 ? steps : 1));
            return;
        }
        case 'edit.subdivision': {
            if (rawParam && rawParam !== 'modal') {
                applyQuickSubdivisionPreset(rawParam, {
                    editorInput,
                    applyHighlight,
                    recordEditorHistory,
                    inputDebounce,
                });
            } else {
                openSubdivisionModal({ editorInput, applyHighlight, recordEditorHistory, inputDebounce });
            }
            return;
        }
        default:
            break;
    }

    const handler = KEYBINDING_HANDLERS[actionId];
    if (typeof handler === 'function') {
        handler();
    }
}

window.addEventListener('keydown', (e) => {
    if (!isInitComplete || e.isComposing || e.defaultPrevented) return;
    if (document.querySelector('[data-recording-keybinding="true"]')) return;
    if (document.querySelector('.popup-backdrop, .popup-window, .wmc-welcome-overlay, [role="dialog"], dialog[open]')) return;

    const match = resolveKeybindingMatch(e, settings.customKeybindings, {
        isVisualMode: isVisualMode(),
        editorInput
    });
    if (!match) return;

    const handler = KEYBINDING_HANDLERS[match.action.id];
    if (!handler) return;

    const handled = handler(e);
    if (handled !== false) {
        e.preventDefault();
    }
});

function closeExternalWindow() {
    if (externalWindow && !externalWindow.closed) {
        try {
            externalWindow.close();
        } catch (_) { }
    }
}

window.addEventListener("beforeunload", (event) => {
    closeExternalWindow();
    if (isContextEdited) {
        // Cancel the event as stated by the standard.
        event.preventDefault();
        // Chrome requires returnValue to be set.
        event.returnValue = "";
    }
});

window.addEventListener("pagehide", closeExternalWindow);

let playedClock = [false, false, false, false];



let syncSecondWindowBackground = () => { };

function drawMainCanvasOpenedInExternalWindow() {
    if (!ctx || !canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width;
    const h = canvas.height;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 繪製背景深色卡片
    ctx.fillStyle = '#111116';
    ctx.fillRect(0, 0, w, h);

    const text = t('menu.toolsPopupOpened') || '已在外部視窗開啟';

    // 繪製居中文字
    ctx.fillStyle = 'rgba(74, 144, 226, 0.9)';
    ctx.font = `600 ${Math.max(14, Math.round(18 * dpr))}px "Plus Jakarta Sans", "Noto Sans TC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🗔 ${text}`, w / 2, h / 2);

    ctx.restore();
}

function draw(dt = 0) {
    if (!renderer || !isImagesLoaded) return;
    frameProfiler.beginFrame();
    if (secondCtx && externalWindow) {
        syncSecondWindowBackground();
    }

    // 早期初始化：提取常用值避免重複計算
    const playing = playbackEngine.isPlaying;
    const previewVisibleFlag = previewVisible();
    const isVisualModeFlag = isVisualMode();
    const isEditorCollapsed = editorContainer?.dataset?.hidden === 'true';
    const isVisualEditorShown = isVisualModeFlag && !isEditorCollapsed;
    const isEditorElementShown = Boolean(editorContainer && editorContainer.style.display !== 'none');
    const previewActive = !isVisualEditorShown && previewVisibleFlag;
    const previewCanUseTiles = previewActive && Boolean(previewRender?.canUseNoteTiles?.(notes));
    const previewSpanHeight = (previewActive && !previewCanUseTiles) ? ((previewRender?.getCanvasWH()?.width || 0) / 2) : 0;
    const visualHeight = (isVisualModeFlag && isEditorElementShown)
        ? Math.max(visualEditorRenderer?.getCanvasWH()?.height || 0, previewSpanHeight)
        : previewSpanHeight;

    frameProfiler.start('1. logicGet');
    const isSimplayCheck = simPlayCheckController.enabled;
    const useRenderedSfx = !isSimplayCheck && Boolean(audioManager?.useRenderedSfx && audioManager.isRenderedSfxReady?.('full'));
    const logicResult = simaiLogicControler.get({
        globalTime,
        realTime,
        musicDelay,
        playing,
        timeControlSliding: playbackEngine.timeControlSliding,
        readyBeat: !!settings.readyBeat,
        clockBpm,
        playedClock,
        settings,
        visualHeight,
        notes,
        decodedTags,
        playScoreRes,
        nowIndex,
        skipAudioQueue: isSimplayCheck || useRenderedSfx,
        audioManager,
    });
    const simResult = isSimplayCheck
        ? simPlayCheckController.stepFrame({
            globalTime,
            notes,
            playing,
            timeControlSliding: playbackEngine.timeControlSliding,
            dt,
            renderer,
            settings,
            audioManager,
            playScoreRes,
            difficulty: nowDifficulty,
        })
        : null;
    const buckets = simResult ? simResult.buckets : logicResult.buckets;
    const playCombo = simResult ? simResult.playCombo : logicResult.playCombo;
    const playScore = simResult ? simResult.playScore : logicResult.playScore;
    const playScoreMinus = simResult ? simResult.playScoreMinus : undefined;
    const noteQuantity = simResult ? simResult.noteQuantity : logicResult.noteQuantity;
    const activeSensors = simResult ? simResult.activeSensors : null;
    const virtualFingers = simResult ? simResult.virtualFingers : null;
    const { visualBuckets, nowIndex: nowIndexRender } = logicResult;
    frameProfiler.end('1. logicGet');

    nowIndex = nowIndexRender;
    updateCurrentNoteHighlight();
    if (playing && _editorAutoScrollTarget !== null) {
        stepEditorAutoScroll();
    }

    // 渲染和更新
    frameProfiler.start('2. rendererDraw');
    if (secondCtx !== null) {
        // 獨立外部視窗存在：在外部視窗 Context 上渲染遊戲圓盤，主視窗 Canvas 繪製 i18n 提示
        renderer.drawFrame({
            globalTime,
            buckets,
            dt,
            showSensor: settings.showSensor,
            showSensorText: (settings.showSensorTextWhenPaused && !playing),
            activeSensors,
            virtualFingers,
            playCombo,
            playScore,
            playScoreMinus,
            noteQuantity,
            auxPlayCombo: logicResult.playCombo,
            auxPlayScore: logicResult.playScore,
            auxNoteQuantity: logicResult.noteQuantity,
            playScoreRes,
            nowIndex,
            isPlaying: playing,
            preserveJudgeEffectsWhenPaused: isSimplayCheck,
        });
        drawMainCanvasOpenedInExternalWindow();
    } else if (!noRender) {
        // 正常狀態：主視窗繪製遊戲圓盤 (若正在匯出影片則跳過對錄製畫布的干擾)
        if (!renderer.isVideoMode) {
            renderer.drawFrame({
                globalTime,
                buckets,
                dt,
                showSensor: settings.showSensor,
                showSensorText: (settings.showSensorTextWhenPaused && !playing),
                activeSensors,
                virtualFingers,
                playCombo,
                playScore,
                playScoreMinus,
                noteQuantity,
                auxPlayCombo: logicResult.playCombo,
                auxPlayScore: logicResult.playScore,
                auxNoteQuantity: logicResult.noteQuantity,
                playScoreRes,
                nowIndex,
                isPlaying: playing,
                preserveJudgeEffectsWhenPaused: isSimplayCheck,
            });
        }
    }
    frameProfiler.end('2. rendererDraw');

    if (previewActive) {
        frameProfiler.start('3. previewDraw');
        previewRender.drawFrame({
            globalTime,
            visualBuckets,
            allNotes: notes,
            tags: decodedTags,
            audioBuffer: audioManager.bgmBuffer,
            offset: musicDelay,
            indexTime: (lastStartTime ?? 0) - musicDelay,
            cursorIndexTime: cursorLastIndexTime,
            isPlaying: Boolean(playing),
        });
        frameProfiler.end('3. previewDraw');
    }

    if (!useRenderedSfx) {
        audioManager.update(globalTime);
    }
    if (!isVisualModeFlag || editorContainer.style.display === 'none') {
        frameProfiler.endFrame();
        return;
    }
    frameProfiler.start('4. visualRender');
    visualEditorRenderer?.render(isVisualModeFlag, ensureVisualEditorContext, {
        globalTime,
        visualBuckets,
        allNotes: notes,
        audioBuffer: audioManager.bgmBuffer,
        offset: musicDelay,
        clockBpm,
    });
    frameProfiler.end('4. visualRender');
    frameProfiler.endFrame();
}

// ============================================================
// 專案管理核心函數
// ============================================================

/**
 * 載入當前 currentProjectId 的專案資料到編輯器
 * @param {function} [step] - 進度回呼 (progress, message)
 * @param {number|null} [expectedGen] - 預期的載入世代 (用於避免切換專案競爭)
 */
async function loadProjectData(step, expectedGen = null) {
    const myGen = expectedGen !== null ? expectedGen : loadGeneration;
    const s = step || (() => { });
    s(84, t('popup.init.loadingProjectData'));

    const [
        savedTimeControl,
        savedBgm,
        savedMaiData,
        savedDifficulty,
        bg,
        bgVideo,
        hideEditor,
        tb1,
        tb2,
    ] = await Promise.all([
        projGet('timeControl'),
        projGet('resource_bgm'),
        projGet('maidata'),
        projGet('now_difficulty'),
        projGet('background_image'),
        projGet('background_video'),
        projGet('hide_editor'),
        projGet('tb1'),
        projGet('tb2'),
    ]);

    if (myGen !== loadGeneration) return;

    restoreTimebase(tb1, tb2);

    const targetRealTime = (savedTimeControl && !isNaN(savedTimeControl)) ? Number(savedTimeControl) : 0;

    if (savedDifficulty) {
        nowDifficulty = savedDifficulty;
        changeDifficulty.value = nowDifficulty;
    }

    if (savedMaiData) {
        s(88, t('popup.init.restoringContent'));
        maidata = savedMaiData;
        editorInput.value = maidata["inote_" + nowDifficulty] || '';
        getres(editorInput.value);
        applyHighlight(editorInput.value);

        // 初始化時同步 lastEditorValue 並清空當前 session 歷史
        undoStack = [];
        redoStack = [];
        historyMap = {};
        lastEditorValue = editorInput.value || '';
        updateUndoRedoUI();
        updateDifficultyIndicators();

        musicDelay = parseFloat(maidata.first) || 0;
        offsetInput.value = musicDelay;
        cachedTimelineMax = endTime + musicDelay;
        timeline.max = cachedTimelineMax;
        globalTime = targetRealTime - musicDelay;
    } else {
        maidata = {};
        editorInput.value = '';
        applyHighlight('');
        updateDifficultyIndicators();
        undoStack = [];
        redoStack = [];
        historyMap = {};
        lastEditorValue = '';
        updateUndoRedoUI();
        musicDelay = 0;
        offsetInput.value = 0;
        cachedTimelineMax = 1;
        timeline.max = cachedTimelineMax;
        globalTime = 0;
    }

    revokeBlobUrls();

    if (bgVideo) {
        backgroundVideo = bgVideo;
        currentBgVideoBlobUrl = URL.createObjectURL(bgVideo);
        editorBackgroundVideo.src = currentBgVideoBlobUrl;
        editorBackgroundVideo.style.display = 'none';
    } else {
        backgroundVideo = null;
        editorBackgroundVideo.src = "";
        editorBackgroundVideo.style.display = 'none';
    }

    if (bg) {
        backgroundImage = bg;
        currentBgBlobUrl = URL.createObjectURL(bg);
        editorBackgroundImage.src = currentBgBlobUrl;
    } else {
        backgroundImage = null;
        editorBackgroundImage.src = "";
    }
    updatePauseBackgroundDisplay();
    applyMovieBrightness(settings.moviebrightness);

    if (savedBgm) {
        s(95, t('popup.init.restoringBgm'));
        audioManager.setBackgroundMusic(savedBgm).then(() => {
            if (myGen !== loadGeneration) return;
            setEndtime(endTime);
            draw();
        }).catch((err) => {
            console.warn('Failed to decode BGM:', err);
        });
    } else {
        audioManager.removeBackgroundMusic().catch(() => { });
    }

    if (hideEditor) {
        hideEditorButton.children[0].textContent = "right_panel_open";
        editorContainer.dataset.hidden = 'true';
    } else {
        hideEditorButton.children[0].textContent = "right_panel_close";
        delete editorContainer.dataset.hidden;
    }
    if (isInitComplete) {
        setEditorCss(!hideEditor);
    }
    emitViewModeChanged();

    if (myGen !== loadGeneration) return;

    playbackEngine.setTime(targetRealTime);
    playbackEngine.resetNotesPlaybackState(playbackEngine.globalTime);
    cachedChartSnapshot = null;
    draw();
    updateSlider(playbackEngine.realTime, true);
    eventBus.emit(EVENTS.PROJECT_LOADED);
}

/**
 * 立即寫入目前專案所有尚在等待的編輯，寫入完成後才結束
 */
async function flushProjectEdits() {
    difficultyInputDebounce.flush();
    offsetInputDebounce.flush();
    inputDebounce.flush();
    await saveMaidata.flush();
}

/**
 * 捨棄目前專案尚在等待的編輯
 */
function discardProjectEdits() {
    difficultyInputDebounce.cancel();
    offsetInputDebounce.cancel();
    inputDebounce.cancel();
    saveMaidata.cancel();
}

/**
 * 切換到指定專案（完整流程：停止播放 → 清除狀態 → 載入新專案）
 * 傳入目前專案的 ID 時視為資料庫內容已被外部更新，直接重新讀取並捨棄尚未寫入的編輯
 * @param {string} projectId
 */
async function loadProject(projectId) {
    const currentGen = ++loadGeneration;

    // 停止播放
    if (playbackEngine) {
        playbackEngine.stop();
    } else if (playButton.dataset.playing === 'true') {
        playButton.dataset.playing = 'false';
        playButton.children[0].innerText = "play_arrow";
        playStartTimestamp = null;
        audioManager.stopBGM();
    }

    // 寫入目標在呼叫當下即已決定，不需等待完成即可切換 currentProjectId
    if (projectId === currentProjectId) {
        discardProjectEdits();
    } else {
        flushProjectEdits().catch(() => { });
    }

    currentProjectId = projectId;
    localStorage.setItem('simai_lastProjectId', currentProjectId);

    setDataEmpty();

    // 載入專案資料與獲取專案清單平行化
    const [, list] = await Promise.all([
        loadProjectData(null, currentGen),
        projectList()
    ]);

    if (currentGen !== loadGeneration) {
        return null;
    }

    const proj = list.find(p => p.id === projectId);
    return proj;
}

/**
 * 寫入專案後載入至編輯器。寫入前先保存目前的編輯，寫入失敗時目前專案維持原狀
 * @param {string|null} targetId - 要覆寫的專案，null 表示建立新專案
 * @param {() => Promise<string>} write - 執行寫入並回傳專案 ID
 */
async function writeProjectAndLoad(targetId, write, { afterWrite } = {}) {
    const openedId = currentProjectId;
    playbackEngine?.stop();
    await flushProjectEdits();

    let projectId;
    replacingProjectId = targetId;
    try {
        projectId = await write();
        if (typeof afterWrite === 'function') {
            await afterWrite(projectId);
        } else if (targetId && isFeatureEnabled('directEdit')) {
            // 明確以其他資料夾／壓縮檔覆寫既有專案時，解除原本的直接編輯連結以避免誤覆寫舊資料夾
            await clearDirectEditMeta(projectId);
        }
    } finally {
        replacingProjectId = null;
    }
    // 寫入期間使用者已切換到其他專案時，不打斷目前的編輯
    if (currentProjectId === openedId) await loadProject(projectId);
    return projectId;
}

/**
 * 以匯入的檔案建立專案或整組覆寫既有專案，完成後載入至編輯器
 * @param {FileList|File[]|Object} files - 本機檔案，或 JSZip 的 files 物件
 * @param {string} name - 譜面未標示標題時使用的名稱
 * @param {string|null} targetId - 要覆寫的專案，null 表示建立新專案
 * @param {{ afterWrite?: (projectId: string) => Promise<void> }} [options]
 */
function importProjectFiles(files, name, targetId, options) {
    return writeProjectAndLoad(targetId, async () => {
        const { projectId } = await saveProjectFilesToIDB(files, name, targetId, { replaceMissing: true });
        return projectId;
    }, options);
}

/**
 * 以現成的專案內容建立專案或整組覆寫既有專案，完成後載入至編輯器
 * @param {Object} contents - 專案鍵值，例如 maidata、now_difficulty
 * @param {string} name - 專案名稱
 * @param {string|null} targetId - 要覆寫的專案，null 表示建立新專案
 */
function importProjectContents(contents, name, targetId) {
    return writeProjectAndLoad(targetId, () => storeImportedProject(targetId, name, contents, { replaceMissing: true }));
}

/**
 * 專案匯入流程所需的目前狀態與寫入函式
 */
function getProjectImportCtx() {
    return {
        audioManager,
        getMaidata: () => maidata,
        getBackgroundImage: () => backgroundImage,
        getBackgroundVideo: () => backgroundVideo,
        getCurrentProjectId: () => currentProjectId,
        flushProjectEdits,
        importProjectFiles,
        importProjectContents,
    };
}

/**
 * 開啟專案總管 UI
 */
const projectManagerButton = getButton("projectManager", "utility");
if (projectManagerButton) {
    projectManagerButton.addEventListener('click', () => {
        openProjectManager({
            getCurrentProjectId: () => currentProjectId,
            loadProject,
            images,
            getFileHandlerCtx: getProjectImportCtx,
        });
    });
}

async function _init() {
    await i18nReady;
    applyFeatureVisibility();
    document.querySelector('[data-buttonAction="openDirectFolder"]')?.addEventListener('click', () => {
        if (!isFeatureEnabled('directEdit')) return;
        triggerOpenDirectFolder(getProjectImportCtx(), { decideImportTarget });
    });
    document.querySelector('[data-buttonAction="flagDemo"]')?.addEventListener('click', () => {
        simpleToast({ content: t('toast.flagDemo'), type: 'success', timeout: 2000 });
    });
    runInitModal({
        audioManager,
        loadAllImages,
        migrateFromLegacy,
        projectList,
        projectCreate,
        getCurrentProjectId: () => currentProjectId,
        setCurrentProjectId: (val) => { currentProjectId = val; },
        idbGet,
        idbSet,
        defaultSettings,
        setSettings: (val) => {
            settings = val;
            appContext.settings = val;
            applyThemeSettings({
                themeMode: val?.themeMode ?? DEFAULT_THEME_MODE,
                accentColor: val?.accentColor ?? DEFAULT_ACCENT_COLOR,
            });
            applyPopupBackdropBlur(val?.popupBackdropBlur);
            applyEditorFontSize(val?.editorFontSize);
            if (val && val.skin) currentSkin = val.skin;
            if (val && val.syntaxColors) applySyntaxColors(val.syntaxColors);
            syncBootPrefsFromSettings(val, { lang: val?.lang || getLangSetting() });
            if (speedPopoverInput && document.activeElement !== speedPopoverInput) {
                speedPopoverInput.value = formatSpeedPopoverValue(val?.playbackSpeed);
            }
            syncVisualSubMenus();
            simPlayCheckController.syncButtonUI(simplayCheckBtn, val?.simplayCheckMode);
            if (val && editorSync) {
                editorSync.setPairServerUrl(val.pairServerUrl);
            }
        },
        syncVisualSubMenus,
        applyAudioSettings,
        loadProjectData,
        majdataWs,
        applySplitRatio,
        snapHideCanvas,
        setDisplayModeUI,
        setVisualToolUI,
        visualToolModeSelect,
        setGridDivisionUI,
        updateGridDivisionVisibility,
        SimaiRenderer,
        SimaiVisualEditor,
        SimaiPreviewRenderer,
        canvas,
        visualEditor,
        previewCanvas,
        visualCtx,
        visualPlaceNote,
        visualDeleteNote,
        visualChangeNote,
        visualPlaceHoldNote,
        visualUpdateHoldDuration,
        visualUpdateSlideDelay,
        visualMoveNotes,
        visualPlaceTimingTag,
        visualDeleteTag,
        visualEditTag,
        onVisualTagSelect,
        onSelectionChange: onVisualSelectionChange,
        quantizeTime,
        timebaseButton,
        setPlaybackSpeed,
        canvasOutline,
        applyMovieBrightness,
        draw,
        updateSlider,
        updateVisualTime,
        cancelTrackScroll,
        getRealTime: () => playbackEngine.realTime,
        projGet,
        setEditorCss,
        resize,
        setIsInitComplete: (val) => { isInitComplete = val; appContext.isInitComplete = val; },
        setIsImagesLoaded: (val) => {
            isImagesLoaded = val;
            appContext.isImagesLoaded = val;
            if (val) refreshTouchToolbarIcons(images);
        },
        getIsImagesLoaded: () => isImagesLoaded,
        setIsDatabaseEmpty: (val) => { isDatabaseEmpty = val; },
        getImages: () => images,
        getRenderer: () => renderer,
        getVisualEditorRenderer: () => visualEditorRenderer,
        getPreviewRender: () => previewRender,
        setImages: (val) => {
            extensionOverrideRegistry.refreshImagesBase(val);
            images = val;
            appContext.state.images = val;
            simPlayCheckController.syncImages(val);
        },
        setRenderer: (val) => {
            simPlayCheckController.setBaseRenderer(val);
            renderer = simPlayCheckController.enabled ? simPlayCheckController.getActiveRenderer() : val;
        },
        setVisualEditorRenderer: (val) => {
            visualEditorRenderer = val;
            if (visualEditorRenderer) {
                visualEditorRenderer.setSelectionCallback(onVisualSelectionChange);
                visualEditorRenderer.onEmptyContextMenu = onVisualEmptyContextMenu;
                visualEditorRenderer.onApplyModifierToGroup = onVisualApplyModifierToGroup;
                if (typeof visualEditorRenderer.setToggleTouchViewCallback === 'function') {
                    visualEditorRenderer.setToggleTouchViewCallback((targetMode) => setVisualLayerUI(targetMode, true));
                }
                if (typeof visualEditorRenderer.setTouchGroup === 'function') {
                    visualEditorRenderer.setTouchGroup(settings.visualTouchGroup || 'A');
                }
            }
            syncVisualClipboardUI();
        },
        setPreviewRender: (val) => { previewRender = val; },
        onInitFinished: () => {
            checkAndHandleDriveOpenWith({
                loadProject
            });
            const welcomeShown = showWelcomeModal({ isDatabaseEmpty });
            if (!welcomeShown) {
                showLegalUpdateModal();
            }

            window.settings = settings;
            simPlayCheckController.syncButtonUI(simplayCheckBtn, settings?.simplayCheckMode);
            if (settings?.simplayCheckMode) {
                applySimplayCheckMode(true);
            }
            Object.defineProperty(window, 'globalTime', {
                get() {
                    return globalTime;
                },
                configurable: true
            });

            initExtensionMenu();
            eventBus.emit(EVENTS.APP_READY);
            extensionManager.activateAll();
            loadStoredExtensions().catch((err) => {
                console.error('[Extensions] 載入已安裝外掛失敗:', err);
            });
        }
    });
}

// 全域解鎖 AudioContext 監聽器，確保首次使用者互動時能解鎖被瀏覽器掛起的 AudioContext
const unlockAudio = () => {
    if (audioManager) {
        audioManager.ensureContextSync();
    }
};
window.addEventListener('click', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });
window.addEventListener('touchstart', unlockAudio, { once: true, passive: true });
window.applyMovieBrightness = applyMovieBrightness;
window.updateVideoBackgroundDisplay = updateVideoBackgroundDisplay;
window.updatePauseBackgroundDisplay = updatePauseBackgroundDisplay;
window.applySplitRatio = applySplitRatio;
window.snapRestoreCanvas = snapRestoreCanvas;
window.setEditorCss = setEditorCss;
window.resize = resize;
window.draw = draw;
window.saveSettingsDebounce = saveSettingsDebounce;
window.getRenderer = () => renderer;
window.findCommaCharIndex = findCommaCharIndex;
window.indexFromCursor = indexFromCursor;
window.getNoteRangeAtIndex = getNoteRangeAtIndex;
window.getCharOffsetAtIndex = getCharOffsetAtIndex;

let currentSkin = settings?.skin || 'Default';
let pendingSkin = null;
let isSwitchingSkin = false;

export async function switchSkin(newSkin) {
    if (!newSkin) return;
    // 載入途中再次切換時只記下最後一次選擇，等目前這次結束後套用
    if (isSwitchingSkin) {
        pendingSkin = newSkin;
        return;
    }
    if (newSkin === currentSkin) return;
    isSwitchingSkin = true;
    try {
        const newImages = await loadAllImages(null, newSkin);
        // 選擇已被後續切換取代時，不套用這批圖片
        if (pendingSkin && pendingSkin !== newSkin) return;
        extensionOverrideRegistry.refreshImagesBase(newImages);
        images = newImages;
        currentSkin = newSkin;
        appContext.state.images = newImages;
        if (renderer) renderer.setImages(newImages);
        simPlayCheckController.syncImages(newImages);
        if (visualEditorRenderer) visualEditorRenderer.setImages(newImages);
        if (previewRender && typeof previewRender.setImages === 'function') {
            previewRender.setImages(newImages);
        }
        refreshTouchToolbarIcons(newImages);
        draw();
        simpleToast({
            content: t('skinChange.applied'),
            type: 'success',
            timeout: 2000
        });
    } catch (err) {
        console.error('Failed to switch skin:', err);
        simpleToast({
            content: t('toast.skinLoadFailed', { error: err.message }),
            type: 'error',
            timeout: 3000
        });
    } finally {
        isSwitchingSkin = false;
        const next = pendingSkin;
        pendingSkin = null;
        if (next) switchSkin(next);
    }
}
window.switchSkin = switchSkin;

try {
    Object.defineProperty(window, 'renderer', {
        get: () => renderer,
        configurable: true
    });
} catch (e) {
    window.renderer = renderer;
}

// === 註冊核心服務到 appContext (解耦 Props Drilling) ===
appContext.register('switchSkin', switchSkin);
appContext.register('audioManager', audioManager);
appContext.register('getRenderer', () => renderer);
appContext.register('getVisualEditorRenderer', () => visualEditorRenderer);
appContext.register('getPreviewRender', () => previewRender);
appContext.register('draw', draw);
appContext.register('resize', resize);
appContext.register('saveSettingsDebounce', saveSettingsDebounce);
appContext.register('setEditorCss', setEditorCss);
appContext.register('applyMovieBrightness', applyMovieBrightness);
appContext.register('updateVideoBackgroundDisplay', updateVideoBackgroundDisplay);
appContext.register('updatePauseBackgroundDisplay', updatePauseBackgroundDisplay);
appContext.register('applySplitRatio', applySplitRatio);
appContext.register('snapRestoreCanvas', snapRestoreCanvas);
appContext.register('getMaidata', () => maidata);
appContext.register('setMaidata', (val) => {
    maidata = val;
    cachedChartSnapshot = null;
    updateDifficultyIndicators();
});
appContext.register('getCurrentProjectId', () => currentProjectId);
appContext.register('setCurrentProjectId', (val) => { currentProjectId = val; });
appContext.register('projSet', projSet);
appContext.register('projGet', projGet);
appContext.register('getBackgroundImage', () => backgroundImage);
appContext.register('setBackgroundImage', (val) => { backgroundImage = val; });
appContext.register('getNowDifficulty', () => nowDifficulty);
appContext.register('setNowDifficulty', (val) => { nowDifficulty = val; });
appContext.register('images', () => images);
appContext.register('editorBackgroundImage', editorBackgroundImage);
appContext.register('changeDifficulty', changeDifficulty);
appContext.register('saveMaidata', saveMaidata);
appContext.register('simpleToast', simpleToast);
appContext.register('commandRegistry', commandRegistry);
appContext.register('extensionManager', extensionManager);
appContext.register('seekToTime', (targetTime) => seekToTime(targetTime));
appContext.register('getDuration', () => Number(timeline?.max) || 0);
function getCurrentViewMode() {
    const isEditorHidden = editorContainer?.dataset?.hidden === 'true';
    const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
    const w = document.documentElement.clientWidth || window.innerWidth || 1;
    const h = document.documentElement.clientHeight || window.innerHeight || 1;
    return {
        isEditorHidden,
        isFullscreen,
        isVerticalMode: (w / h) <= 0.587,
        showAuxiliaryText: Boolean(settings?.renderSurroundingAuxiliaryText)
    };
}

let lastViewModeKey = '';
function emitViewModeChanged(force = false) {
    const mode = getCurrentViewMode();
    const key = `${mode.isEditorHidden}|${mode.isFullscreen}|${mode.isVerticalMode}|${mode.showAuxiliaryText}`;
    if (!force && key === lastViewModeKey) return;
    lastViewModeKey = key;
    eventBus.emit(EVENTS.VIEW_MODE_CHANGED, mode);
}

appContext.register('getViewMode', () => getCurrentViewMode());
appContext.register('getChartSnapshot', () => {
    const currentDuration = Number(timeline?.max) || 0;
    if (cachedChartSnapshot &&
        cachedChartSnapshot.difficulty === nowDifficulty &&
        cachedChartSnapshot.duration === currentDuration) {
        return cachedChartSnapshot;
    }

    const frozenMaidata = Object.freeze(maidata ? { ...maidata } : {});
    const frozenNotes = Object.freeze(
        Array.isArray(notes) ? notes.map((n) => Object.freeze({ ...n })) : []
    );
    const frozenTags = Object.freeze(
        Array.isArray(decodedTags) ? decodedTags.map((tag) => Object.freeze({ ...tag })) : []
    );

    cachedChartSnapshot = Object.freeze({
        difficulty: nowDifficulty,
        maidata: frozenMaidata,
        duration: currentDuration,
        notes: frozenNotes,
        tags: frozenTags
    });
    return cachedChartSnapshot;
});
appContext.register('getProjectSnapshot', () => {
    const fumen = editorInput ? editorInput.value : '';
    return {
        projectId: currentProjectId ?? null,
        title: maidata?.title || '',
        artist: maidata?.artist || '',
        musicDelay: musicDelay || 0,
        selectedDifficulty: Number(nowDifficulty),
        fumen,
        fullMaidata: serializeMaidata({ ...maidata, ['inote_' + nowDifficulty]: fumen }),
        hasAudio: Boolean(audioManager.getBGMFile()),
        hasImage: Boolean(backgroundImage),
        hasVideo: Boolean(backgroundVideo)
    };
});
appContext.register('getProjectAsset', (type) => {
    if (type === 'audio') return audioManager.getBGMFile() || null;
    if (type === 'image') return backgroundImage || null;
    if (type === 'video') return backgroundVideo || null;
    return null;
});
appContext.register('getEditorText', () => (editorInput ? editorInput.value : ''));
appContext.register('getEditorSelection', () => {
    if (!editorInput) return { start: 0, end: 0, text: '' };
    const start = editorInput.selectionStart ?? 0;
    const end = editorInput.selectionEnd ?? 0;
    return {
        start,
        end,
        text: editorInput.value.slice(start, end)
    };
});
appContext.register('replaceEditorSelection', (replacement, start, end) => {
    if (!editorInput) return false;
    const text = String(replacement ?? '');
    const value = editorInput.value;
    const selStart = typeof start === 'number' ? Math.max(0, Math.min(start, value.length)) : (editorInput.selectionStart ?? 0);
    const selEnd = typeof end === 'number' ? Math.max(selStart, Math.min(end, value.length)) : (editorInput.selectionEnd ?? selStart);

    editorInput.value = value.slice(0, selStart) + text + value.slice(selEnd);
    const nextCursor = selStart + text.length;
    editorInput.selectionStart = selStart;
    editorInput.selectionEnd = nextCursor;
    applyHighlight(editorInput.value);
    recordEditorHistory();
    inputDebounce();
    return true;
});
appContext.register('onEditorEvent', (eventName, handler) => {
    if (!editorInput || typeof handler !== 'function') return () => { };
    const allowed = new Set(['input', 'keydown', 'blur', 'selectionchange']);
    if (!allowed.has(eventName)) return () => { };

    const buildSnapshot = () => ({
        text: editorInput.value,
        selectionStart: editorInput.selectionStart ?? 0,
        selectionEnd: editorInput.selectionEnd ?? 0
    });

    if (eventName === 'selectionchange') {
        const onSelectionChange = () => {
            if (document.activeElement !== editorInput) return;
            handler(buildSnapshot());
        };
        document.addEventListener('selectionchange', onSelectionChange);
        return () => document.removeEventListener('selectionchange', onSelectionChange);
    }

    const listener = (e) => {
        const payload = buildSnapshot();
        if (eventName === 'keydown') {
            payload.key = e.key;
            payload.code = e.code;
            payload.ctrlKey = e.ctrlKey;
            payload.metaKey = e.metaKey;
            payload.altKey = e.altKey;
            payload.shiftKey = e.shiftKey;
            payload.isComposing = e.isComposing;
            payload.preventDefault = () => e.preventDefault();
            payload.stopPropagation = () => e.stopPropagation();
        }
        handler(payload);
    };
    editorInput.addEventListener(eventName, listener);
    return () => editorInput.removeEventListener(eventName, listener);
});

// === 全域 EventBus 事件訂閱 (解耦副作用與跨模組直接調用) ===
eventBus.on(EVENTS.CANVAS_REDRAW, () => {
    draw();
});

eventBus.on(EVENTS.CANVAS_RESIZE, ({ force } = {}) => {
    resize(force);
});

eventBus.on(EVENTS.SETTINGS_CHANGED, ({ key, value, source }) => {
    // 0. 畫面解析度與低解析度相容鍵先行配對正規化，確保各渲染器收到一致狀態
    const rendererPatch = { [key]: value };
    if (key === 'renderResolution') {
        const normalizedRes = normalizeRenderResolution(value, settings.lowRes);
        settings.renderResolution = normalizedRes;
        settings.lowRes = normalizedRes === '1';
        rendererPatch.renderResolution = normalizedRes;
        rendererPatch.lowRes = settings.lowRes;
    } else if (key === 'lowRes') {
        const nextRes = value ? '1' : (settings.renderResolution === '1' ? 'auto' : normalizeRenderResolution(settings.renderResolution, false));
        settings.renderResolution = nextRes;
        rendererPatch.renderResolution = nextRes;
        rendererPatch.lowRes = Boolean(value);
    }

    // 1. 同步到 Renderers
    const renderEffect = (renderer && typeof renderer.updateSettings === 'function')
        ? renderer.updateSettings(rendererPatch)
        : null;
    if (!renderEffect && renderer && renderer.settings) {
        Object.assign(renderer.settings, rendererPatch);
    }
    simPlayCheckController.syncInactiveRendererSettings(rendererPatch);
    if (visualEditorRenderer && visualEditorRenderer.settings) {
        Object.assign(visualEditorRenderer.settings, rendererPatch);
    }
    if (previewRender && previewRender.settings) {
        Object.assign(previewRender.settings, rendererPatch);
    }

    // 2. 音效設定即時生效
    if (key === 'globalVolume') audioManager?.setGlobalVolume(value);
    if (key === 'musicVolume') audioManager?.setBGMVolume(value);
    if (key === 'SfxVolume') audioManager?.setSFXVolume(value);
    if (key === 'sfxVolumes') {
        audioManager?.setSFXVolumes(value);
        if (playbackEngine?.isPlaying) {
            playbackEngine.syncRenderedSfx();
        }
    }
    if (key === 'playHoldEnd' || key === 'readyBeat') {
        audioManager?.invalidateRenderedSfx?.();
        if (playbackEngine?.isPlaying) {
            playbackEngine.syncRenderedSfx();
        }
    }
    if (key === 'minePlayAnswer') {
        audioManager?.setMinePlayAnswer?.(Boolean(value));
        if (playbackEngine?.isPlaying) {
            playbackEngine.syncRenderedSfx();
        }
    }
    if (key === 'useRenderedSfx') {
        const enabled = Boolean(value);
        audioManager?.setUseRenderedSfx?.(enabled);
        if (playbackEngine?.isPlaying) {
            if (enabled) {
                playbackEngine.syncRenderedSfx();
            } else if (!simPlayCheckController.enabled) {
                playbackEngine.resetNotesPlaybackState(globalTime);
            }
        }
    }

    // 語法高亮自訂顏色與主題 / 主色同步
    if (key === 'syntaxColors') applySyntaxColors(value);
    if (key === 'themeMode') {
        applyThemeSettings({ themeMode: value, accentColor: settings?.accentColor });
    }
    if (key === 'accentColor') {
        applyThemeSettings({ themeMode: settings?.themeMode, accentColor: value });
    }
    if (key === 'pairServerUrl' && editorSync) {
        settings.pairServerUrl = editorSync.setPairServerUrl(value);
    }
    if (key === 'popupBackdropBlur') {
        applyPopupBackdropBlur(value);
    }
    if (key === 'editorFontSize' && source !== 'editorZoom') {
        applyEditorFontSize(value);
    }
    if (key === 'lang' || key === 'themeMode' || key === 'accentColor' || key === 'syntaxColors' || key === 'displayMode') {
        writeBootPrefs({ [key]: value });
    }

    // 3. 背景與影片設定即時生效
    if (key === 'moviebrightness') applyMovieBrightness(value);
    if (['enableVideo', 'showBackgroundWhenPaused', 'showCoverWhenPaused'].includes(key)) {
        updateVideoBackgroundDisplay();
    }
    if (key === 'renderSurroundingAuxiliaryText') {
        emitViewModeChanged();
    }

    // 4. 判定線顯示開關
    if (key === 'showOutline') {
        const canvasOutline = document.getElementById('canvasOutline');
        if (canvasOutline) canvasOutline.style.display = value ? '' : 'none';
    }

    // 5. 畫面解析度、低解析度相容模式與畫面比例
    let didResize = false;
    if (renderEffect?.needsResize || key === 'renderResolution' || key === 'lowRes' || key === 'canvasAspectRatio') {
        resize(true);
        didResize = true;
    }
    if (key === 'visualTrackMaxScale' || key === 'noteBaseSize' || key === 'visualPlayheadPosition') {
        resizeVisualEditor(true);
    }

    // 6. 需觸發畫布重繪與膠囊/編輯器版面同步的項目
    if (['timeDisplayCapsule', 'timeDisplayCapsulePosition', 'timeDisplayCapsuleHoverOpacity', 'globalTimeline', 'showMiniPreview', 'miniPreviewZoomPosition'].includes(key)) {
        setEditorCss();
    }
    if (key === 'miniPreviewHeight' && source !== 'resizer') {
        applyMiniPreviewHeight(value);
        setEditorCss();
        resize(true);
        didResize = true;
    }
    if (key === 'miniPreviewPosition' && source !== 'resizerToolbar') {
        syncMiniPreviewLayout();
        resize(true);
        didResize = true;
    }
    if (key === 'lockSplitRatio' || key === 'lockMiniPreviewHeight') {
        syncPanelLockUI();
    }
    const editorRedrawKeys = [
        'simplayPerfect', 'simplayTouchFirst', 'simplayVirtualFinger', 'simplayShowVirtualFinger', 'simplayVirtualFingerRadius', 'randomOffset',
        'previewAudioVisualMode', 'previewWaveformColor',
        'previewSpectrogramMinFreq', 'previewSpectrogramMaxFreq', 'previewSpectrogramBrightness',
        'previewTagOpacity', 'previewBpmLineOpacity', 'previewMergeChainSlides',
        'enablePreviewWaveform',
        'visualPlayheadPosition', 'visualLaneOrder'
    ];
    if (key === 'simplayCheckMode' && source !== 'toolbar') {
        applySimplayCheckMode(value);
    }
    if (!didResize && (renderEffect?.needsRedraw || editorRedrawKeys.includes(key))) {
        draw();
    }

    // 7. 皮膚切換
    if (renderEffect?.needsSkinReload || key === 'skin') {
        switchSkin(value);
    }

    // 8. 啟用語法檢查與目前音符高亮 / 自動捲動
    if (key === 'highlightCurrentNote' || key === 'editorAutoScroll') {
        if (key === 'editorAutoScroll' && !value) {
            cancelEditorAutoScroll();
        }
        updateCurrentNoteHighlight(true);
    }
    if (key === 'enableSyntaxCheck') {
        if (!value) {
            errors = [];
            errorPositions = [];
            errorItems = [];
            warnings = [];
            warningPositions = [];
            warningPositionsConst = [];
            warningItems = [];
            updateDiagnosticBadge(0, 0, impossibleItems.length);
            applyHighlight(editorInput.value);
        } else {
            getres(editorInput.value);
            applyHighlight(editorInput.value);
        }
    }
    if (key === 'enableImpossibleCheck') {
        if (!value) {
            clearImpossibleDiagnostics({ redraw: true });
        } else {
            runImpossibleCheckIfEnabled(notes, { immediate: true });
        }
    } else if (settings.enableImpossibleCheck && (
        key === 'simplayTouchFirst' ||
        key === 'simplayVirtualFinger' ||
        key === 'simplayVirtualFingerRadius' ||
        key === 'simplayUnlockHoldLock' ||
        key === 'judgePolicy'
    )) {
        runImpossibleCheckIfEnabled(notes);
    }
});

eventBus.on(EVENTS.SETTINGS_SAVED, () => {
    saveSettingsDebounce();
    setEditorCss();
    draw();
});

eventBus.on(EVENTS.LAYOUT_RESET, () => {
    settings.splitRatio = 0.5;
    settings.layoutDirection = LAYOUT_DIRECTIONS.HORIZONTAL;
    settings.panelSwapped = false;
    settings.canvasSnapped = false;
    settings.miniPreviewHeight = DEFAULT_MINI_PREVIEW_HEIGHT;
    settings.miniPreviewPosition = 'bottom';
    if (canvasSnapped) {
        if (editorContainer?.dataset.hidden === 'true') {
            canvasSnapped = false;
            noRender = false;
            canvasContainer.style.display = '';
            clearSnappedEditorLayout();
            if (panelSplitter) {
                panelSplitter.classList.remove('snapped');
            }
            applySplitRatio(0.5);
        } else {
            snapRestoreCanvas();
        }
    } else {
        applySplitRatio(0.5);
    }
    setEditorCss();
    resize(true);
    draw();
    saveSettingsDebounce();
});
window.openWelcomeModal = () => showWelcomeModal(true);
window.openLegalUpdateModal = () => showLegalUpdateModal(true);
window.openSubdivisionModal = () => openSubdivisionModal({ editorInput, applyHighlight, recordEditorHistory, inputDebounce });
window.formatDocument = () => handleFormatDocument(editorInput, { simpleToast, t });

// 全域頁面卸載/重新整理保護：立即 flush 尚未寫入 IndexedDB 的 maidata 與 settings
const flushPendingSaves = () => {
    if (appContext.state.isClearingAllData) return;
    flushProjectEdits().catch(() => { });
    if (isInitComplete && settings && Object.keys(settings).length >= 5) {
        if (typeof saveSettingsDebounce !== 'undefined' && typeof saveSettingsDebounce.flush === 'function') {
            saveSettingsDebounce.flush();
        }
    }
};

let _wasTabHidden = false;
let _canvasRecoveryRafId = null;

const invalidateAllRenderCaches = () => {
    try { clearGlobalSpriteCaches(); } catch (_) { }
    try { clearSpectrogramCanvasCache(); } catch (_) { }
    try { simPlayCheckController?.invalidateCaches?.(); } catch (_) { }
    try { renderer?.invalidateCaches?.(); } catch (_) { }
    try { previewRender?.invalidateCaches?.(); } catch (_) { }
    try { visualEditorRenderer?.invalidateCaches?.(); } catch (_) { }
};

const scheduleCanvasRecovery = () => {
    invalidateAllRenderCaches();
    if (_canvasRecoveryRafId !== null) {
        cancelAnimationFrame(_canvasRecoveryRafId);
        _canvasRecoveryRafId = null;
    }
    _canvasRecoveryRafId = requestAnimationFrame(() => {
        _canvasRecoveryRafId = null;
        if (document.hidden) return;
        // 在前景首幀再次清空並重建畫布變換與重繪，確保行動裝置 GPU 喚醒完成後不殘留已被系統回收的透明離屏畫布
        invalidateAllRenderCaches();
        try { updateVideoBackgroundDisplay?.(); } catch (_) { }
        try {
            if (typeof resize === 'function') {
                resize(true);
            } else if (typeof draw === 'function') {
                draw(0);
            }
        } catch (_) { }
    });
};

window.addEventListener('beforeunload', flushPendingSaves);
window.addEventListener('pagehide', flushPendingSaves);
window.addEventListener('pageshow', (e) => {
    if (e.persisted || _wasTabHidden) {
        _wasTabHidden = false;
        scheduleCanvasRecovery();
    }
});
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
        _wasTabHidden = true;
        flushPendingSaves();
        // 切到背景時主動釋放離屏畫布快取，降低行動裝置背景記憶體壓力並避免返回後讀到空白表面
        invalidateAllRenderCaches();
    } else if (_wasTabHidden) {
        _wasTabHidden = false;
        scheduleCanvasRecovery();
    }
});

for (const cEl of [canvas, previewCanvas, visualEditor]) {
    if (!cEl || typeof cEl.addEventListener !== 'function') continue;
    cEl.addEventListener('contextlost', (e) => {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        invalidateAllRenderCaches();
    });
    cEl.addEventListener('contextrestored', () => {
        scheduleCanvasRecovery();
    });
}

eventBus.on(EVENTS.DATA_CLEARING, () => {
    saveMaidata.cancel();
    saveSettingsDebounce.cancel();
});

let lastQuotaToastAt = 0;
window.addEventListener('wmc:storage-quota-exceeded', () => {
    const now = Date.now();
    if (now - lastQuotaToastAt < 10000) return;
    lastQuotaToastAt = now;
    simpleToast({
        content: t('toast.storageQuotaExceeded'),
        type: 'warning',
        timeout: 4500,
    });
});

onThemeChange(() => {
    try { applySyntaxColors(settings?.syntaxColors || defaultSyntaxColors); } catch (_) { }
    try {
        if (typeof editorHighlightOverlay !== 'undefined' && editorHighlightOverlay) {
            editorHighlightOverlay.refreshAccentColor();
            editorHighlightOverlay.render();
        }
    } catch (_) { }
});

_init();
