import { t } from '../i18n.js';
import { simpleToast } from '../helper.js';
import { normalizeHexColor } from '../core/themeManager.js';
import { buildEl } from '../core/dom.js';

/**
 * 建立設定分區標題列
 * @param {string} titleText
 * @returns {HTMLDivElement}
 */
export function createSettingSectionTitle(titleText) {
    const headerEl = buildEl('div', { className: 'popup-setting-section-title', textContent: titleText });
    return headerEl;
}

/**
 * 建立可收合的設定分區標題與子項目容器
 * @param {string} titleText
 * @param {Object} [options={}]
 * @param {boolean} [options.collapsed=false]
 * @param {string} [options.i18nKey='']
 * @returns {{ headerEl: HTMLDivElement, bodyEl: HTMLDivElement, setCollapsed: Function }}
 */
export function createCollapsibleSettingGroup(titleText, { collapsed = false, i18nKey = '' } = {}) {
    const headerEl = buildEl('div', {
        className: 'popup-setting-section-title popup-setting-section-collapsible',
        'role': 'button',
        'tabindex': '0',
    });

    const titleSpan = buildEl('span', { className: 'popup-setting-section-title-text', textContent: titleText });
    if (i18nKey) {
        titleSpan.dataset.i18n = i18nKey;
    }

    const chevron = buildEl('span', {
        className: 'material-symbols-outlined popup-setting-section-chevron',
        'translate': 'no',
        textContent: 'keyboard_arrow_down',
    });

    headerEl.appendChild(titleSpan);
    headerEl.appendChild(chevron);

    const bodyEl = buildEl('div', { className: 'popup-setting-section-body' });

    let isCollapsed = Boolean(collapsed);
    const setCollapsed = (nextCollapsed) => {
        isCollapsed = Boolean(nextCollapsed);
        headerEl.classList.toggle('collapsed', isCollapsed);
        bodyEl.classList.toggle('collapsed', isCollapsed);
        headerEl.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    };
    setCollapsed(isCollapsed);

    const toggle = () => setCollapsed(!isCollapsed);
    headerEl.addEventListener('click', toggle);
    headerEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
        }
    });

    return { headerEl, bodyEl, setCollapsed };
}

/**
 * 建立設定標籤旁的資訊提示圖示（支援滑鼠懸停與觸控點擊切換）
 * @param {string} tooltipText
 * @returns {HTMLSpanElement}
 */
