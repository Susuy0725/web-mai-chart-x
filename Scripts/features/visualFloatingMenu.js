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

/**
 * 顯示浮動音符選項選單
 * @param {Object} note 選中的音符物件
 * @param {Object} screenPos 螢幕物理座標 { clientX, clientY }
 * @param {Object} props 音符當前屬性 { isSlide, isHold }
 * @param {Object} callbacks 回呼函式 { onChangeDuration, onChangePattern }
 */
export function showFloatingMenu(note, screenPos, props, callbacks) {
    if (!note || !screenPos || !props) {
        hideFloatingMenu();
        return;
    }

    const menu = ensureMenuElement();
    currentNote = note;
    currentCallbacks = callbacks;

    let html = '';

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

    // 所有單選音符皆提供「刪除音符」選項
    html += `
        <button type="button" class="utilityButton wmc-fnm-danger" data-action="delete-note">
            <span>${t('visualMenu.deleteNote') || '刪除音符'}</span>
        </button>
    `;

    menu.innerHTML = html;

    // 綁定選項按鈕點擊事件 (使用傳入之 callbacks 常數，避免被 hideFloatingMenu 重設影響)
    const { onChangeDuration, onChangePattern, onEditTouchGroup, onDelete } = callbacks || {};

    const durBtn = menu.querySelector('[data-action="change-duration"]');
    if (durBtn) {
        durBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideFloatingMenu(false);
            if (onChangeDuration) {
                onChangeDuration();
            }
        });
    }

    const patternBtn = menu.querySelector('[data-action="change-pattern"]');
    if (patternBtn) {
        patternBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideFloatingMenu(false);
            if (onChangePattern) {
                onChangePattern();
            }
        });
    }

    const touchGroupBtn = menu.querySelector('[data-action="edit-touch-group"]');
    if (touchGroupBtn) {
        touchGroupBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideFloatingMenu(false);
            if (onEditTouchGroup) {
                onEditTouchGroup();
            }
        });
    }

    const delBtn = menu.querySelector('[data-action="delete-note"]');
    if (delBtn) {
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideFloatingMenu(false);
            if (onDelete) {
                onDelete(note);
            }
        });
    }

    // 暫時呈現以獲取精確尺寸
    menu.style.visibility = 'hidden';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.classList.add('open');

    const menuWidth = menu.offsetWidth || 135;
    const menuHeight = menu.offsetHeight || 80;

    // 空間判斷：優先置於音符右側（偏移 16px），右側放不下則放左側
    const offset = 16;
    const spaceRight = window.innerWidth - (screenPos.clientX + offset);
    let left;
    if (spaceRight >= menuWidth + 8) {
        left = screenPos.clientX + offset;
    } else {
        left = Math.max(8, screenPos.clientX - offset - menuWidth);
    }

    // 垂直方向居中對齊音符頭部，並防止超出視窗邊緣
    const top = Math.max(8, Math.min(window.innerHeight - menuHeight - 8, screenPos.clientY - menuHeight / 2));

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.visibility = '';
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
            if (onEdit) {
                onEdit(tag);
            }
        });
    }

    const delBtn = menu.querySelector('[data-action="delete-tag"]');
    if (delBtn) {
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideFloatingMenu(false);
            if (onDelete) {
                onDelete(tag);
            }
        });
    }

    menu.style.visibility = 'hidden';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.classList.add('open');

    const menuWidth = menu.offsetWidth || 140;
    const menuHeight = menu.offsetHeight || 80;

    const offset = 16;
    const spaceRight = window.innerWidth - (screenPos.clientX + offset);
    let left;
    if (spaceRight >= menuWidth + 8) {
        left = screenPos.clientX + offset;
    } else {
        left = Math.max(8, screenPos.clientX - offset - menuWidth);
    }

    const top = Math.max(8, Math.min(window.innerHeight - menuHeight - 8, screenPos.clientY - menuHeight / 2));

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.visibility = '';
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
 * 於選取大框內顯示操作按鈕（例如刪除）
 * @param {Object} boxRect 螢幕座標 { left, right, top, bottom, width, height }
 * @param {number} count 選取的音符數量
 * @param {Object} callbacks 回呼 { onDelete }
 */
export function showBoxFloatingMenu(boxRect, count, callbacks) {
    if (!boxRect) {
        hideBoxFloatingMenu();
        return;
    }

    const menu = ensureBoxMenuElement();
    menu.innerHTML = `
        <button type="button" class="utilityButton wmc-fnm-danger" data-action="delete">
            <span>${t('visualMenu.deleteSelected') || '刪除選取'} (${count})</span>
        </button>
    `;

    const delBtn = menu.querySelector('[data-action="delete"]');
    if (delBtn) {
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (callbacks?.onDelete) {
                callbacks.onDelete();
            }
            hideBoxFloatingMenu();
        });
    }

    menu.style.visibility = 'hidden';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.classList.add('open');

    const menuW = menu.offsetWidth || 135;
    const menuH = menu.offsetHeight || 40;

    const pad = 10;
    let posX = boxRect.right - menuW - pad;
    let posY = boxRect.top + pad;

    if (posX < boxRect.left + pad) posX = boxRect.left + pad;
    if (posX < 8) posX = 8;
    if (posX + menuW > window.innerWidth - 8) posX = window.innerWidth - menuW - 8;
    if (posY < 8) posY = 8;

    menu.style.left = `${Math.round(posX)}px`;
    menu.style.top = `${Math.round(posY)}px`;
    menu.style.visibility = '';
}

/**
 * 隱藏選取大框操作列
 */
export function hideBoxFloatingMenu() {
    if (boxMenuEl && boxMenuEl.classList.contains('open')) {
        boxMenuEl.classList.remove('open');
        boxMenuEl.style.visibility = '';
    }
}
