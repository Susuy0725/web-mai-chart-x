import { getLangSetting, setLang, getAvailableLanguages, detectDefaultLanguage, t } from '../i18n.js';
import { eventBus, EVENTS } from './eventBus.js';
import { openExportSelectionModal, openImportSelectionModal } from '../modals/maintenanceModal.js';
import { openResourceManager } from '../modals/resourceManagerModal.js';
import { defaultSyntaxColors, applySyntaxColors } from '../helper.js';
import { DEFAULT_THEME_MODE, DEFAULT_ACCENT_COLOR } from './themeManager.js';
import { DEFAULT_PAIR_SERVER_URL, normalizePairServerUrl } from '../sync/roomSync.js';
import { isFeatureEnabled } from './featureFlags.js';
import {
    normalizeTimeDisplayCapsuleMode,
    isSimplayVirtualFingerEnabled,
    normalizeRenderResolution,
    resolveRenderDPR,
    isLowResolutionMode,
} from './settingNormalizers.js';
import {
    DEFAULT_QUICK_PANEL_ACTIONS,
    normalizeQuickPanelActions,
} from './quickPanelConfig.js';

export {
    normalizeTimeDisplayCapsuleMode,
    isSimplayVirtualFingerEnabled,
    normalizeRenderResolution,
    resolveRenderDPR,
    isLowResolutionMode,
};

export const defaultSettings = {
    // Game
    speed: 6.5,
    touchSpeed: 7,
    slideSpeed: 0,
    middleDisplay: 1, // 0: 關閉, 1: COMBO, 2: 分數(101%+), 3: 分數(101%-)
    moviebrightness: -3,
    skin: 'Default',
    showSensor: true,
    rotateStars: true,
    pinkStars: false,
    showJudge: true, // 顯示判定
    showCriticalPerfect: true, // 顯示 critical perfect
    showBreakCriticalPerfect: true, // 顯示 break critical perfect
    showFastLate: true, // 顯示 fast / late
    autoPlay: 'computer', // Play 遊玩模式：'computer' | 'simulate' | 'off'
    fatFinger: true, // 擴大觸控判定範圍
    fatFingerRadii: { // 各感應區 (A/B/C/D/E) 擴張判定半徑
        A: 4.2,
        B: 4.2,
        C: 4.2,
        D: 4.2,
        E: 4.2,
    },
    slideDebug: false, // Slide 判定隊列 Debug 視圖
    adjustTiming: 0, // 音訊延遲 (A判，單位：幀 1/60s，-2.0 ~ +2.0)
    judgeTiming: 0, // 判定延遲 (B判，單位：幀 1/60s，-2.0 ~ +2.0)
    simplayCheckMode: false, // 主編輯器 SimPlay 檢查模式（檢查 Slide 撞尾與配置）
    judgePolicy: 'permissive', // 判定策略：'permissive' (寬鬆 CP) | 'strict' (嚴格 1 幀基準)
    simplayPerfect: true, // 模擬輸入採用完美判定
    simplayTouchFirst: false, // 模擬輸入內框優先 (A1~A8)
    simplayVirtualFinger: 'virtualFinger', // 模擬遊玩判定觸發方式: 'sensor' | 'virtualFinger'
    simplayShowVirtualFinger: false, // 顯示虛擬手指
    simplayVirtualFingerRadius: 3.6, // 虛擬手指擴張判定半徑
    simplayUnlockHoldLock: false, // 遊玩模擬時解除其他難度的 Hold 按鍵鎖
    randomOffset: 0, // 模擬輸入最大時間偏移（秒）
    sensorHighlight: false, // 感應區觸發高亮
    // Misc
    displayMode: 'simai', // simai 或 visual
    middleDistance: 0.25,
    effectDecayTime: 0.4,
    hanabiEffectDecayTime: 1.1,
    noteBaseSize: 11,
    limitSlideCount: false, // 限制畫面上同時顯示的滑星數量
    maxSlideCount: 500, // 開啟限制時最多顯示幾條
    inputDebounceTime: 800, // ms
    showSensorTextWhenPaused: true,
    showBackgroundWhenPaused: true,
    enableVideo: true, // 啟用影片背景（如果有的話）
    renderSurroundingAuxiliaryText: true,
    visualZoom: 200, // 視覺模式下的縮放倍率
    visualTrackMaxScale: 0.5, // VisualEditor 軌道縮放倍率上限係數 (p_css 上限 = noteBaseSize * 倍率；0 表示不限制)
    visualPlayheadPosition: 50, // VisualEditor 播放頭垂直位置 (10 ~ 90%，預設 50% 置中)
    visualLaneOrder: '8-7-6-5-4-3-2-1', // VisualEditor 軌道排序: '8-7-6-5-4-3-2-1' | '1-2-3-4-5-6-7-8' | '5-6-7-8-1-2-3-4'
    gridDivision: 4, // SimaiVisualEditor 的網格切分 (4, 8, 12, 16, 24, 32...)
    visualToolMode: 'edit', // SimaiVisualEditor 工具模式: 'edit' (編輯) 或 'select' (選擇)
    visualLayerMode: 'note', // SimaiVisualEditor 圖層模式: 'note' (音符層) | 'touch' (Touch 視圖) | 'bpm' (BPM/時值層)
    visualTouchGroup: 'A', // SimaiVisualEditor Touch 視圖感應區群組: 'A' | 'B' | 'C' | 'D' | 'E'
    visualSelectedNoteType: 'tap', // SimaiVisualEditor 選擇的音符類型: 'tap', 'hold', 'slide', 'touch', 'touchhold'
    visualSelectedModifier: 'none', // SimaiVisualEditor 選擇的附加效果: 'none', 'ex', 'break', 'mine', 'firework'
    splitRatio: 0.5, // 左右面板分割比例
    layoutDirection: 'horizontal', // 面板分割方向: 'horizontal' (左右) 或 'vertical' (上下)
    panelSwapped: false, // 面板是否互換位置
    canvasSnapped: false, // Canvas 是否被 snap 隱藏
    lockSplitRatio: false, // 鎖定面板比例
    lockMiniPreviewHeight: false, // 鎖定預覽軌道高度
    slideArrowHideBySensor: true, // 滑星依感應器消失
    majdataMineSlide: false, // Majdata mine slide 模式（讓 mine slide 與一般 slide 一樣隨時間消失）
    showOutline: true, // 顯示判定線
    showTapHold: true, // 顯示 Tap / Hold
    showTouch: true, // 顯示 Touch / TouchHold
    showSlideTrack: true, // 顯示 Slide 軌道
    showNoteArc: true, // 顯示音符引導線 (Arc)
    showCoverWhenPaused: false, // 暫停時顯示封面圖
    renderResolution: 'auto', // 畫面解析度: 'auto' | '1' | '1.5' | '2' | '3'
    lowRes: false, // 低解析度模式（向下相容）
    majdataWsUrl: 'ws://127.0.0.1:8083/majdata',
    autoConnectMajdataView: false,
    pairServerUrl: DEFAULT_PAIR_SERVER_URL,
    showUI: false,
    showUIPosition: 'top-left',
    enableQuickPanel: true,
    quickPanelActions: [...DEFAULT_QUICK_PANEL_ACTIONS],
    richHanabi: true,
    previewAudioVisualMode: 'waveform', // 'off' | 'waveform' | 'spectrogram'
    previewWaveformColor: '#888888',
    previewSpectrogramMinFreq: 20,
    previewSpectrogramMaxFreq: 16000,
    previewSpectrogramBrightness: 0.5,
    previewTagOpacity: 1,
    previewBpmLineOpacity: 1,
    previewMergeChainSlides: true,
    showSettingKeys: false,
    // Sound & Playback
    useRenderedSfx: false, // 播放時改用預渲染音效（模擬模式下僅渲染 answer 音效）
    playHoldEnd: true,
    minePlayAnswer: false, // mine 音符播放 answer 音效
    readyBeat: false,
    playbackSpeed: 1, // 播放速度，1 是正常速度
    seekStepSeconds: 5, // 快捷鍵前後跳轉秒數 (Ctrl+← / Ctrl+→)
    globalVolume: 0.65, // 全局音量，0 到 1 之間
    musicVolume: 0.8, // 音樂音量，0 到 1 之間
    SfxVolume: 1, // 音效音量，0 到 1 之間
    sfxVolumes: {
        'clock': 0.8,
        'answer': 1,
        'judge': 0.4,
        'judge_ex': 0.4,
        'judge_break': 0.4,
        'judge_break_slide': 0.4,
        'break': 0.4,
        'slide': 0.4,
        'break_slide_start': 0.4,
        'touch': 0.4,
        'touchHold_riser': 0.6,
        'hanabi': 0.6,
    },
    smoothScroll: true, // 啟用平滑滾輪 (消除時間軸跳動)
    wheelSensitivity: 1.0, // 滾輪靈敏度倍率 (0.2 ~ 3.0)
    invertWheelDirection: 'none', // 滾輪滑動方向反轉: 'none' (無), 'preview' (僅預覽軌道), 'visualEditor' (僅視覺化編輯器), 'both' (兩者皆反轉)
    syntaxColors: { ...defaultSyntaxColors },
    autoPauseOnScroll: true, // 滾動時自動暫停
    autocomplete: true, // 編輯器自動補齊括號
    editorAutocomplete: true, // 編輯器語法自動補全選單
    enableSyntaxCheck: true, // 啟用語法檢查
    enableImpossibleCheck: false, // 開啟無理檢測（譜面解析完成時自動檢測並標出可能無理的配置）
    cursorFollow: true, // 游標跟隨
    highlightCurrentNote: true, // 根據進度高亮目前音符
    editorFontSize: 14, // 編輯器文字大小 (px)
    editorAutoScroll: true, // 播放時編輯器自動捲動
    globalTimeline: true, // 全局時間軸
    showMiniPreview: true, // 顯示預覽時間軸
    miniPreviewHeight: 60, // 預覽時間軸高度 (px)
    miniPreviewPosition: 'bottom', // 預覽時間軸位置 ('bottom' | 'top')
    miniPreviewZoomPosition: 'left', // 預覽時間軸縮放按鈕位置 ('left' | 'right')
    timeDisplayCapsule: 'both', // 懸浮膠囊顯示模式: 'both' | 'time' | 'speed' | 'off'
    timeDisplayCapsulePosition: 'center', // 懸浮時間膠囊位置: 'left' | 'center' | 'right'
    timeDisplayCapsuleHoverOpacity: 0.25, // 懸浮時間膠囊指標懸停透明度
    drawHanabiEffect: true,
    richHitEffect: 'standard', // 'off' | 'wmcx' | 'standard'
    showBorder: true,
    canvasAspectRatio: 'auto',
    themeMode: DEFAULT_THEME_MODE,
    accentColor: DEFAULT_ACCENT_COLOR,
    popupBackdropBlur: 6, // 彈出視窗背景模糊 (px)
    customKeybindings: {}
};