function createSettingTooltipIcon(tooltipText) {
    const infoBtn = buildEl('span', { className: 'popup-setting-info-btn', 'role': 'button', 'tabindex': '0', 'aria-label': tooltipText });

    const icon = buildEl('span', {
        className: 'material-symbols-outlined popup-setting-info-icon',
        'translate': 'no',
        textContent: 'info',
    });

    const bubble = buildEl('div', { className: 'popup-setting-info-tooltip', 'role': 'tooltip', textContent: tooltipText });

    let isPinned = false;
    let isHovered = false;
    let isFocused = false;
    let listenersBound = false;

    const handleScrollOrResize = () => {
        isPinned = false;
        isHovered = false;
        hideBubble();
    };

    const bindWindowListeners = () => {
        if (listenersBound) return;
        listenersBound = true;
        window.addEventListener('scroll', handleScrollOrResize, { capture: true, passive: true });
        window.addEventListener('resize', handleScrollOrResize, { passive: true });
    };

    const unbindWindowListeners = () => {
        if (!listenersBound) return;
        listenersBound = false;
        window.removeEventListener('scroll', handleScrollOrResize, { capture: true });
        window.removeEventListener('resize', handleScrollOrResize);
    };

    const hideBubble = () => {
        bubble.classList.remove('is-visible');
        bubble.remove();
        infoBtn.classList.remove('open');
        unbindWindowListeners();
    };

    const positionBubble = () => {
        if (!bubble.isConnected) {
            document.body.appendChild(bubble);
        }
        bubble.classList.add('is-visible');
        const btnRect = infoBtn.getBoundingClientRect();
        const tipRect = bubble.getBoundingClientRect();
        const margin = 12;

        let left = btnRect.left;
        let top = btnRect.bottom + 6;
        if (left + tipRect.width > window.innerWidth - margin) {
            left = Math.max(margin, window.innerWidth - tipRect.width - margin);
        }
        if (left < margin) left = margin;
        if (top + tipRect.height > window.innerHeight - margin && btnRect.top - tipRect.height - 6 >= margin) {
            top = btnRect.top - tipRect.height - 6;
        }
        bubble.style.left = `${Math.round(left)}px`;
        bubble.style.top = `${Math.round(top)}px`;
    };

    const syncVisibility = () => {
        if (!infoBtn.isConnected) {
            isPinned = false;
            isHovered = false;
            isFocused = false;
            hideBubble();
            return;
        }
        if (isPinned || isHovered || isFocused) {
            infoBtn.classList.toggle('open', isPinned);
            bindWindowListeners();
            positionBubble();
        } else {
            hideBubble();
        }
    };

    infoBtn.addEventListener('mouseenter', () => {
        isHovered = true;
        syncVisibility();
    });
    infoBtn.addEventListener('mouseleave', () => {
        isHovered = false;
        syncVisibility();
    });
    infoBtn.addEventListener('focus', () => {
        isFocused = true;
        syncVisibility();
    });
    infoBtn.addEventListener('blur', () => {
        isFocused = false;
        isPinned = false;
        syncVisibility();
    });
    infoBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        isPinned = !isPinned;
        syncVisibility();
    });
    infoBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            isPinned = !isPinned;
            syncVisibility();
        } else if (e.key === 'Escape') {
            const wasOpen = isPinned || isHovered || isFocused;
            if (wasOpen) {
                e.preventDefault();
                e.stopPropagation();
            }
            isPinned = false;
            isHovered = false;
            isFocused = false;
            syncVisibility();
        }
    });

    infoBtn.appendChild(icon);
    return infoBtn;
}

/**
 * 建立可點擊複製設定鍵名的小灰字提示
 * @param {string} settingKey
 * @returns {HTMLSpanElement}
 */
function createSettingKeyHint(settingKey) {
    const hintTitle = t('settings.copyKeyHint');
    const keyEl = buildEl('span', {
        className: 'popup-setting-key-hint',
        textContent: settingKey,
        title: hintTitle,
        'role': 'button',
        'tabindex': '0',
        'aria-label': `${hintTitle}: ${settingKey}`,
    });

    const copyKey = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
            return;
        }
        try {
            await navigator.clipboard.writeText(settingKey);
            simpleToast({
                content: t('toast.settingKeyCopied', { key: settingKey }),
                type: 'info',
                timeout: 1500,
            });
        } catch {
            // 剪貼簿權限受限時靜默略過
        }
    };

    keyEl.addEventListener('click', copyKey);
    keyEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            copyKey(e);
        }
    });

    return keyEl;
}

function populateLabelWithTooltip(targetEl, labelText, tooltipText, settingKey = '') {
    if (!settingKey) {
        if (!tooltipText) {
            targetEl.textContent = labelText;
            return;
        }
        targetEl.classList.add('popup-setting-label-with-info');
        const textSpan = buildEl('span', { textContent: labelText });
        targetEl.appendChild(textSpan);
        targetEl.appendChild(createSettingTooltipIcon(tooltipText));
        return;
    }

    targetEl.classList.add('popup-setting-label-stack');
    const mainEl = buildEl('span', { className: 'popup-setting-label-main' });
    if (tooltipText) {
        mainEl.classList.add('popup-setting-label-with-info');
        const textSpan = buildEl('span', { textContent: labelText });
        mainEl.appendChild(textSpan);
        mainEl.appendChild(createSettingTooltipIcon(tooltipText));
    } else {
        mainEl.textContent = labelText;
    }
    targetEl.appendChild(mainEl);
    targetEl.appendChild(createSettingKeyHint(settingKey));
}

/**
 * 建立與設定頁一致的設定列 (Row)
 * @param {string} labelText
 * @param {HTMLElement} element
 * @param {Object} [options={}]
 * @param {string} [options.tooltip='']
 * @param {string} [options.settingKey='']
 * @returns {HTMLDivElement}
 */
