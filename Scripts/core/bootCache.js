/**
 * @file bootCache.js
 * @description 首屏初始化專用的輕量級 localStorage 快取管理模組
 * 僅保存首屏渲染前必須同步讀取的語系、主題模式、自訂配色與編輯模式狀態。
 */

export const BOOT_PREFS_KEY = 'wmcx_boot_prefs';
export const BOOT_I18N_KEY = 'wmcx_boot_i18n';
export const LEGACY_LANG_KEY = 'simai_lang';
export const LEGACY_SETTINGS_BACKUP_KEY = 'simai_settings_backup';

export const VALID_BOOT_LANGS = ['auto', 'zh-TW', 'zh-CN', 'en', 'ja', 'ko'];
export const VALID_BOOT_THEME_MODES = ['dark', 'light', 'auto'];
export const VALID_BOOT_DISPLAY_MODES = ['simai', 'visual'];

export const DEFAULT_BOOT_PREFS = {
    lang: 'auto',
    themeMode: 'dark',
    accentColor: '#4499ee',
    displayMode: 'simai',
    syntaxColors: null,
};

function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getStorage() {
    try {
        if (typeof localStorage !== 'undefined') {
            return localStorage;
        }
    } catch (_) { }
    return null;
}

/**
 * 驗證並標準化語系設定值
 * @param {any} raw
 * @returns {string|null}
 */
export function normalizeBootLang(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const matched = VALID_BOOT_LANGS.find((code) => code.toLowerCase() === trimmed.toLowerCase());
    return matched || null;
}

/**
 * 驗證並標準化主題模式
 * @param {any} raw
 * @returns {'dark'|'light'|'auto'|null}
 */
export function normalizeBootThemeMode(raw) {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().toLowerCase();
    if (cleaned === 'system') return 'auto';
    return VALID_BOOT_THEME_MODES.includes(cleaned) ? cleaned : null;
}

/**
 * 驗證並標準化十六進位色碼
 * @param {any} raw
 * @returns {string|null}
 */
export function normalizeBootHexColor(raw) {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
        return `#${cleaned.split('').map((ch) => ch + ch).join('').toLowerCase()}`;
    }
    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
        return `#${cleaned.toLowerCase()}`;
    }
    return null;
}

/**
 * 驗證並標準化編輯模式
 * @param {any} raw
 * @returns {'simai'|'visual'|null}
 */
export function normalizeBootDisplayMode(raw) {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().toLowerCase();
    return VALID_BOOT_DISPLAY_MODES.includes(cleaned) ? cleaned : null;
}

/**
 * 過濾並標準化語法高亮配色物件
 * @param {any} raw
 * @returns {Record<string, string>|null}
 */
export function sanitizeSyntaxColors(raw) {
    if (!isPlainObject(raw)) return null;
    const out = {};
    let count = 0;
    for (const [key, val] of Object.entries(raw)) {
        if (!key || typeof key !== 'string') continue;
        const hex = normalizeBootHexColor(val);
        if (hex) {
            out[key] = hex;
            count++;
        }
    }
    return count > 0 ? out : null;
}

function readJsonFromStorage(storage, key) {
    if (!storage) return null;
    try {
        const raw = storage.getItem(key);
        if (!raw || typeof raw !== 'string') return null;
        const parsed = JSON.parse(raw);
        return isPlainObject(parsed) ? parsed : null;
    } catch (_) {
        return null;
    }
}

/**
 * 同步讀取首屏輕量偏好快取，缺失或損毀時回退舊鍵與安全預設值
 * @returns {{ lang: string, themeMode: 'dark'|'light'|'auto', accentColor: string, displayMode: 'simai'|'visual', syntaxColors: Record<string, string>|null }}
 */
