/**
 * @file dom.js
 * @description 精簡 DOM 建構工具，取代「createElement 後逐行指派屬性」的樣板程式。
 */

const ATTRIBUTE_KEYS = new Set(['role', 'translate', 'tabindex', 'for', 'inputmode', 'autocomplete', 'spellcheck', 'draggable']);

/**
 * 建立元素並依序套用屬性：含連字號（aria-*、data-* 等）或列於 ATTRIBUTE_KEYS 的鍵以 setAttribute 設定，其餘直接指派為 DOM 屬性。
 * @param {string} tag
 * @param {Record<string, any>} [props]
 * @returns {HTMLElement}
 */
export function buildEl(tag, props = null) {
    const node = document.createElement(tag);
    if (props) {
        for (const key in props) {
            if (key.includes('-') || ATTRIBUTE_KEYS.has(key)) {
                node.setAttribute(key, props[key]);
            } else {
                node[key] = props[key];
            }
        }
    }
    return node;
}

let activeFileInput = null;

/**
 * 開啟系統檔案選擇器，選好檔案後以陣列回傳。
 * 選擇期間須持有 input 的參照：未掛載於頁面的 input 可能在選擇器開啟時被瀏覽器回收，選好的檔案便無聲遺失。
 * @param {Record<string, any>} props - input 屬性，例如 accept、multiple、webkitdirectory
 * @param {(files: File[]) => any} onPick
 */
export function openFilePicker(props, onPick) {
    const input = buildEl('input', { ...props, type: 'file' });
    const release = () => {
        if (activeFileInput === input) activeFileInput = null;
    };
    input.addEventListener('change', () => {
        release();
        const files = Array.from(input.files);
        if (files.length > 0) onPick(files);
    });
    input.addEventListener('cancel', release);
    activeFileInput = input;
    input.click();
}

/**
 * 將背景影片設定為行內靜音播放，並阻擋 iOS 等平台自動進入原生全螢幕或子母畫面
 * @param {HTMLVideoElement} video
 * @param {{ blockFullscreen?: boolean }} [options] blockFullscreen 為 false 時僅設定屬性、不掛全螢幕攔截事件
 */
export function configureInlineVideo(video, { blockFullscreen = true } = {}) {
    if (!video) return;
    video.playsInline = true;
    video.defaultMuted = true;
    video.muted = true;
    for (const attr of ['playsinline', 'webkit-playsinline', 'x5-playsinline', 'disablePictureInPicture', 'disableRemotePlayback']) {
        video.setAttribute(attr, '');
    }
    if (!blockFullscreen) return;
    video.addEventListener('webkitbeginfullscreen', (e) => {
        e.preventDefault();
        try {
            if (typeof video.webkitExitFullscreen === 'function') {
                video.webkitExitFullscreen();
            }
        } catch (_) { }
    });
    video.addEventListener('webkitpresentationmodechanged', () => {
        if (video.webkitPresentationMode === 'fullscreen' && typeof video.webkitSetPresentationMode === 'function') {
            video.webkitSetPresentationMode('inline');
        }
    });
}

/**
 * 目前文件是否套用亮色主題（供渲染器以注入方式取得，避免渲染器直接讀取 DOM）
 * @returns {boolean}
 */
export function isDocumentLightTheme() {
    return document.documentElement?.dataset?.theme === 'light';
}

/**
 * 主播放鍵是否處於播放中狀態
 * @returns {boolean}
 */
export function isMainPlaybackActive() {
    return document.querySelector('[data-buttonAction="play/pause"]')?.dataset.playing === 'true';
}