export function createSettingRow(labelText, element, options = {}) {
    const tooltipText = (options && typeof options.tooltip === 'string') ? options.tooltip : '';
    const settingKey = (options && typeof options.settingKey === 'string') ? options.settingKey.trim() : '';
    const row = buildEl('div', { className: 'popup-setting-row' });

    // 1. Checkbox
    if (element.type === 'checkbox') {
        const wrapper = buildEl('label', { className: 'popup-setting-wrapper' });
        const text = buildEl('span', { className: 'popup-setting-text' });
        populateLabelWithTooltip(text, labelText, tooltipText, settingKey);
        wrapper.appendChild(text);
        wrapper.appendChild(element);
        row.appendChild(wrapper);
        return row;
    }

    // 2. Range (自訂 div 滑桿主容器；使用 div 避免 label 攔截雙擊數值輸入框的焦點)
    if (element.type === 'range') {
        const wrapper = buildEl('div', { className: 'popup-setting-wrapper popup-setting-wrapper-range' });
        const text = buildEl('span', { className: 'popup-setting-text' });
        populateLabelWithTooltip(text, labelText, tooltipText, settingKey);

        if (element._resetBtn) {
            const header = buildEl('div', { className: 'popup-setting-range-header' });
            header.appendChild(text);
            header.appendChild(element._resetBtn);
            wrapper.appendChild(header);
        } else {
            wrapper.appendChild(text);
        }
        wrapper.appendChild(element);
        row.appendChild(wrapper);
        return row;
    }

    // 3. Object (子屬性折疊選單)
    if (element.dataset && element.dataset.type === 'object-container') {
        row.className = 'popup-setting-row popup-setting-row-object';

        const header = buildEl('div', {
            className: 'popup-setting-object-header',
            'role': 'button',
            'tabindex': '0',
            'aria-expanded': 'false',
        });
        const titleSpan = document.createElement('span');
        populateLabelWithTooltip(titleSpan, labelText, tooltipText, settingKey);
        const arrowSpan = buildEl('span', {
            className: 'popup-setting-arrow-icon',
            'aria-hidden': 'true',
            textContent: '▼',
        });
        header.appendChild(titleSpan);
        header.appendChild(arrowSpan);

        const subBody = element;
        subBody.className = 'popup-setting-subbody';

        const toggle = () => {
            const isExpanded = subBody.classList.toggle('open');
            arrowSpan.classList.toggle('expanded', isExpanded);
            header.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        };
        header.addEventListener('click', toggle);
        header.addEventListener('keydown', (e) => {
            if (e.target !== header) return;
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggle();
            }
        });

        row.appendChild(header);
        row.appendChild(subBody);
        return row;
    }

    // 4. Color Wrap
    if (element.classList && element.classList.contains('popup-setting-color-wrap')) {
        const label = buildEl('label', { className: 'popup-setting-label' });
        populateLabelWithTooltip(label, labelText, tooltipText, settingKey);
        row.appendChild(label);
        row.appendChild(element);
        return row;
    }

    // 5. Button
    if (element.tagName === 'BUTTON') {
        const label = buildEl('label', { className: 'popup-setting-label' });
        populateLabelWithTooltip(label, labelText, tooltipText);
        element.className = 'popup-setting-element';
        row.appendChild(label);
        row.appendChild(element);
        return row;
    }

    // 6. 一般 Number / Dropdown / Text
    const label = buildEl('label', { className: 'popup-setting-label' });
    populateLabelWithTooltip(label, labelText, tooltipText, settingKey);
    if (!element.classList.contains('popup-setting-dropdown') &&
        !element.classList.contains('popup-setting-input') &&
        !element.classList.contains('popup-setting-color-wrap') &&
        !element.classList.contains('popup-setting-number-wrap')) {
        element.classList.add('popup-setting-input');
    }
    row.appendChild(label);
    row.appendChild(element);
    return row;
}

