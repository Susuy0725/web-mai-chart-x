/**
 * 視覺化編輯器 - 單個音符無邊框浮動選單 (Floating Note Menu)
 * 當選中單個 Hold 或 Slide 音符時，於音符頭部左側或右側彈出選項選單
 */

import { t } from '../i18n.js';

let menuEl = null;
let currentNote = null;
let currentCallbacks = null;

function ensureMenuElement() {
    if (menuEl) return menuEl;

    menuEl = document.createElement('div');
    menuEl.className = 'utilityDropdown-content wmc-floating-note-menu';
    document.body.appendChild(menuEl);

    // 點擊彈窗內部時阻止事件冒泡，避免觸發全域關閉
    menuEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
    });
    menuEl.addEventListener('click', (e) => {
        e.stopPropagation();
    });

    // 監聽全域點擊以關閉選單
    document.addEventListener('pointerdown', (e) => {
        if (!menuEl || !menuEl.classList.contains('open')) return;
        if (!menuEl.contains(e.target)) {
            hideFloatingMenu(true);
        }
    }, true);

    return menuEl;
}

function positionMenuAtPoint(menu, screenPos, fallbackWidth = 140, fallbackHeight = 80) {
    menu.style.visibility = 'hidden';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.classList.add('open');

    const menuWidth = menu.offsetWidth || fallbackWidth;
    const menuHeight = menu.offsetHeight || fallbackHeight;

    // 空間判斷：優先置於右側（偏移 16px），右側放不下則放左側
    const offset = 16;
    const spaceRight = window.innerWidth - (screenPos.clientX + offset);
    let left;
    if (spaceRight >= menuWidth + 8) {
        left = screenPos.clientX + offset;
    } else {
        left = Math.max(8, screenPos.clientX - offset - menuWidth);
    }

    // 垂直方向居中對齊目標點，並防止超出視窗邊緣
    const top = Math.max(8, Math.min(window.innerHeight - menuHeight - 8, screenPos.clientY - menuHeight / 2));

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.visibility = '';
}

function buildTransformStripHtml() {
    const items = [
        { action: 'rotate-ccw', icon: 'rotate_left', key: 'visualMenu.rotateCCW', fallback: '逆時針旋轉 45°' },
        { action: 'rotate-cw', icon: 'rotate_right', key: 'visualMenu.rotateCW', fallback: '順時針旋轉 45°' },
        { action: 'rotate-180', icon: 'sync', key: 'visualMenu.rotate180', fallback: '旋轉 180°' },
        { action: 'flip-v', icon: 'swap_vert', key: 'visualMenu.flipVertical', fallback: '上下反轉' },
        { action: 'flip-h', icon: 'swap_horiz', key: 'visualMenu.flipHorizontal', fallback: '左右反轉' },
    ];
    return `
        <div class="wmc-fnm-transform-row" role="group">
            ${items.map((item) => {
                const label = t(item.key) || item.fallback;
                return `
                    <button type="button" class="splitter-toolbar-btn wmc-fnm-transform-btn"
                        data-action="${item.action}" title="${label}" aria-label="${label}">
                        <span class="material-symbols-outlined" translate="no">${item.icon}</span>
                    </button>
                `;
            }).join('')}
        </div>
    `;
}

function bindTransformButtons(menu, callbacksOrGetter) {
    const getCb = (typeof callbacksOrGetter === 'function') ? callbacksOrGetter : () => callbacksOrGetter;
    const map = [
        ['rotate-ccw', () => getCb()?.onRotate?.(-1)],
        ['rotate-cw', () => getCb()?.onRotate?.(1)],
        ['rotate-180', () => getCb()?.onRotate?.(4)],
        ['flip-v', () => getCb()?.onFlipVertical?.()],
        ['flip-h', () => getCb()?.onFlipHorizontal?.()],
    ];
    for (const [action, fn] of map) {
        const btn = menu.querySelector(`[data-action="${action}"]`);
        if (btn) {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                fn();
            });
        }
    }
}

/**
 * 顯示浮動音符選項選單
 * @param {Object} note 選中的音符物件
 * @param {Object} screenPos 螢幕物理座標 { clientX, clientY }
 * @param {Object} props 音符當前屬性 { isSlide, isHold }
 * @param {Object} callbacks 回呼函式
 */
