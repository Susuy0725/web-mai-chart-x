/**
 * @file featureFlags.js
 * @description 開發中功能的註冊表與開關。未啟用的功能預設隱藏，切換後需重新整理才生效。
 *
 * 掛上功能：
 *   1. 在 FEATURE_FLAGS 加一筆，並以 npm run i18n 補上名稱與說明（五語系）。
 *   2. 介面元素加上 data-feature="pairSync" 與 hidden，不需寫 if。
 *   3. 快捷鍵、指令面板、自動執行等非按鈕入口，才用 isFeatureEnabled('pairSync') 判斷。
 *
 * 脫離測試（同一個 commit 內完成）：刪掉註冊表項目、data-feature 與 hidden、對應的 if 與語系文案，
 * 再執行 npm run check 抓出殘留。
 */

import { appContext } from './appContext.js';

const STORAGE_KEY = 'wmc_feature_flags';

/**
 * 項目格式：
 * {
 *     id: 'pairSync',
 *     nameKey: 'settings.featureFlags.pairSync.name',
 *     descKey: 'settings.featureFlags.pairSync.desc',
 *     expires: '2027-03-31', // 超過此日期時 npm run check 會提醒決定畢業或移除
 * }
 * @type {ReadonlyArray<{ id: string, nameKey: string, descKey: string, expires: string }>}
 */
export const FEATURE_FLAGS = Object.freeze([
    {
        id: 'flagDemo',
        nameKey: 'settings.featureFlags.flagDemo.name',
        descKey: 'settings.featureFlags.flagDemo.desc',
        expires: '2027-01-31',
    },
    {
        id: 'pairSync',
        nameKey: 'settings.featureFlags.pairSync.name',
        descKey: 'settings.featureFlags.pairSync.desc',
        expires: '2027-03-31',
    },
    {
        id: 'directEdit',
        nameKey: 'settings.featureFlags.directEdit.name',
        descKey: 'settings.featureFlags.directEdit.desc',
        expires: '2027-06-30',
    },
]);

const isRegistered = (id) => FEATURE_FLAGS.some((flag) => flag.id === id);

/** 讀取儲存值，只保留仍在註冊表內的旗標 */
function readStored() {
    const result = {};
    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
        FEATURE_FLAGS.forEach(({ id }) => {
            if (parsed?.[id] === true) result[id] = true;
        });
    } catch { }
    return result;
}

function writeStored(values) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
    } catch (err) {
        console.warn('[featureFlags] 無法儲存旗標', err);
    }
}

// 啟動時讀一次，功能端在整個頁面生命週期內看到的狀態不變
const snapshot = readStored();

/** 目前頁面是否啟用該功能 */
export function isFeatureEnabled(id) {
    if (!isRegistered(id)) {
        console.warn(`[featureFlags] 未註冊的旗標: ${id}`);
        return false;
    }
    return snapshot[id] === true;
}

/** 已儲存的開關值（可能尚未生效） */
export function getStoredFlag(id) {
    return readStored()[id] === true;
}

export function setFeatureFlag(id, on) {
    if (!isRegistered(id)) return;
    writeStored({ ...readStored(), [id]: Boolean(on) });
}

export function resetFeatureFlags() {
    writeStored({});
}

/** 是否有尚未重新整理生效的變更 */
export function hasPendingChanges() {
    const stored = readStored();
    return FEATURE_FLAGS.some(({ id }) => Boolean(stored[id]) !== Boolean(snapshot[id]));
}

/**
 * 依 data-feature 屬性顯示或隱藏元素。動態建立的介面需自行對其根節點呼叫。
 * @param {ParentNode} [root=document]
 */
export function applyFeatureVisibility(root = document) {
    root.querySelectorAll('[data-feature]').forEach((el) => {
        el.hidden = !isFeatureEnabled(el.dataset.feature);
    });
}

appContext.register('featureFlags', Object.freeze({
    isFeatureEnabled,
    getStoredFlag,
    setFeatureFlag,
    resetFeatureFlags,
    hasPendingChanges,
}));