/**
 * 建立與設定頁一致的 Range 滑桿元件（含即時數值與雙擊編輯）
 * @param {number} value
 * @param {number} [min=0]
 * @param {number} [max=1]
 * @param {number} [step=0.1]
 * @param {Function} [onInputCallback]
 * @param {Object} [options={}]
 * @param {string} [options.suffix=''] 顯示於數值後的單位字元（例如 '%'）
 * @param {number} [options.defaultValue] 預設值；提供時會在滑桿右側顯示還原預設按鈕
 * @param {string} [options.resetTitle] 還原預設按鈕提示文字
 * @returns {HTMLDivElement}
 */
export function createSettingRangeInput(value, min = 0, max = 1, step = 0.1, onInputCallback, options = {}) {
    const suffix = options.suffix || '';
    const hasDefault = options.defaultValue !== undefined && options.defaultValue !== null && !Number.isNaN(parseFloat(options.defaultValue));
    const defaultNum = hasDefault ? parseFloat(options.defaultValue) : NaN;
    const defaultEpsilon = Math.max(1e-6, Math.abs(step) * 0.001);
    const wrap = buildEl('div', { className: 'popup-setting-range-wrap' });

    const input = buildEl('input', { type: 'range', className: 'popup-setting-range', min: min, max: max, step: step, value: value });

    const valSpan = buildEl('span', { className: 'popup-setting-range-val' });
    const formatVal = (v) => {
        const num = parseFloat(v);
        if (isNaN(num)) return v;
        if (step >= 1) return Math.round(num).toString();
        const precision = step < 0.01 ? 3 : (step < 0.1 ? 2 : 1);
        return num.toFixed(precision);
    };

    let resetBtn = null;
    if (hasDefault) {
        resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'popup-setting-kb-icon-btn popup-setting-range-reset-btn';
        const resetLabel = options.resetTitle || t('keybindings.resetBtn') || '還原預設';
        resetBtn.title = resetLabel;
        resetBtn.setAttribute('aria-label', resetLabel);
        resetBtn.innerHTML = '<span class="material-symbols-outlined" translate="no">restart_alt</span>';
        resetBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (resetBtn.disabled) return;
            input.value = String(defaultNum);
            updateVisuals();
            const finalNum = parseFloat(input.value);
            if (onInputCallback && !isNaN(finalNum)) onInputCallback(finalNum);
            input.dispatchEvent(new Event('change', { bubbles: true }));
        });
    }

    const updateVisuals = () => {
        const formatted = formatVal(input.value);
        valSpan.textContent = suffix ? `${formatted}${suffix}` : formatted;
        const minNum = parseFloat(input.min);
        const maxNum = parseFloat(input.max);
        const curVal = parseFloat(input.value);
        const pct = (maxNum <= minNum) ? 0 : Math.max(0, Math.min(100, ((curVal - minNum) / (maxNum - minNum)) * 100));
        input.style.setProperty('--range-pct', `${pct}%`);
        if (resetBtn) {
            const isAtDefault = !Number.isNaN(curVal) && Math.abs(curVal - defaultNum) < defaultEpsilon;
            resetBtn.hidden = isAtDefault;
            resetBtn.disabled = isAtDefault;
        }
    };

    updateVisuals();

    input.addEventListener('input', () => {
        updateVisuals();
        if (onInputCallback) onInputCallback(parseFloat(input.value));
    });
    input.addEventListener('change', () => {
        updateVisuals();
    });

    let isEditing = false;
    const enterEditMode = () => {
        if (isEditing) return;
        isEditing = true;

        const editInput = buildEl('input', {
            type: 'number',
            className: 'popup-setting-range-edit',
            step: 'any',
            min: input.min,
            max: input.max,
            value: formatVal(input.value),
        });

        let finished = false;
        const finishEdit = (commit) => {
            if (finished) return;
            finished = true;
            isEditing = false;

            if (commit) {
                const parsed = parseFloat(editInput.value);
                if (!isNaN(parsed) && Number.isFinite(parsed)) {
                    const minNum = parseFloat(input.min);
                    const maxNum = parseFloat(input.max);
                    let clamped = parsed;
                    if (Number.isFinite(minNum)) clamped = Math.max(minNum, clamped);
                    if (Number.isFinite(maxNum)) clamped = Math.min(maxNum, clamped);
                    input.value = String(clamped);
                    updateVisuals();
                    const finalNum = parseFloat(input.value);
                    if (onInputCallback && !isNaN(finalNum)) onInputCallback(finalNum);
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                } else {
                    updateVisuals();
                }
            } else {
                updateVisuals();
            }

            if (editInput.parentNode) {
                editInput.replaceWith(valSpan);
            }
        };

        editInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                finishEdit(true);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                finishEdit(false);
            }
        });
        editInput.addEventListener('blur', () => finishEdit(true));

        valSpan.replaceWith(editInput);
        editInput.focus();
        editInput.select();
    };

    valSpan.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        enterEditMode();
    });

    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    valSpan.addEventListener('pointerup', (e) => {
        if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
        const now = Date.now();
        const dist = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
        if (lastTapTime && (now - lastTapTime) <= 320 && dist <= 24) {
            lastTapTime = 0;
            e.preventDefault();
            e.stopPropagation();
            enterEditMode();
        } else {
            lastTapTime = now;
            lastTapX = e.clientX;
            lastTapY = e.clientY;
        }
    });

    wrap.type = 'range';
    Object.defineProperty(wrap, 'value', {
        get: () => input.value,
        set: (v) => {
            input.value = v;
            updateVisuals();
        }
    });
    wrap.min = min;
    wrap.max = max;
    wrap.step = step;
    wrap._updateDisplay = () => {
        updateVisuals();
    };

    wrap._resetBtn = resetBtn;
    wrap.appendChild(input);
    wrap.appendChild(valSpan);
    if (resetBtn) wrap.appendChild(resetBtn);
    return wrap;
}