export function showFloatingMenu(note, screenPos, props, callbacks, options = {}) {
    if (!note || !screenPos || !props) {
        hideFloatingMenu();
        return;
    }

    const menu = ensureMenuElement();
    const wasOpen = menu.classList.contains('open');
    currentNote = note;
    currentCallbacks = callbacks;

    if (options?.preservePosition && wasOpen) {
        return;
    }

    let html = buildTransformStripHtml();

    if (props.isHold && !props.isSlide) {
        html += `
            <button type="button" class="utilityButton" data-action="change-duration">
                <span>${t('visualMenu.editDuration') || '時長設定'}</span>
            </button>
        `;
    }

    if (props.isSlide) {
        html += `
            <button type="button" class="utilityButton" data-action="change-pattern">
                <span>${t('visualMenu.editSlideTrack') || 'Slide設定'}</span>
            </button>
        `;
    }

    if (props.isTouch) {
        html += `
            <button type="button" class="utilityButton" data-action="edit-touch-group">
                <span>${t('visualMenu.editTouchGroup') || '編輯 Touch 群組'}</span>
            </button>
        `;
    }

    html += `
        <button type="button" class="utilityButton" data-action="copy-note">
            <span>${t('visualMenu.copyNote') || '複製音符'}</span>
        </button>
        <button type="button" class="utilityButton wmc-fnm-danger" data-action="delete-note">
            <span>${t('visualMenu.deleteNote') || '刪除音符'}</span>
        </button>
    `;

    menu.innerHTML = html;

    bindTransformButtons(menu, () => currentCallbacks);

    const bindAction = (action, fn, closeBefore = true) => {
        const btn = menu.querySelector(`[data-action="${action}"]`);
        if (!btn) return;
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            // 須於關閉選單前先取出回呼與音符，hideFloatingMenu 會將兩者清為 null
            const cbs = currentCallbacks;
            const targetNote = currentNote;
            if (closeBefore) hideFloatingMenu(false);
            fn(cbs, targetNote);
        });
    };

    bindAction('change-duration', (cbs) => cbs?.onChangeDuration?.());
    bindAction('change-pattern', (cbs) => cbs?.onChangePattern?.());
    bindAction('edit-touch-group', (cbs) => cbs?.onEditTouchGroup?.());
    bindAction('copy-note', (cbs, targetNote) => cbs?.onCopy?.(targetNote));
    bindAction('delete-note', (cbs, targetNote) => cbs?.onDelete?.(targetNote));

    positionMenuAtPoint(menu, screenPos, 156, 110);
}

/**
 * 顯示 BPM 或時值標籤的浮動選項選單
 * @param {Object} tag 選中的標籤物件 { type: 'bpm'|'split', value, time }
 * @param {Object} screenPos 螢幕物理座標 { clientX, clientY }
 * @param {Object} callbacks 回呼函式 { onEdit, onDelete }
 */
export function showTagFloatingMenu(tag, screenPos, callbacks) {
    if (!tag || !screenPos) {
        hideFloatingMenu();
        return;
    }

    const menu = ensureMenuElement();
    currentNote = tag;
    currentCallbacks = callbacks;

    const isBpm = tag.type === 'bpm';
    const label = isBpm ? (t('visualMenu.editBpm') || '編輯 BPM') : (t('visualMenu.editDivision') || '編輯時值');
    const delLabel = isBpm ? (t('visualMenu.deleteBpm') || '刪除 BPM') : (t('visualMenu.deleteDivision') || '刪除時值');

    menu.innerHTML = `
        <button type="button" class="utilityButton" data-action="edit-tag">
            <span>${label}</span>
        </button>
        <button type="button" class="utilityButton wmc-fnm-danger" data-action="delete-tag">
            <span>${delLabel}</span>
        </button>
    `;

    const { onEdit, onDelete } = callbacks || {};

    const editBtn = menu.querySelector('[data-action="edit-tag"]');
    if (editBtn) {
        editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideFloatingMenu(false);
            onEdit?.(tag);
        });
    }

    const delBtn = menu.querySelector('[data-action="delete-tag"]');
    if (delBtn) {
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideFloatingMenu(false);
            onDelete?.(tag);
        });
    }

    positionMenuAtPoint(menu, screenPos, 140, 80);
}

/**
 * 於空白時間位置右鍵顯示貼上選單
 */
export function showPasteFloatingMenu(screenPos, count, callbacks) {
    if (!screenPos || !count) {
        hideFloatingMenu();
        return;
    }
    const menu = ensureMenuElement();
    currentNote = null;
    currentCallbacks = callbacks;

    const pasteLabel = t('visualMenu.pasteHere') || '在此貼上';
    menu.innerHTML = `
        <button type="button" class="utilityButton" data-action="paste-here">
            <span>${pasteLabel} (${count})</span>
        </button>
    `;

    const pasteBtn = menu.querySelector('[data-action="paste-here"]');
    if (pasteBtn) {
        pasteBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideFloatingMenu(false);
            callbacks?.onPaste?.();
        });
    }

    positionMenuAtPoint(menu, screenPos, 140, 44);
}