export function readBootPrefs() {
    const result = {
        ...DEFAULT_BOOT_PREFS,
        syntaxColors: null,
    };
    const storage = getStorage();
    if (!storage) return result;

    const primary = readJsonFromStorage(storage, BOOT_PREFS_KEY);
    let legacyLang = null;
    try {
        legacyLang = normalizeBootLang(storage.getItem(LEGACY_LANG_KEY));
    } catch (_) { }

    const needsLegacyBackup = !primary
        || normalizeBootLang(primary.lang) === null
        || normalizeBootThemeMode(primary.themeMode) === null
        || normalizeBootHexColor(primary.accentColor) === null
        || normalizeBootDisplayMode(primary.displayMode) === null
        || !('syntaxColors' in primary);

    const legacyBackup = needsLegacyBackup ? readJsonFromStorage(storage, LEGACY_SETTINGS_BACKUP_KEY) : null;

    const resolvedLang = normalizeBootLang(primary?.lang)
        ?? legacyLang
        ?? normalizeBootLang(legacyBackup?.lang)
        ?? DEFAULT_BOOT_PREFS.lang;

    const resolvedThemeMode = normalizeBootThemeMode(primary?.themeMode)
        ?? normalizeBootThemeMode(legacyBackup?.themeMode)
        ?? DEFAULT_BOOT_PREFS.themeMode;

    const resolvedAccentColor = normalizeBootHexColor(primary?.accentColor)
        ?? normalizeBootHexColor(legacyBackup?.accentColor)
        ?? DEFAULT_BOOT_PREFS.accentColor;

    const resolvedDisplayMode = normalizeBootDisplayMode(primary?.displayMode)
        ?? normalizeBootDisplayMode(legacyBackup?.displayMode)
        ?? DEFAULT_BOOT_PREFS.displayMode;

    let resolvedSyntaxColors = null;
    if (primary && 'syntaxColors' in primary) {
        resolvedSyntaxColors = primary.syntaxColors === null ? null : sanitizeSyntaxColors(primary.syntaxColors);
    } else if (legacyBackup?.syntaxColors) {
        resolvedSyntaxColors = sanitizeSyntaxColors(legacyBackup.syntaxColors);
    }

    result.lang = resolvedLang;
    result.themeMode = resolvedThemeMode;
    result.accentColor = resolvedAccentColor;
    result.displayMode = resolvedDisplayMode;
    result.syntaxColors = resolvedSyntaxColors;

    return result;
}

/**
 * 部分更新並寫入首屏輕量偏好快取
 * @param {Object} [patch={}]
 * @returns {{ lang: string, themeMode: 'dark'|'light'|'auto', accentColor: string, displayMode: 'simai'|'visual', syntaxColors: Record<string, string>|null }}
 */
export function writeBootPrefs(patch = {}) {
    const current = readBootPrefs();
    const next = {
        ...current,
        syntaxColors: current.syntaxColors ? { ...current.syntaxColors } : null,
    };

    if (isPlainObject(patch)) {
        if ('lang' in patch) {
            const lang = normalizeBootLang(patch.lang);
            if (lang) next.lang = lang;
        }
        if ('themeMode' in patch) {
            const themeMode = normalizeBootThemeMode(patch.themeMode);
            if (themeMode) next.themeMode = themeMode;
        }
        if ('accentColor' in patch) {
            const accentColor = normalizeBootHexColor(patch.accentColor);
            if (accentColor) next.accentColor = accentColor;
        }
        if ('displayMode' in patch) {
            const displayMode = normalizeBootDisplayMode(patch.displayMode);
            if (displayMode) next.displayMode = displayMode;
        }
        if ('syntaxColors' in patch) {
            next.syntaxColors = patch.syntaxColors === null ? null : sanitizeSyntaxColors(patch.syntaxColors);
        }
    }

    const storage = getStorage();
    if (storage) {
        try {
            storage.setItem(BOOT_PREFS_KEY, JSON.stringify(next));
        } catch (_) { }
    }

    return next;
}

/**
 * 從完整設定物件同步首屏所需欄位至輕量快取
 * @param {Object} settingsObj
 * @param {Object} [options={}]
 * @param {string} [options.lang]
 * @param {boolean} [options.resetMissing=false]
 * @returns {Object}
 */