/**
 * 建立與設定頁一致的數字輸入框（手機端附帶虛擬上下箭頭）
 * @param {number} value
 * @param {number} [step=0.1]
 * @param {number} [min=-999]
 * @param {number} [max=9999]
 * @returns {HTMLDivElement}
 */
export function createSettingNumberInput(value, step = 0.1, min = -999, max = 9999) {
    const wrap = buildEl('div', { className: 'popup-setting-number-wrap' });

    const input = buildEl('input', {
        type: 'number',
        className: 'popup-setting-input popup-setting-number-input',
        step: step,
        min: min,
        max: max,
        value: value,
    });

    const spinners = buildEl('div', { className: 'popup-setting-number-spinners' });

    const createSpinButton = (dirClass, iconName, ariaLabel) => {
        const btn = buildEl('button', {
            type: 'button',
            className: `popup-setting-spin-btn ${dirClass}`,
            'aria-label': ariaLabel,
            innerHTML: `<span class="material-symbols-outlined" translate="no">${iconName}</span>`,
        });
        return btn;
    };

    const upBtn = createSpinButton('is-up', 'keyboard_arrow_up', 'Increase');
    const downBtn = createSpinButton('is-down', 'keyboard_arrow_down', 'Decrease');

    const countDecimals = (n) => {
        const str = String(n);
        if (str.includes('e-')) {
            const [, exp] = str.split('e-');
            return parseInt(exp, 10) || 0;
        }
        const dotIdx = str.indexOf('.');
        return dotIdx === -1 ? 0 : str.length - dotIdx - 1;
    };

    const getBounds = () => {
        const minNum = Number(input.min);
        const maxNum = Number(input.max);
        return {
            hasMin: input.min !== '' && Number.isFinite(minNum),
            hasMax: input.max !== '' && Number.isFinite(maxNum),
            minNum,
            maxNum,
        };
    };

    const updateSpinDisabledState = () => {
        const cur = parseFloat(input.value);
        const { hasMin, hasMax, minNum, maxNum } = getBounds();
        if (!Number.isFinite(cur)) {
            upBtn.disabled = false;
            downBtn.disabled = false;
            return;
        }
        upBtn.disabled = hasMax && cur >= maxNum;
        downBtn.disabled = hasMin && cur <= minNum;
    };

    const stepValue = (direction) => {
        const parsedStep = Number(input.step);
        const stepNum = (Number.isFinite(parsedStep) && parsedStep > 0) ? parsedStep : 1;
        const rawCur = parseFloat(input.value);
        const fallbackBase = Number.isFinite(Number(value)) ? Number(value) : 0;
        const current = Number.isFinite(rawCur) ? rawCur : fallbackBase;

        const decimals = Math.min(8, Math.max(countDecimals(stepNum), countDecimals(current)));
        let next = Number((current + direction * stepNum).toFixed(decimals));

        const { hasMin, hasMax, minNum, maxNum } = getBounds();
        if (hasMin) next = Math.max(minNum, next);
        if (hasMax) next = Math.min(maxNum, next);

        input.value = String(next);
        updateSpinDisabledState();
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const bindSpinButton = (btn, direction) => {
        let repeatDelayTimer = null;
        let repeatIntervalTimer = null;
        let resetClickGuardTimer = null;
        let suppressNextClick = false;
        let activePointerId = null;
        let startX = 0;
        let startY = 0;

        const stopRepeat = () => {
            if (repeatDelayTimer !== null) {
                clearTimeout(repeatDelayTimer);
                repeatDelayTimer = null;
            }
            if (repeatIntervalTimer !== null) {
                clearInterval(repeatIntervalTimer);
                repeatIntervalTimer = null;
            }
            activePointerId = null;
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', stopRepeat);
            window.removeEventListener('pointercancel', stopRepeat);
            if (suppressNextClick) {
                if (resetClickGuardTimer !== null) clearTimeout(resetClickGuardTimer);
                resetClickGuardTimer = setTimeout(() => {
                    suppressNextClick = false;
                    resetClickGuardTimer = null;
                }, 80);
            }
        };

        const onPointerMove = (e) => {
            if (e.pointerId !== activePointerId) return;
            if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) {
                stopRepeat();
            }
        };

        btn.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (btn.disabled) return;
            e.preventDefault();
            stopRepeat();
            if (resetClickGuardTimer !== null) {
                clearTimeout(resetClickGuardTimer);
                resetClickGuardTimer = null;
            }
            suppressNextClick = true;
            activePointerId = e.pointerId;
            startX = e.clientX;
            startY = e.clientY;
            stepValue(direction);

            repeatDelayTimer = setTimeout(() => {
                repeatDelayTimer = null;
                repeatIntervalTimer = setInterval(() => {
                    if (!btn.isConnected || btn.disabled) {
                        stopRepeat();
                        return;
                    }
                    stepValue(direction);
                }, 75);
            }, 400);

            window.addEventListener('pointermove', onPointerMove);
            window.addEventListener('pointerup', stopRepeat);
            window.addEventListener('pointercancel', stopRepeat);
        });

        btn.addEventListener('click', () => {
            if (suppressNextClick) {
                suppressNextClick = false;
                return;
            }
            if (!btn.disabled) {
                stepValue(direction);
            }
        });
    };

    bindSpinButton(upBtn, 1);
    bindSpinButton(downBtn, -1);

    input.addEventListener('input', updateSpinDisabledState);
    input.addEventListener('change', updateSpinDisabledState);
    updateSpinDisabledState();

    spinners.appendChild(upBtn);
    spinners.appendChild(downBtn);
    wrap.appendChild(input);
    wrap.appendChild(spinners);

    Object.defineProperty(wrap, 'value', {
        get: () => input.value,
        set: (v) => {
            input.value = v;
            updateSpinDisabledState();
        }
    });
    Object.defineProperty(wrap, 'min', {
        get: () => input.min,
        set: (v) => {
            input.min = v;
            updateSpinDisabledState();
        }
    });
    Object.defineProperty(wrap, 'max', {
        get: () => input.max,
        set: (v) => {
            input.max = v;
            updateSpinDisabledState();
        }
    });
    Object.defineProperty(wrap, 'step', {
        get: () => input.step,
        set: (v) => {
            input.step = v;
        }
    });
    wrap._updateDisplay = updateSpinDisabledState;

    return wrap;
}