/**
 * 隱藏浮動音符選項選單
 * @param {boolean} isCanceled 是否因點擊空白處或取消而關閉
 */
export function hideFloatingMenu(isCanceled = false) {
    if (menuEl && menuEl.classList.contains('open')) {
        menuEl.classList.remove('open');
        menuEl.style.visibility = '';
        const cb = currentCallbacks;
        currentNote = null;
        currentCallbacks = null;
        if (isCanceled && cb?.onClose) {
            try {
                cb.onClose();
            } catch (e) {
                console.error(e);
            }
        }
    }
}

let boxMenuEl = null;
let currentBoxCallbacks = null;

function ensureBoxMenuElement() {
    if (boxMenuEl) return boxMenuEl;

    boxMenuEl = document.createElement('div');
    boxMenuEl.className = 'utilityDropdown-content wmc-box-floating-menu';
    document.body.appendChild(boxMenuEl);

    boxMenuEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    boxMenuEl.addEventListener('click', (e) => e.stopPropagation());

    return boxMenuEl;
}

/**
 * 於選取大框內顯示操作按鈕（旋轉、反轉、複製、刪除）
 * @param {Object} boxRect 螢幕座標 { left, right, top, bottom, width, height }
 * @param {number} count 選取的音符數量
 * @param {Object} callbacks 回呼 { onCopy, onDelete, onRotate, onFlipVertical, onFlipHorizontal }
 */
export function showBoxFloatingMenu(boxRect, count, callbacks, options = {}) {
    if (!boxRect) {
        hideBoxFloatingMenu();
        return;
    }

    const durationBtnHtml = typeof callbacks?.onChangeDuration === 'function'
        ? `<button type="button" class="utilityButton" data-action="duration">
               <span>${t('visualMenu.editDuration') || '時長設定'}</span>
           </button>`
        : '';

    const menu = ensureBoxMenuElement();
    const wasOpen = menu.classList.contains('open');
    currentBoxCallbacks = callbacks;

    if (options?.preservePosition && wasOpen) {
        return;
    }

    menu.innerHTML = `
        ${buildTransformStripHtml()}
        ${durationBtnHtml}
        <button type="button" class="utilityButton" data-action="copy">
            <span>${t('visualMenu.copySelected') || '複製選取'} (${count})</span>
        </button>
        <button type="button" class="utilityButton wmc-fnm-danger" data-action="delete">
            <span>${t('visualMenu.deleteSelected') || '刪除選取'} (${count})</span>
        </button>
    `;

    bindTransformButtons(menu, () => currentBoxCallbacks);

    const durBtn = menu.querySelector('[data-action="duration"]');
    if (durBtn) {
        durBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            // hideBoxFloatingMenu 會清空回呼，須先取出
            const cbs = currentBoxCallbacks;
            hideBoxFloatingMenu();
            cbs?.onChangeDuration?.();
        });
    }

    const copyBtn = menu.querySelector('[data-action="copy"]');
    if (copyBtn) {
        copyBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            currentBoxCallbacks?.onCopy?.();
        });
    }

    const delBtn = menu.querySelector('[data-action="delete"]');
    if (delBtn) {
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            currentBoxCallbacks?.onDelete?.();
            hideBoxFloatingMenu();
        });
    }

    menu.style.visibility = 'hidden';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.classList.add('open');

    const menuW = menu.offsetWidth || 168;
    const menuH = menu.offsetHeight || 96;

    const pad = 10;
    let posX = boxRect.right - menuW - pad;
    let posY = boxRect.top + pad;

    if (posX < boxRect.left + pad) posX = boxRect.left + pad;
    if (posX < 8) posX = 8;
    if (posX + menuW > window.innerWidth - 8) posX = window.innerWidth - menuW - 8;
    if (posY < 8) posY = 8;
    if (posY + menuH > window.innerHeight - 8) posY = Math.max(8, window.innerHeight - menuH - 8);

    menu.style.left = `${Math.round(posX)}px`;
    menu.style.top = `${Math.round(posY)}px`;
    menu.style.visibility = '';
}

/**
 * 隱藏選取大框操作列
 */
export function hideBoxFloatingMenu() {
    currentBoxCallbacks = null;
    if (boxMenuEl && boxMenuEl.classList.contains('open')) {
        boxMenuEl.classList.remove('open');
        boxMenuEl.style.visibility = '';
    }
}
