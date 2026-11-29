/**
 * @file settingsSync.js
 * @description 主編輯器與 Play 模式跨分頁即時設定同步與安全合併輔助模組
 */

const SETTINGS_SYNC_CHANNEL = 'wmc_settings_sync';
const SETTINGS_BACKUP_KEY = 'simai_settings_backup';

function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function areSettingsValuesEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (!areSettingsValuesEqual(a[i], b[i])) return false;
        }
        return true;
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) return false;
        for (const k of keysA) {
            if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
            if (!areSettingsValuesEqual(a[k], b[k])) return false;
        }
        return true;
    }
    return false;
}

function cloneSettingValue(value) {
    if (Array.isArray(value)) {
        return value.map(cloneSettingValue);
    }
    if (isPlainObject(value)) {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            out[k] = cloneSettingValue(v);
        }
        return out;
    }
    return value;
}

/**
 * 將外部來源的設定物件套用至目標 settings 參考，並回傳實際發生變動的鍵清單
 * @param {Object} targetSettings
 * @param {Object} incomingSettings
 * @param {Object} [options={}]
 * @param {string[]} [options.excludeKeys=[]]
 * @returns {string[]}
 */
export function applySyncedSettingsPatch(targetSettings, incomingSettings, { excludeKeys = [] } = {}) {
    if (!targetSettings || !incomingSettings || typeof incomingSettings !== 'object') return [];
    const excluded = new Set(excludeKeys);
    const changedKeys = [];

    for (const [key, nextVal] of Object.entries(incomingSettings)) {
        if (excluded.has(key)) continue;
        if (nextVal === undefined || typeof nextVal === 'function') continue;

        const prevVal = targetSettings[key];
        if (areSettingsValuesEqual(prevVal, nextVal)) continue;

        if (isPlainObject(nextVal) && isPlainObject(prevVal)) {
            for (const oldK of Object.keys(prevVal)) {
                if (!(oldK in nextVal)) {
                    delete prevVal[oldK];
                }
            }
            for (const [nk, nv] of Object.entries(nextVal)) {
                prevVal[nk] = cloneSettingValue(nv);
            }
        } else {
            targetSettings[key] = cloneSettingValue(nextVal);
        }
        changedKeys.push(key);
    }

    return changedKeys;
}

/**
 * 建立主設定與 Play 設定之間的跨分頁即時同步器（BroadcastChannel + localStorage storage 事件雙通道）
 * @param {Object} [options={}]
 * @param {(incomingSettings: Object, meta: Object) => void} [options.onReceive]
 * @param {string} [options.channelName='wmc_settings_sync']
 * @param {string} [options.backupKey='simai_settings_backup']
 * @returns {{ broadcast: (settingsObj: Object) => void, close: () => void, instanceId: string }}
 */
export function createSettingsSync({
    onReceive = null,
    channelName = SETTINGS_SYNC_CHANNEL,
    backupKey = SETTINGS_BACKUP_KEY,
} = {}) {
    const instanceId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    let lastHandledPayload = '';
    let channel = null;

    const dispatchIncoming = (rawOrObj, meta = {}) => {
        if (typeof onReceive !== 'function') return;
        let parsed = rawOrObj;
        let payloadStr = '';
        if (typeof rawOrObj === 'string') {
            payloadStr = rawOrObj;
            try {
                parsed = JSON.parse(rawOrObj);
            } catch (_) {
                return;
            }
        } else if (rawOrObj && typeof rawOrObj === 'object') {
            try {
                payloadStr = JSON.stringify(rawOrObj);
            } catch (_) {
                payloadStr = '';
            }
        } else {
            return;
        }
        if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length === 0) return;
        if (payloadStr && payloadStr === lastHandledPayload) return;
        if (payloadStr) lastHandledPayload = payloadStr;
        onReceive(parsed, meta);
    };

    if (typeof BroadcastChannel !== 'undefined') {
        try {
            channel = new BroadcastChannel(channelName);
            channel.addEventListener('message', (event) => {
                const msg = event?.data;
                if (!msg || msg.type !== 'settings-updated' || msg.sourceId === instanceId) return;
                dispatchIncoming(msg.settings, { via: 'broadcastChannel', sourceId: msg.sourceId });
            });
        } catch (_) {
            channel = null;
        }
    }

    const onStorage = (event) => {
        if (!event || event.key !== backupKey || !event.newValue) return;
        dispatchIncoming(event.newValue, { via: 'storage' });
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('storage', onStorage);
    }

    return {
        instanceId,
        broadcast(settingsObj) {
            if (!settingsObj || typeof settingsObj !== 'object') return;
            let serialized = '';
            let cleanObj = settingsObj;
            try {
                serialized = JSON.stringify(settingsObj);
                cleanObj = JSON.parse(serialized);
                lastHandledPayload = serialized;
            } catch (_) {
                return;
            }
            if (channel) {
                try {
                    channel.postMessage({
                        type: 'settings-updated',
                        sourceId: instanceId,
                        settings: cleanObj,
                        ts: Date.now(),
                    });
                } catch (_) { }
            }
        },
        close() {
            if (channel) {
                try { channel.close(); } catch (_) { }
                channel = null;
            }
            if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                window.removeEventListener('storage', onStorage);
            }
        },
    };
}
