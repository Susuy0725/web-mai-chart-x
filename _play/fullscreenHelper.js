/**
 * 偵測目前是否為 Apple 觸控裝置（含 iPhone、iPad、iPod 與桌面 UA 模式下的 iPadOS Safari）。
 * WebKit 在 iOS/iPadOS 原生全螢幕模式下會將快速連續觸控誤判為「在全螢幕下輸入（假鍵盤釣魚）」而彈出系統警告，
 * 因此需改用頁面內沉浸滿版模式或 PWA Standalone 模式以維持順暢遊玩。
 *
 * @param {Navigator | undefined | null} nav
 * @returns {boolean}
 */
export function isAppleTouchDevice(nav = typeof navigator !== 'undefined' ? navigator : null) {
    if (!nav) return false;
    const ua = String(nav.userAgent || '');
    if (/iPad|iPhone|iPod/i.test(ua)) return true;

    const platform = String(nav.platform || '');
    const maxTouchPoints = Number(nav.maxTouchPoints || 0);
    return maxTouchPoints > 1 && (/Macintosh/i.test(ua) || platform === 'MacIntel');
}

/**
 * 偵測目前是否正以主畫面 PWA（Standalone / Fullscreen display-mode）執行。
 *
 * @param {Window | undefined | null} win
 * @param {Navigator | undefined | null} nav
 * @returns {boolean}
 */
export function isStandaloneDisplayMode(
    win = typeof window !== 'undefined' ? window : null,
    nav = typeof navigator !== 'undefined' ? navigator : null
) {
    if (nav && nav.standalone === true) return true;
    if (!win || typeof win.matchMedia !== 'function') return false;
    return !!(
        win.matchMedia('(display-mode: standalone)')?.matches
        || win.matchMedia('(display-mode: fullscreen)')?.matches
    );
}

/**
 * 判斷目前環境在點擊「全螢幕」時是否應改用頁面內沉浸滿版模式，
 * 避免觸發 iOS/iPadOS Safari 的原生全螢幕防誤觸系統彈窗，或在已處於 Standalone 模式時多餘呼叫 Fullscreen API。
 *
 * @param {Window | undefined | null} win
 * @param {Navigator | undefined | null} nav
 * @returns {boolean}
 */
export function shouldUseImmersiveFullscreenFallback(
    win = typeof window !== 'undefined' ? window : null,
    nav = typeof navigator !== 'undefined' ? navigator : null
) {
    return isAppleTouchDevice(nav) || isStandaloneDisplayMode(win, nav);
}

/**
 * 判斷目前是否處於原生瀏覽器全螢幕模式。
 *
 * @param {Document | undefined | null} doc
 * @returns {boolean}
 */
export function isNativeFullscreenActive(doc = typeof document !== 'undefined' ? document : null) {
    if (!doc) return false;
    return !!(doc.fullscreenElement || doc.webkitFullscreenElement || doc.msFullscreenElement);
}
