import { ensureMediabunny, simpleToast, popupWindow, getButton } from '../helper.js';
import {
    createSettingSectionTitle,
    createSettingRow,
    createSettingDropdown,
    createSettingNumberInput,
    createSettingRangeInput,
    createSettingCheckbox,
    openSettingsModal,
} from './settingsModal.js';
import { videoRender } from '../features/videoRender.js';
import { SimplayVideoSession } from '../features/simplayRenderEngine.js';
import { SimaiLogicControler } from '../core/simaiLogicControler.js';
import { buildPlayScoreRes } from '../core/noteScore.js';
import { renderOverlayRegistry } from '../core/renderOverlayRegistry.js';
import { SimaiRenderer } from '../renderer.js';
import { SimaiRenderer as PlaySimaiRenderer } from '../../_play/renderer.js';
import { t } from '../i18n.js';

/**
 * 開啟錄製影片彈窗
 */
export async function openRecordVideoModal({
    audioManager,
    canvas,
    getRenderer,
    playButton,
    getEndTime,
    getMusicDelay,
    editorBackgroundImage,
    editorBackgroundVideo,
    getNotes,
    getPlayScoreRes,
    getMaidata,
    getNowDifficulty,
    getSettings,
    draw,
}) {
    if (!window.Mediabunny) {
        try {
            await ensureMediabunny();
        } catch (e) {
            console.warn('載入 Mediabunny 失敗:', e);
        }
    }
    if (!window.Mediabunny) {
        simpleToast({ content: t('toast.mediabunnyMissing'), type: 'error' });
        return;
    }

    // 若主畫面正在播放，先暫停避免干擾
    if (playButton && playButton.dataset.playing === 'true') {
        playButton.click();
    }

    const container = document.createElement('div');
    container.className = 'popup-form-container record-video-modal';

    const inputRefs = {};
    const endTime = typeof getEndTime === 'function' ? getEndTime() : 0;
    const musicDelay = typeof getMusicDelay === 'function' ? getMusicDelay() : 0;
    const settings = typeof getSettings === 'function' ? getSettings() : {};
    const maxDuration = Math.max(0.1, Number((endTime + musicDelay).toFixed(2))); // 總曲長
    const mainRenderer = typeof getRenderer === 'function' ? getRenderer() : null;
    const notes = typeof getNotes === 'function' ? getNotes() : [];
    const playScoreRes = typeof getPlayScoreRes === 'function' ? getPlayScoreRes() : buildPlayScoreRes();
    const maidata = typeof getMaidata === 'function' ? getMaidata() : {};

    // 格式化時間 (分:秒.毫秒)
    const formatTime = (sec) => {
        const s = Math.max(0, Number(sec) || 0);
        const m = Math.floor(s / 60);
        const rem = (s % 60).toFixed(2).padStart(5, '0');
        return `${String(m).padStart(2, '0')}:${rem}`;
    };

    // ==========================================
    // 1. 核心：建立【渲染視圖預覽】與獨立渲染器
    // ==========================================
    const previewCanvas = document.createElement('canvas');
    previewCanvas.className = 'render-preview-canvas';
    previewCanvas.style.cssText = 'width:100%;height:100%;display:block;object-fit:contain;';

    const previewCtx = previewCanvas.getContext('2d');
    const previewRenderer = new SimaiRenderer(previewCanvas, settings);
    const previewSimRenderer = new PlaySimaiRenderer(previewCanvas, settings, {
        useEditorAuxiliaryHud: true,
        overlayRegistry: renderOverlayRegistry,
        outlineElementId: 'canvasOutline',
    });
    for (const r of [previewRenderer, previewSimRenderer]) {
        r._isRenderingVideo = true;
        if (mainRenderer) {
            if (mainRenderer.images) r.setImages(mainRenderer.images);
            if (mainRenderer._tintCache) r._tintCache = mainRenderer._tintCache;
            if (mainRenderer.scale) r.scale = mainRenderer.scale;
        }
    }
    const previewLogicControler = new SimaiLogicControler();
    const previewSimSession = new SimplayVideoSession(notes, {
        playScoreRes,
        difficulty: typeof getNowDifficulty === 'function' ? getNowDifficulty() : 5,
        renderer: previewSimRenderer,
    });

    const renderModeSelect = createSettingDropdown(settings.simplayCheckMode ? 'simulate' : 'standard', [
        { value: 'standard', label: t('popup.recordVideo.modeStandard') || '標準預覽 (自動判定)' },
        { value: 'simulate', label: t('popup.recordVideo.modeSimulate') || '遊玩模擬' },
    ], 'record-video-dropdown');
    const renderModeRow = createSettingRow(t('popup.recordVideo.renderMode') || '渲染模式', renderModeSelect);
    const renderModeField = { wrapper: renderModeRow, input: renderModeSelect };

    // 開啟全域設定（若為遊玩模擬渲染模式，直接開啟「遊玩模擬」分頁並於變更後刷新預覽）
    const openSettings = () => {
        try {
            openSettingsModal({
                initialTab: renderModeSelect.value === 'simulate' ? 'simplay' : 0,
                draw: () => {
                    if (typeof draw === 'function') draw();
                    requestPreviewUpdate();
                },
            });
        } catch (err) {
            const btn = getButton('settings', 'utility');
            if (btn) btn.click();
        }
    };

    renderModeSelect.addEventListener('change', () => {
        previewSimSession.reset(-Infinity, { renderer: previewSimRenderer });
        requestPreviewUpdate();
    });

    // 預覽卡片介面
    const previewCard = document.createElement('div');
    previewCard.className = 'render-preview-card record-video-preview-card';

    const previewHeader = document.createElement('div');
    previewHeader.className = 'record-video-preview-header';

    const previewTitle = document.createElement('span');
    previewTitle.className = 'record-video-preview-title';
    previewTitle.innerHTML = `<span class="material-symbols-outlined" translate="no">videocam</span><span>${t('popup.recordVideo.previewTitle')}</span>`;

    const previewHeaderRight = document.createElement('div');
    previewHeaderRight.className = 'record-video-preview-actions';

    const previewTimeBadge = document.createElement('span');
    previewTimeBadge.className = 'record-video-time-badge';

    const headerSettingsBtn = document.createElement('button');
    headerSettingsBtn.type = 'button';
    headerSettingsBtn.className = 'popup-setting-sub-reset-btn record-video-header-btn';
    headerSettingsBtn.title = t('menu.settings') || '設定';
    headerSettingsBtn.innerHTML = `<span class="material-symbols-outlined" translate="no">settings</span><span>${t('menu.settings') || '設定'}</span>`;
    headerSettingsBtn.addEventListener('click', openSettings);

    previewHeaderRight.append(previewTimeBadge, headerSettingsBtn);
    previewHeader.append(previewTitle, previewHeaderRight);

    const previewViewport = document.createElement('div');
    previewViewport.className = 'render-preview-viewport record-video-preview-viewport';
    previewViewport.appendChild(previewCanvas);

    // 時間軸與控制項
    const previewControls = document.createElement('div');
    previewControls.className = 'record-video-preview-controls';

    const createSmallBtn = (html, title, onClick) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'popup-setting-kb-icon-btn record-video-ctrl-btn';
        btn.innerHTML = html;
        btn.title = title;
        btn.addEventListener('click', onClick);
        return btn;
    };

    let isPreviewPlaying = false;
    let previewPlayRafId = null;
    let lastPlayTimestamp = 0;

    const playPauseBtn = createSmallBtn('<span class="material-symbols-outlined" translate="no">play_arrow</span>', t('popup.recordVideo.playPreview'), () => {
        if (isPreviewPlaying) {
            stopPreviewPlay();
        } else {
            startPreviewPlay();
        }
    });

    const timelineSlider = document.createElement('input');
    timelineSlider.type = 'range';
    timelineSlider.min = '0';
    timelineSlider.max = String(maxDuration);
    timelineSlider.step = '0.01';
    timelineSlider.value = '0';
    timelineSlider.className = 'popup-setting-range record-video-timeline-slider';

    const updateTimelineSliderFill = () => {
        const minNum = parseFloat(timelineSlider.min) || 0;
        const maxNum = parseFloat(timelineSlider.max) || 0;
        const curVal = parseFloat(timelineSlider.value) || 0;
        const pct = (maxNum <= minNum) ? 0 : Math.max(0, Math.min(100, ((curVal - minNum) / (maxNum - minNum)) * 100));
        timelineSlider.style.setProperty('--range-pct', `${pct}%`);
    };

    previewControls.append(playPauseBtn, timelineSlider);
    previewCard.append(previewHeader, previewViewport, previewControls);

    // ==========================================
    // 2. 核心：建立【雙向時間範圍選取器】組件
    // ==========================================
    const timeWrapper = document.createElement('div');
    timeWrapper.className = 'record-video-range-block';

    const timeLabel = document.createElement('span');
    timeLabel.className = 'popup-setting-text record-video-range-label';

    const sliderContainer = document.createElement('div');
    sliderContainer.className = 'dual-range-slider record-video-dual-slider';

    // 灰色底軌
    const baseTrack = document.createElement('div');
    baseTrack.className = 'record-video-dual-base';

    // 主題色進度條（代表被選中的範圍）
    const highlightTrack = document.createElement('div');
    highlightTrack.className = 'record-video-dual-highlight';

    const startInput = document.createElement('input');
    startInput.type = 'range'; startInput.min = '0'; startInput.max = String(maxDuration); startInput.step = '0.01'; startInput.value = '0';

    const endInput = document.createElement('input');
    endInput.type = 'range'; endInput.min = '0'; endInput.max = String(maxDuration); endInput.step = '0.01'; endInput.value = String(maxDuration);

    sliderContainer.append(baseTrack, highlightTrack, startInput, endInput);
    timeWrapper.append(timeLabel, sliderContainer);

    let isTimelineReady = false;
    const INTRO_DURATION = 6;
    let getIntroDuration = () => 0;
    const getPreviewTotalDuration = () => {
        const startVal = Number(startInput.value) || 0;
        const endVal = Math.max(startVal, Number(endInput.value) || maxDuration);
        return getIntroDuration() + (endVal - startVal);
    };
    const getBgVideoTargetTime = (previewTime = currentPreviewTime) => {
        const startBound = Number(startInput.value) || 0;
        const introDur = getIntroDuration();
        const target = previewTime < introDur
            ? startBound
            : startBound + (previewTime - introDur);
        return Math.max(0, target);
    };

    // 更新雙向滑桿的視覺外觀與文字
    const updateDualSlider = () => {
        if (Number(startInput.value) > Number(endInput.value)) {
            startInput.value = endInput.value;
        }
        const startVal = Number(startInput.value);
        const endVal = Number(endInput.value);

        const leftPercent = (startVal / maxDuration) * 100;
        const widthPercent = ((endVal - startVal) / maxDuration) * 100;

        highlightTrack.style.left = `${leftPercent}%`;
        highlightTrack.style.width = `${widthPercent}%`;
        timeLabel.textContent = `${t('popup.recordVideo.recordRange', { start: startVal, end: endVal, dur: (endVal - startVal).toFixed(2) })}`;

        const totalDur = getPreviewTotalDuration();
        timelineSlider.min = '0';
        timelineSlider.max = String(totalDur);
        if (isTimelineReady) {
            if (currentPreviewTime < 0 || currentPreviewTime > totalDur) {
                setPreviewCurrentTime(currentPreviewTime, true);
            } else {
                timelineSlider.value = String(currentPreviewTime);
                updateTimelineSliderFill();
                previewTimeBadge.textContent = `${formatTime(currentPreviewTime)} / ${formatTime(totalDur)}`;
                updateVideoTime(getBgVideoTargetTime(currentPreviewTime), false);
                requestPreviewUpdate();
            }
        }
    };

    startInput.addEventListener('input', updateDualSlider);
    endInput.addEventListener('input', updateDualSlider);
    updateDualSlider(); // 初始渲染

    // ==========================================
    // 3. 解析度選單 + 自訂欄位
    // ==========================================
    const resSelect = createSettingDropdown('1280x720', [
        { value: '2560x1440', label: '2K 16:9' },
        { value: '1440x1440', label: '2K 1:1' },
        { value: '1920x1080', label: '1080P 16:9' },
        { value: '1080x1080', label: '1080P 1:1' },
        { value: '1080x1920', label: '1080P 9:16' },
        { value: '1280x720', label: '720P 16:9' },
        { value: '720x720', label: '720P 1:1' },
        { value: '720x1280', label: '720P 9:16' },
        { value: '854x480', label: '480P 16:9' },
        { value: '640x360', label: '360P 16:9' },
        { value: 'custom', label: t('popup.recordVideo.custom') }
    ], 'record-video-dropdown');
    const resRow = createSettingRow(t('popup.recordVideo.resolution'), resSelect);
    const resField = { wrapper: resRow, input: resSelect };

    const customWidthInput = createSettingNumberInput(1920, 2, 100, 7680);
    const customHeightInput = createSettingNumberInput(1080, 2, 100, 4320);
    inputRefs.custom_w = customWidthInput;
    inputRefs.custom_h = customHeightInput;

    const customResContainer = document.createElement('div');
    customResContainer.className = 'popup-setting-subbody record-video-subbody';
    customResContainer.append(
        createSettingRow(t('popup.recordVideo.customWidth'), customWidthInput),
        createSettingRow(t('popup.recordVideo.customHeight'), customHeightInput)
    );

    resSelect.addEventListener('change', (e) => {
        customResContainer.classList.toggle('open', e.target.value === 'custom');
        requestPreviewUpdate();
    });
    customWidthInput.addEventListener('input', () => requestPreviewUpdate());
    customHeightInput.addEventListener('input', () => requestPreviewUpdate());

    const getTargetResolution = () => {
        if (resField.input.value === 'custom') {
            const w = parseInt(inputRefs.custom_w?.value || 1920, 10);
            const h = parseInt(inputRefs.custom_h?.value || 1080, 10);
            return [
                Math.max(2, Math.round((Math.max(100, isNaN(w) ? 1920 : w)) / 2) * 2),
                Math.max(2, Math.round((Math.max(100, isNaN(h) ? 1080 : h)) / 2) * 2)
            ];
        }
        const parts = resField.input.value.split('x').map(Number);
        return [
            Math.max(2, Math.round((parts[0] || 1920) / 2) * 2),
            Math.max(2, Math.round((parts[1] || 1080) / 2) * 2)
        ];
    };

    // ==========================================
    // 4. FPS 選單 + 自訂欄位
    // ==========================================
    const fpsSelect = createSettingDropdown('60', [
        { value: '120', label: '120 FPS' },
        { value: '60', label: '60 FPS' },
        { value: '30', label: '30 FPS' },
        { value: '24', label: '24 FPS' },
        { value: 'custom', label: t('popup.recordVideo.custom') }
    ], 'record-video-dropdown');
    const fpsRow = createSettingRow('FPS', fpsSelect);
    const fpsField = { wrapper: fpsRow, input: fpsSelect };

    const customFpsInput = createSettingNumberInput(60, 1, 1, 240);
    inputRefs.custom_fps = customFpsInput;

    const customFpsContainer = document.createElement('div');
    customFpsContainer.className = 'popup-setting-subbody record-video-subbody';
    customFpsContainer.appendChild(createSettingRow(t('popup.recordVideo.customFps'), customFpsInput));

    fpsSelect.addEventListener('change', (e) => {
        customFpsContainer.classList.toggle('open', e.target.value === 'custom');
    });

    // ==========================================
    // 4.1 碼率選單 + 自訂欄位
    // ==========================================
    const qualitySelect = createSettingDropdown('low', [
        { value: 'ultra', label: t('popup.recordVideo.qualityUltra') || '極高 (~25 Mbps)' },
        { value: 'high', label: t('popup.recordVideo.qualityHigh') || '高 (~18 Mbps, 推薦)' },
        { value: 'medium', label: t('popup.recordVideo.qualityMedium') || '標準 (~10 Mbps)' },
        { value: 'low', label: t('popup.recordVideo.qualityLow') || '低 (~5 Mbps)' },
        { value: 'lowest', label: t('popup.recordVideo.qualityLowest') || '極低 (~2 Mbps)' },
        { value: 'custom', label: t('popup.recordVideo.custom') }
    ], 'record-video-dropdown');
    const qualityRow = createSettingRow(t('popup.recordVideo.quality') || '碼率', qualitySelect);
    const qualityField = { wrapper: qualityRow, input: qualitySelect };

    const customBitrateInput = createSettingNumberInput(18, 1, 1, 200);
    inputRefs.custom_bitrate = customBitrateInput;

    const customBitrateContainer = document.createElement('div');
    customBitrateContainer.className = 'popup-setting-subbody record-video-subbody';
    customBitrateContainer.appendChild(createSettingRow(t('popup.recordVideo.customBitrate') || '自訂碼率 (Mbps)', customBitrateInput));

    qualitySelect.addEventListener('change', (e) => {
        customBitrateContainer.classList.toggle('open', e.target.value === 'custom');
    });

    // ==========================================
    // 4.2 編碼加速模式選單
    // ==========================================
    const speedSelect = createSettingDropdown('fast', [
        { value: 'fast', label: t('popup.recordVideo.speedFast') || '速度優先' },
        { value: 'quality', label: t('popup.recordVideo.speedQuality') || '畫質優先' }
    ], 'record-video-dropdown');
    const speedRow = createSettingRow(t('popup.recordVideo.speedMode') || '匯出速度模式', speedSelect);
    const speedField = { wrapper: speedRow, input: speedSelect };

    // ==========================================
    // 5. 音量與音訊控制項
    // ==========================================
    const bgmVolInput = createSettingRangeInput(
        audioManager?.bgmBuffer ? Math.round((settings.musicVolume ?? 0.8) * 100) : 0,
        0,
        200,
        5,
        null,
        { suffix: '%' }
    );
    const sfxVolInput = createSettingRangeInput(
        Math.round((settings.SfxVolume ?? 1) * 100),
        0,
        200,
        5,
        null,
        { suffix: '%' }
    );
    inputRefs.record_bgm_vol = bgmVolInput;
    inputRefs.record_sfx_vol = sfxVolInput;
    const bgmVolField = { wrapper: createSettingRow(t('popup.recordVideo.bgmVolume'), bgmVolInput), input: bgmVolInput };
    const sfxVolField = { wrapper: createSettingRow(t('popup.recordVideo.sfxVolume'), sfxVolInput), input: sfxVolInput };

    // ==========================================
    // 6. 區塊標題與畫面設定滑桿 (整體影片 / 音符)
    // ==========================================
    const videoSectionTitle = createSettingSectionTitle(t('popup.recordVideo.videoSection') || '影片輸出');
    const introSectionTitle = createSettingSectionTitle(t('popup.recordVideo.introSection') || '開頭卡片設定');
    const brightSectionTitle = createSettingSectionTitle(t('popup.recordVideo.brightnessSection') || '畫面設定');
    const audioSectionTitle = createSettingSectionTitle(t('popup.recordVideo.audioSection') || '音訊設定');

    const createBrightnessSlider = ({ labelText, min = 0, max = 150, step = 1, defaultValue = 100 }) => {
        const sliderWrap = createSettingRangeInput(defaultValue, min, max, step, () => {
            requestPreviewUpdate();
        }, { suffix: '%' });
        const row = createSettingRow(labelText, sliderWrap);

        return {
            wrapper: row,
            input: sliderWrap,
            get value() { return Number(sliderWrap.value); }
        };
    };

    const overallBrightSlider = createBrightnessSlider({
        labelText: t('popup.recordVideo.overallBrightness'),
        min: 0,
        max: 150,
        defaultValue: 100
    });

    const noteBrightSlider = createBrightnessSlider({
        labelText: t('popup.recordVideo.noteBrightness'),
        min: 0,
        max: 150,
        defaultValue: 100
    });

    const createSettingSwitch = (labelText, defaultChecked) => {
        const checkbox = createSettingCheckbox(defaultChecked);
        const row = createSettingRow(labelText, checkbox);

        return {
            wrapper: row,
            checkbox,
            get checked() { return checkbox.checked; }
        };
    };

    const introSwitch = createSettingSwitch(t('popup.recordVideo.includeIntro'), true);

    const introCardStyleSelect = createSettingDropdown('auto', [
        { value: 'auto', label: t('popup.recordVideo.introCardStyleAuto') },
        { value: 'custom', label: 'Custom' },
        { value: 'standard', label: 'Standard' },
        { value: 'dx', label: 'DX' },
        { value: 'custom_text', label: t('popup.recordVideo.introCardStyleCustomText') },
        { value: 'none', label: t('popup.recordVideo.introCardStyleNone') },
    ]);
    const introCardStyleRow = createSettingRow(t('popup.recordVideo.introCardStyle'), introCardStyleSelect);

    const introCustomTextInput = document.createElement('input');
    introCustomTextInput.type = 'text';
    introCustomTextInput.className = 'popup-setting-input popup-setting-input-text';
    introCustomTextInput.value = '';
    const introCustomTextRow = createSettingRow(t('popup.recordVideo.introCustomText'), introCustomTextInput);

    const introSubTagSwitch = createSettingSwitch(t('popup.recordVideo.introSubTagEnable'), false);

    const introSubTagTextInput = document.createElement('input');
    introSubTagTextInput.type = 'text';
    introSubTagTextInput.className = 'popup-setting-input popup-setting-input-text';
    introSubTagTextInput.value = '';
    const introSubTagTextRow = createSettingRow(t('popup.recordVideo.introSubTagText'), introSubTagTextInput);

    const hideDesignerSwitch = createSettingSwitch(t('popup.recordVideo.hideDesigner'), false);

    getIntroDuration = () => (introSwitch.checked ? INTRO_DURATION : 0);

    const buildIntroChartInfo = () => {
        const curMaidata = typeof getMaidata === 'function' ? (getMaidata() || {}) : (maidata || {});
        const nowDifficulty = typeof getNowDifficulty === 'function' ? getNowDifficulty() : 5;
        const isUtage = String(nowDifficulty) === '7';
        const selectedCardStyle = introCardStyleSelect.value;
        let resolvedChartType = selectedCardStyle;
        if (selectedCardStyle === 'auto') {
            if (isUtage) {
                resolvedChartType = 'custom_text';
            } else {
                const metaType = String(curMaidata[`wmcx_type_${nowDifficulty}`] || '').trim().toLowerCase();
                if (metaType === 'dx') {
                    resolvedChartType = 'dx';
                } else if (metaType === 'std' || metaType === 'standard') {
                    resolvedChartType = 'standard';
                } else {
                    resolvedChartType = 'custom';
                }
            }
        }
        const utageProp = isUtage ? String(curMaidata['wmcx_chart_prop_7'] || '').trim() : '';
        const manualCustomText = introCustomTextInput.value.trim();
        const isCustomTextStyle = selectedCardStyle === 'custom_text';
        const subTagEnabled = isCustomTextStyle && introSubTagSwitch.checked;
        const manualSubTagText = introSubTagTextInput.value.trim();
        return {
            title: curMaidata.title ?? '',
            artist: curMaidata.artist ?? '',
            designer: curMaidata[`des_${nowDifficulty}`] || curMaidata.des || '',
            des: curMaidata[`des_${nowDifficulty}`] || curMaidata.des || '',
            difficulty: nowDifficulty,
            diff: nowDifficulty,
            lv: String(curMaidata[`lv_${nowDifficulty}`] || ''),
            chartType: resolvedChartType,
            customText: isCustomTextStyle
                ? (manualCustomText || utageProp || '宴')
                : (isUtage ? (utageProp || '宴') : manualCustomText),
            customSubTagEnabled: subTagEnabled,
            customSubTagText: subTagEnabled ? (manualSubTagText || 'バディ') : '',
            utageProp,
            hideDesigner: hideDesignerSwitch.checked,
        };
    };

    const syncIntroControlsVisibility = () => {
        const showIntroOpts = introSwitch.checked;
        const showCustomTextOpts = showIntroOpts && introCardStyleSelect.value === 'custom_text';
        introCardStyleRow.style.display = showIntroOpts ? '' : 'none';
        introCustomTextRow.style.display = showCustomTextOpts ? '' : 'none';
        introSubTagSwitch.wrapper.style.display = showCustomTextOpts ? '' : 'none';
        introSubTagTextRow.style.display = (showCustomTextOpts && introSubTagSwitch.checked) ? '' : 'none';
        hideDesignerSwitch.wrapper.style.display = showIntroOpts ? '' : 'none';
    };

    const previewIntroCardChange = () => {
        if (!isTimelineReady || !introSwitch.checked) return;
        if (currentPreviewTime >= INTRO_DURATION) {
            setPreviewCurrentTime(2, true);
        } else {
            requestPreviewUpdate();
        }
    };

    introSwitch.checkbox.addEventListener('change', () => {
        syncIntroControlsVisibility();
        if (!isTimelineReady) return;
        updateDualSlider();
        const nextTime = introSwitch.checked
            ? Math.min(2, getPreviewTotalDuration())
            : Math.max(0, currentPreviewTime - INTRO_DURATION);
        setPreviewCurrentTime(nextTime, true);
    });
    introCardStyleSelect.addEventListener('change', () => {
        syncIntroControlsVisibility();
        previewIntroCardChange();
    });
    introCustomTextInput.addEventListener('input', previewIntroCardChange);
    introSubTagSwitch.checkbox.addEventListener('change', () => {
        syncIntroControlsVisibility();
        previewIntroCardChange();
    });
    introSubTagTextInput.addEventListener('input', previewIntroCardChange);
    hideDesignerSwitch.checkbox.addEventListener('change', previewIntroCardChange);
    syncIntroControlsVisibility();

    // ==========================================
    // 7. 預覽渲染排程與控制器邏輯
    // ==========================================
    let currentPreviewTime = 0;
    const setPreviewCurrentTime = (time, syncSlider = true) => {
        const totalDur = getPreviewTotalDuration();
        currentPreviewTime = Math.max(0, Math.min(totalDur, Number(time) || 0));
        timelineSlider.min = '0';
        timelineSlider.max = String(totalDur);
        if (syncSlider) {
            timelineSlider.value = String(currentPreviewTime);
        }
        updateTimelineSliderFill();
        previewTimeBadge.textContent = `${formatTime(currentPreviewTime)} / ${formatTime(totalDur)}`;
        const bgTime = getBgVideoTargetTime(currentPreviewTime);
        updateVideoTime(bgTime, isPreviewPlaying);
        requestPreviewUpdate();
    };
    isTimelineReady = true;

    let videoSeekTimer = null;
    const updateVideoTime = (time, playing = false) => {
        const curSettings = typeof getSettings === 'function' ? getSettings() : settings;
        if (curSettings.enableVideo === false || !editorBackgroundVideo || !editorBackgroundVideo.src || editorBackgroundVideo.readyState < 1) {
            clearTimeout(videoSeekTimer);
            if (editorBackgroundVideo && !editorBackgroundVideo.paused) {
                try { editorBackgroundVideo.pause(); } catch (_) { }
            }
            return;
        }
        const maxVidT = Math.max(0, (editorBackgroundVideo.duration || 0) - 0.001);
        const clampedTime = Math.max(0, Math.min(maxVidT, time));
        const inIntro = getIntroDuration() > 0 && currentPreviewTime < getIntroDuration();

        if (playing && !inIntro) {
            clearTimeout(videoSeekTimer);
            if (editorBackgroundVideo.paused) {
                try { editorBackgroundVideo.currentTime = clampedTime; } catch (_) { }
                editorBackgroundVideo.play?.().catch(() => { });
            } else if (Math.abs(editorBackgroundVideo.currentTime - clampedTime) > 0.25) {
                try { editorBackgroundVideo.currentTime = clampedTime; } catch (_) { }
            }
        } else if (playing && inIntro) {
            clearTimeout(videoSeekTimer);
            if (!editorBackgroundVideo.paused) {
                try { editorBackgroundVideo.pause(); } catch (_) { }
            }
            if (Math.abs(editorBackgroundVideo.currentTime - clampedTime) > 0.05) {
                try { editorBackgroundVideo.currentTime = clampedTime; } catch (_) { }
            }
        } else {
            if (!editorBackgroundVideo.paused) {
                try { editorBackgroundVideo.pause(); } catch (_) { }
            }
            clearTimeout(videoSeekTimer);
            videoSeekTimer = setTimeout(() => {
                try {
                    editorBackgroundVideo.currentTime = clampedTime;
                } catch (e) { }
            }, 25);
        }
    };

    const onVideoSeeked = () => {
        requestPreviewUpdate();
    };
    editorBackgroundVideo?.addEventListener('seeked', onVideoSeeked);

    const startPreviewPlay = () => {
        if (isPreviewPlaying) return;
        isPreviewPlaying = true;
        playPauseBtn.innerHTML = '<span class="material-symbols-outlined" translate="no">pause</span>';
        playPauseBtn.title = t('popup.recordVideo.pausePreview');
        lastPlayTimestamp = performance.now();

        const playLoop = (now) => {
            if (!isPreviewPlaying) return;
            const delta = (now - lastPlayTimestamp) / 1000;
            lastPlayTimestamp = now;

            let nextTime = currentPreviewTime + delta;
            const totalDur = getPreviewTotalDuration();
            if (nextTime >= totalDur) {
                nextTime = 0;
            }
            setPreviewCurrentTime(nextTime, true);
            previewPlayRafId = requestAnimationFrame(playLoop);
        };
        previewPlayRafId = requestAnimationFrame(playLoop);
    };

    const stopPreviewPlay = () => {
        isPreviewPlaying = false;
        clearTimeout(videoSeekTimer);
        if (editorBackgroundVideo && !editorBackgroundVideo.paused) {
            try { editorBackgroundVideo.pause(); } catch (_) { }
        }
        playPauseBtn.innerHTML = '<span class="material-symbols-outlined" translate="no">play_arrow</span>';
        playPauseBtn.title = t('popup.recordVideo.playPreview');
        if (previewPlayRafId) {
            cancelAnimationFrame(previewPlayRafId);
            previewPlayRafId = null;
        }
    };

    timelineSlider.addEventListener('input', (e) => {
        stopPreviewPlay();
        setPreviewCurrentTime(Number(e.target.value), false);
    });

    let previewUpdateRaf = null;
    const requestPreviewUpdate = () => {
        if (previewUpdateRaf) return;
        previewUpdateRaf = requestAnimationFrame(() => {
            previewUpdateRaf = null;
            renderPreviewFrame();
        });
    };

    const renderPreviewFrame = () => {
        const [targetW, targetH] = getTargetResolution();

        const maxDim = 640;
        let pWidth, pHeight;
        if (targetW >= targetH) {
            pWidth = maxDim;
            pHeight = Math.max(100, Math.round(maxDim * (targetH / targetW)));
        } else {
            pHeight = maxDim;
            pWidth = Math.max(100, Math.round(maxDim * (targetW / targetH)));
        }

        if (previewCanvas.width !== pWidth || previewCanvas.height !== pHeight) {
            previewCanvas.width = pWidth;
            previewCanvas.height = pHeight;
        }
        const isSimulatePreview = (renderModeSelect.value === 'simulate');
        const activePreviewRenderer = isSimulatePreview ? previewSimRenderer : previewRenderer;
        activePreviewRenderer.resize(pWidth, pHeight, 1, true);

        const curSettings = typeof getSettings === 'function' ? getSettings() : settings;
        activePreviewRenderer.settings = curSettings;

        previewCtx.save();
        previewCtx.setTransform(1, 0, 0, 1, 0, 0);
        previewCtx.fillStyle = curSettings.backgroundColor || '#000000';
        previewCtx.fillRect(0, 0, pWidth, pHeight);

        const overallBrightness = overallBrightSlider.value / 100;
        const noteBrightness = noteBrightSlider.value / 100;
        const baseMovieBrightness = Math.max(0, 1 + 0.1875 * (curSettings.moviebrightness ?? -3));
        const finalBgBrightness = Math.max(0, baseMovieBrightness * overallBrightness);
        const finalNoteBrightness = Math.max(0, noteBrightness * overallBrightness);

        const rs = activePreviewRenderer.scale || 0.98;
        const boxSize = Math.min(pWidth, pHeight);
        const boxX = Math.round((pWidth - boxSize) / 2);
        const boxY = Math.round((pHeight - boxSize) / 2);
        const boxW = boxSize, boxH = boxSize;

        const drawContain = (srcW, srcH, drawFn) => {
            if (!srcW || !srcH) return drawFn(0, 0, srcW, srcH, boxX, boxY, boxW, boxH);
            const scale = Math.min(boxW / srcW, boxH / srcH) * rs;
            const dw = Math.round(srcW * scale);
            const dh = Math.round(srcH * scale);
            const dx = Math.round(boxX + (boxW - dw) / 2);
            const dy = Math.round(boxY + (boxH - dh) / 2);
            return drawFn(0, 0, srcW, srcH, dx, dy, dw, dh);
        };

        let bgDrawn = false;
        const videoEnabled = curSettings.enableVideo !== false;
        if (videoEnabled && editorBackgroundVideo && editorBackgroundVideo.src && editorBackgroundVideo.videoWidth > 0) {
            try {
                if (finalBgBrightness > 1.0) {
                    previewCtx.filter = `brightness(${finalBgBrightness})`;
                }
                const vw = editorBackgroundVideo.videoWidth || boxW;
                const vh = editorBackgroundVideo.videoHeight || boxH;
                drawContain(vw, vh, (sx, sy, sw, sh, dx, dy, dw, dh) => {
                    previewCtx.drawImage(editorBackgroundVideo, sx, sy, sw || vw, sh || vh, dx, dy, dw, dh);
                });
                previewCtx.filter = 'none';
                bgDrawn = true;
            } catch (e) {
                previewCtx.filter = 'none';
            }
        }

        if (!bgDrawn && editorBackgroundImage && editorBackgroundImage.src && editorBackgroundImage.complete) {
            try {
                if (finalBgBrightness > 1.0) {
                    previewCtx.filter = `brightness(${finalBgBrightness})`;
                }
                const iw = editorBackgroundImage.naturalWidth || editorBackgroundImage.width || boxW;
                const ih = editorBackgroundImage.naturalHeight || editorBackgroundImage.height || boxH;
                drawContain(iw, ih, (sx, sy, sw, sh, dx, dy, dw, dh) => {
                    previewCtx.drawImage(editorBackgroundImage, sx, sy, sw || iw, sh || ih, dx, dy, dw, dh);
                });
                previewCtx.filter = 'none';
                bgDrawn = true;
            } catch (e) {
                previewCtx.filter = 'none';
            }
        }

        // 使用單層 Alpha 遮罩取代 ctx.filter 調暗，確保 iOS Safari 等不支援 Canvas filter 的瀏覽器預覽一致
        if (bgDrawn && finalBgBrightness < 1.0) {
            previewCtx.fillStyle = `rgba(0, 0, 0, ${Math.max(0, Math.min(1, 1 - finalBgBrightness))})`;
            previewCtx.fillRect(0, 0, pWidth, pHeight);
        }

        previewCtx.restore();

        const startBound = Number(startInput.value) || 0;
        const introDur = getIntroDuration();
        const isIntroFrame = introDur > 0 && currentPreviewTime < introDur;
        const gameTime = startBound + (currentPreviewTime - introDur);
        const globalT = gameTime - (musicDelay || 0);
        let buckets;
        let playCombo;
        let playScore;
        let playScoreMinus;
        let noteQuantity;
        let nowIndex;
        let activeSensors = null;
        let virtualFingers = null;

        if (isSimulatePreview) {
            previewSimSession.difficulty = typeof getNowDifficulty === 'function' ? getNowDifficulty() : 5;
            const simRes = previewSimSession.seekAndStepForPreview(globalT, 1 / 60, {
                renderer: previewSimRenderer,
                settings: curSettings,
            });
            buckets = simRes.buckets;
            playCombo = simRes.playCombo;
            playScore = simRes.playScore;
            playScoreMinus = simRes.playScoreMinus;
            noteQuantity = simRes.noteQuantity;
            nowIndex = simRes.nowIndex;
            activeSensors = simRes.activeSensors;
            virtualFingers = simRes.virtualFingers;
        } else {
            const logicRes = previewLogicControler.get({
                renderer: previewRenderer,
                globalTime: globalT,
                realTime: gameTime,
                musicDelay,
                playing: false,
                timeControlSliding: true,
                readyBeat: false,
                playedClock: [],
                settings: curSettings,
                visualHeight: 0,
                notes,
                decodedTags: [],
                playScoreRes,
                nowIndex: 0,
                skipAudioQueue: true,
            });
            buckets = logicRes.buckets;
            playCombo = logicRes.playCombo;
            playScore = logicRes.playScore;
            noteQuantity = logicRes.noteQuantity;
            nowIndex = logicRes.nowIndex;
        }

        try {
            if (finalNoteBrightness !== 1.0) {
                previewCtx.filter = `brightness(${finalNoteBrightness})`;
            }
        } catch (e) {
            previewCtx.filter = 'none';
        }

        activePreviewRenderer.drawFrame({
            globalTime: globalT,
            buckets,
            dt: 1 / 60,
            showSensor: curSettings.showSensor,
            showSensorText: false,
            activeSensors,
            virtualFingers,
            playCombo,
            playScore,
            playScoreMinus,
            nowIndex,
            skipClear: true,
            noteQuantity,
            playScoreRes,
            isPlaying: isSimulatePreview,
        });
        previewCtx.filter = 'none';

        if (isIntroFrame) {
            try {
                if (overallBrightness !== 1.0) {
                    previewCtx.filter = `brightness(${overallBrightness})`;
                }
            } catch (e) { }
            activePreviewRenderer.drawLoadingIntro({
                t: currentPreviewTime,
                duration: introDur,
                backgroundImage: editorBackgroundImage,
                chartInfo: buildIntroChartInfo(),
            });
            previewCtx.filter = 'none';
        }
    };

    // 初始化預覽時間（啟用載入動畫時預設停在第 2 秒方便檢視卡片）
    let isModalClosed = false;
    setPreviewCurrentTime(introSwitch.checked ? 2 : 0);
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => {
            if (!isModalClosed) {
                requestPreviewUpdate();
            }
        }).catch(() => { });
    }

    // ==========================================
    // 8. 組裝彈窗容器
    // ==========================================
    container.append(
        previewCard,
        timeWrapper,
        videoSectionTitle,
        renderModeField.wrapper,
        resField.wrapper,
        customResContainer,
        fpsField.wrapper,
        customFpsContainer,
        qualityField.wrapper,
        customBitrateContainer,
        speedField.wrapper,
        introSectionTitle,
        introSwitch.wrapper,
        introCardStyleRow,
        introCustomTextRow,
        introSubTagSwitch.wrapper,
        introSubTagTextRow,
        hideDesignerSwitch.wrapper,
        brightSectionTitle,
        overallBrightSlider.wrapper,
        noteBrightSlider.wrapper,
        audioSectionTitle,
        bgmVolField.wrapper,
        sfxVolField.wrapper
    );

    const onContainerEnter = () => {
        requestPreviewUpdate();
    };
    container.addEventListener('pointerenter', onContainerEnter);

    popupWindow({
        title: t('popup.recordVideo.title'),
        customContent: container,
        width: '440px',
        onClose: () => {
            isModalClosed = true;
            stopPreviewPlay();
            if (previewUpdateRaf) cancelAnimationFrame(previewUpdateRaf);
            container.removeEventListener('pointerenter', onContainerEnter);
            if (editorBackgroundVideo) {
                editorBackgroundVideo.removeEventListener('seeked', onVideoSeeked);
            }
            if (previewCanvas) {
                previewCanvas.width = 0;
                previewCanvas.height = 0;
            }
            for (const r of [previewRenderer, previewSimRenderer]) {
                if (r) {
                    r.ctx = null;
                    r.canvas = null;
                }
            }
        },
        buttons: [
            {
                text: t('popup.start'),
                onClick: async (pwCtx) => {
                    stopPreviewPlay();

                    const startVal = Number(startInput.value);
                    const endVal = Number(endInput.value);

                    let widthVal, heightVal;
                    if (resField.input.value === 'custom') {
                        widthVal = parseInt(inputRefs.custom_w?.value || 1920, 10);
                        heightVal = parseInt(inputRefs.custom_h?.value || 1080, 10);
                    } else {
                        [widthVal, heightVal] = resField.input.value.split('x').map(Number);
                    }

                    // 強制確保輸出尺寸為正偶數 (AVC/H.264 與 WebCodecs 編碼器規範)
                    widthVal = Math.max(2, Math.round((Number(widthVal) || 1920) / 2) * 2);
                    heightVal = Math.max(2, Math.round((Number(heightVal) || 1080) / 2) * 2);

                    let fpsVal;
                    if (fpsField.input.value === 'custom') {
                        fpsVal = parseInt(inputRefs.custom_fps?.value || 60, 10);
                    } else {
                        fpsVal = parseInt(fpsField.input.value, 10);
                    }

                    let qualityVal = qualityField.input.value || 'high';
                    let bitrateVal = null;
                    if (qualityVal === 'custom') {
                        const mbps = parseFloat(inputRefs.custom_bitrate?.value || 18);
                        bitrateVal = Math.round(Math.max(1, isNaN(mbps) ? 18 : mbps) * 1_000_000);
                    }

                    const rawBgmVol = Number(inputRefs.record_bgm_vol?.value);
                    const rawSfxVol = Number(inputRefs.record_sfx_vol?.value);
                    const bgmVolValNum = Number.isFinite(rawBgmVol) ? rawBgmVol / 100 : (settings.musicVolume ?? 0.8);
                    const sfxVolValNum = Number.isFinite(rawSfxVol) ? rawSfxVol / 100 : (settings.SfxVolume ?? 1);
                    const bgmLoaded = !!audioManager?.bgmBuffer;

                    const renderer = typeof getRenderer === 'function' ? getRenderer() : null;
                    const nowDifficulty = typeof getNowDifficulty === 'function' ? getNowDifficulty() : 5;

                    pwCtx.close();

                    const curSettings = typeof getSettings === 'function' ? getSettings() : settings;
                    const speedModeVal = speedField.input?.value || 'fast';
                    const shouldIncludeBgm = bgmLoaded && bgmVolValNum > 0;
                    const shouldIncludeSfx = sfxVolValNum > 0;

                    videoRender(audioManager, canvas, renderer, {
                        start: startVal,
                        end: endVal,
                        fps: fpsVal,
                        width: widthVal,
                        height: heightVal,
                        quality: qualityVal,
                        speedMode: speedModeVal,
                        bitrate: bitrateVal,
                        bgmVolume: bgmVolValNum,
                        sfxVolume: sfxVolValNum,
                        overallBrightness: overallBrightSlider.value / 100,
                        noteBrightness: noteBrightSlider.value / 100,
                        renderMode: renderModeSelect.value || 'standard',
                        includeAudio: shouldIncludeBgm || shouldIncludeSfx,
                        includeBgm: shouldIncludeBgm,
                        includeSfx: shouldIncludeSfx,
                        includeIntro: introSwitch.checked,
                        includeAllPerfect: false,
                        musicDelay,
                        editorBackgroundImage,
                        editorBackgroundVideo,
                        notes,
                        playScoreRes,
                        chartInfo: buildIntroChartInfo(),
                        settings: curSettings,
                        draw,
                    });
                }
            },
            {
                text: t('menu.settings') || '設定',
                onClick: () => {
                    openSettings();
                }
            },
            {
                text: t('popup.cancel'),
                hideOnClick: true,
                onClick: () => {
                    stopPreviewPlay();
                    if (typeof draw === 'function') {
                        draw();
                    }
                }
            }
        ]
    });
}
