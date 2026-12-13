import { simpleToast } from '../helper.js';
import { t } from '../i18n.js';

let findMatches = [];
let currentMatchIndex = -1;
let lastQueryError = null;
let caseSensitive = false;
let useRegex = false;
let isReplaceExpanded = false;
let closeAnimTimer = null;
let domElements = {};

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 計算編輯器文字中所有符合尋找條件的範圍。
 * @param {string} text
 * @param {string} query
 * @param {{ caseSensitive?: boolean, useRegex?: boolean }} [options]
 * @returns {{ matches: Array<{ start: number, end: number, text: string }>, error: string|null, regex: RegExp|null }}
 */
export function computeFindMatches(text, query, { caseSensitive: isCase = false, useRegex: isRegex = false } = {}) {
    if (!query || typeof text !== 'string') {
        return { matches: [], error: null, regex: null };
    }

    const matches = [];
    if (isRegex) {
        let regex;
        try {
            regex = new RegExp(query, isCase ? 'g' : 'gi');
        } catch (err) {
            return { matches: [], error: err?.message || 'Invalid regular expression', regex: null };
        }

        let m;
        while ((m = regex.exec(text)) !== null) {
            const matchedText = m[0];
            if (matchedText.length === 0) {
                regex.lastIndex += 1;
                if (regex.lastIndex > text.length) break;
                continue;
            }
            matches.push({ start: m.index, end: m.index + matchedText.length, text: matchedText });
        }
        return { matches, error: null, regex };
    }

    const haystack = isCase ? text : text.toLowerCase();
    const needle = isCase ? query : query.toLowerCase();
    let pos = 0;
    while ((pos = haystack.indexOf(needle, pos)) !== -1) {
        matches.push({ start: pos, end: pos + query.length, text: text.slice(pos, pos + query.length) });
        pos += Math.max(1, query.length);
    }
    return { matches, error: null, regex: null };
}

function syncOptionButtonsUI() {
    const { findCaseToggleBtn, findRegexToggleBtn } = domElements;
    if (findCaseToggleBtn) {
        findCaseToggleBtn.classList.toggle('is-active', caseSensitive);
        findCaseToggleBtn.setAttribute('aria-pressed', String(caseSensitive));
    }
    if (findRegexToggleBtn) {
        findRegexToggleBtn.classList.toggle('is-active', useRegex);
        findRegexToggleBtn.setAttribute('aria-pressed', String(useRegex));
    }
}

export function setReplaceVisible(show) {
    isReplaceExpanded = Boolean(show);
    const { findReplaceBar, replaceRow, findToggleReplaceBtn } = domElements;
    if (replaceRow) {
        replaceRow.style.display = isReplaceExpanded ? 'flex' : 'none';
    }
    if (findReplaceBar) {
        findReplaceBar.classList.toggle('has-replace', isReplaceExpanded);
    }
    if (findToggleReplaceBtn) {
        findToggleReplaceBtn.setAttribute('aria-expanded', String(isReplaceExpanded));
    }
    clampFindBarPosition();
}

/**
 * 計算尋找與取代面板可移動的安全邊界（全畫面範圍，且不重疊上/下工具列）。
 */
