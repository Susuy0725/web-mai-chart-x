/**
 * subdivisionModal.js
 *
 * simai 譜面切分細分與轉換工具彈窗
 * 支援選取區塊與全譜面的倍率縮放與自訂分數倍率轉換、即時預覽與衝突音符處理
 */

import { popupWindow, simpleToast } from '../helper.js';
import { t } from '../i18n.js';
import {
    detectDivisionBefore,
    scaleSimaiDivision
} from '../features/subdivision.js';

function ensureSubdivisionStyles() {
    const styleId = 'wmc-subdivision-modal-styles';
    if (document.getElementById(styleId)) return;

    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
        .subdiv-modal-container {
            display: flex;
            flex-direction: column;
            gap: 14px;
            color: var(--popup-text-main, #d0d0d0);
            font-size: 13px;
            max-width: 100%;
            width: 100%;
            min-width: 0;
            overflow-x: hidden;
            box-sizing: border-box;
        }

        .subdiv-banner {
            display: flex;
            align-items: center;
            justify-content: space-between;
            background: var(--popup-surface, rgba(255, 255, 255, 0.04));
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.08));
            border-radius: 6px;
            padding: 8px 12px;
            gap: 12px;
            flex-wrap: wrap;
        }

        .subdiv-banner-label {
            font-size: 12px;
            font-weight: 600;
            color: var(--popup-text-sub, #9e9e9e);
        }

        .subdiv-segmented {
            display: flex;
            background: var(--popup-background, #18181b);
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.1));
            border-radius: 6px;
            padding: 2px;
            gap: 2px;
        }

        .subdiv-segment-btn {
            background: transparent;
            border: none;
            color: var(--popup-text-muted, #888);
            padding: 6px 12px;
            border-radius: 4px;
            font-size: 12px;
            font-weight: 500;
            cursor: pointer;
            transition: all 0.15s ease;
            user-select: none;
        }

        .subdiv-segment-btn:hover {
            color: var(--popup-title-color, #fff);
            background: var(--popup-surface-hover, rgba(255, 255, 255, 0.05));
        }

        .subdiv-segment-btn:focus-visible,
        .subdiv-select:focus-visible,
        .subdiv-custom-input:focus-visible {
            outline: 2px solid var(--popup-accent, #49e);
            outline-offset: 2px;
        }

        .subdiv-segment-btn.active {
            background: var(--popup-accent, #49e);
            color: var(--accent-contrast-text, #fff);
            box-shadow: 0 2px 6px var(--popup-accent-glow, rgba(73, 158, 238, 0.3));
        }

        .subdiv-section {
            background: var(--popup-surface, #202024);
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.06));
            border-radius: 6px;
            padding: 8px 12px;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }

        .subdiv-convert-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            width: 100%;
            gap: 12px;
            flex-wrap: wrap;
        }

        .subdiv-field-group {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
        }

        .subdiv-select {
            background: var(--popup-background, #18181b);
            color: var(--popup-text-main, #fff);
            border: 1px solid var(--popup-border-light, rgba(255, 255, 255, 0.15));
            border-radius: 4px;
            padding: 5px 8px;
            font-size: 13px;
            cursor: pointer;
        }

        .subdiv-fraction-group {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            color: var(--popup-text-sub, #bbb);
            font-weight: 500;
        }

        .subdiv-custom-input {
            background: var(--popup-background, #18181b);
            border: 1px solid var(--popup-border-light, rgba(255, 255, 255, 0.15));
            border-radius: 4px;
            color: var(--popup-text-main, #fff);
            padding: 5px 8px;
            font-size: 13px;
            width: 56px;
            text-align: center;
        }

        .subdiv-options-row {
            display: flex;
            flex-direction: column;
            gap: 6px;
            background: var(--popup-background, rgba(255, 255, 255, 0.02));
            padding: 8px 10px;
            border-radius: 6px;
        }

        .subdiv-checkbox-label {
            display: flex;
            align-items: center;
            gap: 8px;
            cursor: pointer;
            font-size: 12px;
            color: var(--popup-text-sub, #bbb);
            user-select: none;
        }

        .subdiv-checkbox-label input[type="checkbox"] {
            accent-color: var(--popup-accent, #49e);
            width: 15px;
            height: 15px;
            cursor: pointer;
        }

        .subdiv-preview-container {
            display: grid;
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
            gap: 8px;
            width: 100%;
            min-width: 0;
        }

        @media (max-width: 520px) {
            .subdiv-preview-container {
                grid-template-columns: minmax(0, 1fr);
            }
        }

        .subdiv-preview-box {
            display: flex;
            flex-direction: column;
            gap: 4px;
            min-width: 0;
            width: 100%;
        }

        .subdiv-preview-header {
            display: flex;
            justify-content: space-between;
            font-size: 11px;
            color: var(--popup-text-muted);
            font-weight: 500;
        }

        .subdiv-preview-content {
            background: var(--popup-surface);
            border: 1px solid var(--popup-border);
            border-radius: 6px;
            padding: 8px;
            font-family: Consolas, "Courier New", monospace;
            font-size: 12px;
            color: var(--popup-success);
            width: 100%;
            max-width: 100%;
            min-width: 0;
            height: 140px;
            box-sizing: border-box;
            overflow-x: hidden;
            overflow-y: auto;
            white-space: pre-wrap;
            overflow-wrap: anywhere;
            word-break: break-all;
            line-height: 1.4;
        }

        .subdiv-preview-content.original {
            color: var(--popup-text-sub);
        }

        .subdiv-stats-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 12px;
            font-weight: 600;
            color: var(--popup-text-sub);
            padding: 0 2px;
            gap: 8px;
            flex-wrap: wrap;
        }

        .subdiv-conflict-badge,
        .subdiv-success-badge,
        .subdiv-warning-badge,
        .subdiv-neutral-badge {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            border: none;
            padding: 3px 8px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: 600;
        }

        .subdiv-conflict-badge {
            background: var(--popup-danger);
            color: #ffffff;
        }

        .subdiv-success-badge {
            background: var(--popup-success);
            color: #ffffff;
        }

        .subdiv-warning-badge {
            background: var(--popup-warning, #f59e0b);
            color: #18181b;
        }

        .subdiv-neutral-badge {
            background: var(--popup-surface-hover, #3f3f46);
            color: var(--popup-text-main, #e4e4e7);
        }
    `;
    document.head.appendChild(style);
}

/**
 * 計算兩正整數最大公因數
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function gcdInt(a, b) {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y !== 0) {
        const tmp = x % y;
        x = y;
        y = tmp;
    }
    return x || 1;
}

/**
 * 取得警告類型對應的多語系文字
 * @param {string} type
 * @returns {string}
 */
function getWarningMessage(type) {
    switch (type) {
        case 'trailingNotes':
            return t('subdivision.statusWarningTrailing');
        case 'impreciseDivision':
            return t('subdivision.statusWarningImprecise');
        case 'incompleteGroup':
            return t('subdivision.statusWarningIncomplete');
        case 'controlConflict':
            return t('subdivision.statusWarningControl');
        case 'ratioTooComplex':
            return t('subdivision.statusWarningTooComplex');
        default:
            return '';
    }
}

/**
 * 開啟切分細分與轉換工具彈窗
 * @param {Object} options
 * @param {HTMLTextAreaElement} options.editorInput
 * @param {Function} [options.applyHighlight]
 * @param {Function} [options.recordEditorHistory]
 * @param {Function} [options.inputDebounce]
 */
export function openSubdivisionModal({
    editorInput,
    applyHighlight,
    recordEditorHistory,
    inputDebounce
}) {
    if (!editorInput) return;
    ensureSubdivisionStyles();

    const fullText = editorInput.value || '';
    const selStart = editorInput.selectionStart;
    const selEnd = editorInput.selectionEnd;
    const hasSelection = selStart !== selEnd && selEnd > selStart;

    let scope = hasSelection ? 'selection' : 'all';
    let scalePreset = '2x';
    let customNum = 2;
    let customDen = 1;
    let insertHeader = true;
    let restoreHeader = hasSelection;
    let mergeConflict = false;

    function getEffectiveDivision() {
        return scope === 'selection' && hasSelection
            ? detectDivisionBefore(fullText, selStart)
            : 4;
    }

    function getRatio() {
        switch (scalePreset) {
            case '2x':
                return { num: 2, den: 1 };
            case '4x':
                return { num: 4, den: 1 };
            case '1/2':
                return { num: 1, den: 2 };
            case '1/4':
                return { num: 1, den: 4 };
            case 'custom':
                return { num: customNum, den: customDen };
            default:
                return { num: 2, den: 1 };
        }
    }

    function getWorkingText() {
        if (scope === 'selection' && hasSelection) {
            return fullText.slice(selStart, selEnd);
        }
        return fullText;
    }

    function computeResult() {
        const { num, den } = getRatio();
        return scaleSimaiDivision(getWorkingText(), num, den, {
            activeDivision: getEffectiveDivision(),
            insertHeader,
            restoreHeader: scope === 'selection' && restoreHeader,
            mergeConflictNotes: mergeConflict
        });
    }

    const container = document.createElement('div');
    container.className = 'subdiv-modal-container';

    // 頂部範圍列
    const banner = document.createElement('div');
    banner.className = 'subdiv-banner';

    const scopeLabel = document.createElement('span');
    scopeLabel.className = 'subdiv-banner-label';
    scopeLabel.textContent = t('subdivision.scope');

    const scopeSegmented = document.createElement('div');
    scopeSegmented.className = 'subdiv-segmented';
    if (hasSelection) {
        scopeSegmented.innerHTML = `
            <button type="button" class="subdiv-segment-btn ${scope === 'selection' ? 'active' : ''}" data-scope="selection">${t('subdivision.scopeSelection')}</button>
            <button type="button" class="subdiv-segment-btn ${scope === 'all' ? 'active' : ''}" data-scope="all">${t('subdivision.scopeAll')}</button>
        `;
    } else {
        scopeSegmented.innerHTML = `
            <button type="button" class="subdiv-segment-btn active" data-scope="all">${t('subdivision.scopeAll')}</button>
        `;
    }

    banner.append(scopeLabel, scopeSegmented);

    // 倍率設定區
    const configSection = document.createElement('div');
    configSection.className = 'subdiv-section';

    // 選項區
    const optionsSection = document.createElement('div');
    optionsSection.className = 'subdiv-options-row';

    // 預覽區（直接保留元素參照）
    const previewContainer = document.createElement('div');
    previewContainer.className = 'subdiv-preview-container';

    const originalBox = document.createElement('div');
    originalBox.className = 'subdiv-preview-box';
    originalBox.innerHTML = `
        <div class="subdiv-preview-header">
            <span>${t('subdivision.previewOriginal')}</span>
            <span data-role="orig-count"></span>
        </div>
        <div class="subdiv-preview-content original" data-role="orig-preview"></div>
    `;

    const resultBox = document.createElement('div');
    resultBox.className = 'subdiv-preview-box';
    resultBox.innerHTML = `
        <div class="subdiv-preview-header">
            <span>${t('subdivision.previewResult')}</span>
            <span data-role="res-count"></span>
        </div>
        <div class="subdiv-preview-content" data-role="res-preview"></div>
    `;

    const origEl = originalBox.querySelector('[data-role="orig-preview"]');
    const resEl = resultBox.querySelector('[data-role="res-preview"]');
    const origCountEl = originalBox.querySelector('[data-role="orig-count"]');
    const resCountEl = resultBox.querySelector('[data-role="res-count"]');

    previewContainer.append(originalBox, resultBox);

    // 預覽標題與狀態列
    const previewTitleRow = document.createElement('div');
    previewTitleRow.className = 'subdiv-stats-bar';

    const previewTitleSpan = document.createElement('span');
    previewTitleSpan.textContent = t('subdivision.previewTitle');

    previewTitleRow.append(previewTitleSpan);

    // 預覽區塊（標題與預覽框同包於一個卡片區塊）
    const previewSection = document.createElement('div');
    previewSection.className = 'subdiv-section';
    previewSection.append(previewTitleRow, previewContainer);

    container.append(banner, configSection, optionsSection, previewSection);

    function renderConfigUI() {
        const isCustom = scalePreset === 'custom';
        configSection.innerHTML = `
            <div class="subdiv-convert-row">
                <label for="subdiv-scale-select" class="subdiv-banner-label">${t('subdivision.scaleLabel')}</label>
                <div class="subdiv-field-group">
                    <select id="subdiv-scale-select" class="subdiv-select">
                        <option value="2x" ${scalePreset === '2x' ? 'selected' : ''}>${t('subdivision.scale2x')}</option>
                        <option value="4x" ${scalePreset === '4x' ? 'selected' : ''}>${t('subdivision.scale4x')}</option>
                        <option value="1/2" ${scalePreset === '1/2' ? 'selected' : ''}>${t('subdivision.scaleHalf')}</option>
                        <option value="1/4" ${scalePreset === '1/4' ? 'selected' : ''}>${t('subdivision.scaleQuarter')}</option>
                        <option value="custom" ${isCustom ? 'selected' : ''}>${t('subdivision.scaleCustom')}</option>
                    </select>
                    <div id="subdiv-fraction-wrap" class="subdiv-fraction-group" style="display:${isCustom ? 'inline-flex' : 'none'};">
                        <span>×</span>
                        <input type="number" id="subdiv-custom-num" class="subdiv-custom-input" min="1" max="64" value="${customNum}" aria-label="${t('subdivision.customNumerator')}">
                        <span>/</span>
                        <input type="number" id="subdiv-custom-den" class="subdiv-custom-input" min="1" max="64" value="${customDen}" aria-label="${t('subdivision.customDenominator')}">
                    </div>
                </div>
            </div>
        `;

        renderOptionsUI();
        updatePreview();
    }

    function renderOptionsUI() {
        const { num, den } = getRatio();
        const reducedDen = den / gcdInt(num, den);
        const showMergeOption = reducedDen > 1;

        optionsSection.innerHTML = `
            <label class="subdiv-checkbox-label">
                <input type="checkbox" id="subdiv-opt-insert-header" ${insertHeader ? 'checked' : ''}>
                <span>${t('subdivision.insertHeader')}</span>
            </label>
            ${scope === 'selection' ? `
                <label class="subdiv-checkbox-label">
                    <input type="checkbox" id="subdiv-opt-restore-header" ${restoreHeader ? 'checked' : ''}>
                    <span>${t('subdivision.restoreHeader')}</span>
                </label>
            ` : ''}
            ${showMergeOption ? `
                <label class="subdiv-checkbox-label">
                    <input type="checkbox" id="subdiv-opt-merge-conflict" ${mergeConflict ? 'checked' : ''}>
                    <span>${t('subdivision.mergeConflict')}</span>
                </label>
            ` : ''}
        `;
    }

    function updatePreview() {
        const origText = getWorkingText();
        const res = computeResult();

        origEl.textContent = origText;
        resEl.textContent = res.result;
        origCountEl.textContent = t('subdivision.stepUnit', { count: res.originalSteps || 0 });
        resCountEl.textContent = t('subdivision.stepUnit', { count: res.newSteps || 0 });

        const badge = document.createElement('span');
        const warnings = res.warnings || [];
        const conflicts = res.conflicts || [];

        if (!res.changed && warnings.length === 0) {
            badge.className = 'subdiv-neutral-badge';
            badge.textContent = t('subdivision.statusNoChange');
        } else if (conflicts.length > 0) {
            badge.className = 'subdiv-conflict-badge';
            badge.textContent = t('subdivision.statusConflicts', { count: conflicts.length });
        } else if (warnings.length > 0) {
            badge.className = 'subdiv-warning-badge';
            badge.textContent = getWarningMessage(warnings[0].type);
        } else {
            badge.className = 'subdiv-success-badge';
            badge.textContent = t('subdivision.statusLossless');
        }

        previewTitleRow.replaceChildren(previewTitleSpan, badge);
    }

    function clampFactor(rawVal) {
        const parsed = parseInt(rawVal, 10);
        if (isNaN(parsed) || parsed < 1) return null;
        return Math.min(64, parsed);
    }

    container.addEventListener('click', (e) => {
        const scopeBtn = e.target.closest('[data-scope]');
        if (!scopeBtn) return;

        scope = scopeBtn.dataset.scope;
        container.querySelectorAll('[data-scope]').forEach(b => b.classList.remove('active'));
        scopeBtn.classList.add('active');

        restoreHeader = (scope === 'selection');
        renderOptionsUI();
        updatePreview();
    });

    container.addEventListener('input', (e) => {
        if (e.target.id === 'subdiv-custom-num') {
            const val = clampFactor(e.target.value);
            if (val !== null) {
                customNum = val;
                renderOptionsUI();
                updatePreview();
            }
        } else if (e.target.id === 'subdiv-custom-den') {
            const val = clampFactor(e.target.value);
            if (val !== null) {
                customDen = val;
                renderOptionsUI();
                updatePreview();
            }
        }
    });

    container.addEventListener('change', (e) => {
        if (e.target.id === 'subdiv-scale-select') {
            scalePreset = e.target.value;
            const fractionWrap = configSection.querySelector('#subdiv-fraction-wrap');
            if (fractionWrap) {
                fractionWrap.style.display = scalePreset === 'custom' ? 'inline-flex' : 'none';
            }
            if (scalePreset === 'custom') {
                const numInput = configSection.querySelector('#subdiv-custom-num');
                if (numInput) numInput.focus();
            }
            renderOptionsUI();
            updatePreview();
        } else if (e.target.id === 'subdiv-opt-insert-header') {
            insertHeader = e.target.checked;
            updatePreview();
        } else if (e.target.id === 'subdiv-opt-restore-header') {
            restoreHeader = e.target.checked;
            updatePreview();
        } else if (e.target.id === 'subdiv-opt-merge-conflict') {
            mergeConflict = e.target.checked;
            updatePreview();
        }
    });

    renderConfigUI();

    let modalInstance = null;
    modalInstance = popupWindow({
        title: t('subdivision.title'),
        customContent: container,
        width: 660,
        buttons: [
            {
                text: t('popup.cancel') || '取消',
                onClick: () => {
                    modalInstance?.close();
                }
            },
            {
                text: t('subdivision.apply'),
                isPrimary: true,
                onClick: () => {
                    const res = computeResult();
                    if (!res.changed && res.result === getWorkingText()) {
                        modalInstance?.close();
                        return;
                    }

                    const originalFull = editorInput.value || '';

                    if (scope === 'selection' && hasSelection) {
                        const newFull = `${originalFull.slice(0, selStart)}${res.result}${originalFull.slice(selEnd)}`;
                        editorInput.value = newFull;
                        editorInput.setSelectionRange(selStart, selStart + res.result.length);
                    } else {
                        editorInput.value = res.result;
                        editorInput.setSelectionRange(0, 0);
                    }

                    if (typeof applyHighlight === 'function') {
                        applyHighlight(editorInput.value);
                    }
                    if (typeof recordEditorHistory === 'function') {
                        recordEditorHistory();
                    }
                    if (typeof inputDebounce === 'function') {
                        inputDebounce();
                    }

                    editorInput.focus();
                    simpleToast({
                        content: t('subdivision.appliedToast'),
                        type: 'success',
                        timeout: 1800
                    });

                    modalInstance?.close();
                }
            }
        ]
    });
}
