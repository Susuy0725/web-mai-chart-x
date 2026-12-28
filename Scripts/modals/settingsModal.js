import { popupWindow, clamp, simpleToast, defaultSyntaxColors, resolveSyntaxColor, syntaxColorPresets, getHighlight } from '../helper.js';
import { settingsConfig, isEasterEggUnlocked } from '../core/settingsConfig.js';
import { t, setLang } from '../i18n.js';
import {
    FEATURE_FLAGS, getStoredFlag, setFeatureFlag, resetFeatureFlags, hasPendingChanges,
} from '../core/featureFlags.js';
import { appContext } from '../core/appContext.js';
import { eventBus, EVENTS } from '../core/eventBus.js';
import { onThemeChange } from '../core/themeManager.js';
import {
    KEYBINDING_CATEGORIES,
    KEYBINDING_DEFINITIONS,
    eventToShortcut,
    formatShortcutParts,
    formatShortcutText,
    getEffectiveShortcut,
    isShortcutCustomized,
    findConflictingAction,
    normalizeShortcut,
} from '../core/keybindings.js';
import {
    QUICK_PANEL_MIN_ITEMS,
    QUICK_PANEL_MAX_ITEMS,
    DEFAULT_QUICK_PANEL_ACTIONS,
    normalizeQuickPanelActions,
    normalizeQuickPanelEntry,
    getQuickPanelParamConfig,
    getQuickPanelSlotPosition,
    getQuickPanelActionMeta,
    getQuickPanelActionGroups,
    appendQuickPanelIcon,
} from '../core/quickPanelConfig.js';
import { commandRegistry } from '../core/commandRegistry.js';

import {
    createSettingSectionTitle, createCollapsibleSettingGroup, createSettingRow, createSettingRangeInput,
    createSettingNumberInput, createSettingCheckbox, createSettingDropdown, createSettingColorInput,
} from './settingControls.js';
import { buildEl } from '../core/dom.js';

export {
    createSettingSectionTitle, createCollapsibleSettingGroup, createSettingRow, createSettingRangeInput,
    createSettingNumberInput, createSettingCheckbox, createSettingDropdown, createSettingColorInput,
};

/**
 * 開啟全域設定彈窗
 * @param {Object} [options={}]
 * @param {Object} [options.settings] 全域設定物件 (預設自 appContext 取得)
 * @param {Object} [options.audioManager] 音訊管理器 (預設自 appContext 取得)
 * @param {Function} [options.saveSettingsDebounce] 儲存設定防抖函數
 * @param {Function} [options.setEditorCss] 編輯器樣式套用函數
 * @param {Function} [options.draw] 畫布重繪函數
 * @param {number} [options.initialTab=0]
 */