export const settingsConfig = [
    {
        label: 'settings.tabs.basic',
        items: [
            { type: 'header', label: 'settings.sections.speedAndNotes' },
            { id: 'speed', type: 'number', label: 'settings.items.speed', step: 0.25, min: -1, max: 40, def: defaultSettings.speed },
            { id: 'slideSpeed', type: 'number', label: 'settings.items.slideSpeed', step: 0.1, min: -1, max: 1, def: defaultSettings.slideSpeed },
            { id: 'touchSpeed', type: 'number', label: 'settings.items.touchSpeed', step: 0.25, min: -1, max: 40, def: defaultSettings.touchSpeed },


            {
                id: 'middleDisplay',
                type: 'dropdown',
                label: 'settings.items.middleDisplay',
                options: [
                    { value: 0, label: 'settings.middleDisplayOpts.off' },
                    { value: 1, label: 'settings.middleDisplayOpts.combo' },
                    { value: 2, label: 'settings.middleDisplayOpts.scorePlus' },
                    { value: 3, label: 'settings.middleDisplayOpts.scoreMinus' }
                ],
                def: defaultSettings.middleDisplay
            },
            {
                id: 'moviebrightness',
                type: 'dropdown',
                label: 'settings.items.moviebrightness',
                options: [
                    { value: '0', label: 'settings.items.bright' },
                    { value: '-1', label: 'settings.items.normal' },
                    { value: '-2', label: 'settings.items.dark' },
                    { value: '-3', label: 'settings.items.veryDark' },
                    { value: '-4', label: 'settings.items.minimumBrightness' },
                ],
                def: defaultSettings.moviebrightness ?? -3,
                apply: (val) => {
                    const fn = window.applyMovieBrightness;
                    if (fn) fn(val);
                }
            },
            { type: 'header', label: 'settings.sections.language' },
            {
                id: 'lang',
                type: 'dropdown',
                label: 'settings.items.lang',
                get options() {
                    const detectedCode = detectDefaultLanguage();
                    const autoLabel = t('settings.items.langAuto', {}, detectedCode);

                    return [
                        { value: 'auto', label: autoLabel },
                        ...getAvailableLanguages().map(l => ({ value: l.code, label: l.name }))
                    ];
                },
                def: 'auto',
                get: () => getLangSetting(),
                apply: (val) => {
                    setLang(val);
                }
            },
        ]
    },
    {
        label: 'settings.tabs.display',
        items: [
            { type: 'header', label: 'settings.sections.appearanceAndNotes' },
            {
                id: 'skin',
                type: 'dropdown',
                label: 'settings.items.skin',
                options: [
                    { value: 'Default', label: 'Standard' },
                    { value: 'Deluxe', label: 'Deluxe' },
                ],
                def: defaultSettings.skin || 'Default',
            },
            {
                id: 'pinkStars',
                type: 'checkbox',
                label: 'settings.items.pinkStars',
                def: defaultSettings.pinkStars || false
            },
            {
                id: 'rotateStars',
                type: 'checkbox',
                label: 'settings.items.rotateStars',
                def: defaultSettings.rotateStars || false
            },
            {
                id: 'slideArrowHideBySensor',
                type: 'checkbox',
                label: 'settings.items.slideArrowHideBySensor',
                def: defaultSettings.slideArrowHideBySensor ?? true
            },
            {
                id: 'majdataMineSlide',
                type: 'checkbox',
                label: 'settings.items.majdataMineSlide',
                def: defaultSettings.majdataMineSlide ?? false
            },
            {
                id: 'showOutline',
                type: 'checkbox',
                label: 'settings.items.showOutline',
                def: defaultSettings.showOutline ?? true,
            },
            {
                id: 'showTapHold',
                type: 'checkbox',
                label: 'settings.items.showTapHold',
                def: defaultSettings.showTapHold ?? true,
            },
            {
                id: 'showTouch',
                type: 'checkbox',
                label: 'settings.items.showTouch',
                def: defaultSettings.showTouch ?? true,
            },
            {
                id: 'showSlideTrack',
                type: 'checkbox',
                label: 'settings.items.showSlideTrack',
                def: defaultSettings.showSlideTrack ?? true,
            },
            {
                id: 'showNoteArc',
                type: 'checkbox',
                label: 'settings.items.showNoteArc',
                def: defaultSettings.showNoteArc ?? true,
            },
            { type: 'header', label: 'settings.sections.effectsAndJudge' },
            {
                id: 'richHitEffect',
                type: 'dropdown',
                label: 'settings.items.richHitEffect',
                options: [
                    { value: 'off', label: 'settings.richHitEffectOpts.off' },
                    { value: 'wmcx', label: 'settings.richHitEffectOpts.wmcx' },
                    { value: 'standard', label: 'settings.richHitEffectOpts.standard' },
                ],
                def: defaultSettings.richHitEffect || 'standard'
            },
            {
                id: 'drawHanabiEffect',
                type: 'checkbox',
                label: 'settings.items.drawHanabiEffect',
                def: defaultSettings.drawHanabiEffect || false
            },
            {
                id: 'richHanabi',
                type: 'checkbox',
                label: 'settings.items.richHanabi',
                visibleWhen: (s) => Boolean(s.drawHanabiEffect),
                def: defaultSettings.richHanabi || true
            },
            {
                id: 'showJudge', type: 'checkbox', label: 'settings.items.showJudge', def: defaultSettings.showJudge ?? true,
            },
            {
                id: 'showCriticalPerfect',
                type: 'checkbox',
                label: 'settings.items.showCriticalPerfect',
                visibleWhen: (s) => Boolean(s.showJudge),
                def: defaultSettings.showCriticalPerfect ?? true,
            },
            {
                id: 'showBreakCriticalPerfect',
                type: 'checkbox',
                label: 'settings.items.showBreakCriticalPerfect',
                visibleWhen: (s) => Boolean(s.showJudge) && Boolean(s.showCriticalPerfect),
                def: defaultSettings.showBreakCriticalPerfect ?? true,
            },
            { type: 'header', label: 'settings.sections.backgroundAndSensor' },

            {
                id: 'enableVideo',
                type: 'checkbox',
                label: 'settings.items.enableVideo',
                def: defaultSettings.enableVideo ?? true,
            },
            {
                id: 'showBackgroundWhenPaused',
                type: 'checkbox',
                label: 'settings.items.showBackgroundWhenPaused',
                def: defaultSettings.showBackgroundWhenPaused ?? true,
            },
            {
                id: 'showCoverWhenPaused',
                type: 'checkbox',
                label: 'settings.items.showCoverWhenPaused',
                visibleWhen: (s) => Boolean(s.showBackgroundWhenPaused),
                def: defaultSettings.showCoverWhenPaused || false,
            },
            {
                id: 'showSensor',
                type: 'checkbox',
                label: 'settings.items.showSensor',
                def: defaultSettings.showSensor
            },
            {
                id: 'showSensorTextWhenPaused',
                type: 'checkbox',
                label: 'settings.items.showSensorTextWhenPaused',
                def: defaultSettings.showSensorTextWhenPaused
            },
            {
                id: 'showBorder',
                type: 'checkbox',
                label: 'settings.items.showBorder',
                def: defaultSettings.showBorder ?? true
            },
            { type: 'header', label: 'settings.sections.canvasInfo' },
            {
                id: 'canvasAspectRatio',
                type: 'dropdown',
                label: 'settings.items.canvasAspectRatio',
                options: [
                    { value: 'auto', label: 'settings.aspectRatioOpts.auto' },
                    { value: '16:9', label: 'settings.aspectRatioOpts.r16_9' },
                    { value: '4:3', label: 'settings.aspectRatioOpts.r4_3' },
                    { value: '1:1', label: 'settings.aspectRatioOpts.r1_1' },
                    { value: '3:4', label: 'settings.aspectRatioOpts.r3_4' },
                    { value: '9:16', label: 'settings.aspectRatioOpts.r9_16' },
                ],
                def: defaultSettings.canvasAspectRatio || 'auto'
            },
            {
                id: 'renderSurroundingAuxiliaryText',
                type: 'checkbox',
                label: 'settings.items.renderSurroundingAuxiliaryText',
                def: defaultSettings.renderSurroundingAuxiliaryText ?? true
            },
            {
                id: 'showUI', type: 'checkbox', label: 'settings.items.showUI', def: defaultSettings.showUI
            },
            {
                id: 'showUIPosition',
                type: 'dropdown',
                label: 'settings.items.showUIPosition',
                visibleWhen: (s) => Boolean(s.showUI),
                options: [
                    { value: 'top-left', label: 'settings.positionOpts.topLeft' },
                    { value: 'top-right', label: 'settings.positionOpts.topRight' },
                    { value: 'bottom-left', label: 'settings.positionOpts.bottomLeft' },
                    { value: 'bottom-right', label: 'settings.positionOpts.bottomRight' },
                ],
                def: defaultSettings.showUIPosition || 'top-left'
            },
        ]
    },
    {
        id: 'interface',
        label: 'settings.tabs.interface',
        items: [
            { type: 'header', label: 'settings.sections.theme' },
            {
                id: 'themeMode',
                type: 'dropdown',
                label: 'settings.items.themeMode',
                options: [
                    { value: 'dark', label: 'settings.themeModeOpts.dark' },
                    { value: 'light', label: 'settings.themeModeOpts.light' },
                    { value: 'auto', label: 'settings.themeModeOpts.auto' },
                ],
                def: defaultSettings.themeMode || DEFAULT_THEME_MODE
            },
            {
                id: 'accentColor',
                type: 'color',
                label: 'settings.items.accentColor',
                def: defaultSettings.accentColor || DEFAULT_ACCENT_COLOR
            },
            {
                id: 'popupBackdropBlur',
                type: 'range',
                label: 'settings.items.popupBackdropBlur',
                min: 0,
                max: 24,
                step: 1,
                rangeOptions: { suffix: ' px' },
                def: defaultSettings.popupBackdropBlur ?? 6
            },
            { type: 'header', label: 'settings.sections.editorDisplay' },
            {
                id: 'highlightCurrentNote', type: 'checkbox', label: 'settings.items.highlightCurrentNote', def: defaultSettings.highlightCurrentNote ?? true
            },
            {
                id: 'editorFontSize',
                type: 'range',
                label: 'settings.items.editorFontSize',
                min: 10,
                max: 32,
                step: 1,
                rangeOptions: { suffix: ' px' },
                def: defaultSettings.editorFontSize ?? 14
            },
            {
                id: 'syntaxColors',
                type: 'color-object',
                label: 'settings.items.syntaxColors',
                def: defaultSettings.syntaxColors,
                subLabels: {
                    note: 'settings.syntaxColorOpts.note',
                    comment: 'settings.syntaxColorOpts.comment',
                    bpm: 'settings.syntaxColorOpts.bpm',
                    split: 'settings.syntaxColorOpts.split',
                    time: 'settings.syntaxColorOpts.time',
                    slide: 'settings.syntaxColorOpts.slide',
                    customSlide: 'settings.syntaxColorOpts.customSlide',
                    hold: 'settings.syntaxColorOpts.hold',
                    break: 'settings.syntaxColorOpts.break',
                    ex: 'settings.syntaxColorOpts.ex',
                    mine: 'settings.syntaxColorOpts.mine',
                    hanabi: 'settings.syntaxColorOpts.hanabi',
                    touch: 'settings.syntaxColorOpts.touch',
                    comma: 'settings.syntaxColorOpts.comma',
                },
                apply: (val) => {
                    applySyntaxColors(val);
                }
            },
            {
                id: 'timeDisplayCapsule',
                type: 'dropdown',
                label: 'settings.items.timeDisplayCapsule',
                options: [
                    { value: 'both', label: 'settings.capsuleModeOpts.both' },
                    { value: 'time', label: 'settings.capsuleModeOpts.time' },
                    { value: 'speed', label: 'settings.capsuleModeOpts.speed' },
                    { value: 'off', label: 'settings.capsuleModeOpts.off' },
                ],
                def: defaultSettings.timeDisplayCapsule || 'both'
            },
            {
                id: 'timeDisplayCapsulePosition',
                type: 'dropdown',
                label: 'settings.items.timeDisplayCapsulePosition',
                visibleWhen: (s) => normalizeTimeDisplayCapsuleMode(s.timeDisplayCapsule) !== 'off',
                options: [
                    { value: 'left', label: 'settings.positionOpts.left' },
                    { value: 'center', label: 'settings.positionOpts.center' },
                    { value: 'right', label: 'settings.positionOpts.right' },
                ],
                def: defaultSettings.timeDisplayCapsulePosition || 'center'
            },
            {
                id: 'timeDisplayCapsuleHoverOpacity',
                type: 'range',
                label: 'settings.items.timeDisplayCapsuleHoverOpacity',
                min: 0,
                max: 1,
                step: 0.05,
                visibleWhen: (s) => normalizeTimeDisplayCapsuleMode(s.timeDisplayCapsule) !== 'off',
                def: defaultSettings.timeDisplayCapsuleHoverOpacity ?? 0.25
            },
            { type: 'header', label: 'settings.sections.visualEditor' },
            {
                id: 'visualTrackMaxScale',
                type: 'range',
                label: 'settings.items.visualTrackMaxScale',
                tooltip: 'settings.itemTooltips.visualTrackMaxScale',
                min: 0,
                max: 2,
                step: 0.05,
                rangeOptions: { suffix: 'x' },
                def: defaultSettings.visualTrackMaxScale ?? 0.5
            },
            {
                id: 'visualPlayheadPosition',
                type: 'range',
                label: 'settings.items.visualPlayheadPosition',
                min: 10,
                max: 90,
                step: 1,
                rangeOptions: { suffix: '%' },
                def: defaultSettings.visualPlayheadPosition ?? 50
            },
            {
                id: 'visualLaneOrder',
                type: 'dropdown',
                label: 'settings.items.visualLaneOrder',
                options: [
                    { value: '8-7-6-5-4-3-2-1', label: 'settings.visualLaneOrderOpts.desc8to1' },
                    { value: '1-2-3-4-5-6-7-8', label: 'settings.visualLaneOrderOpts.asc1to8' },
                    { value: '5-6-7-8-1-2-3-4', label: 'settings.visualLaneOrderOpts.split5to4' },
                ],
                def: defaultSettings.visualLaneOrder || '8-7-6-5-4-3-2-1'
            },
            { type: 'header', label: 'settings.sections.previewTrack' },
            {
                id: 'globalTimeline', type: 'checkbox', label: 'settings.items.globalTimeline', def: defaultSettings.globalTimeline
            },
            {
                id: 'showMiniPreview', type: 'checkbox', label: 'settings.items.showMiniPreview', def: defaultSettings.showMiniPreview ?? true
            },
            {
                id: 'miniPreviewZoomPosition',
                type: 'dropdown',
                label: 'settings.items.miniPreviewZoomPosition',
                visibleWhen: (s) => s.showMiniPreview !== false,
                options: [
                    { value: 'left', label: 'settings.positionOpts.left' },
                    { value: 'right', label: 'settings.positionOpts.right' },
                ],
                def: defaultSettings.miniPreviewZoomPosition || 'left'
            },
            {
                id: 'previewAudioVisualMode',
                type: 'dropdown',
                label: 'settings.items.previewAudioVisualMode',
                visibleWhen: (s) => s.showMiniPreview !== false,
                options: [
                    { value: 'waveform', label: 'settings.previewAudioVisualOpts.waveform' },
                    { value: 'spectrogram', label: 'settings.previewAudioVisualOpts.spectrogram' },
                    { value: 'off', label: 'settings.previewAudioVisualOpts.off' },
                ],
                def: defaultSettings.previewAudioVisualMode || 'waveform'
            },
            {
                id: 'previewWaveformColor',
                type: 'color',
                label: 'settings.items.previewWaveformColor',
                visibleWhen: (s) => s.showMiniPreview !== false && (s.previewAudioVisualMode || 'waveform') === 'waveform',
                def: defaultSettings.previewWaveformColor || '#888888'
            },
            {
                id: 'previewSpectrogramMinFreq',
                type: 'range',
                label: 'settings.items.previewSpectrogramMinFreq',
                visibleWhen: (s) => s.showMiniPreview !== false && s.previewAudioVisualMode === 'spectrogram',
                min: 0,
                max: 16000,
                step: 10,
                rangeOptions: { suffix: ' Hz' },
                def: defaultSettings.previewSpectrogramMinFreq ?? 20
            },
            {
                id: 'previewSpectrogramMaxFreq',
                type: 'range',
                label: 'settings.items.previewSpectrogramMaxFreq',
                visibleWhen: (s) => s.showMiniPreview !== false && s.previewAudioVisualMode === 'spectrogram',
                min: 500,
                max: 22050,
                step: 100,
                rangeOptions: { suffix: ' Hz' },
                def: defaultSettings.previewSpectrogramMaxFreq ?? 16000
            },
            {
                id: 'previewSpectrogramBrightness',
                type: 'range',
                label: 'settings.items.previewSpectrogramBrightness',
                visibleWhen: (s) => s.showMiniPreview !== false && s.previewAudioVisualMode === 'spectrogram',
                min: 0,
                max: 2,
                step: 0.05,
                def: defaultSettings.previewSpectrogramBrightness ?? 1
            },
            {
                id: 'previewTagOpacity',
                type: 'range',
                label: 'settings.items.previewTagOpacity',
                visibleWhen: (s) => s.showMiniPreview !== false,
                min: 0,
                max: 1,
                step: 0.05,
                def: defaultSettings.previewTagOpacity ?? 1
            },
            {
                id: 'previewBpmLineOpacity',
                type: 'range',
                label: 'settings.items.previewBpmLineOpacity',
                visibleWhen: (s) => s.showMiniPreview !== false,
                min: 0,
                max: 1,
                step: 0.05,
                def: defaultSettings.previewBpmLineOpacity ?? 1
            },
            {
                id: 'previewMergeChainSlides',
                type: 'checkbox',
                label: 'settings.items.previewMergeChainSlides',
                visibleWhen: (s) => s.showMiniPreview !== false,
                def: defaultSettings.previewMergeChainSlides ?? true
            },
        ]
    },
    {
        id: 'simplay',
        label: 'settings.tabs.simplay',
        items: [
            {
                id: 'showFastLate',
                type: 'checkbox',
                label: 'settings.items.showFastLate',
                visibleWhen: (s) => Boolean(s.showJudge),
                def: defaultSettings.showFastLate ?? true,
            },
            {
                id: 'sensorHighlight',
                type: 'checkbox',
                label: 'settings.items.sensorHighlight',
                def: defaultSettings.sensorHighlight ?? true,
            },
            {
                id: 'judgePolicy',
                type: 'dropdown',
                label: 'settings.items.judgePolicy',
                tooltip: 'settings.itemTooltips.judgePolicy',
                options: [
                    { value: 'permissive', label: 'settings.judgePolicyOpts.permissive' },
                    { value: 'strict', label: 'settings.judgePolicyOpts.strict' },
                ],
                def: defaultSettings.judgePolicy ?? 'permissive',
            },
            {
                id: 'simplayPerfect',
                type: 'checkbox',
                label: 'settings.items.simplayPerfect',
                def: defaultSettings.simplayPerfect ?? true,
            },
            {
                id: 'randomOffset',
                type: 'range',
                min: 0,
                max: 0.75,
                step: 0.01,
                label: 'settings.items.randomOffset',
                visibleWhen: (s) => !s.simplayPerfect,
                def: defaultSettings.randomOffset ?? 0,
            },
            {
                id: 'simplayTouchFirst',
                type: 'checkbox',
                label: 'settings.items.simplayTouchFirst',
                def: defaultSettings.simplayTouchFirst ?? false,
            },
            {
                id: 'simplayUnlockHoldLock',
                type: 'checkbox',
                label: 'settings.items.simplayUnlockHoldLock',
                tooltip: 'settings.itemTooltips.simplayUnlockHoldLock',
                def: defaultSettings.simplayUnlockHoldLock ?? false,
            },
            {
                id: 'simplayVirtualFinger',
                type: 'dropdown',
                label: 'settings.items.simplayVirtualFinger',
                options: [
                    { value: 'sensor', label: 'settings.simplayTriggerOpts.sensor' },
                    { value: 'virtualFinger', label: 'settings.simplayTriggerOpts.virtualFinger' },
                ],
                def: defaultSettings.simplayVirtualFinger || 'virtualFinger',
            },
            {
                id: 'simplayShowVirtualFinger',
                type: 'checkbox',
                label: 'settings.items.simplayShowVirtualFinger',
                visibleWhen: (s) => isSimplayVirtualFingerEnabled(s.simplayVirtualFinger),
                def: defaultSettings.simplayShowVirtualFinger ?? true,
            },
            {
                id: 'simplayVirtualFingerRadius',
                type: 'range',
                min: 0,
                max: 10,
                step: 0.2,
                label: 'settings.items.simplayVirtualFingerRadius',
                visibleWhen: (s) => isSimplayVirtualFingerEnabled(s.simplayVirtualFinger),
                def: defaultSettings.simplayVirtualFingerRadius ?? 3.6,
            },
        ]
    },
    {
        label: 'settings.tabs.sfx',
        items: [
            { type: 'header', label: 'settings.sections.volume' },
            {
                id: 'globalVolume', type: 'range', label: 'settings.items.globalVolume', min: 0, max: 1, step: 0.05, def: defaultSettings.globalVolume,
            },
            {
                id: 'musicVolume', type: 'range', label: 'settings.items.musicVolume', min: 0, max: 1, step: 0.05, def: defaultSettings.musicVolume,
            },
            {
                id: 'SfxVolume', type: 'range', label: 'settings.items.SfxVolume', min: 0, max: 1, step: 0.05, def: defaultSettings.SfxVolume,
            },
            {
                id: 'sfxVolumes', type: 'object', label: 'settings.items.sfxVolumes', def: defaultSettings.sfxVolumes,
            },
            { type: 'header', label: 'settings.sections.sfxBehavior' },
            {
                id: 'playHoldEnd',
                type: 'checkbox',
                label: 'settings.items.playHoldEnd',
                def: defaultSettings.playHoldEnd ?? true
            },
            {
                id: 'minePlayAnswer',
                type: 'checkbox',
                label: 'settings.items.minePlayAnswer',
                def: defaultSettings.minePlayAnswer ?? false
            },
            {
                id: 'readyBeat',
                type: 'checkbox',
                label: 'settings.items.readyBeat',
                def: defaultSettings.readyBeat ?? false
            },
            {
                id: 'useRenderedSfx',
                type: 'checkbox',
                label: 'settings.items.useRenderedSfx',
                def: defaultSettings.useRenderedSfx ?? false
            }
        ]
    },
    {
        id: 'operation',
        label: 'settings.tabs.operation',
        items: [
            { type: 'header', label: 'settings.sections.editorAssist' },
            {
                id: 'autocomplete', type: 'checkbox', label: 'settings.items.autocomplete', def: defaultSettings.autocomplete
            },
            {
                id: 'editorAutocomplete', type: 'checkbox', label: 'settings.items.editorAutocomplete', def: defaultSettings.editorAutocomplete ?? true
            },
            {
                id: 'enableSyntaxCheck', type: 'checkbox', label: 'settings.items.enableSyntaxCheck', def: defaultSettings.enableSyntaxCheck ?? true
            },
            {
                id: 'enableImpossibleCheck', type: 'checkbox', label: 'settings.items.enableImpossibleCheck', def: defaultSettings.enableImpossibleCheck ?? false
            },
            {
                id: 'cursorFollow', type: 'checkbox', label: 'settings.items.cursorFollow', def: defaultSettings.cursorFollow ?? true
            },
            {
                id: 'editorAutoScroll', type: 'checkbox', label: 'settings.items.editorAutoScroll', def: defaultSettings.editorAutoScroll ?? true
            },
            { type: 'header', label: 'settings.sections.timelineAndPanel' },
            {
                id: 'autoPauseOnScroll', type: 'checkbox', label: 'settings.items.autoPauseOnScroll', def: defaultSettings.autoPauseOnScroll
            },
            {
                id: 'enableQuickPanel', type: 'checkbox', label: 'settings.items.enableQuickPanel', def: defaultSettings.enableQuickPanel
            },
            {
                id: 'quickPanelActions',
                type: 'quick-panel',
                label: 'settings.items.quickPanelActions',
                visibleWhen: (s) => s.enableQuickPanel !== false,
                def: [...DEFAULT_QUICK_PANEL_ACTIONS],
            },
            {
                id: 'seekStepSeconds',
                type: 'number',
                label: 'settings.items.seekStepSeconds',
                min: 0.5,
                max: 60,
                step: 0.5,
                def: defaultSettings.seekStepSeconds ?? 5
            },
            { type: 'header', label: 'settings.sections.wheelControl' },
            {
                id: 'smoothScroll',
                type: 'checkbox',
                label: 'settings.items.smoothScroll',
                def: defaultSettings.smoothScroll ?? true
            },
            {
                id: 'wheelSensitivity',
                type: 'range',
                label: 'settings.items.wheelSensitivity',
                min: 0.2,
                max: 3.0,
                step: 0.05,
                def: defaultSettings.wheelSensitivity || 1.0
            },
            {
                id: 'invertWheelDirection',
                type: 'dropdown',
                label: 'settings.items.invertWheelDirection',
                options: [
                    { value: 'none', label: 'settings.invertWheelOpts.none' },
                    { value: 'preview', label: 'settings.invertWheelOpts.preview' },
                    { value: 'visualEditor', label: 'settings.invertWheelOpts.visualEditor' },
                    { value: 'both', label: 'settings.invertWheelOpts.both' },
                ],
                def: defaultSettings.invertWheelDirection || 'none'
            },
        ]
    },
    {
        id: 'keybindings',
        label: 'settings.tabs.keybindings',
        items: [
            {
                id: 'customKeybindings',
                type: 'keybindings',
                label: 'settings.items.customKeybindings',
                def: defaultSettings.customKeybindings
            }
        ]
    },
    {
        label: 'settings.tabs.other',
        items: [
            { type: 'header', label: 'settings.sections.performanceAndUi' },
            {
                id: 'renderResolution',
                type: 'dropdown',
                label: 'settings.items.renderResolution',
                tooltip: 'settings.itemTooltips.renderResolution',
                options: [
                    { value: 'auto', label: 'settings.renderResolutionOpts.auto' },
                    { value: '1', label: 'settings.renderResolutionOpts.r1' },
                    { value: '1.5', label: 'settings.renderResolutionOpts.r1_5' },
                    { value: '2', label: 'settings.renderResolutionOpts.r2' },
                    { value: '3', label: 'settings.renderResolutionOpts.r3' },
                ],
                def: defaultSettings.renderResolution || 'auto',
            },
            {
                id: 'limitSlideCount',
                type: 'checkbox',
                label: 'settings.items.limitSlideCount',
                def: defaultSettings.limitSlideCount
            },
            {
                id: 'maxSlideCount',
                type: 'number',
                label: 'settings.items.maxSlideCount',
                visibleWhen: (s) => Boolean(s.limitSlideCount),
                min: 1,
                max: 100000,
                step: 1,
                def: defaultSettings.maxSlideCount
            },
            {
                id: 'inputDebounceTime', type: 'number', label: 'settings.items.inputDebounceTime', min: 0, max: 2000, step: 50, def: defaultSettings.inputDebounceTime
            },
            {
                id: 'resetPanelRatio',
                type: 'button',
                label: 'settings.items.resetPanelRatio',
                btnText: 'settings.items.resetPanelRatioBtn',
                onClick: () => {
                    eventBus.emit(EVENTS.LAYOUT_RESET);
                }
            },
            ...(isFeatureEnabled('pairSync') ? [
                { type: 'header', label: 'settings.sections.pairSync' },
                {
                    id: 'pairServerUrl',
                    type: 'text',
                    label: 'settings.items.pairServerUrl',
                    def: defaultSettings.pairServerUrl
                },
            ] : []),
            { type: 'header', label: 'settings.sections.majdataView' },
            {
                id: 'majdataWsUrl',
                type: 'text',
                label: 'settings.items.majdataWsUrl',
                def: defaultSettings.majdataWsUrl || 'ws://127.0.0.1:8083/majdata'
            },
            {
                id: 'autoConnectMajdataView',
                type: 'checkbox',
                label: 'settings.items.autoConnectMajdataView',
                def: defaultSettings.autoConnectMajdataView || false
            },
        ]
    },
    {
        label: 'settings.tabs.maintenance',
        items: [
            {
                id: 'manageResources',
                type: 'button',
                label: 'settings.items.manageResources',
                btnText: 'settings.items.manageResourcesBtn',
                onClick: () => {
                    openResourceManager();
                }
            },
            {
                id: 'exportAllData',
                type: 'button',
                label: 'settings.items.exportAllData',
                btnText: 'settings.items.exportAllDataBtn',
                onClick: () => {
                    openExportSelectionModal();
                }
            },
            {
                id: 'importAllData',
                type: 'button',
                label: 'settings.items.importAllData',
                btnText: 'settings.items.importAllDataBtn',
                onClick: () => {
                    const input = document.createElement('input');
                    input.type = 'file';
                    input.accept = '.zip,application/zip';
                    input.onchange = (e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                            openImportSelectionModal(file);
                        }
                    };
                    input.click();
                }
            }
        ]
    },
    {
        label: '???',
        secret: true,
        featureFlags: true, // 分類末端顯示開發中功能的開關
        items: [
            {
                id: ' ',
                type: 'button',
                label: 'Warning!',
                btnText: ' ',
                tooltip: 'Changing these settings may lead to unexpected results.\nYou have been warned.',
            },
            {
                id: 'noteBaseSize',
                type: 'number',
                label: 'Note Base Size',
                min: 1, max: 100, step: 1, def: defaultSettings.noteBaseSize || 11
            },
            {
                id: 'middleDistance',
                type: 'number',
                label: 'Note Middle Distance',
                step: 0.01, def: defaultSettings.middleDistance || 0.25
            },
            { id: 'effectDecayTime', type: 'number', label: 'Effect Decay Time', step: 0.1, def: defaultSettings.effectDecayTime },
            { id: 'hanabiEffectDecayTime', type: 'number', label: 'Hanabi Effect Decay Time', step: 0.1, def: defaultSettings.hanabiEffectDecayTime },
            { id: 'speed', type: 'number', label: 'settings.items.speed', step: 0.25, def: defaultSettings.speed },
            { id: 'slideSpeed', type: 'number', label: 'settings.items.slideSpeed', step: 0.1, def: defaultSettings.slideSpeed },
            { id: 'touchSpeed', type: 'number', label: 'settings.items.touchSpeed', step: 0.25, def: defaultSettings.touchSpeed },
            { type: 'header', label: 'settings.sections.devAssist' },
            {
                id: 'showSettingKeys',
                type: 'checkbox',
                label: 'settings.items.showSettingKeys',
                tooltip: 'settings.items.showSettingKeysTooltip',
                def: defaultSettings.showSettingKeys,
            },
        ]
    }
];