export function getFindBarBounds() {
    const { findReplaceBar, boundsContainer, editorContainer, topToolbar, bottomToolbar, topPreviewBar } = domElements;
    const container = boundsContainer || findReplaceBar?.parentElement || editorContainer;
    if (!findReplaceBar || !container) return null;

    const containerRect = typeof container.getBoundingClientRect === 'function'
        ? container.getBoundingClientRect()
        : { left: 0, top: 0, width: container.clientWidth || 0, height: container.clientHeight || 0 };
    const containerW = container.clientWidth || containerRect.width || 0;
    const containerH = container.clientHeight || containerRect.height || 0;
    if (containerW <= 0 || containerH <= 0) return null;

    const barW = findReplaceBar.offsetWidth || 0;
    const barH = findReplaceBar.offsetHeight || 0;

    let minTop = 0;
    if (topToolbar && !topToolbar.classList?.contains('expanded') && topToolbar.style?.display !== 'none') {
        const topRect = typeof topToolbar.getBoundingClientRect === 'function'
            ? topToolbar.getBoundingClientRect()
            : null;
        if (topRect && topRect.height > 0) {
            minTop = Math.max(0, topRect.bottom - containerRect.top);
        } else if (!topRect && topToolbar.offsetHeight > 0) {
            minTop = topToolbar.offsetHeight;
        }
    }
    if (topPreviewBar && topPreviewBar.classList?.contains('is-top') && topPreviewBar.style?.display !== 'none') {
        const previewRect = typeof topPreviewBar.getBoundingClientRect === 'function'
            ? topPreviewBar.getBoundingClientRect()
            : null;
        if (previewRect && previewRect.height > 0) {
            minTop = Math.max(minTop, Math.max(0, previewRect.bottom - containerRect.top));
        } else if (!previewRect && topPreviewBar.offsetHeight > 0) {
            minTop = Math.max(minTop, topPreviewBar.offsetHeight);
        }
    }

    let bottomLimit = containerH;
    if (bottomToolbar && bottomToolbar.style?.display !== 'none') {
        const bottomRect = typeof bottomToolbar.getBoundingClientRect === 'function'
            ? bottomToolbar.getBoundingClientRect()
            : null;
        if (bottomRect && bottomRect.height > 0) {
            bottomLimit = Math.max(0, Math.min(containerH, bottomRect.top - containerRect.top));
        } else if (!bottomRect && bottomToolbar.offsetHeight > 0) {
            bottomLimit = Math.max(0, containerH - bottomToolbar.offsetHeight);
        }
    }

    const minLeft = 0;
    const maxLeft = Math.max(minLeft, containerW - barW);
    const maxTop = Math.max(minTop, bottomLimit - barH);

    return {
        containerRect,
        containerW,
        containerH,
        barW,
        barH,
        minLeft,
        maxLeft,
        minTop,
        maxTop,
        bottomLimit,
    };
}

export function clampFindBarPosition() {
    const { findReplaceBar } = domElements;
    if (!findReplaceBar || findReplaceBar.style?.display === 'none') return;

    const bounds = getFindBarBounds();
    if (!bounds) return;

    if (!findReplaceBar.style.left && !findReplaceBar.style.top) {
        const rect = typeof findReplaceBar.getBoundingClientRect === 'function'
            ? findReplaceBar.getBoundingClientRect()
            : null;
        if (rect && rect.height > 0) {
            const relTop = rect.top - bounds.containerRect.top;
            if (relTop > bounds.maxTop) {
                findReplaceBar.style.top = `${Math.max(bounds.minTop, bounds.maxTop)}px`;
            }
        }
        return;
    }

    const curLeft = parseFloat(findReplaceBar.style.left);
    const curTop = parseFloat(findReplaceBar.style.top);
    if (Number.isFinite(curLeft)) {
        findReplaceBar.style.left = `${Math.max(bounds.minLeft, Math.min(bounds.maxLeft, curLeft))}px`;
    }
    if (Number.isFinite(curTop)) {
        findReplaceBar.style.top = `${Math.max(bounds.minTop, Math.min(bounds.maxTop, curTop))}px`;
    }
}

