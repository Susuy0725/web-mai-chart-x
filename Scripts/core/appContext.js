/**
 * @file appContext.js
 * @description 統一的應用程式上下文與服務容器 (Application Context & Service Container)
 * 提供全域核心實例的註冊、讀取與依賴解耦，消滅跨層參數傳遞 (Props Drilling)。
 */

import { eventBus, EVENTS } from './eventBus.js';

class AppContext {
    constructor() {
        this.eventBus = eventBus;
        this.EVENTS = EVENTS;
        this.services = new Map();
        this.state = {
            settings: {},
            maidata: {},
            currentProjectId: null,
            images: null,
            isInitComplete: false,
            isImagesLoaded: false,
            isClearingAllData: false,
        };
    }

    /**
     * 註冊服務或實例
     * @param {string} name 服務名稱
     * @param {any} instance 實例或函式
     */
    register(name, instance) {
        this.services.set(name, instance);
    }

    /**
     * 取得服務或實例
     * @param {string} name 服務名稱
     * @returns {any}
     */
    get(name) {
        return this.services.get(name);
    }

    /**
     * 檢查服務是否存在
     * @param {string} name 
     * @returns {boolean}
     */
    has(name) {
        return this.services.has(name);
    }

    // --- 核心實例捷徑 ---

    get settings() {
        return this.state.settings;
    }

    set settings(newSettings) {
        this.state.settings = newSettings || {};
    }

    /**
     * 讀取特定設定
     * @param {string} key 
     * @param {any} [defaultValue] 
     * @returns {any}
     */
    getSetting(key, defaultValue = undefined) {
        if (!this.state.settings) return defaultValue;
        return this.state.settings[key] !== undefined ? this.state.settings[key] : defaultValue;
    }

    /**
     * 更新特定設定並派發變更事件
     * @param {string} key 
     * @param {any} value 
     * @param {boolean} [silent=false] 是否靜默更新 (不觸發事件)
     */
    setSetting(key, value, silent = false) {
        if (!this.state.settings) this.state.settings = {};
        const oldVal = this.state.settings[key];
        this.state.settings[key] = value;

        if (!silent) {
            eventBus.emit(EVENTS.SETTINGS_CHANGED, {
                key,
                value,
                oldVal,
                allSettings: this.state.settings
            });
        }
    }

    get renderer() {
        const getter = this.services.get('getRenderer');
        if (typeof getter === 'function') return getter();
        return this.services.get('renderer');
    }

    get audioManager() {
        return this.services.get('audioManager');
    }

    get maidata() {
        const getter = this.services.get('getMaidata');
        if (typeof getter === 'function') return getter();
        return this.state.maidata;
    }

    set maidata(val) {
        this.state.maidata = val || {};
        const setter = this.services.get('setMaidata');
        if (typeof setter === 'function') setter(val);
    }

    get currentProjectId() {
        const getter = this.services.get('getCurrentProjectId');
        if (typeof getter === 'function') return getter();
        return this.state.currentProjectId;
    }

    set currentProjectId(val) {
        this.state.currentProjectId = val;
        const setter = this.services.get('setCurrentProjectId');
        if (typeof setter === 'function') setter(val);
    }

    get playbackEngine() {
        return this.services.get('playbackEngine');
    }

    get isImagesLoaded() {
        const getter = this.services.get('getIsImagesLoaded');
        if (typeof getter === 'function') return getter();
        return this.state.isImagesLoaded;
    }

    set isImagesLoaded(val) {
        this.state.isImagesLoaded = !!val;
    }

    get images() {
        const getter = this.services.get('images');
        if (typeof getter === 'function') return getter();
        return this.state.images;
    }

    set images(val) {
        this.state.images = val;
    }

    setState(key, value) {
        this.state[key] = value;
    }

    get isInitComplete() {
        const getter = this.services.get('getIsInitComplete');
        if (typeof getter === 'function') return getter();
        return this.state.isInitComplete;
    }

    set isInitComplete(val) {
        this.state.isInitComplete = !!val;
    }

    /**
     * 安全觸發畫布重繪
     */
    draw() {
        const fn = this.services.get('draw');
        if (typeof fn === 'function') {
            fn();
        } else {
            eventBus.emit(EVENTS.CANVAS_REDRAW);
        }
    }

    /**
     * 安全觸發視窗尺寸重算
     * @param {boolean} [force=false]
     */
    resize(force = false) {
        const fn = this.services.get('resize');
        if (typeof fn === 'function') {
            fn(force);
        } else {
            eventBus.emit(EVENTS.CANVAS_RESIZE, { force });
        }
    }

    /**
     * 觸發設定保存
     */
    saveSettings() {
        const fn = this.services.get('saveSettingsDebounce');
        if (typeof fn === 'function') {
            fn();
        } else {
            eventBus.emit(EVENTS.SETTINGS_SAVED, { allSettings: this.state.settings });
        }
    }

    /**
     * 取得目前編輯器完整譜面文字
     * @returns {string}
     */
    getEditorText() {
        const fn = this.services.get('getEditorText');
        return typeof fn === 'function' ? fn() : '';
    }

