import { popupWindow, simpleToast, clamp } from '../helper.js';
import { t } from '../i18n.js';
import { appContext } from '../core/appContext.js';
import { onThemeChange } from '../core/themeManager.js';
import { SimaiPreviewRenderer } from '../renderer.js';
import { audioBufferToWav, BgmEditorBufferManager } from './bgmEditor.js';
import {
    detectBpmFromAudioBuffer,
    detectOffsetFromAudioBuffer,
    snapTimeToNearestOnset
} from '../core/bpmDetector.js';
import {
    formatBpmValue,
    normalizeBpmSegments,
    collectSegmentPreviewTags,
    hitTestYellowLinesOrAnchors,
    computeBpmFromSpan,
    buildMultiBpmChartSkeleton,
    buildInsertedSegmentChartText
} from '../core/bpmSegments.js';

/**
 * 開啟「音訊與變速」彈窗：整合音訊開頭裁切補白、BPM / 偏移檢測、多段黃線插點、音軌區間量測與 Tap BPM 試聽校準
 * @param {Object} [options={}]
 */
export function openTapBpm(options = {}) {
    const audioManager = options.audioManager || appContext.audioManager;
    if (!audioManager?.bgmBuffer) {
        simpleToast({ content: t('toast.needBgm'), type: 'warning' });
        return;
    }
    const settings = options.settings || appContext.settings || {};
    const editorInput = options.editorInput || document.getElementById('editorInput');
    const applyHighlight = options.applyHighlight;
    const inputDebounce = options.inputDebounce;
    const setEditorCss = options.setEditorCss;
    const updateEditorAndSave = options.updateEditorAndSave;
    const offsetInput = options.offsetInput || document.getElementById('offsetInput');
    const offsetInputDebounce = options.offsetInputDebounce;
    const getMusicDelay = options.getMusicDelay || (() => parseFloat(offsetInput?.value) || 0);
    const setMusicDelay = options.setMusicDelay;
    const getClockBpm = options.getClockBpm || (() => 120);
    const getTimebase = options.getTimebase || (() => ({ tb1: 4, tb2: 4 }));
    const getDecodedTags = options.getDecodedTags || (() => []);
    const getDataIndexToTime = options.getDataIndexToTime || (() => []);
    const findCommaCharIndex = options.findCommaCharIndex;
    const onRedraw = options.draw || (() => appContext.draw?.());
    const projSet = options.projSet;
    const onAudioChanged = options.onAudioChanged;

    const initBpmRaw = Number(getClockBpm());
    const fallbackBpm = (isFinite(initBpmRaw) && initBpmRaw > 0) ? initBpmRaw : 120;
    let beatsPerMeasure = Math.max(1, parseInt(getTimebase()?.tb1, 10) || 4);
    let currentOffset = Number(getMusicDelay()) || 0;
    const initialOffset = currentOffset;
    let subdivision = 4; // 4 = 1/4, 8 = 1/8, 16 = 1/16
    const sfxVolumePercent = 80;

    // 從目前譜面自動載入既有多段 BPM 標籤
    const existingBpmTags = (typeof getDecodedTags === 'function' ? getDecodedTags() : [])
        .filter(tag => tag && tag.type === 'bpm' && isFinite(tag.value) && tag.value > 0 && isFinite(tag.time) && tag.time >= 0)
        .map(tag => ({ time: tag.time, bpm: tag.value }));

    let segments = normalizeBpmSegments(existingBpmTags, fallbackBpm);
    let activeSegIndex = 0;
    let isOffsetRowSelected = options.initialTab === 'audio';

    // 音軌區間量測狀態
    let measureEndAudioTime = null;
    let spanCount = 1;
    let spanUnit = 'measure'; // 'measure' | 'beat'

    // 音訊開頭編輯狀態
    const bufferManager = audioManager?.bgmBuffer ? new BgmEditorBufferManager(audioManager) : null;
    let isAudioDirty = false;
    let isAudioCommitted = false;
    let lastRenderedAudioDirty = null;
    let activeTab = isOffsetRowSelected ? 'audio' : 'bpm';

    let previewZoom = clamp(Number(settings?.visualZoom) || 200, 50, 1000);
    let previewTime = Math.max(0, currentOffset);
    let lastAuditionStartTime = previewTime;
    let isSfxEnabled = true;
    let isAuditioning = false;
    let auditionRafId = null;
    let lastScheduledClickAudioTime = -Infinity;
    let taps = [];
    let hoverTarget = null; // { kind: 'anchor'|'line', segIndex, relTime, x }
    let popupCtx = null;

    const modalPreviewSettings = {
        ...settings,
        previewAudioVisualMode: (settings?.previewAudioVisualMode === 'off')
            ? 'waveform'
            : (settings?.previewAudioVisualMode || 'waveform')
    };

    const getActiveSegment = () => segments[activeSegIndex] || segments[0];
    const getFirstSegmentBpm = () => {
        const firstBpm = Number(segments[0]?.bpm);
        return (isFinite(firstBpm) && firstBpm > 0) ? firstBpm : fallbackBpm;
    };
    const getActiveSegmentAudioRange = () => {
        const seg = getActiveSegment();
        const nextSeg = segments[activeSegIndex + 1];
        const startAudio = Math.max(0, currentOffset + seg.time);
        const endAudio = nextSeg ? Math.max(startAudio + 0.1, currentOffset + nextSeg.time) : (audioManager?.bgmBuffer?.duration || undefined);
        return { startAudio, endAudio };
    };

    const container = document.createElement('div');
    container.className = 'popup-tap-container';

    // === 1. 頂部固定區域 (共用預覽視窗 + 共用試聽工具列 + 分頁標籤) ===
    const stickyHeader = document.createElement('div');
    stickyHeader.className = 'popup-tap-sticky-header';

    const previewWrapper = document.createElement('div');
    previewWrapper.className = 'popup-tap-preview-wrap';

    const zoomBox = document.createElement('div');
    zoomBox.className = 'popup-tap-zoom-box';
    const zoomInBtn = document.createElement('button');
    zoomInBtn.type = 'button';
    zoomInBtn.className = 'popup-tap-zoom-btn';
    zoomInBtn.textContent = '+';
    zoomInBtn.title = '+';
    const zoomOutBtn = document.createElement('button');
    zoomOutBtn.type = 'button';
    zoomOutBtn.className = 'popup-tap-zoom-btn';
    zoomOutBtn.textContent = '-';
    zoomOutBtn.title = '-';
    zoomBox.append(zoomInBtn, zoomOutBtn);

    const previewCanvasHost = document.createElement('div');
    previewCanvasHost.className = 'popup-tap-preview-canvas-host';
    const previewCanvas = document.createElement('canvas');
    previewCanvas.className = 'popup-tap-preview-canvas';
    previewCanvasHost.appendChild(previewCanvas);

    const previewTimeLabel = document.createElement('div');
    previewTimeLabel.className = 'popup-tap-preview-time';
    previewCanvasHost.appendChild(previewTimeLabel);

    previewWrapper.append(zoomBox, previewCanvasHost);
    stickyHeader.appendChild(previewWrapper);

    // 共用試聽工具列（保留原播放控制按鈕樣式，並整合細分與音效音量控制）
    const auditionToolbar = document.createElement('div');
    auditionToolbar.className = 'popup-tap-audition-toolbar';
    auditionToolbar.setAttribute('role', 'toolbar');
    auditionToolbar.setAttribute('aria-label', t('popup.tapBpm.title'));

    const auditionRow = document.createElement('div');
    auditionRow.className = 'popup-tap-transport-bar';
    auditionRow.setAttribute('role', 'group');
    auditionRow.setAttribute('aria-label', t('popup.tapBpm.startAudition'));

    const resetToStartBtn = document.createElement('button');
    resetToStartBtn.type = 'button';
    resetToStartBtn.className = 'popup-tap-transport-btn';
    resetToStartBtn.title = t('a11y.resetToStart');
    resetToStartBtn.setAttribute('aria-label', t('a11y.resetToStart'));
    resetToStartBtn.innerHTML = '<span class="material-symbols-outlined" translate="no">skip_previous</span>';

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'popup-tap-transport-btn';
    stopBtn.title = t('popup.tapBpm.stopAndReturn');
    stopBtn.setAttribute('aria-label', t('popup.tapBpm.stopAndReturn'));
    stopBtn.innerHTML = '<span class="material-symbols-outlined" translate="no">stop</span>';

    const auditionBtn = document.createElement('button');
    auditionBtn.type = 'button';
    auditionBtn.className = 'popup-tap-transport-btn';
    auditionBtn.title = t('popup.tapBpm.startAudition');
    auditionBtn.setAttribute('aria-label', t('popup.tapBpm.startAudition'));
    auditionBtn.innerHTML = '<span class="material-symbols-outlined" translate="no">play_arrow</span>';

    const sfxToggleBtn = document.createElement('button');
    sfxToggleBtn.type = 'button';
    sfxToggleBtn.className = 'popup-tap-transport-btn popup-tap-sfx-icon-btn';
    sfxToggleBtn.title = t('popup.tapBpm.enableSfx');
    sfxToggleBtn.setAttribute('aria-label', t('popup.tapBpm.enableSfx'));
    sfxToggleBtn.setAttribute('aria-pressed', 'true');
    sfxToggleBtn.innerHTML = '<span class="material-symbols-outlined" translate="no">volume_up</span>';

    sfxToggleBtn.addEventListener('click', () => {
        isSfxEnabled = !isSfxEnabled;
        sfxToggleBtn.setAttribute('aria-pressed', String(isSfxEnabled));
        const iconSpan = sfxToggleBtn.querySelector('.material-symbols-outlined');
        if (iconSpan) {
            iconSpan.textContent = isSfxEnabled ? 'volume_up' : 'volume_off';
        }
        if (!isSfxEnabled && isAuditioning) {
            audioManager?.stopAllScheduledSounds?.();
        }
    });

    auditionRow.append(resetToStartBtn, stopBtn, auditionBtn, sfxToggleBtn);

    const toolbarSep1 = document.createElement('span');
    toolbarSep1.className = 'popup-tap-toolbar-sep';
    toolbarSep1.setAttribute('role', 'separator');
    toolbarSep1.setAttribute('aria-orientation', 'vertical');

    const meterWrap = document.createElement('div');
    meterWrap.className = 'popup-tap-meter-wrap';

    const meterTriggerBtn = document.createElement('button');
    meterTriggerBtn.type = 'button';
    meterTriggerBtn.className = 'popup-tap-meter-trigger';
    meterTriggerBtn.setAttribute('aria-haspopup', 'dialog');
    meterTriggerBtn.setAttribute('aria-expanded', 'false');
    meterTriggerBtn.setAttribute('aria-label', `${t('popup.tapBpm.beatsPerMeasure')} / ${t('popup.tapBpm.subdivision')}`);

    const meterValueSpan = document.createElement('span');
    meterValueSpan.className = 'popup-tap-meter-value';
    const meterArrowZone = document.createElement('span');
    meterArrowZone.className = 'popup-tap-meter-arrow-zone';
    const meterArrowIcon = document.createElement('span');
    meterArrowIcon.className = 'material-symbols-outlined popup-tap-meter-arrow';
    meterArrowIcon.setAttribute('translate', 'no');
    meterArrowIcon.textContent = 'arrow_drop_down';
    meterArrowZone.appendChild(meterArrowIcon);
    meterTriggerBtn.append(meterValueSpan, meterArrowZone);

    const meterPopover = document.createElement('div');
    meterPopover.className = 'popup-tap-meter-popover';
    meterPopover.setAttribute('role', 'dialog');
    meterPopover.setAttribute('aria-label', t('popup.tapBpm.subdivision'));
    meterPopover.hidden = true;

    const meterBeatsRow = document.createElement('div');
    meterBeatsRow.className = 'popup-tap-meter-row';
    const beatsLabel = document.createElement('label');
    beatsLabel.className = 'popup-tap-meter-label';
    beatsLabel.htmlFor = 'tapBeatsInput';
    beatsLabel.textContent = t('popup.tapBpm.beatsPerMeasure');

    const beatsInput = document.createElement('input');
    beatsInput.id = 'tapBeatsInput';
    beatsInput.type = 'number';
    beatsInput.min = '1';
    beatsInput.max = '32';
    beatsInput.step = '1';
    beatsInput.className = 'popup-setting-input popup-tap-meter-input';
    beatsInput.value = String(beatsPerMeasure);
    meterBeatsRow.append(beatsLabel, beatsInput);

    const meterSubRow = document.createElement('div');
    meterSubRow.className = 'popup-tap-meter-row';
    const subLabel = document.createElement('label');
    subLabel.className = 'popup-tap-meter-label';
    subLabel.htmlFor = 'tapSubdivisionInput';
    subLabel.textContent = t('popup.tapBpm.subdivision');

    const subdivisionInput = document.createElement('input');
    subdivisionInput.id = 'tapSubdivisionInput';
    subdivisionInput.type = 'number';
    subdivisionInput.min = '1';
    subdivisionInput.max = '64';
    subdivisionInput.step = '1';
    subdivisionInput.className = 'popup-setting-input popup-tap-meter-input';
    subdivisionInput.value = String(subdivision);
    meterSubRow.append(subLabel, subdivisionInput);

    meterPopover.append(meterBeatsRow, meterSubRow);
    meterWrap.append(meterTriggerBtn, meterPopover);

    const syncMeterTriggerLabel = () => {
        meterValueSpan.textContent = `${beatsPerMeasure}/${subdivision}`;
    };
    syncMeterTriggerLabel();

    const setMeterOpen = (open) => {
        meterPopover.hidden = !open;
        meterTriggerBtn.setAttribute('aria-expanded', String(open));
    };

    meterTriggerBtn.addEventListener('click', () => {
        const nextOpen = meterPopover.hidden;
        setMeterOpen(nextOpen);
        if (nextOpen) {
            beatsInput.focus();
        }
    });

    const onMeterOutsidePointerDown = (e) => {
        if (!meterPopover.hidden && !meterWrap.contains(e.target)) {
            setMeterOpen(false);
        }
    };

    const onMeterKeyDown = (e) => {
        if (e.key === 'Escape' && !meterPopover.hidden) {
            e.stopPropagation();
            setMeterOpen(false);
            meterTriggerBtn.focus();
        }
    };

    document.addEventListener('pointerdown', onMeterOutsidePointerDown);
    document.addEventListener('keydown', onMeterKeyDown);

    auditionToolbar.append(auditionRow, toolbarSep1, meterWrap);
    stickyHeader.appendChild(auditionToolbar);
    container.appendChild(stickyHeader);

    // === 2. 獨立可滾動內容區 ===
    const scrollBody = document.createElement('div');
    scrollBody.className = 'popup-tap-scroll-body';
    container.appendChild(scrollBody);

    // 2A. 時間戳列表（預設展開於 BPM 與偏移設定上方，作為模式與分段導覽）
    const segmentsSection = document.createElement('details');
    segmentsSection.className = 'popup-tap-disclosure';
    segmentsSection.open = true;

    const segmentsSummary = document.createElement('summary');
    segmentsSummary.className = 'popup-tap-disclosure-summary';
    const segmentsTitle = document.createElement('span');
    segmentsTitle.className = 'popup-tap-disclosure-title';
    segmentsTitle.textContent = t('popup.tapBpm.segmentsTitle');
    segmentsSummary.appendChild(segmentsTitle);

    const segmentsBodyWrap = document.createElement('div');
    segmentsBodyWrap.className = 'popup-tap-disclosure-body';

    const segmentsBar = document.createElement('div');
    segmentsBar.className = 'popup-tap-segments-list';
    segmentsBodyWrap.append(segmentsBar);
    segmentsSection.append(segmentsSummary, segmentsBodyWrap);
    scrollBody.appendChild(segmentsSection);

    // === 面板 1：BPM 與量測（選中 #1 之後的變速段時顯示） ===
    const bpmPanel = document.createElement('div');
    bpmPanel.id = 'tapBpmPanel';
    bpmPanel.className = 'popup-tap-panel';

    // 1A. BPM 設定卡片
    const coreCard = document.createElement('div');
    coreCard.className = 'popup-tap-card';

    const bpmRow = document.createElement('div');
    bpmRow.className = 'popup-tap-row';
    const bpmLabel = document.createElement('label');
    bpmLabel.className = 'popup-tap-label';
    bpmLabel.htmlFor = 'tapBpmInput';
    bpmLabel.textContent = t('popup.tapBpm.bpmLabel');

    const bpmControl = document.createElement('div');
    bpmControl.className = 'popup-tap-field-col';
    const bpmLine = document.createElement('div');
    bpmLine.className = 'popup-tap-input-group';

    const bpmInput = document.createElement('input');
    bpmInput.id = 'tapBpmInput';
    bpmInput.type = 'number';
    bpmInput.step = 'any';
    bpmInput.min = '1';
    bpmInput.max = '999';
    bpmInput.className = 'popup-setting-input';

    const detectBpmBtn = document.createElement('button');
    detectBpmBtn.type = 'button';
    detectBpmBtn.className = 'popup-btn popup-btn-secondary popup-btn-sm popup-tap-detect-btn';
    detectBpmBtn.textContent = t('popup.tapBpm.autoDetect');

    bpmLine.append(bpmInput, detectBpmBtn);
    bpmControl.append(bpmLine);
    bpmRow.append(bpmLabel, bpmControl);
    coreCard.appendChild(bpmRow);

    const segTimeRow = document.createElement('div');
    segTimeRow.className = 'popup-tap-row';
    const segTimeLabel = document.createElement('label');
    segTimeLabel.className = 'popup-tap-label';
    segTimeLabel.htmlFor = 'tapSegTimeInput';
    segTimeLabel.textContent = t('popup.tapBpm.segmentTimeLabel');

    const segTimeControl = document.createElement('div');
    segTimeControl.className = 'popup-tap-field-col';
    const segTimeLine = document.createElement('div');
    segTimeLine.className = 'popup-tap-input-group';

    const segTimeInput = document.createElement('input');
    segTimeInput.id = 'tapSegTimeInput';
    segTimeInput.type = 'number';
    segTimeInput.step = '0.001';
    segTimeInput.className = 'popup-setting-input';

    const setSegTimeHereBtn = document.createElement('button');
    setSegTimeHereBtn.type = 'button';
    setSegTimeHereBtn.className = 'popup-btn popup-btn-secondary popup-btn-sm popup-tap-detect-btn';
    setSegTimeHereBtn.textContent = t('popup.tapBpm.setSegmentTimeHere');

    segTimeLine.append(segTimeInput, setSegTimeHereBtn);
    segTimeControl.append(segTimeLine);
    segTimeRow.append(segTimeLabel, segTimeControl);
    coreCard.appendChild(segTimeRow);

    bpmPanel.appendChild(coreCard);

    // 1C. 音軌區間量測（原生 details 折疊卡片）
    const spanDetails = document.createElement('details');
    spanDetails.className = 'popup-tap-disclosure';

    const spanSummary = document.createElement('summary');
    spanSummary.className = 'popup-tap-disclosure-summary';
    const spanTitle = document.createElement('span');
    spanTitle.className = 'popup-tap-disclosure-title';
    spanTitle.textContent = t('popup.tapBpm.spanTitle');
    const spanBpmOut = document.createElement('span');
    spanBpmOut.className = 'popup-tap-span-result';
    spanSummary.append(spanTitle, spanBpmOut);

    const spanBodyWrap = document.createElement('div');
    spanBodyWrap.className = 'popup-tap-disclosure-body';

    const spanStartBadge = document.createElement('div');
    spanStartBadge.className = 'popup-tap-span-start';

    const spanBody = document.createElement('div');
    spanBody.className = 'popup-tap-span-controls';

    const spanEndInput = document.createElement('input');
    spanEndInput.type = 'number';
    spanEndInput.step = '0.001';
    spanEndInput.placeholder = t('popup.tapBpm.spanEndPlaceholder');
    spanEndInput.className = 'popup-form-input popup-tap-span-end-input';

    const setSpanEndHereBtn = document.createElement('button');
    setSpanEndHereBtn.type = 'button';
    setSpanEndHereBtn.className = 'popup-btn popup-btn-secondary popup-btn-sm';
    setSpanEndHereBtn.textContent = t('popup.tapBpm.spanSetEndHere');

    const snapSpanEndBtn = document.createElement('button');
    snapSpanEndBtn.type = 'button';
    snapSpanEndBtn.className = 'popup-btn popup-btn-secondary popup-btn-sm';
    snapSpanEndBtn.textContent = t('popup.tapBpm.spanSnapPeak');

    const clearSpanEndBtn = document.createElement('button');
    clearSpanEndBtn.type = 'button';
    clearSpanEndBtn.className = 'popup-btn popup-btn-secondary popup-btn-sm';
    clearSpanEndBtn.textContent = '×';
    clearSpanEndBtn.title = t('popup.tapBpm.spanClear');

    const spanCountRow = document.createElement('div');
    spanCountRow.className = 'popup-tap-span-count-row';

    const spanLenLabel = document.createElement('span');
    spanLenLabel.className = 'popup-tap-span-sub-label';
    spanLenLabel.textContent = t('popup.tapBpm.spanEquals');

    const spanCountInput = document.createElement('input');
    spanCountInput.type = 'number';
    spanCountInput.min = '0.25';
    spanCountInput.step = '1';
    spanCountInput.value = '1';
    spanCountInput.className = 'popup-form-input popup-tap-span-count-input';

    const spanUnitSelect = document.createElement('select');
    spanUnitSelect.className = 'popup-form-select popup-tap-span-unit-select';
    spanUnitSelect.innerHTML = `
        <option value="measure">${t('popup.tapBpm.unitMeasure')}</option>
        <option value="beat">${t('popup.tapBpm.unitBeat')}</option>
    `;

    spanBody.append(spanEndInput, setSpanEndHereBtn, snapSpanEndBtn, clearSpanEndBtn);
    spanCountRow.append(spanLenLabel, spanCountInput, spanUnitSelect);
    spanBodyWrap.append(spanStartBadge, spanBody, spanCountRow);
    spanDetails.append(spanSummary, spanBodyWrap);
    bpmPanel.appendChild(spanDetails);

    // 1D. Tap 測速（原生 details 折疊卡片）
    const tapDetails = document.createElement('details');
    tapDetails.className = 'popup-tap-disclosure';

    const tapSummary = document.createElement('summary');
    tapSummary.className = 'popup-tap-disclosure-summary';
    const tapTitle = document.createElement('span');
    tapTitle.className = 'popup-tap-disclosure-title';
    tapTitle.textContent = t('popup.tapBpm.tapSectionTitle');
    const tapSummaryBadge = document.createElement('span');
    tapSummaryBadge.className = 'popup-tap-count-badge';
    tapSummaryBadge.textContent = '0';
    tapSummary.append(tapTitle, tapSummaryBadge);

    const tapBodyWrap = document.createElement('div');
    tapBodyWrap.className = 'popup-tap-disclosure-body';

    const tapStats = document.createElement('div');
    tapStats.className = 'popup-tap-manual-header';
    tapStats.innerHTML = `
        <span>${t('popup.tapBpm.count')}<strong id="tapBpmCount">0</strong></span>
        <span id="tapBpmMsg" class="popup-tap-message">${t('popup.tapBpm.msgNotStarted')}</span>
    `;
    const initialMsgElem = tapStats.querySelector('#tapBpmMsg');
    if (initialMsgElem) initialMsgElem.title = initialMsgElem.textContent;

    const tapActions = document.createElement('div');
    tapActions.className = 'popup-tap-manual-actions';

    const tapButton = document.createElement('button');
    tapButton.type = 'button';
    tapButton.className = 'popup-tap-btn';
    tapButton.textContent = t('popup.tapBpm.btnTap');

    const resetTapButton = document.createElement('button');
    resetTapButton.type = 'button';
    resetTapButton.className = 'popup-tap-reset-btn';
    resetTapButton.textContent = t('popup.tapBpm.btnReset');

    tapActions.append(tapButton, resetTapButton);
    tapBodyWrap.append(tapStats, tapActions);
    tapDetails.append(tapSummary, tapBodyWrap);
    bpmPanel.appendChild(tapDetails);

    scrollBody.appendChild(bpmPanel);

    // === 面板 2：開頭偏移與音訊開頭編輯（選中 #0 偏移時顯示） ===
    const audioPanel = document.createElement('div');
    audioPanel.id = 'tapAudioPanel';
    audioPanel.className = 'popup-tap-panel';

    // 卡片 2-0：開頭偏移設定
    const offsetCard = document.createElement('div');
    offsetCard.className = 'popup-tap-card';

    const offsetRow = document.createElement('div');
    offsetRow.className = 'popup-tap-row';
    const offsetLabel = document.createElement('label');
    offsetLabel.className = 'popup-tap-label';
    offsetLabel.htmlFor = 'tapOffsetInput';
    offsetLabel.textContent = t('popup.tapBpm.offsetLabel');

    const offsetControl = document.createElement('div');
    offsetControl.className = 'popup-tap-field-col';
    const offsetLine = document.createElement('div');
    offsetLine.className = 'popup-tap-input-group';

    const offsetField = document.createElement('input');
    offsetField.id = 'tapOffsetInput';
    offsetField.type = 'number';
    offsetField.step = '0.001';
    offsetField.className = 'popup-setting-input';
    offsetField.value = currentOffset.toFixed(3);

    const setOffsetHereBtn = document.createElement('button');
    setOffsetHereBtn.type = 'button';
    setOffsetHereBtn.className = 'popup-btn popup-btn-secondary popup-btn-sm popup-tap-detect-btn';
    setOffsetHereBtn.textContent = t('popup.tapBpm.setOffsetHere');

    const detectOffsetBtn = document.createElement('button');
    detectOffsetBtn.type = 'button';
    detectOffsetBtn.className = 'popup-btn popup-btn-secondary popup-btn-sm popup-tap-detect-btn';
    detectOffsetBtn.textContent = t('popup.tapBpm.autoDetect');

    offsetLine.append(offsetField, setOffsetHereBtn, detectOffsetBtn);
    offsetControl.append(offsetLine);
    offsetRow.append(offsetLabel, offsetControl);
    offsetCard.appendChild(offsetRow);
    audioPanel.appendChild(offsetCard);

    // 卡片 2A：首拍對齊（含基準 BPM 與偏移顯示、預計補白秒數）
    const alignCard = document.createElement('div');
    alignCard.className = 'popup-tap-card popup-align-card';

    const alignHeader = document.createElement('div');
    alignHeader.className = 'popup-tap-card-header';
    const alignTitle = document.createElement('span');
    alignTitle.className = 'popup-tap-card-title';
    alignTitle.textContent = t('popup.editMusic.alignmentTitle');
    alignHeader.appendChild(alignTitle);

    const alignBody = document.createElement('div');
    alignBody.className = 'popup-align-body';

    const alignPrefix = document.createElement('span');
    alignPrefix.textContent = t('popup.editMusic.alignmentPrefix');

    const alignBeatsInput = document.createElement('input');
    alignBeatsInput.type = 'number';
    alignBeatsInput.id = 'alignBeatsInput';
    alignBeatsInput.value = '4';
    alignBeatsInput.min = '1';
    alignBeatsInput.step = '1';
    alignBeatsInput.className = 'popup-setting-input popup-align-beats-input';

    const alignSuffix = document.createElement('span');
    alignSuffix.textContent = t('popup.editMusic.alignmentSuffix');

    const alignBeatsBtn = document.createElement('button');
    alignBeatsBtn.id = 'alignBeatsBtn';
    alignBeatsBtn.type = 'button';
    alignBeatsBtn.className = 'popup-btn popup-btn-secondary popup-btn-sm';
    alignBeatsBtn.textContent = t('popup.editMusic.alignmentBtn');

    const alignPreviewSpan = document.createElement('span');
    alignPreviewSpan.className = 'popup-tap-align-preview';

    alignBody.append(alignPrefix, alignBeatsInput, alignSuffix, alignBeatsBtn, alignPreviewSpan);

    const alignFooter = document.createElement('div');
    alignFooter.className = 'popup-align-footer';
    alignFooter.textContent = t('popup.editMusic.alignmentDesc');

    alignCard.append(alignHeader, alignBody, alignFooter);
    audioPanel.appendChild(alignCard);

    // 卡片 2B：音訊開頭裁切 / 補白 / 還原
    const audioActionsCard = document.createElement('div');
    audioActionsCard.className = 'popup-tap-card';

    const audioActionsHeader = document.createElement('div');
    audioActionsHeader.className = 'popup-tap-card-header';
    const audioActionsTitle = document.createElement('span');
    audioActionsTitle.className = 'popup-tap-card-title';
    audioActionsTitle.textContent = t('popup.tapBpm.audioSectionTitle');
    audioActionsHeader.appendChild(audioActionsTitle);

    const actionBox = document.createElement('div');
    actionBox.className = 'popup-action-box';

    const createAudioActionBtn = (id, iconName, labelText) => {
        const btn = document.createElement('button');
        btn.id = id;
        btn.type = 'button';
        btn.className = 'popup-tap-audio-btn';
        btn.disabled = !bufferManager;

        const icon = document.createElement('span');
        icon.className = 'material-symbols-outlined';
        icon.setAttribute('translate', 'no');
        icon.textContent = iconName;

        const label = document.createElement('span');
        label.textContent = labelText;

        btn.append(icon, label);
        return btn;
    };

    const cropBtn = createAudioActionBtn('cropBtn', 'content_cut', t('popup.editMusic.cropBefore'));
    const padBtn = createAudioActionBtn('padBtn', 'add', t('popup.editMusic.padOneBeat'));
    const restoreBtn = createAudioActionBtn('restoreBtn', 'restart_alt', t('popup.editMusic.restoreOriginal'));

    actionBox.append(cropBtn, padBtn, restoreBtn);
    audioActionsCard.append(audioActionsHeader, actionBox);
    audioPanel.appendChild(audioActionsCard);

    scrollBody.appendChild(audioPanel);

    // === 3. 預覽畫布與狀態同步邏輯 ===
    const previewRenderer = new SimaiPreviewRenderer(previewCanvas, modalPreviewSettings);
    const getAudioDuration = () => audioManager?.bgmBuffer?.duration || 0;

    const resizePreviewCanvas = () => {
        const rect = previewCanvasHost.getBoundingClientRect();
        const w = Math.max(120, Math.floor(rect.width || 460));
        const h = Math.max(70, Math.floor(rect.height || 92));
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        previewRenderer.resize(w, h, dpr, false);
    };

    const isLightTheme = () => typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'light';

    const syncAudioActionStates = () => {
        cropBtn.disabled = !bufferManager || previewTime <= 0.0005;
        padBtn.disabled = !bufferManager;
        restoreBtn.disabled = !bufferManager || !isAudioDirty;

        if (activeTab === 'audio' && popupCtx && lastRenderedAudioDirty !== isAudioDirty) {
            lastRenderedAudioDirty = isAudioDirty;
            popupCtx.setButtons(buildButtonsForTab('audio'));
        }
    };

    const drawPreviewOverlay = () => {
        const ctx = previewCanvas.getContext('2d');
        const w = previewCanvas.width;
        const h = previewCanvas.height;
        if (!ctx || w <= 0 || h <= 0) return;

        const isLight = isLightTheme();
        const spanFill = isLight ? 'rgba(5, 150, 105, 0.16)' : 'rgba(16, 185, 129, 0.16)';
        const spanStroke = isLight ? '#059669' : '#34d399';
        const activeColor = isLight ? '#0284c7' : '#38bdf8';
        const inactiveLineColor = isLight ? 'rgba(15, 23, 42, 0.45)' : 'rgba(255, 255, 255, 0.5)';
        const activeBadgeBg = isLight ? 'rgba(2, 132, 199, 0.94)' : 'rgba(14, 116, 144, 0.92)';
        const inactiveBadgeBg = isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(20, 24, 34, 0.85)';
        const inactiveBadgeBorder = isLight ? 'rgba(15, 23, 42, 0.24)' : 'rgba(255, 255, 255, 0.25)';
        const inactiveBadgeText = isLight ? '#0f172a' : '#ffffff';
        const hoverInsertStroke = isLight ? '#d97706' : '#fde047';
        const hoverInsertBorder = isLight ? '#d97706' : '#facc15';
        const hoverBg = isLight ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.9)';
        const hoverAnchorText = isLight ? '#0369a1' : '#7dd3fc';
        const hoverInsertText = isLight ? '#b45309' : '#fef08a';

        const hw = w * 0.5;
        const zoom = previewZoom || 200;
        const centerRelTime = previewTime - currentOffset;
        const relTimeToX = (rt) => hw + (rt - centerRelTime) * zoom;
        const audioTimeToX = (at) => relTimeToX(at - currentOffset);

        ctx.save();

        // 1. 音軌區間量測選區與可拖曳終點手柄
        const activeSeg = getActiveSegment();
        const segStartAudio = currentOffset + activeSeg.time;
        if (measureEndAudioTime !== null && isFinite(measureEndAudioTime) && measureEndAudioTime > segStartAudio) {
            const x1 = audioTimeToX(segStartAudio);
            const x2 = audioTimeToX(measureEndAudioTime);
            const leftX = Math.max(0, Math.min(x1, x2));
            const rightX = Math.min(w, Math.max(x1, x2));
            if (rightX > leftX) {
                ctx.fillStyle = spanFill;
                ctx.fillRect(leftX, 0, rightX - leftX, h);
            }
            if (x2 >= -20 && x2 <= w + 20) {
                ctx.strokeStyle = spanStroke;
                ctx.lineWidth = 2;
                ctx.setLineDash([4, 3]);
                ctx.beginPath();
                ctx.moveTo(x2, 0);
                ctx.lineTo(x2, h);
                ctx.stroke();
                ctx.setLineDash([]);

                ctx.fillStyle = spanStroke;
                ctx.beginPath();
                ctx.moveTo(x2, h - 10);
                ctx.lineTo(x2 + 6, h - 4);
                ctx.lineTo(x2, h);
                ctx.lineTo(x2 - 6, h - 4);
                ctx.closePath();
                ctx.fill();
            }
        }

        const drawAnchorMarker = (x, badge, isActive, by = 4) => {
            if (x < -40 || x > w + 40) return;

            ctx.strokeStyle = isActive ? activeColor : inactiveLineColor;
            ctx.lineWidth = isActive ? 2 : 1.5;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();

            ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
            const tw = ctx.measureText(badge).width + 8;
            const bx = clamp(x + 3, 2, Math.max(2, w - tw - 2));
            ctx.fillStyle = isActive ? activeBadgeBg : inactiveBadgeBg;
            ctx.strokeStyle = isActive ? activeColor : inactiveBadgeBorder;
            ctx.lineWidth = 1;
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(bx, by, tw, 15, 4);
            } else {
                ctx.rect(bx, by, tw, 15);
            }
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = isActive ? '#ffffff' : inactiveBadgeText;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(badge, bx + 4, by + 7.5);
        };

        // 2. 音檔實際 0s 起點標記 (#0) 與既有 BPM 變速段起點標記
        const zeroX = audioTimeToX(0);
        const seg0X = segments.length > 0 ? relTimeToX(segments[0].time) : Infinity;
        const zeroBadgeY = Math.abs(zeroX - seg0X) < 42 ? 22 : 4;
        drawAnchorMarker(zeroX, '#0', isOffsetRowSelected, zeroBadgeY);

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            const sx = relTimeToX(seg.time);
            const isActive = !isOffsetRowSelected && i === activeSegIndex;
            drawAnchorMarker(sx, `#${i + 1} ${formatBpmValue(seg.bpm)}`, isActive, 4);
        }

        // 3. 滑鼠懸停黃線插入 / 選取提示（僅於變速與 BPM 分頁顯示）
        if (activeTab === 'bpm' && hoverTarget) {
            const hx = relTimeToX(hoverTarget.relTime);
            if (hx >= 0 && hx <= w) {
                ctx.strokeStyle = hoverTarget.kind === 'anchor' ? activeColor : hoverInsertStroke;
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(hx, 0);
                ctx.lineTo(hx, h);
                ctx.stroke();

                const audioAtHover = currentOffset + hoverTarget.relTime;
                const hintText = hoverTarget.kind === 'anchor'
                    ? `#${hoverTarget.segIndex + 1}`
                    : `+ BPM @ ${audioAtHover.toFixed(3)}s`;
                ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
                const hwText = ctx.measureText(hintText).width + 10;
                const tx = clamp(hx - hwText * 0.5, 2, Math.max(2, w - hwText - 2));
                const ty = h - 19;
                ctx.fillStyle = hoverBg;
                ctx.strokeStyle = hoverTarget.kind === 'anchor' ? activeColor : hoverInsertBorder;
                ctx.lineWidth = 1;
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(tx, ty, hwText, 15, 4);
                } else {
                    ctx.rect(tx, ty, hwText, 15);
                }
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = hoverTarget.kind === 'anchor' ? hoverAnchorText : hoverInsertText;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(hintText, tx + hwText * 0.5, ty + 7.5);
            }
        }

        ctx.restore();
    };

    const drawPreview = () => {
        resizePreviewCanvas();
        previewRenderer.setTimebase(beatsPerMeasure, subdivision);
        previewRenderer.setZoom(previewZoom);

        const relTime = previewTime - currentOffset;
        previewRenderer.drawFrame({
            globalTime: relTime,
            visualBuckets: {
                slide: [],
                tapnhold: [],
                touch: [],
                tags: collectSegmentPreviewTags(segments)
            },
            audioBuffer: audioManager?.bgmBuffer || null,
            offset: currentOffset,
            indexTime: relTime,
            cursorIndexTime: 0,
            isPlaying: isAuditioning
        });

        drawPreviewOverlay();
        previewTimeLabel.textContent = `${previewTime.toFixed(3)}s`;
        syncAudioActionStates();
    };

    const updateAlignmentUI = () => {
        const bpm = getFirstSegmentBpm();
        const secPerBeat = 60 / bpm;
        const curBeats = currentOffset / secPerBeat;

        if (document.activeElement !== alignBeatsInput) {
            const suggested = Math.max(4, Math.ceil(curBeats / 4) * 4);
            alignBeatsInput.value = String(suggested);
        }

        const targetBeats = parseFloat(alignBeatsInput.value);
        const padDuration = isFinite(targetBeats) ? (targetBeats * secPerBeat - currentOffset) : 0;
        const canAlign = Boolean(bufferManager) && isFinite(padDuration) && padDuration > 0.0005;
        alignBeatsBtn.disabled = !canAlign;
        alignPreviewSpan.textContent = canAlign
            ? t('popup.tapBpm.alignPreviewPad', { seconds: padDuration.toFixed(3) })
            : '';
    };

    const updateSpanUI = () => {
        const seg = getActiveSegment();
        const segStartAudio = currentOffset + seg.time;
        spanStartBadge.textContent = `${t('popup.tapBpm.spanStart')}: ${segStartAudio.toFixed(3)}s`;

        if (measureEndAudioTime !== null && isFinite(measureEndAudioTime) && measureEndAudioTime > segStartAudio + 0.01) {
            if (document.activeElement !== spanEndInput) {
                spanEndInput.value = measureEndAudioTime.toFixed(3);
            }
            const measured = computeBpmFromSpan(segStartAudio, measureEndAudioTime, spanCount, spanUnit, beatsPerMeasure);
            spanBpmOut.textContent = measured ? `= ${measured.toFixed(2)} BPM` : '--';
        } else {
            if (document.activeElement !== spanEndInput) {
                spanEndInput.value = '';
            }
            spanBpmOut.textContent = '';
        }
    };

    const renderSegmentsBar = () => {
        segmentsBar.innerHTML = '';

        // 第一項強制為「偏移」
        const offsetRowItem = document.createElement('div');
        offsetRowItem.className = 'popup-tap-seg-item';
        if (isOffsetRowSelected) offsetRowItem.classList.add('active');

        const offsetItemBtn = document.createElement('button');
        offsetItemBtn.type = 'button';
        offsetItemBtn.className = 'popup-tap-seg-item-btn';

        const offsetIdxSpan = document.createElement('span');
        offsetIdxSpan.className = 'popup-tap-seg-idx';
        offsetIdxSpan.textContent = '#0';

        const offsetLabelSpan = document.createElement('span');
        offsetLabelSpan.className = 'popup-tap-seg-bpm';
        offsetLabelSpan.textContent = t('popup.tapBpm.offsetItemLabel');

        const offsetTimeSpan = document.createElement('span');
        offsetTimeSpan.className = 'popup-tap-seg-time';
        offsetTimeSpan.textContent = `@ ${currentOffset.toFixed(3)}s`;

        offsetItemBtn.append(offsetIdxSpan, offsetLabelSpan, offsetTimeSpan);
        offsetItemBtn.addEventListener('click', () => {
            isOffsetRowSelected = true;
            previewTime = Math.max(0, currentOffset);
            renderSegmentsBar();
            syncModeUI();
            if (isAuditioning) {
                startAudition();
            }
        });
        offsetRowItem.appendChild(offsetItemBtn);
        segmentsBar.appendChild(offsetRowItem);

        // 第二項強制為 BPM #1，後續為可刪除變速段
        segments.forEach((seg, idx) => {
            const row = document.createElement('div');
            row.className = 'popup-tap-seg-item';
            if (!isOffsetRowSelected && idx === activeSegIndex) row.classList.add('active');

            const labelBtn = document.createElement('button');
            labelBtn.type = 'button';
            labelBtn.className = 'popup-tap-seg-item-btn';
            const audioT = currentOffset + seg.time;
            labelBtn.innerHTML = `
                <span class="popup-tap-seg-idx">#${idx + 1}</span>
                <span class="popup-tap-seg-bpm">${formatBpmValue(seg.bpm)} BPM</span>
                <span class="popup-tap-seg-time">@ ${audioT.toFixed(3)}s</span>
            `;
            labelBtn.addEventListener('click', () => {
                selectSegment(idx, true);
            });
            row.appendChild(labelBtn);

            if (idx > 0) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'popup-tap-seg-item-del';
                delBtn.textContent = '×';
                delBtn.title = t('popup.tapBpm.deleteSegment');
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    segments.splice(idx, 1);
                    if (activeSegIndex >= segments.length) {
                        activeSegIndex = segments.length - 1;
                    } else if (activeSegIndex === idx) {
                        activeSegIndex = Math.max(0, idx - 1);
                    }
                    measureEndAudioTime = null;
                    syncActiveSegmentUI();
                    resetAuditionSchedule();
                    drawPreview();
                });
                row.appendChild(delBtn);
            }

            segmentsBar.appendChild(row);
        });

        const addRow = document.createElement('div');
        addRow.className = 'popup-tap-seg-item popup-tap-seg-item-add';

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'popup-tap-seg-add-btn';

        const addIcon = document.createElement('span');
        addIcon.className = 'material-symbols-outlined';
        addIcon.setAttribute('translate', 'no');
        addIcon.setAttribute('aria-hidden', 'true');
        addIcon.textContent = 'add';

        const addLabel = document.createElement('span');
        addLabel.textContent = t('popup.tapBpm.addAtPlayhead');

        addBtn.append(addIcon, addLabel);
        addBtn.addEventListener('click', () => {
            const relT = Math.max(0, previewTime - currentOffset);
            insertOrSelectSegmentAtRelTime(relT);
        });

        addRow.appendChild(addBtn);
        segmentsBar.appendChild(addRow);
    };

    const syncActiveSegmentTimeUI = () => {
        const seg = getActiveSegment();
        const isFirstSeg = activeSegIndex === 0;
        segTimeInput.disabled = isFirstSeg;
        setSegTimeHereBtn.disabled = isFirstSeg;
        if (document.activeElement !== segTimeInput) {
            segTimeInput.value = (currentOffset + seg.time).toFixed(3);
        }
    };

    const applyActiveSegmentAudioTime = (audioTime, { updateInput = false } = {}) => {
        if (activeSegIndex === 0 || !isFinite(audioTime)) return;
        const seg = getActiveSegment();
        const newRel = Math.max(0.001, Math.round((audioTime - currentOffset) * 10000) / 10000);
        seg.time = newRel;
        segments.sort((a, b) => a.time - b.time);
        const nextIdx = segments.indexOf(seg);
        if (nextIdx !== -1) activeSegIndex = nextIdx;
        if (measureEndAudioTime !== null && measureEndAudioTime <= currentOffset + seg.time + 0.01) {
            measureEndAudioTime = null;
        }
        if (updateInput) {
            segTimeInput.value = (currentOffset + seg.time).toFixed(3);
        }
        updateSpanUI();
        renderSegmentsBar();
        resetAuditionSchedule();
        drawPreview();
    };

    const syncActiveSegmentUI = () => {
        const seg = getActiveSegment();
        if (document.activeElement !== bpmInput) {
            bpmInput.value = formatBpmValue(seg.bpm);
        }
        syncActiveSegmentTimeUI();
        updateSpanUI();
        updateAlignmentUI();
        renderSegmentsBar();
    };

    const selectSegment = (idx, seekToSeg = false) => {
        if (idx < 0 || idx >= segments.length) return;
        isOffsetRowSelected = false;
        activeSegIndex = idx;
        measureEndAudioTime = null;
        if (seekToSeg) {
            previewTime = Math.max(0, currentOffset + segments[idx].time);
        }
        syncActiveSegmentUI();
        syncModeUI();
        if (seekToSeg && isAuditioning) {
            startAudition();
        }
    };

    const insertOrSelectSegmentAtRelTime = (relTime) => {
        isOffsetRowSelected = false;
        const cleanRel = Math.max(0, Math.round(relTime * 10000) / 10000);
        const existingIdx = segments.findIndex(s => Math.abs(s.time - cleanRel) < 0.01);
        if (existingIdx !== -1) {
            selectSegment(existingIdx, false);
            return;
        }
        let inheritBpm = segments[0].bpm;
        for (const s of segments) {
            if (s.time <= cleanRel) inheritBpm = s.bpm;
        }
        segments.push({ time: cleanRel, bpm: inheritBpm });
        segments.sort((a, b) => a.time - b.time);
        const insertedIdx = segments.findIndex(s => Math.abs(s.time - cleanRel) < 0.001);
        activeSegIndex = insertedIdx !== -1 ? insertedIdx : 0;
        measureEndAudioTime = null;
        syncActiveSegmentUI();
        resetAuditionSchedule();
        syncModeUI();
    };

    const applyActiveSpanMeasurement = () => {
        const seg = getActiveSegment();
        const segStartAudio = currentOffset + seg.time;
        if (measureEndAudioTime === null || !isFinite(measureEndAudioTime) || measureEndAudioTime <= segStartAudio + 0.01) {
            updateSpanUI();
            return;
        }
        const measured = computeBpmFromSpan(segStartAudio, measureEndAudioTime, spanCount, spanUnit, beatsPerMeasure);
        if (measured && isFinite(measured) && measured > 0) {
            seg.bpm = measured;
            bpmInput.value = formatBpmValue(measured);
            resetAuditionSchedule();
            updateAlignmentUI();
            renderSegmentsBar();
            drawPreview();
        }
        updateSpanUI();
    };

    // 初始化表單數值
    syncActiveSegmentUI();

    // === 4. Web Audio Sample-Accurate Multi-BPM Clock 試聽排程器 ===
    function resetAuditionSchedule() {
        if (!isAuditioning || !audioManager) return;
        audioManager.stopAllScheduledSounds?.();
        const bgmTime = audioManager.getBGMTime?.() ?? previewTime;
        lastScheduledClickAudioTime = bgmTime - 0.002;
    }

    const syncTransportUI = () => {
        const iconSpan = auditionBtn.querySelector('.material-symbols-outlined');
        if (iconSpan) {
            iconSpan.textContent = isAuditioning ? 'pause' : 'play_arrow';
        }
        const label = isAuditioning ? t('popup.tapBpm.stopAudition') : t('popup.tapBpm.startAudition');
        auditionBtn.title = label;
        auditionBtn.setAttribute('aria-label', label);
        auditionBtn.classList.toggle('is-playing', isAuditioning);
    };

    function stopAudition(returnToLastStart = false) {
        if (auditionRafId !== null) {
            cancelAnimationFrame(auditionRafId);
            auditionRafId = null;
        }
        if (isAuditioning) {
            isAuditioning = false;
            audioManager?.stopBGM?.();
        }
        if (returnToLastStart) {
            previewTime = clamp(lastAuditionStartTime, 0, Math.max(getAudioDuration(), currentOffset + 5, 10));
        }
        syncTransportUI();
        drawPreview();
    }

    function startAudition(recordStartTime = false) {
        if (!audioManager?.bgmBuffer) {
            simpleToast({ content: t('toast.needBgm'), type: 'warning' });
            return;
        }
        stopAudition(false);

        const dur = getAudioDuration();
        if (previewTime >= dur) previewTime = 0;
        if (recordStartTime) {
            lastAuditionStartTime = previewTime;
        }

        isAuditioning = true;
        syncTransportUI();

        audioManager.playBGM(previewTime, 0.6);
        lastScheduledClickAudioTime = previewTime - 0.002;

        const lookAheadSec = 0.12;
        const tick = () => {
            if (!isAuditioning) return;
            const bgmTime = audioManager.getBGMTime?.();
            if (bgmTime === null || bgmTime === undefined) {
                auditionRafId = requestAnimationFrame(tick);
                return;
            }
            if (bgmTime >= dur) {
                previewTime = dur;
                stopAudition(false);
                return;
            }

            previewTime = bgmTime;
            const playbackRate = audioManager.playbackRate || 1;
            const baseVol = isSfxEnabled ? clamp(sfxVolumePercent / 100, 0, 1) : 0;
            const stepsPerBeat = Math.max(1, Math.round(subdivision / 4));
            const targetEnd = bgmTime + lookAheadSec;

            for (let sIdx = 0; sIdx < segments.length; sIdx++) {
                const seg = segments[sIdx];
                const nextSeg = segments[sIdx + 1];
                const safeBpm = (isFinite(seg.bpm) && seg.bpm > 0) ? seg.bpm : 120;
                const stepSec = (60 / safeBpm) * (4 / subdivision);
                const segAudioStart = currentOffset + seg.time;
                const segAudioEnd = nextSeg ? (currentOffset + nextSeg.time - 0.002) : Infinity;

                if (segAudioEnd < bgmTime - 0.015 || segAudioStart > targetEnd) continue;

                const minTime = Math.max(bgmTime - 0.015, lastScheduledClickAudioTime + 0.002, segAudioStart);
                let k = Math.max(0, Math.ceil((minTime - segAudioStart - 1e-6) / stepSec));

                let guard = 0;
                while (guard < 48) {
                    const clickAudioTime = segAudioStart + k * stepSec;
                    if (clickAudioTime > targetEnd || clickAudioTime > segAudioEnd) break;
                    if (clickAudioTime > lastScheduledClickAudioTime + 0.001 && audioManager.ctx) {
                        const ctxTime = audioManager.ctx.currentTime + Math.max(0, (clickAudioTime - bgmTime) / playbackRate);
                        const isMainBeat = (k % stepsPerBeat) === 0;
                        const clickVol = isMainBeat ? baseVol : baseVol * 0.52;
                        if (isSfxEnabled && clickVol > 0.005) {
                            audioManager.play('clock', false, clickVol, ctxTime);
                        }
                        lastScheduledClickAudioTime = clickAudioTime;
                    }
                    k++;
                    guard++;
                }
            }

            drawPreview();
            auditionRafId = requestAnimationFrame(tick);
        };

        auditionRafId = requestAnimationFrame(tick);
    }

    resetToStartBtn.addEventListener('click', () => {
        previewTime = 0;
        lastAuditionStartTime = 0;
        stopAudition(false);
    });

    auditionBtn.addEventListener('click', () => {
        if (isAuditioning) stopAudition(false);
        else startAudition(true);
    });

    stopBtn.addEventListener('click', () => {
        stopAudition(true);
    });

    // === 5. 套用 / 寫回編輯器與音訊儲存輔助 ===
    const applyOffsetToProject = () => {
        const safeOffset = isFinite(currentOffset) ? Math.round(currentOffset * 1000) / 1000 : 0;
        if (typeof setMusicDelay === 'function') setMusicDelay(safeOffset);
        if (offsetInput) offsetInput.value = safeOffset;
        if (typeof offsetInputDebounce === 'function') offsetInputDebounce();
        if (typeof onRedraw === 'function') onRedraw();
    };

    const applyOffsetValue = (val, { updateInput = true, movePreview = false, persistProject = true } = {}) => {
        currentOffset = val;
        if (updateInput) {
            offsetField.value = val.toFixed(3);
        }
        if (movePreview) {
            previewTime = Math.max(0, currentOffset);
        }
        updateSpanUI();
        updateAlignmentUI();
        syncActiveSegmentTimeUI();
        renderSegmentsBar();
        resetAuditionSchedule();
        if (persistProject) {
            applyOffsetToProject();
        }
        if (movePreview && isAuditioning) {
            startAudition();
        } else {
            drawPreview();
        }
    };

    const saveEditedAudio = async () => {
        if (!bufferManager || !isAudioDirty) return true;
        stopAudition(false);
        simpleToast({ content: t('toast.savingMusic'), type: 'info' });

        try {
            const wavBlob = audioBufferToWav(audioManager.bgmBuffer);
            let fileName = 'bgm.wav';
            if (audioManager.bgmFile && audioManager.bgmFile.name) {
                fileName = audioManager.bgmFile.name;
                if (!fileName.toLowerCase().endsWith('.wav')) {
                    const lastDotIdx = fileName.lastIndexOf('.');
                    fileName = lastDotIdx !== -1
                        ? `${fileName.substring(0, lastDotIdx)}.wav`
                        : `${fileName}.wav`;
                }
            }
            const editedFile = new File([wavBlob], fileName, { type: 'audio/wav' });
            audioManager.bgmFile = editedFile;

            if (typeof projSet === 'function') {
                await projSet('resource_bgm', editedFile);
            }
            applyOffsetToProject();
            if (typeof onAudioChanged === 'function') {
                onAudioChanged();
            }
            isAudioCommitted = true;
            isAudioDirty = false;
            syncAudioActionStates();
            simpleToast({ content: t('toast.saveMusicSuccess'), type: 'success' });
            return true;
        } catch (err) {
            console.error('Failed to save BGM:', err);
            simpleToast({ content: t('toast.saveMusicError'), type: 'error' });
            return false;
        }
    };

    const commitEditorText = (newText, selStart, selEnd) => {
        if (typeof updateEditorAndSave === 'function') {
            updateEditorAndSave(newText);
        } else if (editorInput) {
            editorInput.value = newText;
            if (typeof applyHighlight === 'function') applyHighlight(newText);
            if (typeof inputDebounce === 'function') inputDebounce();
        }
        if (typeof setEditorCss === 'function') setEditorCss();
        if (editorInput && typeof selStart === 'number' && typeof selEnd === 'number') {
            setTimeout(() => {
                try {
                    editorInput.focus();
                    editorInput.setSelectionRange?.(selStart, selEnd);
                } catch (_) { }
            }, 30);
        }
    };

    // === 6. 表單與量測事件綁定 ===
    bpmInput.addEventListener('input', () => {
        const v = parseFloat(bpmInput.value);
        if (isFinite(v) && v > 0) {
            getActiveSegment().bpm = Math.round(v * 100) / 100;
            resetAuditionSchedule();
            updateAlignmentUI();
            renderSegmentsBar();
            drawPreview();
        }
    });

    segTimeInput.addEventListener('input', () => {
        const v = parseFloat(segTimeInput.value);
        if (isFinite(v)) {
            applyActiveSegmentAudioTime(v, { updateInput: false });
        }
    });

    segTimeInput.addEventListener('blur', () => {
        syncActiveSegmentTimeUI();
    });

    setSegTimeHereBtn.addEventListener('click', () => {
        if (activeSegIndex === 0) return;
        applyActiveSegmentAudioTime(previewTime, { updateInput: true });
    });

    spanEndInput.addEventListener('input', () => {
        const v = parseFloat(spanEndInput.value);
        if (isFinite(v)) {
            measureEndAudioTime = v;
            applyActiveSpanMeasurement();
        } else {
            measureEndAudioTime = null;
            updateSpanUI();
            drawPreview();
        }
    });

    setSpanEndHereBtn.addEventListener('click', () => {
        const segStartAudio = currentOffset + getActiveSegment().time;
        if (previewTime <= segStartAudio + 0.01) {
            simpleToast({ content: t('popup.tapBpm.spanEndAfterStart'), type: 'warning', timeout: 1800 });
            return;
        }
        measureEndAudioTime = Math.round(previewTime * 1000) / 1000;
        spanEndInput.value = measureEndAudioTime.toFixed(3);
        applyActiveSpanMeasurement();
    });

    snapSpanEndBtn.addEventListener('click', () => {
        if (!audioManager?.bgmBuffer) {
            simpleToast({ content: t('toast.needBgm'), type: 'warning' });
            return;
        }
        const target = (measureEndAudioTime !== null && isFinite(measureEndAudioTime))
            ? measureEndAudioTime
            : previewTime;
        const snapped = snapTimeToNearestOnset(audioManager.bgmBuffer, target, 0.04);
        const segStartAudio = currentOffset + getActiveSegment().time;
        if (snapped <= segStartAudio + 0.01) {
            simpleToast({ content: t('popup.tapBpm.spanEndAfterStart'), type: 'warning', timeout: 1800 });
            return;
        }
        measureEndAudioTime = snapped;
        spanEndInput.value = snapped.toFixed(3);
        applyActiveSpanMeasurement();
    });

    clearSpanEndBtn.addEventListener('click', () => {
        measureEndAudioTime = null;
        spanEndInput.value = '';
        updateSpanUI();
        drawPreview();
    });

    spanCountInput.addEventListener('input', () => {
        const v = parseFloat(spanCountInput.value);
        if (isFinite(v) && v > 0) {
            spanCount = v;
            applyActiveSpanMeasurement();
        }
    });

    spanUnitSelect.addEventListener('change', () => {
        spanUnit = spanUnitSelect.value === 'beat' ? 'beat' : 'measure';
        applyActiveSpanMeasurement();
    });

    beatsInput.addEventListener('input', () => {
        const v = parseInt(beatsInput.value, 10);
        if (isFinite(v) && v >= 1 && v <= 32) {
            beatsPerMeasure = v;
            syncMeterTriggerLabel();
            applyActiveSpanMeasurement();
            drawPreview();
        }
    });

    subdivisionInput.addEventListener('input', () => {
        const v = parseInt(subdivisionInput.value, 10);
        if (isFinite(v) && v >= 1 && v <= 64) {
            subdivision = v;
            syncMeterTriggerLabel();
            resetAuditionSchedule();
            drawPreview();
        }
    });

    offsetField.addEventListener('input', () => {
        const v = parseFloat(offsetField.value);
        if (isFinite(v)) {
            applyOffsetValue(v, { updateInput: false });
        }
    });

    setOffsetHereBtn.addEventListener('click', () => {
        const nextOffset = Math.max(0, Math.round(previewTime * 1000) / 1000);
        applyOffsetValue(nextOffset);
    });

    detectBpmBtn.addEventListener('click', () => {
        if (!audioManager?.bgmBuffer) {
            simpleToast({ content: t('toast.needBgm'), type: 'warning' });
            return;
        }
        const { startAudio, endAudio } = getActiveSegmentAudioRange();
        const res = detectBpmFromAudioBuffer(audioManager.bgmBuffer, {
            startTime: startAudio,
            endTime: endAudio
        });
        if (!res || !isFinite(res.bpm)) {
            simpleToast({ content: t('toast.tapBpmError'), type: 'error' });
            return;
        }
        const roundedBpm = Math.round(res.bpm * 100) / 100;
        getActiveSegment().bpm = roundedBpm;
        bpmInput.value = formatBpmValue(roundedBpm);
        resetAuditionSchedule();
        updateAlignmentUI();
        renderSegmentsBar();
        drawPreview();
    });

    detectOffsetBtn.addEventListener('click', () => {
        if (!audioManager?.bgmBuffer) {
            simpleToast({ content: t('toast.needBgm'), type: 'warning' });
            return;
        }
        const res = detectOffsetFromAudioBuffer(audioManager.bgmBuffer, segments[0].bpm);
        if (!res || !isFinite(res.offset)) {
            simpleToast({ content: t('toast.tapBpmError'), type: 'error' });
            return;
        }
        applyOffsetValue(res.offset, { movePreview: true });
    });

    // Tap BPM 邏輯
    const updateTapDisplay = () => {
        const countElem = container.querySelector('#tapBpmCount');
        const msgElem = container.querySelector('#tapBpmMsg');
        if (countElem) countElem.textContent = String(taps.length);

        if (taps.length < 2) {
            tapSummaryBadge.textContent = String(taps.length);
            if (msgElem) {
                const msgText = taps.length === 0
                    ? t('popup.tapBpm.msgNotStarted')
                    : t('popup.tapBpm.msgOneMore');
                msgElem.textContent = msgText;
                msgElem.title = msgText;
            }
            return;
        }

        const intervals = [];
        for (let i = 1; i < taps.length; i++) {
            intervals.push(taps[i] - taps[i - 1]);
        }
        const avg = intervals.reduce((sum, v) => sum + v, 0) / intervals.length;
        const bpm = 60000 / avg;
        if (isFinite(bpm) && bpm > 0) {
            const rounded = Math.round(bpm * 100) / 100;
            getActiveSegment().bpm = rounded;
            bpmInput.value = bpm.toFixed(2);
            tapSummaryBadge.textContent = `${bpm.toFixed(2)} BPM`;
            if (msgElem) {
                const msgText = `${bpm.toFixed(2)} BPM (${t('popup.tapBpm.msgIntervals', { count: intervals.length })})`;
                msgElem.textContent = msgText;
                msgElem.title = msgText;
            }
            resetAuditionSchedule();
            updateAlignmentUI();
            renderSegmentsBar();
            drawPreview();
        }
    };

    tapButton.addEventListener('click', () => {
        taps.push(performance.now());
        if (taps.length > 16) taps.shift();
        updateTapDisplay();
    });

    resetTapButton.addEventListener('click', () => {
        taps = [];
        updateTapDisplay();
    });

    // === 7. 音訊開頭編輯事件綁定 ===
    alignBeatsInput.addEventListener('input', updateAlignmentUI);

    alignBeatsBtn.addEventListener('click', () => {
        if (!bufferManager) return;
        stopAudition(false);
        const bpm = getFirstSegmentBpm();
        const secPerBeat = 60 / bpm;
        const targetBeats = parseFloat(alignBeatsInput.value) || 4;
        const targetDuration = targetBeats * secPerBeat;
        const padDuration = targetDuration - currentOffset;

        if (padDuration > 0) {
            bufferManager.padStart(padDuration);
            isAudioDirty = true;
            isAudioCommitted = false;
            measureEndAudioTime = null;
            previewTime = Math.max(0, previewTime + padDuration);
            lastAuditionStartTime = previewTime;
            applyOffsetValue(Math.round(targetDuration * 1000) / 1000, { persistProject: false });
            simpleToast({
                content: t('toast.padBeatsSuccess', {
                    seconds: padDuration.toFixed(3),
                    beats: targetBeats
                }),
                type: 'success'
            });
        } else {
            simpleToast({ content: t('toast.padBeatsInvalid'), type: 'warning' });
        }
    });

    cropBtn.addEventListener('click', () => {
        if (!bufferManager || previewTime <= 0.0005) return;
        if (!confirm(t('popup.editMusic.confirmCropBefore'))) return;

        stopAudition(false);
        const cutSec = previewTime;
        if (bufferManager.cropStart(cutSec)) {
            isAudioDirty = true;
            isAudioCommitted = false;
            measureEndAudioTime = null;
            previewTime = 0;
            lastAuditionStartTime = 0;
            const nextOffset = Math.max(0, Math.round((currentOffset - cutSec) * 1000) / 1000);
            applyOffsetValue(nextOffset, { persistProject: false });
            simpleToast({ content: t('toast.cropSuccess'), type: 'success' });
        }
    });

    padBtn.addEventListener('click', () => {
        if (!bufferManager) return;
        stopAudition(false);
        const bpm = getFirstSegmentBpm();
        const secPerBeat = 60 / bpm;

        bufferManager.padStart(secPerBeat);
        isAudioDirty = true;
        isAudioCommitted = false;
        measureEndAudioTime = null;
        previewTime = Math.max(0, previewTime + secPerBeat);
        lastAuditionStartTime = previewTime;
        const nextOffset = Math.round((currentOffset + secPerBeat) * 1000) / 1000;
        applyOffsetValue(nextOffset, { persistProject: false });
        simpleToast({ content: t('toast.padSuccess'), type: 'success' });
    });

    restoreBtn.addEventListener('click', () => {
        if (!bufferManager || !isAudioDirty) return;
        if (!confirm(t('popup.editMusic.confirmRestore'))) return;
        stopAudition(false);
        bufferManager.restoreOriginal();
        isAudioDirty = false;
        isAudioCommitted = false;
        measureEndAudioTime = null;
        previewTime = Math.max(0, initialOffset);
        lastAuditionStartTime = previewTime;
        applyOffsetValue(initialOffset, { persistProject: false });
        simpleToast({ content: t('toast.restoreSuccess'), type: 'info' });
    });

    // === 8. Preview 縮放、拖曳捲動與黃線插點 ===
    zoomInBtn.addEventListener('click', () => {
        previewZoom = clamp(previewZoom * 1.25, 50, 1200);
        drawPreview();
    });
    zoomOutBtn.addEventListener('click', () => {
        previewZoom = clamp(previewZoom / 1.25, 50, 1200);
        drawPreview();
    });

    const getCanvasX = (clientX) => {
        const rect = previewCanvas.getBoundingClientRect();
        if (!rect.width) return 0;
        return (clientX - rect.left) * (previewCanvas.width / rect.width);
    };

    let dragMode = 'none'; // 'none' | 'pan' | 'measure-end'
    let dragStartX = 0;
    let dragStartTime = 0;
    let hasDragged = false;
    let resumeAfterDrag = false;

    const hitTestMeasureEndHandle = (canvasX) => {
        if (activeTab !== 'bpm') return false;
        if (measureEndAudioTime === null || !isFinite(measureEndAudioTime)) return false;
        const hw = previewCanvas.width * 0.5;
        const centerRel = previewTime - currentOffset;
        const endX = hw + ((measureEndAudioTime - currentOffset) - centerRel) * previewZoom;
        return Math.abs(canvasX - endX) <= 10;
    };

    const startDrag = (clientX) => {
        const canvasX = getCanvasX(clientX);
        dragStartX = clientX;
        hasDragged = false;
        resumeAfterDrag = isAuditioning;

        if (hitTestMeasureEndHandle(canvasX)) {
            dragMode = 'measure-end';
            dragStartTime = measureEndAudioTime;
            if (isAuditioning) stopAudition();
            return;
        }

        dragMode = 'pan';
        dragStartTime = previewTime;
        if (isAuditioning) stopAudition();
    };

    const onMouseMove = (e) => {
        if (dragMode === 'measure-end') {
            const dxPx = (e.clientX - dragStartX) * (previewCanvas.width / Math.max(1, previewCanvas.getBoundingClientRect().width));
            const segStartAudio = currentOffset + getActiveSegment().time;
            const maxT = Math.max(getAudioDuration(), segStartAudio + 20);
            measureEndAudioTime = clamp(Math.round((dragStartTime + dxPx / previewZoom) * 1000) / 1000, segStartAudio + 0.05, maxT);
            spanEndInput.value = measureEndAudioTime.toFixed(3);
            applyActiveSpanMeasurement();
            return;
        }

        if (dragMode === 'pan') {
            const dxCss = e.clientX - dragStartX;
            if (Math.abs(dxCss) >= 4) hasDragged = true;
            if (!hasDragged) return;
            const dxCanvas = dxCss * (previewCanvas.width / Math.max(1, previewCanvas.getBoundingClientRect().width));
            const maxT = Math.max(getAudioDuration(), currentOffset + 5, 10);
            previewTime = clamp(dragStartTime - dxCanvas / previewZoom, 0, maxT);
            hoverTarget = null;
            drawPreview();
            return;
        }

        if (activeTab !== 'bpm') {
            if (hoverTarget) {
                hoverTarget = null;
                drawPreview();
            }
            previewCanvasHost.style.cursor = 'grab';
            return;
        }

        const rect = previewCanvas.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
            if (hoverTarget) {
                hoverTarget = null;
                previewCanvasHost.style.cursor = 'grab';
                drawPreview();
            }
            return;
        }

        const canvasX = getCanvasX(e.clientX);
        if (hitTestMeasureEndHandle(canvasX)) {
            if (hoverTarget) {
                hoverTarget = null;
                drawPreview();
            }
            previewCanvasHost.style.cursor = 'ew-resize';
            return;
        }

        const hit = hitTestYellowLinesOrAnchors(
            canvasX,
            previewCanvas.width,
            previewTime,
            currentOffset,
            previewZoom,
            segments,
            beatsPerMeasure,
            subdivision,
            10
        );
        const changed = (hit?.relTime !== hoverTarget?.relTime) || (hit?.kind !== hoverTarget?.kind);
        hoverTarget = hit;
        previewCanvasHost.style.cursor = hit ? 'pointer' : 'grab';
        if (changed) drawPreview();
    };

    const onTouchMove = (e) => {
        if (e.touches.length === 0) return;
        const touch = e.touches[0];
        if (dragMode === 'pan') {
            const dxCss = touch.clientX - dragStartX;
            if (Math.abs(dxCss) >= 4) hasDragged = true;
            if (!hasDragged) return;
            const dxCanvas = dxCss * (previewCanvas.width / Math.max(1, previewCanvas.getBoundingClientRect().width));
            const maxT = Math.max(getAudioDuration(), currentOffset + 5, 10);
            previewTime = clamp(dragStartTime - dxCanvas / previewZoom, 0, maxT);
            drawPreview();
        }
    };

    const endDrag = (e) => {
        if (dragMode === 'none') return;
        const prevMode = dragMode;
        dragMode = 'none';

        if (activeTab === 'bpm' && prevMode === 'pan' && !hasDragged && e && typeof e.clientX === 'number') {
            const canvasX = getCanvasX(e.clientX);
            const hit = hitTestYellowLinesOrAnchors(
                canvasX,
                previewCanvas.width,
                previewTime,
                currentOffset,
                previewZoom,
                segments,
                beatsPerMeasure,
                subdivision,
                10
            );
            if (hit) {
                if (hit.kind === 'anchor') {
                    selectSegment(hit.segIndex, false);
                } else {
                    insertOrSelectSegmentAtRelTime(hit.relTime);
                }
            }
        }

        if (resumeAfterDrag) {
            resumeAfterDrag = false;
            startAudition();
        }
    };

    previewCanvas.addEventListener('mousedown', (e) => startDrag(e.clientX));
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', endDrag);

    previewCanvas.addEventListener('touchstart', (e) => {
        if (e.touches.length > 0) startDrag(e.touches[0].clientX);
    }, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', endDrag);

    previewCanvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const maxT = Math.max(getAudioDuration(), currentOffset + 5, 10);
        previewTime = clamp(previewTime + delta / previewZoom, 0, maxT);
        if (isAuditioning) {
            startAudition();
        } else {
            drawPreview();
        }
    }, { passive: false });

    const onWindowResize = () => drawPreview();
    window.addEventListener('resize', onWindowResize);
    const unsubscribeTheme = onThemeChange(() => drawPreview());

    // === 9. 分頁切換與底部按鈕管理 ===
    function buildButtonsForTab(tab) {
        if (tab === 'audio') {
            return [
                {
                    text: t('popup.tapBpm.btnApplyAudio'),
                    disabled: !bufferManager || !isAudioDirty,
                    onClick: async (ctx) => {
                        const ok = await saveEditedAudio();
                        if (ok) ctx.close();
                    }
                },
                {
                    text: t('popup.cancel'),
                    hideOnClick: true,
                    onClick: () => {
                        stopAudition(false);
                        if (bufferManager && isAudioDirty && !isAudioCommitted) {
                            bufferManager.restoreOriginal();
                            isAudioDirty = false;
                            applyOffsetValue(initialOffset, { persistProject: true });
                        }
                    }
                }
            ];
        }

        return [
            {
                text: t('popup.tapBpm.btnGenerateSkeleton'),
                onClick: async (ctx) => {
                    if (editorInput && editorInput.value.trim().length > 0) {
                        if (!confirm(t('popup.tapBpm.confirmOverwriteSkeleton'))) return;
                    }
                    if (isAudioDirty) {
                        const ok = await saveEditedAudio();
                        if (!ok) return;
                    }
                    const skeleton = buildMultiBpmChartSkeleton(segments, beatsPerMeasure, subdivision);
                    commitEditorText(skeleton, 0, skeleton.length);
                    applyOffsetToProject();
                    simpleToast({
                        content: t('toast.multiBpmSkeletonGenerated', { count: segments.length }),
                        type: 'success',
                        timeout: 1800
                    });
                    ctx.close();
                }
            },
            {
                text: t('popup.tapBpm.btnInsertSegment'),
                onClick: async (ctx) => {
                    const seg = getActiveSegment();
                    if (!isFinite(seg.bpm) || seg.bpm <= 0) {
                        simpleToast({ content: t('toast.tapBpmError'), type: 'error', timeout: 1800 });
                        return;
                    }
                    if (isAudioDirty) {
                        const ok = await saveEditedAudio();
                        if (!ok) return;
                    }
                    const fullText = editorInput?.value || '';
                    const res = buildInsertedSegmentChartText(fullText, seg, {
                        dataIndexToTime: typeof getDataIndexToTime === 'function' ? getDataIndexToTime() : [],
                        findCommaCharIndex,
                        cursorPos: editorInput?.selectionStart ?? fullText.length
                    });
                    if (res) {
                        commitEditorText(res.newText, res.selStart, res.selEnd);
                    }
                    applyOffsetToProject();
                    simpleToast({ content: t('toast.tapBpmSuccess', { bpm: formatBpmValue(seg.bpm) }), type: 'success', timeout: 1800 });
                    ctx.close();
                }
            }
        ];
    }

    function syncModeUI() {
        activeTab = isOffsetRowSelected ? 'audio' : 'bpm';
        const isBpm = activeTab === 'bpm';

        bpmPanel.hidden = !isBpm;
        audioPanel.hidden = isBpm;

        if (!isBpm && hoverTarget) {
            hoverTarget = null;
        }

        lastRenderedAudioDirty = isAudioDirty;
        if (popupCtx) {
            popupCtx.setButtons(buildButtonsForTab(activeTab));
        }
        drawPreview();
    }

    popupCtx = popupWindow({
        title: t('popup.tapBpm.title'),
        customContent: container,
        width: '94%',
        maxWidth: '580px',
        height: 'min(760px, 88dvh)',
        maxHeight: '88dvh',
        onClose: () => {
            stopAudition(false);
            if (bufferManager && isAudioDirty && !isAudioCommitted) {
                bufferManager.restoreOriginal();
                isAudioDirty = false;
                applyOffsetValue(initialOffset, { persistProject: true });
            }
            unsubscribeTheme?.();
            document.removeEventListener('pointerdown', onMeterOutsidePointerDown);
            document.removeEventListener('keydown', onMeterKeyDown);
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', endDrag);
            window.removeEventListener('touchmove', onTouchMove, { passive: true });
            window.removeEventListener('touchend', endDrag);
            window.removeEventListener('resize', onWindowResize);
        },
        buttons: buildButtonsForTab(activeTab)
    });

    syncModeUI();
    requestAnimationFrame(() => drawPreview());
}