export const PLAY_DEFAULT_OVERRIDES = {
    moviebrightness: -4,
    hanabiEffectDecayTime: 0.8,
    richHitEffect: 'standard',
};

export const LEGACY_INVERTED_SETTINGS_MAP = [
    ['hideOutline', 'showOutline'],
    ['noBorder', 'showBorder'],
    ['disableVideo', 'enableVideo'],
    ['hideBackgroundWhenPaused', 'showBackgroundWhenPaused'],
    ['notPlayHoldEnd', 'playHoldEnd'],
    ['disableSyntaxCheck', 'enableSyntaxCheck'],
    ['disablePreviewWaveform', 'enablePreviewWaveform'],
    ['simplayUseButton', 'simplayTouchFirst'],
];

/**
 * 合併預設值並遷移舊版設定鍵（供主編輯器與 Play 共用，確保單一設定來源）
 * @param {Object|null} parsedSettings
 * @param {Object} [options={}]
 * @param {Object} [options.defaults=defaultSettings]
 * @returns {{ settings: Object, hasNewKeys: boolean }}
 */
export function normalizeAndMigrateSettings(parsedSettings, { defaults = defaultSettings } = {}) {
    const base = defaults || defaultSettings;
    const merged = {
        ...base,
        ...(parsedSettings && typeof parsedSettings === 'object' ? parsedSettings : {}),
    };

    if (base.sfxVolumes) {
        merged.sfxVolumes = {
            ...base.sfxVolumes,
            ...(parsedSettings?.sfxVolumes || {}),
        };
        delete merged.sfxVolumes.judge_great;
        delete merged.sfxVolumes.judge_good;
    }

    if (base.syntaxColors) {
        merged.syntaxColors = {
            ...base.syntaxColors,
            ...(parsedSettings?.syntaxColors || {}),
        };
    }

    if (base.customKeybindings) {
        merged.customKeybindings = {
            ...base.customKeybindings,
            ...(parsedSettings?.customKeybindings || {}),
        };
    }

    if (Array.isArray(parsedSettings?.quickPanelActions)) {
        merged.quickPanelActions = normalizeQuickPanelActions(parsedSettings.quickPanelActions);
    } else {
        merged.quickPanelActions = [...DEFAULT_QUICK_PANEL_ACTIONS];
    }

    let hasNewKeys = false;
    if (base.fatFingerRadii) {
        const legacyR = (typeof parsedSettings?.fatFingerRadius === 'number' && Number.isFinite(parsedSettings.fatFingerRadius))
            ? Math.max(0, parsedSettings.fatFingerRadius)
            : null;
        const zoneDefaults = { ...base.fatFingerRadii };
        const incomingZones = (parsedSettings?.fatFingerRadii && typeof parsedSettings.fatFingerRadii === 'object')
            ? parsedSettings.fatFingerRadii
            : null;
        const nextRadii = {};
        for (const z of Object.keys(zoneDefaults)) {
            if (incomingZones && typeof incomingZones[z] === 'number' && Number.isFinite(incomingZones[z])) {
                nextRadii[z] = Math.max(0, incomingZones[z]);
            } else if (!incomingZones && legacyR !== null) {
                nextRadii[z] = legacyR;
                hasNewKeys = true;
            } else {
                nextRadii[z] = zoneDefaults[z];
            }
        }
        merged.fatFingerRadii = nextRadii;
    }
    if ('fatFingerRadius' in merged) {
        delete merged.fatFingerRadius;
        if (parsedSettings && 'fatFingerRadius' in parsedSettings) {
            hasNewKeys = true;
        }
    }

    if (parsedSettings && typeof parsedSettings === 'object') {
        if (merged.autoPlay === true) {
            merged.autoPlay = 'computer';
            hasNewKeys = true;
        } else if (merged.autoPlay === false) {
            merged.autoPlay = 'off';
            hasNewKeys = true;
        }

        if (merged.timeDisplayCapsule === true) {
            merged.timeDisplayCapsule = 'both';
            hasNewKeys = true;
        } else if (merged.timeDisplayCapsule === false) {
            merged.timeDisplayCapsule = 'off';
            hasNewKeys = true;
        } else if (!['both', 'time', 'speed', 'off'].includes(merged.timeDisplayCapsule)) {
            merged.timeDisplayCapsule = 'both';
            hasNewKeys = true;
        }

        if (merged.simplayVirtualFinger === true) {
            merged.simplayVirtualFinger = 'virtualFinger';
            hasNewKeys = true;
        } else if (merged.simplayVirtualFinger === false) {
            merged.simplayVirtualFinger = 'sensor';
            hasNewKeys = true;
        } else if (merged.simplayVirtualFinger !== 'sensor' && merged.simplayVirtualFinger !== 'virtualFinger') {
            merged.simplayVirtualFinger = 'virtualFinger';
            hasNewKeys = true;
        }

        if (!('previewAudioVisualMode' in parsedSettings)) {
            if (parsedSettings.disablePreviewWaveform === true || parsedSettings.enablePreviewWaveform === false) {
                merged.previewAudioVisualMode = 'off';
                hasNewKeys = true;
            }
        }
        for (const oldPreviewKey of ['disablePreviewWaveform', 'enablePreviewWaveform']) {
            if (oldPreviewKey in merged) {
                delete merged[oldPreviewKey];
                hasNewKeys = true;
            }
        }

        if (!('richHitEffect' in parsedSettings)) {
            if (parsedSettings.drawHitEffect === false) {
                merged.richHitEffect = 'off';
                hasNewKeys = true;
            } else if (parsedSettings.richHitEffectBeta === true) {
                merged.richHitEffect = 'standard';
                hasNewKeys = true;
            } else if ('drawHitEffect' in parsedSettings || 'richHitEffectBeta' in parsedSettings) {
                merged.richHitEffect = base.richHitEffect || 'wmcx';
                hasNewKeys = true;
            }
        }
        for (const oldEffectKey of ['drawHitEffect', 'richHitEffectBeta']) {
            if (oldEffectKey in merged) {
                delete merged[oldEffectKey];
                hasNewKeys = true;
            }
        }

        if (!('showUIPosition' in parsedSettings) && ('showUIHorizontalPosition' in parsedSettings || 'showUIVerticalPosition' in parsedSettings)) {
            const horiz = parsedSettings.showUIHorizontalPosition === 'right' ? 'right' : 'left';
            const vert = parsedSettings.showUIVerticalPosition === 'bottom' ? 'bottom' : 'top';
            merged.showUIPosition = `${vert}-${horiz}`;
            hasNewKeys = true;
        }
        for (const oldPosKey of ['showUIHorizontalPosition', 'showUIVerticalPosition']) {
            if (oldPosKey in merged) {
                delete merged[oldPosKey];
                hasNewKeys = true;
            }
        }

        // 滑星數量上限原本一直生效，改過數值的人維持開啟
        if (!('limitSlideCount' in parsedSettings) && parsedSettings.maxSlideCount > 0) {
            merged.limitSlideCount = parsedSettings.maxSlideCount !== base.maxSlideCount;
        }

        if (!('renderResolution' in parsedSettings) && parsedSettings.lowRes === true) {
            merged.renderResolution = '1';
            hasNewKeys = true;
        }

        for (const [oldKey, newKey] of LEGACY_INVERTED_SETTINGS_MAP) {
            if (oldKey in parsedSettings) {
                if (!(newKey in parsedSettings)) {
                    merged[newKey] = !parsedSettings[oldKey];
                }
                delete merged[oldKey];
                hasNewKeys = true;
            }
        }
    }

    const normalizedRes = normalizeRenderResolution(merged.renderResolution, merged.lowRes);
    if (merged.renderResolution !== normalizedRes) {
        merged.renderResolution = normalizedRes;
        hasNewKeys = true;
    }
    merged.lowRes = normalizedRes === '1';

    for (const key in base) {
        if (!parsedSettings || !(key in parsedSettings)) {
            hasNewKeys = true;
            break;
        }
    }

    const normalizedPairServerUrl = normalizePairServerUrl(merged.pairServerUrl);
    if (merged.pairServerUrl !== normalizedPairServerUrl) {
        merged.pairServerUrl = normalizedPairServerUrl;
        hasNewKeys = true;
    }

    return { settings: merged, hasNewKeys };
}