/**
 * 建立與設定頁一致的核取方塊
 * @param {boolean} checked
 * @param {string} [id]
 * @returns {HTMLInputElement}
 */
export function createSettingCheckbox(checked, id) {
    const input = buildEl('input', { type: 'checkbox', className: 'popup-setting-checkbox' });
    if (id) input.id = id;
    input.checked = !!checked;
    return input;
}

/**
 * 建立與設定頁一致的下拉選單
 * @param {string|number} value
 * @param {Array|Function} [rawOpts=[]]
 * @param {string} [extraClassName='']
 * @returns {HTMLSelectElement}
 */
export function createSettingDropdown(value, rawOpts = [], extraClassName = '') {
    const options = typeof rawOpts === 'function' ? rawOpts() : rawOpts;
    const select = buildEl('select', { className: extraClassName ? `popup-setting-dropdown ${extraClassName}` : 'popup-setting-dropdown' });
    (options || []).forEach(opt => {
        const o = document.createElement('option');
        if (opt && typeof opt === 'object' && ('value' in opt || 'label' in opt)) {
            o.value = opt.value != null ? String(opt.value) : String(opt.label ?? '');
            const rawLabel = opt.label != null ? String(opt.label) : String(opt.value ?? '');
            o.textContent = rawLabel.startsWith('settings.') ? t(rawLabel) : rawLabel;
            if (opt.value == value) o.selected = true;
        } else {
            o.value = o.textContent = String(opt);
            if (opt == value) o.selected = true;
        }
        o.dataset.settingLabel = o.textContent;
        o.dataset.settingValue = o.value;
        select.appendChild(o);
    });
    return select;
}

