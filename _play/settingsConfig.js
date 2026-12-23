import { defaultSettings, PLAY_DEFAULT_OVERRIDES, getSettingsItemById, normalizeRenderResolution } from '../Scripts/core/settingsConfig.js';
import { DEFAULT_THEME_MODE, DEFAULT_ACCENT_COLOR } from '../Scripts/core/themeManager.js';
import { isFeatureEnabled } from '../Scripts/core/featureFlags.js';

export const PLAY_SETTING_KEYS = [
    'skin',
    'speed',
    'slideSpeed',
    'touchSpeed',
    'pinkStars',
    'autoPlay',
    'judgePolicy',
    'simplayPerfect',
    'simplayTouchFirst',
    'simplayUnlockHoldLock',
    'simplayVirtualFinger',
    'simplayShowVirtualFinger',
    'simplayVirtualFingerRadius',
    'randomOffset',
    'adjustTiming',
    'judgeTiming',
    'fatFinger',
    'fatFingerRadii',
    'themeMode',
    'accentColor',
    'rotateStars',
    'slideArrowHideBySensor',
    'majdataMineSlide',
    'showOutline',
    'showTapHold',
    'showTouch',
    'showSlideTrack',
    'showNoteArc',
    'canvasAspectRatio',
    'renderResolution',
    'lowRes',
    'richHitEffect',
    'drawHanabiEffect',
    'richHanabi',
    'showJudge',
    'showCriticalPerfect',
    'showBreakCriticalPerfect',
    'showFastLate',
    'moviebrightness',
    'showBackgroundWhenPaused',
    'showCoverWhenPaused',
    'showSensor',
    'showSensorTextWhenPaused',
    'sensorHighlight',
    'middleDisplay',
    'showUI',
    'showUIPosition',
    'timeDisplayCapsule',
    'timeDisplayCapsulePosition',
    'slideDebug',
    'globalVolume',
    'musicVolume',
    'SfxVolume',
    'sfxVolumes',
    'playbackSpeed',
    'playHoldEnd',
    'minePlayAnswer',
    'useRenderedSfx',
    'hanabiEffectDecayTime',
    'pairServerUrl',
];

/**
 * 取得 Play 模式合併後的預設設定
 * @returns {Object}
 */
export function getPlayDefaultSettings() {
    return {
        ...defaultSettings,
        ...PLAY_DEFAULT_OVERRIDES,
        fatFingerRadii: { ...defaultSettings.fatFingerRadii },
        sfxVolumes: { ...defaultSettings.sfxVolumes },
        syntaxColors: { ...defaultSettings.syntaxColors },
        customKeybindings: { ...defaultSettings.customKeybindings },
    };
}

/**
 * 建立 Play 設定視窗的設定架構（共用主設定欄位定義並綁定 Play 即時套用行為）
 * @param {Object} handlers
 * @returns {Array}
 */
