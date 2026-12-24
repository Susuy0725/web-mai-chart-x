/**
 * @file extensionPopover.js
 * @description 復用主程式既有 popupWindow 與表單樣式的擴充程式設定視窗。
 * 支援宣告式設定欄位渲染與按擴充識別碼隔離的設定持久化。
 */

import { popupWindow } from '../helper.js';
import { t } from '../i18n.js';
import { buildEl } from '../core/dom.js';

const STORAGE_PREFIX = 'wmcx_ext_settings_';
const memoryFallbackStore = new Map();

let currentPopupCtx = null;
let currentExtensionId = null;

function readStorage(extId) {
    const storageKey = `${STORAGE_PREFIX}${extId}`;
    try {
        if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem(storageKey);
            if (raw) return JSON.parse(raw);
        }
    } catch (err) {
        console.warn(`[ExtensionPopover] 讀取擴充 "${extId}" 設定失敗:`, err);
    }
    return memoryFallbackStore.get(storageKey) || {};
}

function writeStorage(extId, values) {
    const storageKey = `${STORAGE_PREFIX}${extId}`;
    memoryFallbackStore.set(storageKey, { ...values });
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(storageKey, JSON.stringify(values));
        }
    } catch (err) {
        console.warn(`[ExtensionPopover] 儲存擴充 "${extId}" 設定失敗:`, err);
    }
}

/**
 * 讀取並套用預設值，取得指定擴充程式的目前設定物件
 * @param {string} extId
 * @param {Array<Object>} [schema=[]]
 * @returns {Object}
 */
export function getExtensionSettings(extId, schema = []) {
    const saved = readStorage(extId);
    const result = {};
    for (const field of schema) {
        if (!field || !field.key) continue;
        result[field.key] = saved[field.key] !== undefined ? saved[field.key] : field.default;
    }
    return result;
}

function resolveI18nKey(extensionId, rawKey) {
    if (!rawKey) return '';
    if (extensionId) {
        const prefix = `ext.${extensionId}.`;
        if (!rawKey.startsWith(prefix)) {
            const scopedKey = `${prefix}${rawKey}`;
            const translated = t(scopedKey);
            if (translated && translated !== scopedKey) {
                return scopedKey;
            }
        }
    }
    return rawKey;
}

function resolveLabel(fallbackLabel, labelKey, extensionId = '') {
    const resolvedKey = resolveI18nKey(extensionId, labelKey);
    if (resolvedKey) {
        const translated = t(resolvedKey);
        if (translated && translated !== resolvedKey) {
            return translated;
        }
    }
    return fallbackLabel || '';
}

/**
 * 復用系統既有 popupWindow 開啟擴充程式設定視窗
 * @param {Object} options
 * @param {string} options.extensionId
 * @param {string} [options.title]
 * @param {Array<Object>} [options.schema=[]]
 * @param {HTMLElement|null} [options.anchorEl=null] 保留參數相容性
 * @param {Function} [options.onChange]
 * @returns {{ close: Function, getValues: Function }}
 */