export function initFindReplace(elements) {
    domElements = elements;
    const {
        findReplaceBar,
        findInput,
        replaceInput,
        findToggleReplaceBtn,
        findCaseToggleBtn,
        findRegexToggleBtn,
        findPrevBtn,
        findNextBtn,
        findCloseBtn,
        replaceOneBtn,
        replaceAllBtn,
        findReplaceButton,
        editorInput,
    } = elements;

    syncOptionButtonsUI();

    if (findReplaceButton) {
        findReplaceButton.addEventListener('click', () => openFindBar(true));
    }

    if (findInput) {
        findInput.addEventListener('input', () => {
            updateFindMatches();
            if (findMatches.length > 0) {
                jumpToMatch(currentMatchIndex >= 0 ? currentMatchIndex : 0, false);
            }
        });

        findInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) {
                    jumpToMatch(currentMatchIndex - 1, false);
                } else {
                    jumpToMatch(currentMatchIndex + 1, false);
                }
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeFindBar();
            }
        });
    }

    if (replaceInput) {
        replaceInput.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                closeFindBar();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                executeReplaceOne();
            }
        });
    }

    if (editorInput) {
        editorInput.addEventListener('input', () => {
            if (findReplaceBar && findReplaceBar.style.display !== 'none' && findReplaceBar.classList.contains('is-open')) {
                updateFindMatches({ preserveIndex: true });
            }
        });
    }

    const bindToolbarBtn = (btn, action) => {
        if (!btn) return;
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            action(e);
        });
    };

    bindToolbarBtn(findToggleReplaceBtn, () => {
        setReplaceVisible(!isReplaceExpanded);
        if (isReplaceExpanded && replaceInput) {
            replaceInput.focus();
            replaceInput.select();
        }
    });

    bindToolbarBtn(findCaseToggleBtn, () => {
        caseSensitive = !caseSensitive;
        syncOptionButtonsUI();
        updateFindMatches();
        if (findMatches.length > 0) {
            jumpToMatch(currentMatchIndex >= 0 ? currentMatchIndex : 0, false);
        }
    });

    bindToolbarBtn(findRegexToggleBtn, () => {
        useRegex = !useRegex;
        syncOptionButtonsUI();
        updateFindMatches();
        if (findMatches.length > 0) {
            jumpToMatch(currentMatchIndex >= 0 ? currentMatchIndex : 0, false);
        }
    });

    bindToolbarBtn(findPrevBtn, () => jumpToMatch(currentMatchIndex - 1, false));
    bindToolbarBtn(findNextBtn, () => jumpToMatch(currentMatchIndex + 1, false));
    if (findCloseBtn) findCloseBtn.addEventListener('click', closeFindBar);

    bindToolbarBtn(replaceOneBtn, executeReplaceOne);
    bindToolbarBtn(replaceAllBtn, executeReplaceAll);

    if (findReplaceBar) {
        findReplaceBar.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                closeFindBar();
            }
        });

        let isDraggingBar = false;
        let dragStartX = 0;
        let dragStartY = 0;
        let initialLeft = 0;
        let initialTop = 0;

        findReplaceBar.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || e.target.closest('input, button, textarea, select')) {
                return;
            }

            isDraggingBar = true;
            findReplaceBar.classList.add('dragging');
            findReplaceBar.setPointerCapture(e.pointerId);

            dragStartX = e.clientX;
            dragStartY = e.clientY;

            const rect = findReplaceBar.getBoundingClientRect();
            const bounds = getFindBarBounds();
            const containerRect = bounds ? bounds.containerRect : { left: 0, top: 0 };

            initialLeft = rect.left - containerRect.left;
            initialTop = rect.top - containerRect.top;

            findReplaceBar.style.left = `${initialLeft}px`;
            findReplaceBar.style.top = `${initialTop}px`;
            findReplaceBar.style.right = 'auto';

            e.preventDefault();
        });

        findReplaceBar.addEventListener('pointermove', (e) => {
            if (!isDraggingBar) return;

            const dx = e.clientX - dragStartX;
            const dy = e.clientY - dragStartY;

            let newLeft = initialLeft + dx;
            let newTop = initialTop + dy;

            const bounds = getFindBarBounds();
            if (bounds) {
                newLeft = Math.max(bounds.minLeft, Math.min(bounds.maxLeft, newLeft));
                newTop = Math.max(bounds.minTop, Math.min(bounds.maxTop, newTop));
            }

            findReplaceBar.style.left = `${newLeft}px`;
            findReplaceBar.style.top = `${newTop}px`;
        });

        const stopDraggingBar = (e) => {
            if (!isDraggingBar) return;
            isDraggingBar = false;
            findReplaceBar.classList.remove('dragging');
            try {
                if (e.pointerId !== undefined && findReplaceBar.hasPointerCapture(e.pointerId)) {
                    findReplaceBar.releasePointerCapture(e.pointerId);
                }
            } catch (err) { }
        };

        findReplaceBar.addEventListener('pointerup', stopDraggingBar);
        findReplaceBar.addEventListener('pointercancel', stopDraggingBar);
    }

    if (typeof window !== 'undefined') {
        window.addEventListener('resize', clampFindBarPosition, { passive: true });
    }
}