/**
 * 依設定項 ID 從主設定表取得共用項目定義（保留 getter 與選項結構）並可覆寫特定屬性
 * @param {string} id
 * @param {Object} [overrides={}]
 * @returns {Object|null}
 */
export function getSettingsItemById(id, overrides = {}) {
    for (const category of settingsConfig) {
        const items = category?.items;
        if (!Array.isArray(items)) continue;
        const found = items.find((item) => item && item.id === id);
        if (found) {
            const baseDesc = Object.getOwnPropertyDescriptors(found);
            const overrideDesc = Object.getOwnPropertyDescriptors(overrides || {});
            const cloned = Object.defineProperties({}, { ...baseDesc, ...overrideDesc });
            if (Array.isArray(found.options) && !('options' in (overrides || {})) && !baseDesc.options?.get) {
                cloned.options = found.options.map((opt) => ({ ...opt }));
            }
            return cloned;
        }
    }
    return null;
}

export const isEasterEggUnlocked = () => {
    try {
        return localStorage.getItem('wmc_easter_egg_unlocked') === 'true';
    } catch {
        return false;
    }
};

export const setEasterEggUnlocked = (unlocked = true) => {
    try {
        localStorage.setItem('wmc_easter_egg_unlocked', unlocked ? 'true' : 'false');
    } catch { }
};