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
import {
    createSettingRow,
    createSettingDropdown,
    createSettingNumberInput,
    createSettingCheckbox
} from './settingControls.js';
import { buildEl } from '../core/dom.js';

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

const QUICK_SUBDIVISION_RATIOS = Object.freeze({
    '2x': Object.freeze([2, 1]),
    '4x': Object.freeze([4, 1]),
    '1/2': Object.freeze([1, 2]),
    '1/4': Object.freeze([1, 4]),
});

/**
 * 依預設倍率直接執行切分轉換（有選取區段時僅轉換選取並還原標頭，未選取時轉換全文）。
 * @param {string} preset - '2x' | '4x' | '1/2' | '1/4'
 * @param {Object} options
 * @param {HTMLTextAreaElement} options.editorInput
 * @param {Function} [options.applyHighlight]
 * @param {Function} [options.recordEditorHistory]
 * @param {Function} [options.inputDebounce]
 * @returns {boolean} 是否實際套用了變更
 */
export function applyQuickSubdivisionPreset(preset, {
    editorInput,
    applyHighlight,
    recordEditorHistory,
    inputDebounce
} = {}) {
    const ratio = QUICK_SUBDIVISION_RATIOS[preset];
    if (!ratio || !editorInput) return false;

    const fullText = editorInput.value || '';
    const selStart = editorInput.selectionStart;
    const selEnd = editorInput.selectionEnd;
    const hasSelection = selStart !== selEnd && selEnd > selStart;
    const workingText = hasSelection ? fullText.slice(selStart, selEnd) : fullText;
    const activeDivision = hasSelection ? detectDivisionBefore(fullText, selStart) : 4;
    const [num, den] = ratio;

    const res = scaleSimaiDivision(workingText, num, den, {
        activeDivision,
        insertHeader: true,
        restoreHeader: hasSelection,
        mergeConflictNotes: false
    });
    if (!res.changed && res.result === workingText) {
        return false;
    }

    if (hasSelection) {
        const newFull = `${fullText.slice(0, selStart)}${res.result}${fullText.slice(selEnd)}`;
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

    simpleToast({
        content: t('subdivision.appliedToast'),
        type: 'success',
        timeout: 1800
    });
    editorInput.focus();
    return true;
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

    // 版型與錄影窗口一致：上方固定預覽卡片，下方為可捲動的設定列
    const container = buildEl('div', { className: 'popup-form-container record-video-modal' });

    const previewCard = buildEl('div', { className: 'record-video-preview-card' });
    previewCard.innerHTML = `
        <div class="record-video-preview-header">
            <span class="record-video-preview-title">${t('subdivision.previewTitle')}</span>
            <div class="record-video-preview-actions" data-role="status"></div>
        </div>
        <div class="subdiv-preview-container">
            <div class="subdiv-preview-box">
                <div class="subdiv-preview-header">
                    <span>${t('subdivision.previewOriginal')}</span>
                    <span data-role="orig-count"></span>
                </div>
                <div class="subdiv-preview-content original" data-role="orig-preview"></div>
            </div>
            <div class="subdiv-preview-box">
                <div class="subdiv-preview-header">
                    <span>${t('subdivision.previewResult')}</span>
                    <span data-role="res-count"></span>
                </div>
                <div class="subdiv-preview-content" data-role="res-preview"></div>
            </div>
        </div>
    `;

    const statusEl = previewCard.querySelector('[data-role="status"]');
    const origEl = previewCard.querySelector('[data-role="orig-preview"]');
    const resEl = previewCard.querySelector('[data-role="res-preview"]');
    const origCountEl = previewCard.querySelector('[data-role="orig-count"]');
    const resCountEl = previewCard.querySelector('[data-role="res-count"]');

    const scopeSelect = createSettingDropdown(scope, [
        { value: 'selection', label: t('subdivision.scopeSelection') },
        { value: 'all', label: t('subdivision.scopeAll') }
    ], 'record-video-dropdown');
    scopeSelect.options[0].disabled = !hasSelection;

    const scaleSelect = createSettingDropdown(scalePreset, [
        { value: '2x', label: t('subdivision.scale2x') },
        { value: '4x', label: t('subdivision.scale4x') },
        { value: '1/2', label: t('subdivision.scaleHalf') },
        { value: '1/4', label: t('subdivision.scaleQuarter') },
        { value: 'custom', label: t('subdivision.scaleCustom') }
    ], 'record-video-dropdown');

    const createFactorInput = (value, id) => {
        const wrap = createSettingNumberInput(value, 1, 1, 64);
        wrap.querySelector('input').id = id;
        return wrap;
    };
    const customContainer = buildEl('div', { className: 'popup-setting-subbody record-video-subbody' });
    customContainer.append(
        createSettingRow(t('subdivision.customNumerator'), createFactorInput(customNum, 'subdiv-custom-num')),
        createSettingRow(t('subdivision.customDenominator'), createFactorInput(customDen, 'subdiv-custom-den'))
    );

    const insertCheck = createSettingCheckbox(insertHeader, 'subdiv-opt-insert-header');
    const restoreCheck = createSettingCheckbox(restoreHeader, 'subdiv-opt-restore-header');
    const mergeCheck = createSettingCheckbox(mergeConflict, 'subdiv-opt-merge-conflict');
    const restoreRow = createSettingRow(t('subdivision.restoreHeader'), restoreCheck);
    const mergeRow = createSettingRow(t('subdivision.mergeConflict'), mergeCheck);

    const scrollBody = buildEl('div', { className: 'record-video-scroll-body' });
    scrollBody.append(
        createSettingRow(t('subdivision.scope'), scopeSelect),
        createSettingRow(t('subdivision.scaleLabel'), scaleSelect),
        customContainer,
        createSettingRow(t('subdivision.insertHeader'), insertCheck),
        restoreRow,
        mergeRow
    );

    container.append(previewCard, scrollBody);

    // 依目前範圍與倍率決定要顯示的選項列
    function renderOptionsUI() {
        const { num, den } = getRatio();
        restoreRow.hidden = scope !== 'selection';
        restoreCheck.checked = restoreHeader;
        mergeRow.hidden = den / gcdInt(num, den) <= 1;
        customContainer.classList.toggle('open', scalePreset === 'custom');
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
            badge.className = 'popup-badge popup-badge-muted';
            badge.textContent = t('subdivision.statusNoChange');
        } else if (conflicts.length > 0) {
            badge.className = 'popup-badge popup-badge-danger';
            badge.textContent = t('subdivision.statusConflicts', { count: conflicts.length });
        } else if (warnings.length > 0) {
            badge.className = 'popup-badge popup-badge-warning';
            badge.textContent = getWarningMessage(warnings[0].type);
        } else {
            badge.className = 'popup-badge popup-badge-success';
            badge.textContent = t('subdivision.statusLossless');
        }

        statusEl.replaceChildren(badge);
    }

    function clampFactor(rawVal) {
        const parsed = parseInt(rawVal, 10);
        if (isNaN(parsed) || parsed < 1) return null;
        return Math.min(64, parsed);
    }

    scopeSelect.addEventListener('change', () => {
        scope = scopeSelect.value;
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
        if (e.target === scaleSelect) {
            scalePreset = scaleSelect.value;
            renderOptionsUI();
            if (scalePreset === 'custom') {
                customContainer.querySelector('input').focus();
            }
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

    renderOptionsUI();
    updatePreview();

    let modalInstance = null;
    modalInstance = popupWindow({
        title: t('subdivision.title'),
        customContent: container,
        width: '440px',
        buttons: [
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

                    simpleToast({
                        content: t('subdivision.appliedToast'),
                        type: 'success',
                        timeout: 1800
                    });

                    // 需先關閉彈窗解除背景 inert，編輯器才能取得焦點
                    modalInstance?.close();
                    editorInput.focus();
                }
            },
            {
                text: t('popup.cancel') || '取消',
                onClick: () => {
                    modalInstance?.close();
                }
            }
        ]
    });
}