export function createPlaySettingsConfig({
    settings,
    getRenderer,
    audioManager,
    draw,
    resize,
    setPlaybackSpeed,
    getAutoPlayMode,
    resetPlaySimulation,
    syncPlayRenderedSfx,
    switchSkin,
    updateAutoPlayUI,
    updateOutlineUI,
    applyThemeSettings,
    tryUpdateBackgroundBrightness,
    updatePauseBackgroundDisplay,
    getIsPlaying,
    resetNotesForAdjustTiming,
    updatePlayCapsules,
    updateTimeControlUI,
    toggleSlideDebug,
    syncManager,
} = {}) {
    const playDefaults = getPlayDefaultSettings();
    const shared = (id, overrides = {}) => getSettingsItemById(id, overrides);
    const setRendererSetting = (key, val, redraw = true) => {
        const r = getRenderer?.();
        if (r && r.settings) {
            r.settings[key] = val;
        }
        if (redraw) draw?.();
    };

    return [
        {
            id: 'basic',
            label: 'settings.tabs.basic',
            items: [
                { type: 'header', label: 'settings.sections.speedAndNotes' },
                shared('speed', {
                    type: 'range',
                    min: 1,
                    max: 20,
                    step: 0.1,
                    def: playDefaults.speed,
                    apply: (val) => setRendererSetting('speed', val),
                }),
                shared('slideSpeed', {
                    type: 'range',
                    min: -1,
                    max: 1,
                    step: 0.05,
                    def: playDefaults.slideSpeed,
                    apply: (val) => setRendererSetting('slideSpeed', val),
                }),
                shared('touchSpeed', {
                    type: 'range',
                    min: 1,
                    max: 20,
                    step: 0.1,
                    def: playDefaults.touchSpeed,
                    apply: (val) => setRendererSetting('touchSpeed', val),
                }),
                shared('pinkStars', {
                    apply: (val) => setRendererSetting('pinkStars', val),
                }),
                { type: 'header', label: 'settings.sections.playAndTouch' },
                {
                    id: 'autoPlay',
                    type: 'dropdown',
                    label: 'settings.items.autoPlay',
                    options: [
                        { value: 'computer', label: 'settings.autoPlayOpts.computer' },
                        { value: 'simulate', label: 'settings.autoPlayOpts.simulate' },
                        { value: 'off', label: 'settings.autoPlayOpts.off' },
                    ],
                    def: playDefaults.autoPlay,
                    get: () => getAutoPlayMode?.(),
                    apply: (val) => {
                        if (settings) settings.autoPlay = val;
                        resetPlaySimulation?.();
                        updateAutoPlayUI?.();
                    },
                },
                {
                    id: 'adjustTiming',
                    type: 'range',
                    label: 'settings.items.adjustTiming',
                    min: -2,
                    max: 2,
                    step: 0.1,
                    def: playDefaults.adjustTiming,
                    apply: (val) => {
                        if (settings) settings.adjustTiming = val;
                        resetNotesForAdjustTiming?.();
                    },
                },
                {
                    id: 'judgeTiming',
                    type: 'range',
                    label: 'settings.items.judgeTiming',
                    min: -2,
                    max: 2,
                    step: 0.1,
                    def: playDefaults.judgeTiming,
                    apply: (val) => {
                        if (settings) settings.judgeTiming = val;
                        if (!getIsPlaying?.()) draw?.();
                    },
                },
                {
                    id: 'fatFinger',
                    type: 'checkbox',
                    label: 'settings.items.fatFinger',
                    def: playDefaults.fatFinger ?? true,
                    apply: (val) => {
                        if (settings) settings.fatFinger = val;
                    },
                },
                {
                    id: 'fatFingerRadii',
                    type: 'object',
                    label: 'settings.items.fatFingerRadii',
                    labelPrefix: 'settings.fatFingerZoneOpts',
                    min: 0,
                    max: 10,
                    step: 0.2,
                    def: { ...playDefaults.fatFingerRadii },
                    visibleWhen: (s) => Boolean(s.fatFinger),
                    apply: (val) => {
                        if (settings) settings.fatFingerRadii = { ...val };
                    },
                },
                { type: 'header', label: 'settings.sections.language' },
                shared('lang', {
                    apply: null,
                }),
            ],
        },
        {
            id: 'display',
            label: 'settings.tabs.display',
            items: [
                { type: 'header', label: 'settings.sections.theme' },
                shared('themeMode', {
                    def: playDefaults.themeMode || DEFAULT_THEME_MODE,
                    apply: (val) => {
                        if (settings) settings.themeMode = val;
                        applyThemeSettings?.({ themeMode: val, accentColor: settings?.accentColor });
                    },
                }),
                shared('accentColor', {
                    def: playDefaults.accentColor || DEFAULT_ACCENT_COLOR,
                    apply: (val) => {
                        if (settings) settings.accentColor = val;
                        applyThemeSettings?.({ themeMode: settings?.themeMode, accentColor: val });
                    },
                }),
                { type: 'header', label: 'settings.sections.appearanceAndNotes' },
                shared('skin', {
                    def: playDefaults.skin || 'Default',
                    apply: (val) => {
                        setRendererSetting('skin', val, false);
                        switchSkin?.(val);
                    },
                }),
                shared('rotateStars', {
                    apply: (val) => setRendererSetting('rotateStars', val),
                }),
                shared('slideArrowHideBySensor', {
                    apply: (val) => setRendererSetting('slideArrowHideBySensor', val),
                }),
                shared('majdataMineSlide', {
                    apply: (val) => setRendererSetting('majdataMineSlide', val),
                }),
                shared('showOutline', {
                    apply: (val) => {
                        if (settings) settings.showOutline = val;
                        updateOutlineUI?.();
                    },
                }),
                shared('showTapHold', {
                    apply: (val) => setRendererSetting('showTapHold', val),
                }),
                shared('showTouch', {
                    apply: (val) => setRendererSetting('showTouch', val),
                }),
                shared('showSlideTrack', {
                    apply: (val) => setRendererSetting('showSlideTrack', val),
                }),
                shared('showNoteArc', {
                    apply: (val) => setRendererSetting('showNoteArc', val),
                }),
                shared('canvasAspectRatio', {
                    apply: (val) => {
                        if (settings) settings.canvasAspectRatio = val;
                        resize?.();
                    },
                }),
                shared('renderResolution', {
                    apply: (val) => {
                        const normalized = normalizeRenderResolution(val, settings?.lowRes);
                        if (settings) {
                            settings.renderResolution = normalized;
                            settings.lowRes = normalized === '1';
                        }
                        const r = getRenderer?.();
                        if (r) {
                            if (typeof r.updateSettings === 'function') {
                                r.updateSettings({ renderResolution: normalized, lowRes: normalized === '1' });
                            } else if (r.settings) {
                                r.settings.renderResolution = normalized;
                                r.settings.lowRes = normalized === '1';
                                r.invalidateCaches?.();
                            }
                        }
                        resize?.();
                    },
                }),
                { type: 'header', label: 'settings.sections.effectsAndJudge' },
                shared('richHitEffect', {
                    def: playDefaults.richHitEffect || 'wmcx',
                    apply: (val) => setRendererSetting('richHitEffect', val),
                }),
                shared('drawHanabiEffect', {
                    apply: (val) => setRendererSetting('drawHanabiEffect', val),
                }),
                shared('richHanabi', {
                    apply: (val) => setRendererSetting('richHanabi', val),
                }),
                shared('showJudge', {
                    apply: (val) => setRendererSetting('showJudge', val),
                }),
                shared('showCriticalPerfect', {
                    apply: (val) => setRendererSetting('showCriticalPerfect', val),
                }),
                shared('showBreakCriticalPerfect', {
                    apply: (val) => setRendererSetting('showBreakCriticalPerfect', val),
                }),
                { type: 'header', label: 'settings.sections.backgroundAndSensor' },
                shared('moviebrightness', {
                    def: playDefaults.moviebrightness ?? -4,
                    apply: (val) => {
                        if (settings) settings.moviebrightness = parseInt(val, 10);
                        tryUpdateBackgroundBrightness?.();
                    },
                }),
                shared('showBackgroundWhenPaused', {
                    apply: (val) => {
                        if (settings) settings.showBackgroundWhenPaused = val;
                        if (!getIsPlaying?.()) updatePauseBackgroundDisplay?.();
                    },
                }),
                shared('showCoverWhenPaused', {
                    apply: (val) => {
                        if (settings) settings.showCoverWhenPaused = val;
                        if (!getIsPlaying?.()) updatePauseBackgroundDisplay?.();
                    },
                }),
                shared('showSensor', {
                    apply: (val) => setRendererSetting('showSensor', val),
                }),
                shared('showSensorTextWhenPaused', {
                    apply: (val) => setRendererSetting('showSensorTextWhenPaused', val),
                }),
                { type: 'header', label: 'settings.sections.canvasInfo' },
                shared('middleDisplay', {
                    apply: (val) => setRendererSetting('middleDisplay', parseInt(val, 10)),
                }),
                shared('showUI', {
                    apply: () => draw?.(),
                }),
                shared('showUIPosition', {
                    apply: () => draw?.(),
                }),
                shared('timeDisplayCapsule', {
                    apply: () => {
                        updatePlayCapsules?.();
                        updateTimeControlUI?.(true);
                    },
                }),
                shared('timeDisplayCapsulePosition', {
                    apply: () => updatePlayCapsules?.(),
                }),
                {
                    id: 'slideDebug',
                    type: 'checkbox',
                    label: 'settings.items.slideDebug',
                    def: playDefaults.slideDebug ?? false,
                    apply: (val) => {
                        toggleSlideDebug?.(val);
                    },
                },
            ],
        },
        {
            id: 'simplay',
            label: 'settings.tabs.simplay',
            items: [
                shared('showFastLate', {
                    apply: (val) => setRendererSetting('showFastLate', val),
                }),
                shared('sensorHighlight', {
                    apply: (val) => setRendererSetting('sensorHighlight', val),
                }),
                shared('judgePolicy', {
                    apply: (val) => {
                        if (settings) settings.judgePolicy = val;
                    },
                }),
                shared('simplayPerfect', {
                    apply: (val) => {
                        if (settings) settings.simplayPerfect = val;
                    },
                }),
                shared('randomOffset', {
                    apply: (val) => {
                        if (settings) settings.randomOffset = val;
                    },
                }),
                shared('simplayTouchFirst', {
                    apply: (val) => {
                        if (settings) settings.simplayTouchFirst = val;
                    },
                }),
                shared('simplayUnlockHoldLock', {
                    apply: (val) => {
                        if (settings) settings.simplayUnlockHoldLock = val;
                    },
                }),
                shared('simplayVirtualFinger', {
                    apply: (val) => {
                        if (settings) settings.simplayVirtualFinger = val;
                        draw?.();
                    },
                }),
                shared('simplayShowVirtualFinger', {
                    apply: (val) => {
                        if (settings) settings.simplayShowVirtualFinger = val;
                        draw?.();
                    },
                }),
                shared('simplayVirtualFingerRadius', {
                    apply: (val) => {
                        if (settings) settings.simplayVirtualFingerRadius = parseFloat(val);
                        draw?.();
                    },
                }),
            ],
        },
        {
            id: 'sfx',
            label: 'settings.tabs.sfx',
            items: [
                { type: 'header', label: 'settings.sections.volume' },
                shared('globalVolume', {
                    step: 0.05,
                    apply: (val) => audioManager?.setGlobalVolume(val),
                }),
                shared('musicVolume', {
                    step: 0.05,
                    apply: (val) => audioManager?.setBGMVolume(val),
                }),
                shared('SfxVolume', {
                    step: 0.05,
                    apply: (val) => audioManager?.setSFXVolume(val),
                }),
                shared('sfxVolumes', {
                    apply: (val) => {
                        audioManager?.setSFXVolumes(val);
                        syncPlayRenderedSfx?.();
                    },
                }),
                { type: 'header', label: 'settings.sections.sfxBehavior' },
                {
                    id: 'playbackSpeed',
                    type: 'range',
                    label: 'menu.playbackSpeed',
                    min: 0.25,
                    max: 2,
                    step: 0.05,
                    def: playDefaults.playbackSpeed || 1,
                    apply: (val) => setPlaybackSpeed?.(val, { skipSave: true }),
                },
                shared('playHoldEnd', {
                    apply: (val) => {
                        if (settings) settings.playHoldEnd = val;
                        audioManager?.invalidateRenderedSfx?.();
                        syncPlayRenderedSfx?.();
                    },
                }),
                shared('minePlayAnswer', {
                    apply: (val) => {
                        if (settings) settings.minePlayAnswer = val;
                        audioManager?.setMinePlayAnswer?.(Boolean(val));
                        syncPlayRenderedSfx?.();
                    },
                }),
                shared('useRenderedSfx', {
                    apply: (val) => {
                        if (settings) settings.useRenderedSfx = val;
                        audioManager?.setUseRenderedSfx?.(Boolean(val));
                        syncPlayRenderedSfx?.();
                    },
                }),
            ],
        },
        ...(isFeatureEnabled('pairSync') ? [
            {
                id: 'other',
                label: 'settings.tabs.other',
                items: [
                    { type: 'header', label: 'settings.sections.pairSync' },
                    {
                        id: 'pairServerUrl',
                        type: 'text',
                        label: 'settings.items.pairServerUrl',
                        def: playDefaults.pairServerUrl,
                        get: () => syncManager?.getPairServerUrl?.() ?? settings?.pairServerUrl ?? playDefaults.pairServerUrl,
                        apply: (val) => {
                            const nextUrl = syncManager ? syncManager.setPairServerUrl(val) : val;
                            if (settings) settings.pairServerUrl = nextUrl;
                        },
                    },
                ],
            },
        ] : []),
    ];
}