/**
 * 建立與設定頁一致的顏色選擇器（含可點擊編輯之 Hex 顯示與即時預覽）
 * @param {string} value
 * @param {Function} [onInputCallback]
 * @returns {HTMLDivElement}
 */
export function createSettingColorInput(value, onInputCallback) {
    const initialColor = normalizeHexColor(value, '#000000');
    const wrap = buildEl('div', { className: 'popup-setting-color-wrap' });

    const hexText = buildEl('span', {
        className: 'popup-setting-color-hex',
        textContent: initialColor.toUpperCase(),
        tabIndex: 0,
        'role': 'button',
    });

    const input = buildEl('input', { type: 'color', className: 'popup-setting-color-input', value: initialColor });

    const updateColor = (newVal) => {
        const normalized = normalizeHexColor(newVal, input.value || '#000000');
        input.value = normalized;
        hexText.textContent = normalized.toUpperCase();
    };

    input.addEventListener('input', () => {
        updateColor(input.value);
    });
    input.addEventListener('change', () => {
        updateColor(input.value);
        if (onInputCallback) onInputCallback(input.value);
    });

    let isEditingHex = false;
    const enterHexEditMode = () => {
        if (isEditingHex) return;
        isEditingHex = true;

        const editInput = buildEl('input', {
            type: 'text',
            className: 'popup-setting-color-hex-edit',
            maxLength: 7,
            spellcheck: false,
            value: (input.value || '').toUpperCase(),
        });

        let finished = false;
        const finishEdit = (commit) => {
            if (finished) return;
            finished = true;
            isEditingHex = false;

            if (commit) {
                const normalized = normalizeHexColor(editInput.value, null);
                if (normalized) {
                    updateColor(normalized);
                    if (onInputCallback) onInputCallback(normalized);
                }
            }

            if (editInput.parentNode) {
                editInput.replaceWith(hexText);
            }
        };

        editInput.addEventListener('click', (e) => e.stopPropagation());
        editInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                finishEdit(true);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                finishEdit(false);
            }
        });
        editInput.addEventListener('blur', () => finishEdit(true));

        hexText.replaceWith(editInput);
        editInput.focus();
        editInput.select();
    };

    hexText.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        enterHexEditMode();
    });
    hexText.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            enterHexEditMode();
        }
    });

    wrap.setValue = (newVal) => {
        updateColor(newVal);
    };
    Object.defineProperty(wrap, 'value', {
        get: () => input.value,
        set: (newVal) => updateColor(newVal)
    });
    wrap._updateDisplay = () => {
        updateColor(input.value);
    };

    wrap.appendChild(hexText);
    wrap.appendChild(input);
    return wrap;
}
