import { getSkinCandidateUrls, skinAliases } from '../core/skinConfig.js';

export const DEFAULT_SKIN_BASE_URL = new URL('../../Skin/', import.meta.url).href;
export const DEFAULT_FONT_BASE_URL = new URL('../../Fonts/', import.meta.url).href;

// 核心渲染素材（首屏 Canvas 必備打擊元件，優先載入以大幅加速 LCP）
export const CORE_IMAGE_KEYS = [
    'no_image',
    'outline',
    'tap', 'tap_break', 'tap_each', 'tap_ex',
    'NormalArc', 'BreakArc', 'EachArc', 'SlideArc',
    'EachLine1', 'EachLine2', 'EachLine3', 'EachLine4',
    'hold', 'hold_break', 'hold_each', 'hold_ex',
    'hold_break_on', 'hold_each_on', 'hold_on', 'hold_off',
    'Hold_End', 'Hold_Break_End', 'Hold_Each_End',
    'touch', 'touch_each', 'touch_break', 'touch_point', 'touch_point_each', 'touch_break_point',
    'touch_border_2', 'touch_border_3', 'touch_border_2_each', 'touch_border_3_each', 'touch_break_border_2', 'touch_break_border_3',
    'star', 'star_pink', 'star_break', 'star_each', 'star_ex',
    'slide', 'slide_each', 'slide_break',
    'touchhold_0', 'touchhold_1', 'touchhold_2', 'touchhold_3', 'touchhold_border',
    'touchhold_break_0', 'touchhold_break_1', 'touchhold_break_2', 'touchhold_break_3', 'touchhold_break_border',
    'touch_just', 'touchhold_off',
    'judge_text_good', 'judge_text_miss', 'judge_text_great',
    'judge_text_perfect', 'judge_text_normal', 'judge_text_break',
    'judge_text_cPerfect_break', 'judge_text_perfect_break',
    'fast', 'late',
    // Slide 專屬 JUST 判定素材
    'just_curv_l', 'just_curv_l_p', 'just_curv_l_fast_gd', 'just_curv_l_fast_gr', 'just_curv_l_late_gd', 'just_curv_l_late_gr',
    'just_curv_r', 'just_curv_r_p', 'just_curv_r_fast_gd', 'just_curv_r_fast_gr', 'just_curv_r_late_gd', 'just_curv_r_late_gr',
    'just_str_l', 'just_str_l_p', 'just_str_l_fast_gd', 'just_str_l_fast_gr', 'just_str_l_late_gd', 'just_str_l_late_gr',
    'just_str_r', 'just_str_r_p', 'just_str_r_fast_gd', 'just_str_r_fast_gr', 'just_str_r_late_gd', 'just_str_r_late_gr',
    'just_wifi_d', 'just_wifi_d_p', 'just_wifi_d_fast_gd', 'just_wifi_d_fast_gr', 'just_wifi_d_late_gd', 'just_wifi_d_late_gr',
    'just_wifi_u', 'just_wifi_u_p', 'just_wifi_u_fast_gd', 'just_wifi_u_fast_gr', 'just_wifi_u_late_gd', 'just_wifi_u_late_gr',
    // Slide 專屬 MISS 判定素材
    'miss_curv_l', 'miss_curv_r', 'miss_str_l', 'miss_str_r', 'miss_wifi_d', 'miss_wifi_u'
];

// 次要/特殊素材（WiFi 連續動畫幀、地雷、雙押星等，可由背景非同步載入不阻塞首屏）
export const SECONDARY_IMAGE_KEYS = [
    'tap_mine', 'tap_break_mine', 'MineArc',
    'hold_mine', 'hold_mine_on', 'hold_break_mine', 'hold_break_mine_on', 'Hold_Mine_End',
    'touch_mine', 'touch_point_mine', 'touch_border_2_mine', 'touch_border_3_mine',
    'touch_break_mine', 'touch_break_point_mine', 'touch_break_mine_border_2', 'touch_break_mine_border_3',
    'star_mine', 'star_break_mine', 'star_double', 'star_pink_double', 'star_break_double', 'star_each_double', 'star_ex_double', 'star_mine_double', 'star_break_double_mine',
    'slide_mine', 'slide_break_mine',
    'ColorBall', 'HexEffect', 'HoldEffect', 'StarEffect', 'TouchEffparts_01', 'TouchEffparts_02',
    'touchhold_0_mine', 'touchhold_1_mine', 'touchhold_2_mine', 'touchhold_3_mine', 'touchhold_border_mine', 'touchhold_break_mine'
];