export function openSettingsModal(options = {}) {
    const settings = options.settings || appContext.settings;
    const audioManager = options.audioManager || appContext.audioManager;
    const saveSettingsDebounce = options.saveSettingsDebounce || appContext.get('saveSettingsDebounce') || (() => appContext.saveSettings());
    const setEditorCss = options.setEditorCss || appContext.get('setEditorCss');
    const draw = options.draw || (() => appContext.draw());
    const initialTab = options.initialTab || 0;
    const activeConfig = Array.isArray(options.config) ? options.config : settingsConfig;
    const resetButtonText = options.resetButtonText || t('popup.reset');
    const resetConfirmText = options.resetConfirmText || t('popup.confirmResetSettings');
    const customOnReset = typeof options.onReset === 'function' ? options.onReset : null;

    const flushSettingsSave = () => {
        if (typeof saveSettingsDebounce?.flush === 'function') {
            saveSettingsDebounce.flush();
            return;
        }
        const registeredSave = appContext.get('saveSettingsDebounce');
        if (typeof registeredSave?.flush === 'function') {
            registeredSave.flush();
        }
    };
    const container = buildEl('div', { className: 'popup-setting-container' });
    const supportsBaseSelect = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('appearance', 'base-select');
    const syncSettingKeysVisibility = (enabled) => {
        const isOn = Boolean(enabled);
        container.classList.toggle('show-setting-keys', isOn);
        if (!supportsBaseSelect) {
            container.querySelectorAll('.popup-setting-dropdown option[data-setting-value]').forEach((opt) => {
                const baseLabel = opt.dataset.settingLabel ?? opt.textContent;
                const val = opt.dataset.settingValue;
                opt.textContent = (isOn && val !== undefined && val !== '') ? `${baseLabel} [${val}]` : baseLabel;
            });
        }
    };

    // 左側導覽列 (Tabs)
    const sidebar = buildEl('div', { className: 'popup-setting-sidebar' });

    // 右側內容區
    const contentArea = buildEl('div', { className: 'popup-setting-content' });

    container.appendChild(sidebar);
    container.appendChild(contentArea);

    const sections = [];
    const tabs = [];
    const categoryTabIds = [];
    let currentTabIndex = 0;

    let stopKeybindingRecording = () => { };

    const switchTab = (index) => {
        stopKeybindingRecording();
        const safeIndex = (index >= 0 && index < tabs.length) ? index : 0;
        currentTabIndex = safeIndex;
        tabs.forEach((tab, i) => {
            tab.classList.toggle('active', i === safeIndex);
        });
        sections.forEach((sec, i) => {
            sec.classList.toggle('active', i === safeIndex);
        });
    };

    const addTab = (label, categoryId = null) => {
        const index = tabs.length;
        const tab = buildEl('button', { type: 'button', textContent: label, className: 'popup-setting-tab' });
        tab.addEventListener('click', () => switchTab(index));
        sidebar.appendChild(tab);
        tabs.push(tab);
        categoryTabIds.push(categoryId);

        const section = buildEl('div', { className: 'popup-setting-section' });

        contentArea.appendChild(section);
        sections.push(section);

        return section;
    };

    const createRow = createSettingRow;

    const assignSettingValue = (targetRef, targetKey, value, type, fallback = {}) => {
        if (type === 'object') {
            if (!targetRef[targetKey] || typeof targetRef[targetKey] !== 'object') {
                targetRef[targetKey] = { ...fallback };
            }
            Object.assign(targetRef[targetKey], value);
            return targetRef[targetKey];
        }
        targetRef[targetKey] = value;
        return value;
    };

    const commitSetting = (targetRef, targetKey, value, item, { save = true } = {}) => {
        const committedValue = assignSettingValue(targetRef, targetKey, value, item?.type, item?.def);
        appContext.setSetting(targetKey, committedValue);
        if (targetKey === 'showSettingKeys') {
            syncSettingKeysVisibility(committedValue);
        }
        if (item?.apply) {
            try {
                item.apply(committedValue);
            } catch (err) {
                console.error(`[settingsModal] Error applying setting "${item.id || targetKey}":`, err);
            }
        }
        if (save && saveSettingsDebounce) {
            saveSettingsDebounce();
        }
        return committedValue;
    };

    const createRangeInput = createSettingRangeInput;

    const createColorInput = createSettingColorInput;

    let stopPreviewThemeSync = () => { };

    const createNumberInput = createSettingNumberInput;

    const createCheckbox = createSettingCheckbox;

    const createDropdown = createSettingDropdown;

    const createKeybindingsEditor = (initialValue, onChange, onCleanupRegister) => {
        const panel = buildEl('div', { className: 'popup-setting-kb-panel' });

        let workingMap = { ...(initialValue || {}) };
        panel.value = { ...workingMap };

        let recordingActionId = null;
        let keydownCaptureHandler = null;
        let searchQuery = '';

        const syncValue = (notify = true) => {
            panel.value = { ...workingMap };
            if (notify && typeof onChange === 'function') {
                onChange({ ...workingMap });
            }
        };

        const setBinding = (actionId, combo) => {
            const def = KEYBINDING_DEFINITIONS.find(d => d.id === actionId);
            if (!def) return;
            const normDefault = normalizeShortcut(def.defaultShortcut || '');
            const normNext = normalizeShortcut(combo || '');
            if (normNext === normDefault) {
                delete workingMap[actionId];
            } else {
                workingMap[actionId] = normNext;
            }
            syncValue();
        };

        const stopRecording = () => {
            if (keydownCaptureHandler) {
                window.removeEventListener('keydown', keydownCaptureHandler, true);
                keydownCaptureHandler = null;
            }
            recordingActionId = null;
            delete container.dataset.recordingKeybinding;
        };

        stopKeybindingRecording = stopRecording;
        if (typeof onCleanupRegister === 'function') {
            onCleanupRegister(stopRecording);
        }

        // 頂部提示與工具列 (搜尋 + 全部重設)
        const hintEl = buildEl('div', { className: 'popup-setting-kb-hint', textContent: t('keybindings.hint') });
        panel.appendChild(hintEl);

        const toolbarEl = buildEl('div', { className: 'popup-setting-kb-toolbar' });

        const searchInput = buildEl('input', {
            type: 'text',
            className: 'popup-setting-input popup-setting-kb-search',
            placeholder: t('keybindings.searchPlaceholder'),
        });
        searchInput.addEventListener('input', () => {
            searchQuery = searchInput.value.trim().toLowerCase();
            renderList();
        });

        const resetAllBtn = buildEl('button', {
            type: 'button',
            className: 'popup-setting-sub-reset-btn popup-setting-kb-reset-all',
            textContent: t('keybindings.resetAll'),
        });
        resetAllBtn.addEventListener('click', () => {
            stopRecording();
            workingMap = {};
            syncValue();
            renderList();
        });

        toolbarEl.appendChild(searchInput);
        toolbarEl.appendChild(resetAllBtn);
        panel.appendChild(toolbarEl);

        const listEl = buildEl('div', { className: 'popup-setting-kb-list' });
        panel.appendChild(listEl);

        const notifyConflict = (combo, conflictDef) => {
            simpleToast({
                id: 'keybinding-conflict',
                type: 'warning',
                content: t('keybindings.conflictWarning', {
                    action: t(conflictDef.labelKey),
                    shortcut: formatShortcutText(combo)
                }),
                timeout: 4000
            });
        };

        const startRecording = (actionId) => {
            if (recordingActionId === actionId) {
                stopRecording();
                renderList();
                return;
            }
            stopRecording();

            recordingActionId = actionId;
            container.dataset.recordingKeybinding = 'true';
            renderList();

            keydownCaptureHandler = (e) => {
                if (!panel.isConnected) {
                    stopRecording();
                    return;
                }
                e.preventDefault();
                e.stopPropagation();

                // 單按 Escape 取消本次錄製
                if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                    stopRecording();
                    renderList();
                    return;
                }

                const combo = eventToShortcut(e);
                if (!combo) return;

                const conflictDef = findConflictingAction(combo, actionId, workingMap);
                stopRecording();

                if (conflictDef) {
                    notifyConflict(combo, conflictDef);
                    renderList();
                    return;
                }

                setBinding(actionId, combo);
                renderList();
            };

            window.addEventListener('keydown', keydownCaptureHandler, true);
        };

        const renderKeyPills = (triggerBtn, shortcutStr, isRecording) => {
            triggerBtn.innerHTML = '';
            if (isRecording) {
                const recSpan = buildEl('span', { className: 'popup-setting-kb-rec-label', textContent: t('keybindings.recording') });
                triggerBtn.appendChild(recSpan);
                return;
            }

            const parts = formatShortcutParts(shortcutStr);
            if (parts.length === 0) {
                const emptySpan = buildEl('span', { className: 'popup-setting-kb-empty', textContent: t('keybindings.unbound') });
                triggerBtn.appendChild(emptySpan);
                return;
            }

            parts.forEach((part, idx) => {
                if (idx > 0) {
                    const plus = buildEl('span', { className: 'popup-setting-kb-plus', textContent: '+' });
                    triggerBtn.appendChild(plus);
                }
                const kbd = buildEl('kbd', { className: 'popup-kbd', textContent: part });
                triggerBtn.appendChild(kbd);
            });
        };

        const renderList = () => {
            listEl.innerHTML = '';
            let totalMatched = 0;

            KEYBINDING_CATEGORIES.forEach((category) => {
                const defs = KEYBINDING_DEFINITIONS.filter((def) => {
                    if (def.category !== category) return false;
                    if (!searchQuery) return true;
                    const labelText = t(def.labelKey).toLowerCase();
                    const keyText = formatShortcutText(getEffectiveShortcut(def.id, workingMap)).toLowerCase();
                    return labelText.includes(searchQuery) || keyText.includes(searchQuery) || def.id.toLowerCase().includes(searchQuery);
                });

                if (defs.length === 0) return;
                totalMatched += defs.length;

                const catHeader = buildEl('div', {
                    className: 'popup-setting-section-title',
                    textContent: t(`keybindings.categories.${category}`),
                });
                listEl.appendChild(catHeader);

                defs.forEach((def) => {
                    const row = buildEl('div', { className: 'popup-setting-kb-row' });

                    const infoEl = buildEl('div', { className: 'popup-setting-kb-info' });

                    const nameEl = buildEl('span', { className: 'popup-setting-kb-name', textContent: t(def.labelKey) });
                    infoEl.appendChild(nameEl);

                    const customized = isShortcutCustomized(def.id, workingMap);
                    const showVisualScopeBadge = Boolean(def.visualOnly && def.category !== 'visual');
                    if (showVisualScopeBadge || customized) {
                        const badges = buildEl('div', { className: 'popup-setting-kb-badges' });
                        if (showVisualScopeBadge) {
                            const visualBadge = buildEl('span', {
                                className: 'popup-setting-kb-badge is-scope',
                                textContent: t('keybindings.visualOnlyBadge'),
                            });
                            badges.appendChild(visualBadge);
                        }
                        if (customized) {
                            const modBadge = buildEl('span', {
                                className: 'popup-setting-kb-badge is-custom',
                                textContent: t('keybindings.modified'),
                            });
                            badges.appendChild(modBadge);
                        }
                        infoEl.appendChild(badges);
                    }

                    const controlsEl = buildEl('div', { className: 'popup-setting-kb-controls' });

                    const activeShortcut = getEffectiveShortcut(def.id, workingMap);
                    const isRecording = recordingActionId === def.id;

                    const triggerBtn = buildEl('button', { type: 'button', className: 'popup-setting-kb-trigger' });
                    if (isRecording) triggerBtn.classList.add('is-recording');
                    if (!activeShortcut && !isRecording) triggerBtn.classList.add('is-unbound');
                    renderKeyPills(triggerBtn, activeShortcut, isRecording);
                    triggerBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        startRecording(def.id);
                    });
                    controlsEl.appendChild(triggerBtn);

                    if (activeShortcut) {
                        const clearBtn = buildEl('button', {
                            type: 'button',
                            className: 'popup-setting-kb-icon-btn',
                            title: t('keybindings.clearBtn'),
                            'aria-label': t('keybindings.clearBtn'),
                            innerHTML: '<span class="material-symbols-outlined" translate="no">close</span>',
                        });
                        clearBtn.addEventListener('click', (e) => {
                            e.stopPropagation();
                            stopRecording();
                            setBinding(def.id, '');
                            renderList();
                        });
                        controlsEl.appendChild(clearBtn);
                    }

                    if (customized) {
                        const resetBtn = buildEl('button', {
                            type: 'button',
                            className: 'popup-setting-kb-icon-btn',
                            title: t('keybindings.resetBtn'),
                            'aria-label': t('keybindings.resetBtn'),
                            innerHTML: '<span class="material-symbols-outlined" translate="no">restart_alt</span>',
                        });
                        resetBtn.addEventListener('click', (e) => {
                            e.stopPropagation();
                            stopRecording();
                            const defaultCombo = normalizeShortcut(def.defaultShortcut || '');
                            const conflictDef = defaultCombo ? findConflictingAction(defaultCombo, def.id, workingMap) : null;
                            if (conflictDef) {
                                notifyConflict(defaultCombo, conflictDef);
                                renderList();
                                return;
                            }
                            delete workingMap[def.id];
                            syncValue();
                            renderList();
                        });
                        controlsEl.appendChild(resetBtn);
                    }

                    row.appendChild(infoEl);
                    row.appendChild(controlsEl);
                    listEl.appendChild(row);
                });
            });

            if (totalMatched === 0) {
                const emptyEl = buildEl('div', { className: 'popup-empty', textContent: t('keybindings.noResults') });
                listEl.appendChild(emptyEl);
            }
        };

        panel._updateDisplay = () => {
            workingMap = { ...(panel.value || {}) };
            stopRecording();
            renderList();
        };

        renderList();
        return panel;
    };

    const createQuickPanelEditor = (initialValue, onChange) => {
        const wrapper = buildEl('div');
        wrapper.dataset.type = 'object-container';
        const panel = buildEl('div', { className: 'popup-setting-qp-panel' });
        wrapper.appendChild(panel);
        let workingList = normalizeQuickPanelActions(initialValue);
        let highlightedIndex = -1;
        wrapper.value = workingList.map((entry) => ({ ...entry }));

        const syncValue = (notify = true) => {
            const copy = workingList.map((entry) => ({ ...entry }));
            wrapper.value = copy;
            if (notify && typeof onChange === 'function') {
                onChange(copy.map((entry) => ({ ...entry })));
            }
        };

        const previewWrap = buildEl('div', { className: 'popup-setting-qp-preview-wrap' });
        const previewEl = buildEl('div', { className: 'popup-setting-qp-preview' });
        const previewEmptyEl = buildEl('div', {
            className: 'popup-empty popup-setting-qp-empty',
            textContent: t('quickPanel.custom.empty'),
        });
        previewWrap.appendChild(previewEl);
        previewWrap.appendChild(previewEmptyEl);
        panel.appendChild(previewWrap);

        const listEl = buildEl('div', { className: 'popup-setting-qp-list' });
        panel.appendChild(listEl);

        const footerEl = buildEl('div', { className: 'popup-setting-qp-footer' });
        const addBtn = buildEl('button', {
            type: 'button',
            className: 'popup-btn popup-btn-secondary popup-btn-sm',
            textContent: t('quickPanel.custom.addItem'),
        });
        const resetBtn = buildEl('button', {
            type: 'button',
            className: 'popup-btn popup-btn-secondary popup-btn-sm',
            textContent: t('quickPanel.custom.resetDefault'),
        });

        addBtn.addEventListener('click', () => {
            if (workingList.length >= QUICK_PANEL_MAX_ITEMS) return;
            const usedIds = new Set(workingList.map((entry) => entry.id));
            const nextDefault = DEFAULT_QUICK_PANEL_ACTIONS.find((entry) => !usedIds.has(entry.id));
            const nextEntry = normalizeQuickPanelEntry(nextDefault ? nextDefault.id : 'playback.toggle');
            if (!nextEntry) return;
            workingList.push(nextEntry);
            highlightedIndex = workingList.length - 1;
            syncValue();
            render();
        });

        resetBtn.addEventListener('click', () => {
            workingList = normalizeQuickPanelActions(null);
            highlightedIndex = -1;
            syncValue();
            render();
        });

        footerEl.appendChild(addBtn);
        footerEl.appendChild(resetBtn);
        panel.appendChild(footerEl);

        const buildActionSelect = (selectedId, onSelect) => {
            const select = buildEl('select', {
                className: 'popup-setting-dropdown popup-setting-dropdown-block popup-setting-qp-select',
            });
            const groups = getQuickPanelActionGroups({ t, commandRegistry });
            let foundSelected = false;

            groups.forEach((group) => {
                const optgroup = buildEl('optgroup', { label: group.label });
                if (supportsBaseSelect) {
                    optgroup.appendChild(buildEl('legend', { textContent: group.label }));
                }
                group.items.forEach((opt) => {
                    const optionEl = buildEl('option', {
                        value: opt.id,
                        textContent: opt.label,
                    });
                    if (opt.id === selectedId) {
                        optionEl.selected = true;
                        foundSelected = true;
                    }
                    optgroup.appendChild(optionEl);
                });
                select.appendChild(optgroup);
            });

            if (!foundSelected && selectedId) {
                const missingMeta = getQuickPanelActionMeta(selectedId, { t, commandRegistry });
                const missingOpt = buildEl('option', {
                    value: selectedId,
                    textContent: missingMeta.label,
                });
                missingOpt.selected = true;
                select.prepend(missingOpt);
            }

            select.addEventListener('change', () => {
                if (typeof onSelect === 'function') {
                    onSelect(select.value);
                }
            });
            return select;
        };

        const buildParamRow = (actionId, currentParam, rowIndex, onParamChange, onFocus) => {
            const paramCfg = getQuickPanelParamConfig(actionId);
            if (!paramCfg) return null;
            const subRow = buildEl('div', { className: 'popup-setting-qp-sub' });
            const selectId = `qp-param-${rowIndex}`;
            const labelEl = buildEl('label', {
                className: 'popup-setting-qp-sub-label',
                for: selectId,
                textContent: t(paramCfg.paramLabelKey),
            });
            const select = buildEl('select', {
                id: selectId,
                className: 'popup-setting-dropdown popup-setting-qp-param',
            });
            const selectedVal = currentParam !== undefined ? String(currentParam) : paramCfg.defaultValue;
            paramCfg.options.forEach((opt) => {
                const optionEl = buildEl('option', {
                    value: opt.value,
                    textContent: opt.labelKey ? t(opt.labelKey) : opt.label,
                });
                if (opt.value === selectedVal) {
                    optionEl.selected = true;
                }
                select.appendChild(optionEl);
            });
            select.addEventListener('change', () => {
                if (typeof onParamChange === 'function') {
                    onParamChange(select.value);
                }
            });
            if (typeof onFocus === 'function') {
                select.addEventListener('focus', onFocus);
            }
            subRow.appendChild(labelEl);
            subRow.appendChild(select);
            return subRow;
        };

        const createIconBtn = (iconName, label, disabled, onClick) => {
            const btn = buildEl('button', {
                type: 'button',
                className: 'popup-setting-qp-icon-btn',
                title: label,
                'aria-label': label,
                disabled: Boolean(disabled),
            });
            btn.appendChild(buildEl('span', {
                className: 'material-symbols-outlined',
                translate: 'no',
                textContent: iconName,
            }));
            btn.addEventListener('click', onClick);
            return btn;
        };

        const render = () => {
            const count = workingList.length;
            addBtn.disabled = count >= QUICK_PANEL_MAX_ITEMS;

            // 1. 預覽圓盤
            previewEl.replaceChildren();
            if (count === 0) {
                previewEl.style.display = 'none';
                previewEmptyEl.style.display = '';
            } else {
                previewEl.style.display = '';
                previewEmptyEl.style.display = 'none';

                previewEl.appendChild(buildEl('div', { className: 'popup-setting-qp-ring' }));
                previewEl.appendChild(buildEl('div', { className: 'popup-setting-qp-center' }));

                for (let i = 0; i < count; i++) {
                    const actionId = workingList[i];
                    const meta = getQuickPanelActionMeta(actionId, { t, commandRegistry });
                    const { x, y } = getQuickPanelSlotPosition(i, count, 62);
                    const nodeClasses = ['popup-setting-qp-node'];
                    if (i === highlightedIndex) nodeClasses.push('is-highlighted');
                    if (!meta.exists) nodeClasses.push('is-missing');

                    const nodeBtn = buildEl('button', {
                        type: 'button',
                        className: nodeClasses.join(' '),
                        title: meta.label,
                        'aria-label': meta.label,
                    });
                    appendQuickPanelIcon(nodeBtn, meta);
                    nodeBtn.style.setProperty('--qp-x', `${x}px`);
                    nodeBtn.style.setProperty('--qp-y', `${y}px`);
                    nodeBtn.addEventListener('click', () => {
                        highlightedIndex = i;
                        render();
                        const targetRow = listEl.querySelector(`.popup-setting-qp-row[data-index="${i}"]`);
                        const selectEl = targetRow?.querySelector('select');
                        targetRow?.scrollIntoView?.({ block: 'nearest' });
                        selectEl?.focus?.();
                    });
                    previewEl.appendChild(nodeBtn);
                }
            }

            // 2. 清單
            listEl.replaceChildren();
            const setRowHighlight = (idx) => {
                if (highlightedIndex === idx) return;
                highlightedIndex = idx;
                previewEl.querySelectorAll('.popup-setting-qp-node').forEach((n, nIdx) => {
                    n.classList.toggle('is-highlighted', nIdx === idx);
                });
                listEl.querySelectorAll('.popup-setting-qp-row').forEach((r, rIdx) => {
                    r.classList.toggle('is-highlighted', rIdx === idx);
                });
            };

            for (let i = 0; i < count; i++) {
                const entry = workingList[i];
                const rowClasses = ['popup-setting-qp-row'];
                if (i === highlightedIndex) rowClasses.push('is-highlighted');

                const selectEl = buildActionSelect(entry.id, (nextId) => {
                    const normalized = normalizeQuickPanelEntry(nextId);
                    if (!normalized) return;
                    workingList[i] = normalized;
                    highlightedIndex = i;
                    syncValue();
                    render();
                });
                selectEl.addEventListener('focus', () => setRowHighlight(i));

                const actionsWrap = buildEl('div', { className: 'popup-setting-qp-row-actions' });
                actionsWrap.appendChild(createIconBtn('keyboard_arrow_up', t('quickPanel.custom.moveUp'), i === 0, () => {
                    if (i <= 0) return;
                    [workingList[i - 1], workingList[i]] = [workingList[i], workingList[i - 1]];
                    highlightedIndex = i - 1;
                    syncValue();
                    render();
                }));
                actionsWrap.appendChild(createIconBtn('keyboard_arrow_down', t('quickPanel.custom.moveDown'), i === count - 1, () => {
                    if (i >= count - 1) return;
                    [workingList[i], workingList[i + 1]] = [workingList[i + 1], workingList[i]];
                    highlightedIndex = i + 1;
                    syncValue();
                    render();
                }));
                actionsWrap.appendChild(createIconBtn('close_small', t('quickPanel.custom.remove'), count <= QUICK_PANEL_MIN_ITEMS, () => {
                    if (workingList.length <= QUICK_PANEL_MIN_ITEMS) return;
                    workingList.splice(i, 1);
                    if (highlightedIndex === i) highlightedIndex = -1;
                    else if (highlightedIndex > i) highlightedIndex -= 1;
                    syncValue();
                    render();
                }));

                const mainRow = buildEl('div', { className: 'popup-setting-qp-main' });
                mainRow.appendChild(selectEl);
                mainRow.appendChild(actionsWrap);

                const rowEl = buildEl('div', {
                    className: rowClasses.join(' '),
                    'data-index': String(i),
                });
                rowEl.appendChild(mainRow);

                const paramRowEl = buildParamRow(entry.id, entry.param, i, (nextParam) => {
                    const normalized = normalizeQuickPanelEntry({ id: entry.id, param: nextParam });
                    if (!normalized) return;
                    workingList[i] = normalized;
                    highlightedIndex = i;
                    syncValue();
                    render();
                }, () => setRowHighlight(i));
                if (paramRowEl) {
                    rowEl.appendChild(paramRowEl);
                }

                listEl.appendChild(rowEl);
            }
        };

        wrapper._updateDisplay = () => {
            workingList = normalizeQuickPanelActions(wrapper.value);
            highlightedIndex = -1;
            render();
        };

        render();
        return wrapper;
    };

    const inputRefs = {};
    let popupCtx = null;

    const getCurrentFormValues = () => {
        const snapshot = { ...settings };
        Object.values(inputRefs).forEach((ref) => {
            if (!ref || ref.type === 'button') return;
            if (ref.type === 'checkbox') {
                snapshot[ref.key] = ref.el.checked;
            } else if (ref.type === 'dropdown') {
                snapshot[ref.key] = isNaN(ref.el.value) ? ref.el.value : parseFloat(ref.el.value);
            } else if (ref.type === 'object' || ref.type === 'color-object' || ref.type === 'keybindings') {
                snapshot[ref.key] = { ...ref.el.value };
            } else if (ref.type === 'quick-panel') {
                snapshot[ref.key] = normalizeQuickPanelActions(ref.el.value);
            } else {
                snapshot[ref.key] = ref.el.value;
            }
        });
        return snapshot;
    };

    const syncConditionalRows = () => {
        const snapshot = getCurrentFormValues();
        Object.values(inputRefs).forEach((ref) => {
            if (!ref.rowEl || typeof ref.visibleWhen !== 'function') return;
            ref.rowEl.style.display = ref.visibleWhen(snapshot) ? '' : 'none';
        });
    };

    // 旗標另存於 featureFlags，不放進 inputRefs，避免被設定重設或快照帶走
    const renderFeatureFlags = (section) => {
        const host = buildEl('div', { className: 'popup-setting-section-body' });
        section.appendChild(host);

        const createButtonRow = (label, buttonText, onClick) => {
            const button = buildEl('button', { type: 'button', textContent: buttonText });
            button.addEventListener('click', onClick);
            return createRow(label, button);
        };

        const render = () => {
            host.replaceChildren(createSettingSectionTitle(t('settings.featureFlags.title')));

            if (FEATURE_FLAGS.length === 0) {
                const emptyEl = buildEl('div', { className: 'popup-setting-kb-hint', textContent: t('settings.featureFlags.empty') });
                host.appendChild(emptyEl);
                return;
            }

            const reloadRow = createButtonRow(
                t('settings.featureFlags.reload'),
                t('settings.featureFlags.reload'),
                () => {
                    flushSettingsSave();
                    window.location.reload();
                }
            );
            // 重新整理按鈕常駐；有未生效的變更時，以列標題提醒
            const reloadLabel = reloadRow.querySelector('.popup-setting-label, .popup-setting-text');
            const syncPendingLabel = () => {
                reloadLabel.textContent = t(hasPendingChanges()
                    ? 'settings.featureFlags.pending'
                    : 'settings.featureFlags.reload');
            };
            host.appendChild(reloadRow);
            host.appendChild(createButtonRow(t('settings.featureFlags.resetAll'), t('settings.featureFlags.disable'), () => {
                resetFeatureFlags();
                render();
            }));

            FEATURE_FLAGS.forEach((flag) => {
                const checkbox = createCheckbox(getStoredFlag(flag.id), `feature-flag-${flag.id}`);
                checkbox.addEventListener('change', () => {
                    setFeatureFlag(flag.id, checkbox.checked);
                    syncPendingLabel();
                });
                host.appendChild(createRow(t(flag.nameKey), checkbox, { tooltip: t(flag.descKey) }));
            });
            syncPendingLabel();
        };

        render();
    };

    // 生成各分類與設定項
    activeConfig.forEach((category) => {
        if (category.secret && !isEasterEggUnlocked()) {
            return;
        }
        const section = addTab(category.label === '???' ? '???' : t(category.label), category.id || null);

        if (category.html) {
            section.innerHTML += category.html;
        }

        let activeContainer = section;

        (category.items || []).forEach(item => {
            if (item.type === 'header') {
                const { headerEl, bodyEl } = createCollapsibleSettingGroup(t(item.label), {
                    collapsed: Boolean(item.collapsed),
                    i18nKey: item.label,
                });
                section.appendChild(headerEl);
                section.appendChild(bodyEl);
                activeContainer = bodyEl;
                return;
            }

            const targetRef = item.ref || settings;
            const targetKey = item.key || item.id;
            const currentVal = item.get ? item.get() : (targetRef[targetKey] ?? item.def);

            let el;

            // --- A. 處理 Checkbox ---
            if (item.type === 'checkbox') {
                el = createCheckbox(currentVal, `settings-${item.id}`);
                el.addEventListener('change', (e) => {
                    try {
                        commitSetting(targetRef, targetKey, e.target.checked, item);
                    } catch (err) { }
                    syncConditionalRows();
                });
                el.addEventListener('click', (e) => e.stopPropagation());
            }
            // --- B. 處理 Dropdown ---
            else if (item.type === 'dropdown') {
                el = createDropdown(currentVal, item.options);
                el.addEventListener('change', async (e) => {
                    const matchedOption = Array.isArray(item.options)
                        ? item.options.find((opt) => String(opt.value) === e.target.value)
                        : null;
                    const newValue = matchedOption !== undefined && matchedOption !== null
                        ? matchedOption.value
                        : (isNaN(e.target.value) ? e.target.value : parseFloat(e.target.value));
                    if (item.id === 'lang') {
                        el.disabled = true;
                        const success = await setLang(newValue);
                        if (success) {
                            targetRef[targetKey] = newValue;
                            appContext.setSetting(targetKey, newValue);
                            if (saveSettingsDebounce) saveSettingsDebounce();
                            flushSettingsSave();
                            if (popupCtx) {
                                popupCtx.close();
                                // 重新開啟設定彈窗以應用新語系介面
                                openSettingsModal({
                                    ...options,
                                    settings,
                                    audioManager,
                                    saveSettingsDebounce,
                                    setEditorCss,
                                    draw,
                                    initialTab: currentTabIndex
                                });
                            }
                        } else {
                            el.disabled = false;
                            el.value = currentVal;
                        }
                        return;
                    }
                    try {
                        commitSetting(targetRef, targetKey, newValue, item);
                    } catch (err) { }
                    syncConditionalRows();
                });
            }
            // --- C. 處理 Range ---
            else if (item.type === 'range') {
                el = createRangeInput(currentVal, item.min, item.max, item.step, (val) => {
                    try {
                        commitSetting(targetRef, targetKey, val, item);
                    } catch (err) { }
                }, { ...(item.rangeOptions || {}), defaultValue: item.def });
            }
            // --- C2. 處理單一 Color ---
            else if (item.type === 'color') {
                el = createColorInput(currentVal, (newColor) => {
                    try {
                        commitSetting(targetRef, targetKey, newColor, item);
                    } catch (err) { }
                });
            }
            // --- D. 處理 Text ---
            else if (item.type === 'text') {
                el = document.createElement('input');
                el.type = 'text';
                el.className = 'popup-setting-input popup-setting-input-text';
                el.value = currentVal ?? '';
                el.addEventListener('change', (e) => {
                    try {
                        commitSetting(targetRef, targetKey, e.target.value, item);
                        el.value = targetRef[targetKey] ?? '';
                    } catch (err) { }
                });
            }
            // --- E. 處理 Object (如 sfxVolumes, fatFingerRadii) ---
            else if (item.type === 'object') {
                el = document.createElement('div');
                el.dataset.type = 'object-container';
                el.value = { ...currentVal };

                el._subRefs = {};
                const rangeMin = item.min ?? 0;
                const rangeMax = item.max ?? 1;
                const rangeStep = item.step ?? 0.05;
                const labelPrefix = item.labelPrefix || 'settings.sfxVolumeOpts';

                Object.keys(item.def).forEach((subKey) => {
                    const subDefault = item.def[subKey];
                    const subCurrent = currentVal[subKey] ?? subDefault;

                    const subSlider = createRangeInput(subCurrent, rangeMin, rangeMax, rangeStep, (subVal) => {
                        try {
                            el.value[subKey] = subVal;
                            if (!targetRef[targetKey] || typeof targetRef[targetKey] !== 'object') {
                                targetRef[targetKey] = { ...item.def };
                            }
                            targetRef[targetKey][subKey] = subVal;
                            appContext.setSetting(targetKey, targetRef[targetKey]);
                            if (item.apply) item.apply(targetRef[targetKey]);
                            if (saveSettingsDebounce) saveSettingsDebounce();
                        } catch (e) { }
                    }, { ...(item.rangeOptions || {}), defaultValue: subDefault });

                    el._subRefs[subKey] = subSlider;

                    const subLabelKey = item.subLabels?.[subKey] || `${labelPrefix}.${subKey}`;
                    const subLabel = t(subLabelKey);
                    const subRow = createRow(subLabel !== subLabelKey ? subLabel : subKey, subSlider, { settingKey: `${targetKey}.${subKey}` });
                    el.appendChild(subRow);
                });

                el._updateDisplay = () => {
                    Object.keys(el._subRefs).forEach(subKey => {
                        el._subRefs[subKey].value = targetRef[targetKey][subKey] ?? item.def[subKey];
                        if (el._subRefs[subKey]._updateDisplay) el._subRefs[subKey]._updateDisplay();
                    });
                };
            }
            // --- F. 處理 Color Object (如 syntaxColors) ---
            else if (item.type === 'color-object') {
                el = document.createElement('div');
                el.dataset.type = 'object-container';
                el.value = { ...currentVal };

                el._subRefs = {};

                // 頂部色系預設組 (Presets) 與重設按鈕列
                const toolbarRow = buildEl('div', { className: 'popup-setting-color-toolbar' });

                const presetGroup = buildEl('div', { className: 'popup-setting-color-preset-group' });

                const presetLabel = buildEl('label', { textContent: t('settings.syntaxColorPresets.title') });

                const presetSelect = buildEl('select', { className: 'popup-setting-dropdown popup-setting-preset-dropdown' });

                // 加入各預設組
                Object.keys(syntaxColorPresets).forEach(presetKey => {
                    const opt = buildEl('option', { value: presetKey, textContent: t(`settings.syntaxColorPresets.${presetKey}`) });
                    presetSelect.appendChild(opt);
                });

                // 自訂選項固定排在最後
                const customOpt = buildEl('option', { value: 'custom', textContent: t('settings.syntaxColorPresets.custom') });
                presetSelect.appendChild(customOpt);

                const detectMatchingPreset = (curColors) => {
                    if (!curColors) return 'custom';
                    for (const [key, preset] of Object.entries(syntaxColorPresets)) {
                        const matches = Object.keys(preset.colors).every(k =>
                            (curColors[k] || '').toLowerCase() === (preset.colors[k] || '').toLowerCase()
                        );
                        if (matches) return key;
                    }
                    return 'custom';
                };

                presetSelect.value = detectMatchingPreset(currentVal);

                presetSelect.addEventListener('change', (e) => {
                    const selected = e.target.value;
                    if (selected === 'custom' || !syntaxColorPresets[selected]) return;
                    const newColors = { ...syntaxColorPresets[selected].colors };
                    Object.assign(el.value, newColors);
                    commitSetting(targetRef, targetKey, { ...newColors }, item);
                    el._updateDisplay();
                });

                presetGroup.appendChild(presetLabel);
                presetGroup.appendChild(presetSelect);
                toolbarRow.appendChild(presetGroup);

                const resetBtn = buildEl('button', {
                    type: 'button',
                    className: 'popup-setting-sub-reset-btn',
                    textContent: t('settings.syntaxColorOpts.resetColors'),
                });
                resetBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    Object.assign(el.value, defaultSyntaxColors);
                    commitSetting(targetRef, targetKey, { ...defaultSyntaxColors }, item);
                    el._updateDisplay();
                });
                toolbarRow.appendChild(resetBtn);

                const previewSample = '|| Hello WMCX!\n(180){8}1,2b,3x,4m,\nCh[4:1]f,5^6[8:1]/7,\n,<HS*1>8,,1`2,,3`4,,\n5`6-8[1:1]*-1[1:1],';
                const codeBlock = buildEl('pre', { className: 'popup-setting-codeblock' });
                const codeEl = buildEl('code', { innerHTML: getHighlight(previewSample) });
                codeBlock.appendChild(codeEl);

                const syncPreviewColors = (colors) => {
                    const merged = { ...defaultSyntaxColors, ...(colors || {}) };
                    Object.entries(merged).forEach(([k, color]) => {
                        const resolved = resolveSyntaxColor(k, color);
                        const cssVar = `--hl-${k.replace(/([A-Z])/g, '-$1').toLowerCase()}`;
                        codeBlock.style.setProperty(cssVar, resolved);
                    });
                };

                el.appendChild(codeBlock);
                syncPreviewColors(el.value);
                stopPreviewThemeSync = onThemeChange(() => {
                    syncPreviewColors(el.value);
                });
                el.appendChild(toolbarRow);

                Object.keys(item.def).forEach((subKey) => {
                    const subDefault = item.def[subKey];
                    const subCurrent = currentVal[subKey] ?? subDefault;
                    const subLabel = t(item.subLabels?.[subKey] || subKey);

                    const colorInput = createColorInput(subCurrent, (newColor) => {
                        try {
                            el.value[subKey] = newColor;
                            if (!targetRef[targetKey] || typeof targetRef[targetKey] !== 'object') {
                                targetRef[targetKey] = { ...item.def };
                            }
                            targetRef[targetKey][subKey] = newColor;
                            appContext.setSetting(targetKey, targetRef[targetKey]);
                            if (item.apply) item.apply(targetRef[targetKey]);
                            presetSelect.value = detectMatchingPreset(targetRef[targetKey]);
                            syncPreviewColors(el.value);
                            if (saveSettingsDebounce) saveSettingsDebounce();
                        } catch (e) { }
                    });

                    el._subRefs[subKey] = colorInput;

                    const subRow = createRow(subLabel, colorInput, { settingKey: `${targetKey}.${subKey}` });
                    el.appendChild(subRow);
                });

                el._updateDisplay = () => {
                    Object.keys(el._subRefs).forEach(subKey => {
                        const val = targetRef[targetKey]?.[subKey] ?? item.def[subKey];
                        if (el._subRefs[subKey]?.setValue) el._subRefs[subKey].setValue(val);
                    });
                    presetSelect.value = detectMatchingPreset(targetRef[targetKey]);
                    syncPreviewColors(targetRef[targetKey] ?? item.def);
                };
            }
            // --- F2. 處理自訂快速鍵面板 (Keybindings) ---
            else if (item.type === 'keybindings') {
                el = createKeybindingsEditor(currentVal, (nextMap) => {
                    commitSetting(targetRef, targetKey, nextMap, item);
                });
            }
            // --- F3. 處理自訂快速面板輪盤 (Quick Panel) ---
            else if (item.type === 'quick-panel') {
                el = createQuickPanelEditor(currentVal, (nextList) => {
                    commitSetting(targetRef, targetKey, nextList, item);
                });
            }
            // --- E. 處理 Button ---
            else if (item.type === 'button') {
                el = document.createElement('button');
                el.type = 'button';
                el.textContent = t(item.btnText || 'popup.reset');
                if (item.onClick) {
                    el.addEventListener('click', item.onClick);
                }
            }
            // --- F. 一般 Number ---
            else {
                el = createNumberInput(currentVal, item.step, item.min, item.max);
                el.addEventListener('change', () => {
                    const rawVal = parseFloat(el.value);
                    const minNum = Number(el.min);
                    const maxNum = Number(el.max);
                    let finalVal;
                    if (isNaN(rawVal)) {
                        finalVal = targetRef[targetKey] ?? item.def;
                    } else {
                        finalVal = clamp(
                            rawVal,
                            Number.isFinite(minNum) ? minNum : -Infinity,
                            Number.isFinite(maxNum) ? maxNum : Infinity
                        );
                    }
                    el.value = String(finalVal);
                    try {
                        commitSetting(targetRef, targetKey, finalVal, item);
                    } catch (err) { }
                    syncConditionalRows();
                });
            }

            const settingKey = (item.type !== 'button' && typeof targetKey === 'string' && targetKey.trim())
                ? targetKey.trim()
                : '';
            const rowEl = item.type === 'keybindings'
                ? el
                : createRow(t(item.label), el, {
                    tooltip: item.tooltip ? t(item.tooltip) : '',
                    settingKey,
                });

            inputRefs[item.id] = {
                el,
                rowEl,
                def: item.def,
                type: item.type,
                apply: item.apply,
                visibleWhen: item.visibleWhen,
                ref: targetRef,
                key: targetKey
            };
            activeContainer.appendChild(rowEl);
        });

        if (category.featureFlags) renderFeatureFlags(section);
    });

    syncConditionalRows();
    syncSettingKeysVisibility(Boolean(settings.showSettingKeys));

    const unsubscribeLayoutReset = eventBus.on(EVENTS.LAYOUT_RESET, () => {
        const heightRef = inputRefs.miniPreviewHeight;
        if (heightRef && heightRef.el) {
            const nextVal = settings.miniPreviewHeight ?? heightRef.def;
            heightRef.el.value = nextVal;
            if (heightRef.el._updateDisplay) heightRef.el._updateDisplay();
        }
    });

    if (typeof initialTab === 'string') {
        const matchedIdx = categoryTabIds.indexOf(initialTab);
        currentTabIndex = matchedIdx !== -1 ? matchedIdx : 0;
    } else {
        currentTabIndex = Number.isInteger(initialTab) ? initialTab : 0;
    }
    switchTab(currentTabIndex);

    popupCtx = popupWindow({
        title: t('settings.title'),
        customContent: container,
        width: "85%",
        maxWidth: "560px",
        onClose: () => {
            unsubscribeLayoutReset();
            stopKeybindingRecording();
            stopPreviewThemeSync();
            flushSettingsSave();
        },
        buttons: [
            {
                text: resetButtonText,
                onClick: () => {
                    if (customOnReset) {
                        customOnReset({
                            settings,
                            inputRefs,
                            syncConditionalRows,
                            closePopup: () => popupCtx?.close(),
                            reopenModal: () => {
                                popupCtx?.close();
                                openSettingsModal({
                                    ...options,
                                    settings,
                                    audioManager,
                                    saveSettingsDebounce,
                                    setEditorCss,
                                    draw,
                                    initialTab: currentTabIndex,
                                });
                            },
                        });
                        return;
                    }
                    if (!confirm(resetConfirmText)) return;
                    stopKeybindingRecording();
                    Object.values(inputRefs).forEach(ref => {
                        if (ref.type === 'button') {
                            return;
                        } else if (ref.type === 'checkbox') {
                            ref.el.checked = ref.def;
                            ref.ref[ref.key] = ref.def;
                        } else if (ref.type === 'object' || ref.type === 'color-object') {
                            ref.el.value = { ...ref.def };
                            if (!ref.ref[ref.key] || typeof ref.ref[ref.key] !== 'object') {
                                ref.ref[ref.key] = {};
                            }
                            Object.assign(ref.ref[ref.key], ref.def);
                            if (ref.el._updateDisplay) ref.el._updateDisplay();
                        } else if (ref.type === 'keybindings') {
                            const resetBindings = { ...(ref.def || {}) };
                            ref.el.value = resetBindings;
                            ref.ref[ref.key] = { ...resetBindings };
                            if (ref.el._updateDisplay) ref.el._updateDisplay();
                        } else if (ref.type === 'quick-panel') {
                            const resetActions = normalizeQuickPanelActions(ref.def);
                            ref.el.value = resetActions.map((entry) => ({ ...entry }));
                            ref.ref[ref.key] = resetActions.map((entry) => ({ ...entry }));
                            if (ref.el._updateDisplay) ref.el._updateDisplay();
                        } else {
                            ref.el.value = ref.def;
                            ref.ref[ref.key] = ref.def;
                            if (ref.el._updateDisplay) ref.el._updateDisplay();
                        }

                        appContext.setSetting(ref.key, ref.ref[ref.key]);
                        if (ref.apply) {
                            try {
                                ref.apply(ref.ref[ref.key]);
                            } catch (err) {
                                console.error(`[settingsModal] Error resetting setting "${ref.key}":`, err);
                            }
                        }
                    });

                    syncConditionalRows();
                    syncSettingKeysVisibility(Boolean(settings.showSettingKeys));
                    if (setEditorCss) setEditorCss();
                    if (draw) draw();
                    if (saveSettingsDebounce) saveSettingsDebounce();
                    simpleToast({ content: t('toast.restoreSaved'), type: 'info', timeout: 1500 });
                }
            }
        ]
    });
}