    /**
     * 取得目前編輯器選取區資訊
     * @returns {{ start: number, end: number, text: string }}
     */
    getEditorSelection() {
        const fn = this.services.get('getEditorSelection');
        return typeof fn === 'function' ? fn() : { start: 0, end: 0, text: '' };
    }

    /**
     * 置換編輯器指定區間或目前選取區文字
     * @param {string} replacement
     * @param {number} [start]
     * @param {number} [end]
     * @returns {boolean}
     */
    replaceEditorSelection(replacement, start, end) {
        const fn = this.services.get('replaceEditorSelection');
        if (typeof fn !== 'function') return false;
        return fn(replacement, start, end);
    }

    /**
     * 訂閱編輯器事件並回傳取消訂閱函式
     * @param {string} eventName
     * @param {Function} handler
     * @returns {Function}
     */
    onEditorEvent(eventName, handler) {
        const fn = this.services.get('onEditorEvent');
        if (typeof fn !== 'function') return () => { };
        return fn(eventName, handler);
    }

    /**
     * 取得目前播放狀態唯讀快照
     * @returns {{ isPlaying: boolean, isPending: boolean, realTime: number, globalTime: number }}
     */
    getPlaybackState() {
        const engine = this.playbackEngine;
        const isPending = Boolean(this.get('playbackController')?.isPending);
        if (!engine) {
            return { isPlaying: false, isPending, realTime: 0, globalTime: 0 };
        }
        return {
            isPlaying: !!engine.isPlaying,
            isPending,
            realTime: Number(engine.realTime) || 0,
            globalTime: Number(engine.globalTime) || 0
        };
    }

    /**
     * 安全跳轉播放時間軸
     * @param {number} targetTime
     * @returns {boolean}
     */
    seekToTime(targetTime) {
        const fn = this.services.get('seekToTime');
        if (typeof fn === 'function') {
            fn(targetTime);
            return true;
        }
        const engine = this.playbackEngine;
        if (engine && typeof engine.seekToTime === 'function') {
            engine.seekToTime(targetTime);
            return true;
        }
        return false;
    }

    /**
     * 取得目前音訊或時間軸總長度（秒）
     * @returns {number}
     */
    getDuration() {
        const fn = this.services.get('getDuration');
        return typeof fn === 'function' ? (Number(fn()) || 0) : 0;
    }

    /**
     * 取得目前譜面解析結果的唯讀快照
     * @returns {{ difficulty: number, maidata: Object, duration: number, notes: Array<Object>, tags: Array<Object> }}
     */
    getChartSnapshot() {
        const fn = this.services.get('getChartSnapshot');
        if (typeof fn === 'function') {
            return fn();
        }
        return {
            difficulty: 5,
            maidata: { ...(this.maidata || {}) },
            duration: this.getDuration(),
            notes: [],
            tags: []
        };
    }

    /**
     * 取得目前專案封面圖片網址（唯讀）
     * @returns {string|null}
     */
    getCoverImageUrl() {
        const imgEl = this.services.get('editorBackgroundImage');
        if (imgEl && typeof imgEl.getAttribute === 'function') {
            const rawSrc = imgEl.getAttribute('src');
            if (rawSrc && rawSrc.trim() && !rawSrc.endsWith('no_image.png')) {
                return imgEl.src || rawSrc;
            }
        }
        const getBg = this.services.get('getBackgroundImage');
        const bg = typeof getBg === 'function' ? getBg() : null;
        if (typeof bg === 'string' && bg.trim() && !bg.endsWith('no_image.png')) {
            return bg;
        }
        return null;
    }

    /**
     * 取得目前編輯器檢視模式快照（唯讀）
     * @returns {{ isEditorHidden: boolean, isFullscreen: boolean, isVerticalMode: boolean, showAuxiliaryText: boolean }}
     */
    getViewMode() {
        const fn = this.services.get('getViewMode');
        if (typeof fn === 'function') {
            return fn();
        }
        return {
            isEditorHidden: false,
            isFullscreen: false,
            isVerticalMode: false,
            showAuxiliaryText: Boolean(this.settings?.renderSurroundingAuxiliaryText)
        };
    }

    /**
     * 取得目前專案與譜面的統一唯讀快照（供同步與擴充門面使用）
     * @returns {{ projectId: string|null, title: string, artist: string, musicDelay: number, selectedDifficulty: number, fumen: string, fullMaidata: string, hasAudio: boolean, hasImage: boolean, hasVideo: boolean }}
     */
    getProjectSnapshot() {
        const fn = this.services.get('getProjectSnapshot');
        if (typeof fn === 'function') {
            return fn();
        }
        return {
            projectId: null,
            title: '',
            artist: '',
            musicDelay: 0,
            selectedDifficulty: 3,
            fumen: '',
            fullMaidata: '',
            hasAudio: false,
            hasImage: false,
            hasVideo: false
        };
    }

    /**
     * 按需取得目前專案的媒體原始檔（避免未用到影片時預載大量資料）
     * @param {'audio'|'image'|'video'} type
     * @returns {Blob|File|string|null}
     */
    getProjectAsset(type) {
        if (!['audio', 'image', 'video'].includes(type)) {
            return null;
        }
        const fn = this.services.get('getProjectAsset');
        return typeof fn === 'function' ? (fn(type) ?? null) : null;
    }
}

export const appContext = new AppContext();