export function updateFindMatches({ preserveIndex = false } = {}) {
    const prevIdx = currentMatchIndex;
    findMatches = [];
    currentMatchIndex = -1;
    lastQueryError = null;

    const { findInput, editorInput, findMatchCount } = domElements;
    const searchText = findInput ? findInput.value : '';
    const inputWrap = findInput?.closest?.('.findbar-input-wrap');

    if (!searchText || !editorInput) {
        if (inputWrap) {
            inputWrap.classList.remove('is-invalid');
            inputWrap.removeAttribute('title');
        }
        if (findMatchCount) findMatchCount.textContent = '0/0';
        updateFindCountUI();
        return;
    }

    const res = computeFindMatches(editorInput.value, searchText, { caseSensitive, useRegex });
    lastQueryError = res.error;
    findMatches = res.matches;

    if (inputWrap) {
        inputWrap.classList.toggle('is-invalid', Boolean(lastQueryError));
        if (lastQueryError) {
            inputWrap.title = lastQueryError;
        } else {
            inputWrap.removeAttribute('title');
        }
    }

    if (findMatches.length > 0) {
        if (preserveIndex && prevIdx >= 0) {
            currentMatchIndex = Math.min(prevIdx, findMatches.length - 1);
        } else {
            const cursor = editorInput.selectionStart || 0;
            const idx = findMatches.findIndex((m) => m.start >= cursor);
            currentMatchIndex = idx !== -1 ? idx : 0;
        }
    }

    updateFindCountUI();
}

export function updateFindCountUI() {
    const {
        findMatchCount,
        findInput,
        findPrevBtn,
        findNextBtn,
        replaceOneBtn,
        replaceAllBtn,
    } = domElements;
    const hasQuery = Boolean(findInput?.value);
    const hasMatches = findMatches.length > 0;

    if (findMatchCount) {
        findMatchCount.textContent = hasMatches
            ? `${currentMatchIndex + 1}/${findMatches.length}`
            : '0/0';
        findMatchCount.classList.toggle('is-empty', Boolean((hasQuery && !hasMatches) || lastQueryError));
    }

    if (findPrevBtn) findPrevBtn.disabled = !hasMatches;
    if (findNextBtn) findNextBtn.disabled = !hasMatches;
    if (replaceOneBtn) replaceOneBtn.disabled = !hasMatches;
    if (replaceAllBtn) replaceAllBtn.disabled = !hasMatches;
}

export function jumpToMatch(index, autoFocusEditor = false) {
    if (findMatches.length === 0) return;
    const { editorInput, scrollToRange, onHighlightSync } = domElements;
    currentMatchIndex = ((index % findMatches.length) + findMatches.length) % findMatches.length;
    const m = findMatches[currentMatchIndex];

    if (typeof scrollToRange === 'function') {
        scrollToRange(m.start, m.end, { focus: autoFocusEditor });
    } else if (editorInput) {
        const applyFocusAndScroll = () => {
            if (autoFocusEditor) editorInput.focus();
            editorInput.setSelectionRange(m.start, m.end);

            const lineCount = editorInput.value.slice(0, m.start).split('\n').length;
            const totalLines = editorInput.value.split('\n').length;
            if (totalLines > 0) {
                const viewH = editorInput.clientHeight || 0;
                const approxTop = ((lineCount - 1) / totalLines) * editorInput.scrollHeight;
                editorInput.scrollTop = Math.max(0, approxTop - viewH * 0.35);
            }
            onHighlightSync?.();
        };
        applyFocusAndScroll();
        if (autoFocusEditor) {
            requestAnimationFrame(applyFocusAndScroll);
        }
    }

    updateFindCountUI();
}