export function syncBootPrefsFromSettings(settingsObj, options = {}) {
    const resetMissing = Boolean(options.resetMissing);
    if (!isPlainObject(settingsObj)) {
        return resetMissing ? writeBootPrefs({ ...DEFAULT_BOOT_PREFS, syntaxColors: null }) : readBootPrefs();
    }
    const patch = {};
    const langCandidate = options.lang !== undefined ? options.lang : settingsObj.lang;
    const normalizedLang = normalizeBootLang(langCandidate);
    if (normalizedLang) {
        patch.lang = normalizedLang;
    } else if (resetMissing) {
        patch.lang = DEFAULT_BOOT_PREFS.lang;
    }

    const normalizedThemeMode = normalizeBootThemeMode(settingsObj.themeMode);
    if (normalizedThemeMode) {
        patch.themeMode = normalizedThemeMode;
    } else if (resetMissing) {
        patch.themeMode = DEFAULT_BOOT_PREFS.themeMode;
    }

    const normalizedAccent = normalizeBootHexColor(settingsObj.accentColor);
    if (normalizedAccent) {
        patch.accentColor = normalizedAccent;
    } else if (resetMissing) {
        patch.accentColor = DEFAULT_BOOT_PREFS.accentColor;
    }

    const normalizedDisplayMode = normalizeBootDisplayMode(settingsObj.displayMode);
    if (normalizedDisplayMode) {
        patch.displayMode = normalizedDisplayMode;
    } else if (resetMissing) {
        patch.displayMode = DEFAULT_BOOT_PREFS.displayMode;
    }

    if ('syntaxColors' in settingsObj) {
        patch.syntaxColors = settingsObj.syntaxColors === null ? null : sanitizeSyntaxColors(settingsObj.syntaxColors);
    } else if (resetMissing) {
        patch.syntaxColors = null;
    }

    return writeBootPrefs(patch);
}

/**
 * 讀取首屏 DOM 翻譯字典快取
 * @param {string} expectedLang
 * @returns {Record<string, string>|null}
 */
export function readBootI18nCache(expectedLang) {
    const targetLang = normalizeBootLang(expectedLang);
    if (!targetLang || targetLang === 'auto') return null;

    const storage = getStorage();
    const parsed = readJsonFromStorage(storage, BOOT_I18N_KEY);
    if (!parsed || parsed.lang !== targetLang || !isPlainObject(parsed.dict)) {
        return null;
    }

    const cleanDict = {};
    for (const [k, v] of Object.entries(parsed.dict)) {
        if (typeof k === 'string' && typeof v === 'string' && v !== '') {
            cleanDict[k] = v;
        }
    }
    return Object.keys(cleanDict).length > 0 ? cleanDict : null;
}

/**
 * 寫入首屏 DOM 翻譯字典快取
 * @param {string} lang
 * @param {Record<string, string>} dict
 */
export function writeBootI18nCache(lang, dict) {
    const targetLang = normalizeBootLang(lang);
    if (!targetLang || targetLang === 'auto' || !isPlainObject(dict)) return;

    const cleanDict = {};
    for (const [k, v] of Object.entries(dict)) {
        if (typeof k === 'string' && typeof v === 'string' && v !== '') {
            cleanDict[k] = v;
        }
    }

    const existingDict = readBootI18nCache(targetLang);
    const mergedDict = existingDict ? { ...existingDict, ...cleanDict } : cleanDict;

    const storage = getStorage();
    if (!storage) return;
    try {
        storage.setItem(BOOT_I18N_KEY, JSON.stringify({
            lang: targetLang,
            dict: mergedDict,
        }));
    } catch (err) {
        console.warn('[bootCache] 寫入語系快取失敗:', err);
    }
}

/**
 * 掃描目前 DOM 樹上靜態翻譯屬性並擷取對應鍵值子集
 * @param {(key: string) => any} resolverFn
 * @returns {Record<string, string>}
 */
export function extractDomI18nSubset(resolverFn) {
    const subset = {};
    if (typeof document === 'undefined' || typeof resolverFn !== 'function') {
        return subset;
    }

    const keys = new Set();
    const attrs = ['data-i18n', 'data-i18n-title', 'data-i18n-aria-label', 'data-i18n-placeholder'];
    const elements = document.querySelectorAll('[data-i18n], [data-i18n-title], [data-i18n-aria-label], [data-i18n-placeholder]');
    elements.forEach((el) => {
        for (const attr of attrs) {
            const key = el.getAttribute(attr);
            if (key) keys.add(key);
        }
    });

    for (const key of keys) {
        try {
            const val = resolverFn(key);
            if (typeof val === 'string' && val !== '' && val !== key) {
                subset[key] = val;
            }
        } catch (_) { }
    }

    return subset;
}