export function openExtensionPopover(options) {
    const {
        extensionId,
        title,
        schema = [],
        onChange = null
    } = options || {};

    if (!extensionId) {
        throw new TypeError('[ExtensionPopover] 缺少 extensionId');
    }

    if (currentPopupCtx && !currentPopupCtx.isClosed) {
        currentPopupCtx.close();
    }

    const values = getExtensionSettings(extensionId, schema);
    const container = buildEl('div', { className: 'popup-settings-container' });

    const inputRefs = [];

    for (const field of schema) {
        if (!field || !field.key) continue;

        const row = buildEl('div', { className: 'popup-setting-row' });
        const inputId = `ext-pop-${extensionId}-${field.key}`;
        const resolvedLabelKey = resolveI18nKey(extensionId, field.labelKey);
        const labelText = resolveLabel(field.label || field.key, resolvedLabelKey);
        const fieldType = field.type || 'string';

        let control;

        if (fieldType === 'boolean') {
            const wrapper = buildEl('label', { className: 'popup-setting-wrapper', 'for': inputId });

            const textSpan = buildEl('span', { className: 'popup-setting-text' });
            if (resolvedLabelKey) textSpan.setAttribute('data-i18n', resolvedLabelKey);
            textSpan.textContent = labelText;

            control = document.createElement('input');
            control.type = 'checkbox';
            control.className = 'popup-setting-checkbox';
            control.id = inputId;
            control.checked = Boolean(values[field.key]);
            control.addEventListener('change', () => {
                values[field.key] = control.checked;
                writeStorage(extensionId, values);
                if (typeof onChange === 'function') onChange(field.key, values[field.key], { ...values });
            });

            wrapper.append(textSpan, control);
            row.appendChild(wrapper);
        } else {
            const labelEl = buildEl('label', { className: 'popup-setting-label', 'for': inputId });
            if (resolvedLabelKey) labelEl.setAttribute('data-i18n', resolvedLabelKey);
            labelEl.textContent = labelText;

            if (fieldType === 'select' && Array.isArray(field.options)) {
                control = document.createElement('select');
                control.id = inputId;
                control.className = 'popup-setting-dropdown';
                for (const opt of field.options) {
                    const resolvedOptLabelKey = resolveI18nKey(extensionId, opt.labelKey);
                    const optEl = buildEl('option', { value: String(opt.value) });
                    if (resolvedOptLabelKey) optEl.setAttribute('data-i18n', resolvedOptLabelKey);
                    optEl.textContent = resolveLabel(opt.label ?? opt.value, resolvedOptLabelKey);
                    if (String(values[field.key]) === String(opt.value)) {
                        optEl.selected = true;
                    }
                    control.appendChild(optEl);
                }
                control.addEventListener('change', () => {
                    values[field.key] = control.value;
                    writeStorage(extensionId, values);
                    if (typeof onChange === 'function') onChange(field.key, values[field.key], { ...values });
                });
                row.append(labelEl, control);
            } else if (fieldType === 'number') {
                control = document.createElement('input');
                control.type = 'number';
                control.id = inputId;
                control.className = 'popup-setting-input';
                if (field.min !== undefined) control.min = String(field.min);
                if (field.max !== undefined) control.max = String(field.max);
                if (field.step !== undefined) control.step = String(field.step);
                control.value = values[field.key] !== undefined ? String(values[field.key]) : '0';
                control.addEventListener('input', () => {
                    const num = Number(control.value);
                    if (!Number.isNaN(num)) {
                        values[field.key] = num;
                        writeStorage(extensionId, values);
                        if (typeof onChange === 'function') onChange(field.key, values[field.key], { ...values });
                    }
                });
                row.append(labelEl, control);
            } else if (fieldType === 'password') {
                const wrap = buildEl('div', { className: 'popup-setting-password-wrap' });

                control = document.createElement('input');
                control.type = 'password';
                control.id = inputId;
                control.className = 'popup-setting-input popup-setting-input-text';
                control.autocomplete = 'off';
                const resolvedPlaceholderKey = resolveI18nKey(extensionId, field.placeholderKey);
                if (resolvedPlaceholderKey) control.setAttribute('data-i18n-placeholder', resolvedPlaceholderKey);
                if (field.placeholder || resolvedPlaceholderKey) {
                    control.placeholder = resolveLabel(field.placeholder || '', resolvedPlaceholderKey);
                }
                control.value = values[field.key] !== undefined ? String(values[field.key]) : '';
                control.addEventListener('input', () => {
                    values[field.key] = control.value;
                    writeStorage(extensionId, values);
                    if (typeof onChange === 'function') onChange(field.key, values[field.key], { ...values });
                });

                const toggleBtn = buildEl('button', {
                    type: 'button',
                    className: 'popup-setting-toggle-btn',
                    'aria-label': t('extensions.togglePassword'),
                    'data-i18n-aria-label': 'extensions.togglePassword',
                });
                const iconSpan = buildEl('span', { className: 'material-symbols-outlined', 'translate': 'no', textContent: 'visibility' });
                toggleBtn.appendChild(iconSpan);
                toggleBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const isHidden = control.type === 'password';
                    control.type = isHidden ? 'text' : 'password';
                    iconSpan.textContent = isHidden ? 'visibility_off' : 'visibility';
                });

                wrap.append(control, toggleBtn);
                row.append(labelEl, wrap);
            } else {
                control = document.createElement('input');
                control.type = 'text';
                control.id = inputId;
                control.className = 'popup-setting-input';
                const resolvedPlaceholderKey = resolveI18nKey(extensionId, field.placeholderKey);
                if (resolvedPlaceholderKey) control.setAttribute('data-i18n-placeholder', resolvedPlaceholderKey);
                if (field.placeholder || resolvedPlaceholderKey) {
                    control.placeholder = resolveLabel(field.placeholder || '', resolvedPlaceholderKey);
                }
                control.value = values[field.key] !== undefined ? String(values[field.key]) : '';
                control.addEventListener('input', () => {
                    values[field.key] = control.value;
                    writeStorage(extensionId, values);
                    if (typeof onChange === 'function') onChange(field.key, values[field.key], { ...values });
                });
                row.append(labelEl, control);
            }
        }

        inputRefs.push({ field, control });
        container.appendChild(row);

        if (field.notice || field.noticeKey) {
            const resolvedNoticeKey = resolveI18nKey(extensionId, field.noticeKey);
            const noticeEl = buildEl('div', { className: 'popup-setting-notice' });
            if (resolvedNoticeKey) noticeEl.setAttribute('data-i18n', resolvedNoticeKey);
            noticeEl.textContent = resolveLabel(field.notice || '', resolvedNoticeKey);
            container.appendChild(noticeEl);
        }
    }

    const buttons = [];
    if (schema.length > 0) {
        buttons.push({
            text: t('extensions.resetDefaults'),
            onClick: () => {
                for (const { field, control } of inputRefs) {
                    values[field.key] = field.default;
                    if (control.type === 'checkbox') {
                        control.checked = Boolean(field.default);
                    } else {
                        control.value = field.default !== undefined ? String(field.default) : '';
                    }
                    if (typeof onChange === 'function') {
                        onChange(field.key, values[field.key], { ...values });
                    }
                }
                writeStorage(extensionId, values);
            }
        });
    }
    currentExtensionId = extensionId;
    const popupCtx = popupWindow({
        title: title || extensionId,
        customContent: container,
        width: '90%',
        maxWidth: '400px',
        buttons,
        onClose: () => {
            if (currentPopupCtx === popupCtx) {
                currentPopupCtx = null;
                currentExtensionId = null;
            }
        }
    });
    currentPopupCtx = popupCtx;

    return {
        close: () => closeExtensionPopover(extensionId),
        getValues: () => ({ ...values })
    };
}

/**
 * 若目前開啟的是指定擴充的設定視窗則將其關閉
 * @param {string} [extensionId]
 */
export function closeExtensionPopover(extensionId) {
    if (!currentPopupCtx || currentPopupCtx.isClosed) return;
    if (!extensionId || currentExtensionId === extensionId) {
        currentPopupCtx.close();
        currentPopupCtx = null;
        currentExtensionId = null;
    }
}

/**
 * 清除指定擴充程式在設定面板儲存的隔離設定資料
 * @param {string} extensionId
 */
export function clearExtensionSettings(extensionId) {
    if (!extensionId) return;
    closeExtensionPopover(extensionId);
    const storageKey = `${STORAGE_PREFIX}${extensionId}`;
    memoryFallbackStore.delete(storageKey);
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(storageKey);
        }
    } catch (error) {
        console.warn(`[ExtensionPopover] 清除擴充 "${extensionId}" 設定失敗:`, error);
    }
}