export function openFindBar(showReplace = false) {
    const { findReplaceBar, editorInput, findInput } = domElements;
    if (!findReplaceBar) return;

    if (closeAnimTimer) {
        clearTimeout(closeAnimTimer);
        closeAnimTimer = null;
    }

    findReplaceBar.style.display = 'flex';
    findReplaceBar.setAttribute('aria-hidden', 'false');
    setReplaceVisible(showReplace);
    clampFindBarPosition();

    void findReplaceBar.offsetWidth;
    findReplaceBar.classList.add('is-open');

    if (editorInput && findInput) {
        const selStart = editorInput.selectionStart;
        const selEnd = editorInput.selectionEnd;
        if (selStart !== selEnd && (selEnd - selStart) < 100) {
            const selText = editorInput.value.slice(selStart, selEnd);
            if (selText && !selText.includes('\n')) {
                findInput.value = selText;
            }
        }
    }

    updateFindMatches();
    if (findInput) {
        findInput.focus();
        findInput.select();
    }
    domElements.onHighlightSync?.();
}

export function closeFindBar() {
    const { findReplaceBar, editorInput, onHighlightSync } = domElements;
    if (findReplaceBar) {
        findReplaceBar.classList.remove('is-open');
        findReplaceBar.setAttribute('aria-hidden', 'true');
        if (closeAnimTimer) clearTimeout(closeAnimTimer);
        closeAnimTimer = setTimeout(() => {
            closeAnimTimer = null;
            if (!findReplaceBar.classList.contains('is-open')) {
                findReplaceBar.style.display = 'none';
            }
        }, 190);
    }
    if (editorInput) {
        editorInput.focus();
    }
    onHighlightSync?.();
}

export function executeReplaceOne() {
    if (findMatches.length === 0 || currentMatchIndex === -1) return;
    const { editorInput, replaceInput, findInput } = domElements;
    if (!editorInput) return;

    const m = findMatches[currentMatchIndex];
    const repRaw = replaceInput ? replaceInput.value : '';
    let replacement = repRaw;
    if (useRegex && findInput?.value) {
        try {
            const singleRegex = new RegExp(findInput.value, caseSensitive ? '' : 'i');
            replacement = m.text.replace(singleRegex, repRaw);
        } catch (_) { }
    }

    const afterReplaceCursor = m.start + replacement.length;
    const val = editorInput.value;
    editorInput.value = val.slice(0, m.start) + replacement + val.slice(m.end);
    editorInput.dispatchEvent(new Event('input'));

    updateFindMatches();
    if (findMatches.length > 0) {
        const nextIdx = findMatches.findIndex((item) => item.start >= afterReplaceCursor);
        jumpToMatch(nextIdx !== -1 ? nextIdx : 0, false);
    }
}

export function executeReplaceAll() {
    const { editorInput, findInput, replaceInput } = domElements;
    if (!editorInput) return;

    const searchText = findInput ? findInput.value : '';
    if (!searchText || lastQueryError) return;

    const repRaw = replaceInput ? replaceInput.value : '';
    const val = editorInput.value;

    const pattern = useRegex ? searchText : escapeRegExp(searchText);
    const flags = caseSensitive ? 'g' : 'gi';
    let regex;
    try {
        regex = new RegExp(pattern, flags);
    } catch (_) {
        return;
    }

    const matchCount = findMatches.length;
    if (matchCount === 0) return;

    const newVal = useRegex
        ? val.replace(regex, repRaw)
        : val.replace(regex, () => repRaw);

    if (newVal !== val) {
        editorInput.value = newVal;
        editorInput.dispatchEvent(new Event('input'));
        updateFindMatches();
        const toastMsg = t('findReplace.replacedAllCount', { count: matchCount });
        simpleToast({
            content: toastMsg && toastMsg !== 'findReplace.replacedAllCount' ? toastMsg : t('findReplace.replaceAll'),
            type: 'success',
            timeout: 1400,
        });
    }
}