export const WIFI_PREFIXES = ['wifi_', 'wifi_break_', 'wifi_each_', 'wifi_mine_'];

async function defaultDecodeBlob(blob, key, { cache = null, cacheKey = null } = {}) {
    if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        return await new Promise((resolve, reject) => {
            const img = new Image();
            const objUrl = URL.createObjectURL(blob);
            img.onload = () => {
                // 不在 onload 立即 revokeObjectURL，以相容外部 DOM 元件直接讀取 img.src
                // 透過 img.decode() 在背景執行緒預先完成像素解碼，避免首次繪製時在 RAF 主執行緒觸發 Decode Image 卡頓
                if (typeof img.decode === 'function') {
                    img.decode().catch(() => { }).finally(() => resolve(img));
                } else {
                    resolve(img);
                }
            };
            img.onerror = async () => {
                URL.revokeObjectURL(objUrl);
                if (cache && cacheKey && typeof cache.delete === 'function') {
                    await Promise.resolve(cache.delete(cacheKey)).catch(() => { });
                }
                reject(new Error(`Failed to decode image blob for key: ${key}`));
            };
            img.src = objUrl;
        });
    }
    if (typeof createImageBitmap === 'function') {
        return await createImageBitmap(blob);
    }
    throw new Error(`No image decoder available for key "${key}"; provide options.decodeBlob`);
}

async function fetchSkinAssetWithCache(candidateUrls, key, {
    skinName = 'Default',
    fetchImpl,
    decodeBlob,
    cache = null,
    legacyFallbackCacheKeys = false,
}) {
    const cacheKey = `img_cache_skin_${skinName}_${key}`;

    if (cache && typeof cache.get === 'function') {
        let blob = await Promise.resolve(cache.get(cacheKey)).catch(() => null);
        if (!blob && legacyFallbackCacheKeys && skinName === 'Default') {
            blob = await Promise.resolve(cache.get(`img_cache_skin_${key}`)).catch(() => null);
        }

        if (blob && blob.type && !blob.type.startsWith('image/')) {
            if (typeof cache.delete === 'function') {
                await Promise.resolve(cache.delete(cacheKey)).catch(() => { });
            }
            blob = null;
        }

        if (blob) {
            try {
                return await decodeBlob(blob, key, { cache, cacheKey });
            } catch {
                blob = null;
            }
        }
    }

    if (typeof fetchImpl !== 'function') {
        throw new Error(`No fetch implementation available while loading skin key "${key}"`);
    }

    let lastError = null;
    for (const url of candidateUrls) {
        try {
            const response = await fetchImpl(url);
            if (!response || !response.ok) continue;
            const contentType = response.headers?.get?.('content-type');
            if (contentType && contentType.includes('text/html')) continue;
            const blob = await response.blob();
            const decoded = await decodeBlob(blob, key, { cache, cacheKey });
            if (cache && typeof cache.set === 'function') {
                await Promise.resolve(cache.set(cacheKey, blob)).catch(() => { });
            }
            return decoded;
        } catch (err) {
            lastError = err;
        }
    }

    throw lastError || new Error(`All candidate skin URLs failed for ${key}`);
}

/**
 * 跨環境皮膚素材載入器（支援瀏覽器主線程、CDN ESM、Web Worker 與自訂 fetch / 解碼 / 快取注入）。
 * @param {Object} [options]
 * @param {string} [options.baseUrl] 皮膚根目錄 URL（末尾可不帶 /）
 * @param {string} [options.skinName='Default'] 皮膚名稱
 * @param {Function|null} [options.onProgress=null] 進度回調 `(percent, key)`
 * @param {'background'|'eager'|'none'} [options.loadSecondary='background'] 次要素材載入模式
 * @param {Function|null} [options.fetchImpl=null] 自訂 fetch 實作
 * @param {Function|null} [options.decodeBlob=null] 自訂 Blob 解碼器
 * @param {{get?:Function,set?:Function,delete?:Function}|null} [options.cache=null] 可選外部 Blob 快取
 * @param {boolean} [options.legacyFallbackCacheKeys=false] 是否相容 Default 舊版 IndexedDB 快取鍵
 * @returns {Promise<Record<string, any>>}
 */
export async function loadSkinImages({
    baseUrl = DEFAULT_SKIN_BASE_URL,
    skinName = 'Default',
    onProgress = null,
    loadSecondary = 'background',
    fetchImpl = null,
    decodeBlob = null,
    cache = null,
    legacyFallbackCacheKeys = false,
} = {}) {
    const resolvedBaseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const activeFetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    const activeDecode = decodeBlob || defaultDecodeBlob;
    const images = {};

    const totalCore = CORE_IMAGE_KEYS.length;
    let loadedCore = 0;

    const report = (key) => {
        loadedCore++;
        if (onProgress) onProgress((loadedCore / totalCore) * 100, key);
    };

    const registerImgWithAliases = (key, img) => {
        images[key] = img;
        const alias = skinAliases[key];
        if (alias && !images[alias]) images[alias] = img;
    };

    const loadKey = async (key) => {
        const candidates = getSkinCandidateUrls(key, resolvedBaseUrl, skinName);
        return await fetchSkinAssetWithCache(candidates, key, {
            skinName,
            fetchImpl: activeFetch,
            decodeBlob: activeDecode,
            cache,
            legacyFallbackCacheKeys,
        });
    };

    const coreQueue = CORE_IMAGE_KEYS.map(async (key) => {
        try {
            const img = await loadKey(key);
            if (img) registerImgWithAliases(key, img);
        } catch (err) {
            console.warn(`[資源缺失] 無法載入 ${key}:`, err);
        } finally {
            report(key);
        }
    });

    await Promise.all(coreQueue);

    if (loadSecondary !== 'none') {
        const secondaryKeys = [
            ...SECONDARY_IMAGE_KEYS,
            ...WIFI_PREFIXES.flatMap(prefix => Array.from({ length: 11 }, (_, i) => `${prefix}${i}`))
        ];

        const loadSecondaryBatches = async () => {
            const batchSize = 6;
            for (let i = 0; i < secondaryKeys.length; i += batchSize) {
                const batch = secondaryKeys.slice(i, i + batchSize);
                await Promise.all(batch.map(async (key) => {
                    try {
                        const img = await loadKey(key);
                        if (img) registerImgWithAliases(key, img);
                    } catch (err) {
                        console.warn(`[背景資源缺失] 無法載入 ${key}:`, err);
                    }
                }));
            }
        };

        if (loadSecondary === 'eager') {
            await loadSecondaryBatches();
        } else {
            loadSecondaryBatches();
        }
    }

    return images;
}

/**
 * 可選字型載入輔助：供獨立嵌入頁面預載 combo / mono / title 字型。
 * 若環境無 FontFace 或 document.fonts，安全回傳 false。
 * @param {string} [fontBaseUrl]
 * @returns {Promise<FontFace[]|false>}
 */
export async function loadRendererFonts(fontBaseUrl = DEFAULT_FONT_BASE_URL) {
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
        return false;
    }
    const base = fontBaseUrl.endsWith('/') ? fontBaseUrl : `${fontBaseUrl}/`;
    const specs = [
        ['combo', `${base}Inter.ttf`],
        ['mono', `${base}ShareTechMono-Regular.ttf`],
        ['title', `${base}FOT-NewRodin Pro B.otf`],
        ['ending', `${base}Audiowide-Regular.ttf`],
    ];
    const loaded = [];
    for (const [family, url] of specs) {
        try {
            const face = new FontFace(family, `url("${encodeURI(url)}")`);
            const ready = await face.load();
            document.fonts.add(ready);
            loaded.push(ready);
        } catch (err) {
            console.warn(`[字型載入失敗] ${family}:`, err);
        }
    }
    return loaded;
}
