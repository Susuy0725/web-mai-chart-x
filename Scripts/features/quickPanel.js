import { simpleToast } from '../helper.js';
import { t } from '../i18n.js';
import { buildEl } from '../core/dom.js';
import { commandRegistry } from '../core/commandRegistry.js';
import {
    normalizeQuickPanelActions,
    getQuickPanelSlotPosition,
    resolveQuickPanelIndex,
    getQuickPanelActionMeta,
    appendQuickPanelIcon,
} from '../core/quickPanelConfig.js';

const QUICK_PANEL_RADIUS = 62;
const QUICK_PANEL_DEAD_ZONE = 20;

/**
 * 初始化手勢輪盤面板 (Quick Panel)
 * @param {Object} options
 * @param {HTMLElement} options.quickPanel
 * @param {Object} [options.settings]
 * @param {Function} [options.getSettings] - 動態取得最新設定
 * @param {Function|boolean} options.isInitComplete - 回傳 boolean
 * @param {Function} [options.isVisualMode] - 回傳目前是否為視覺編輯模式
 * @param {Function} [options.onExecuteAction] - (actionId) => void
 */
export function initQuickPanel({
    quickPanel,
    settings,
    getSettings,
    isInitComplete,
    isVisualMode,
    onExecuteAction,
}) {
    if (!quickPanel) return;

    let isCtrlShiftPressed = false;
    let activeActions = [];
    let activeIndex = -1;
    let itemEls = [];
    let positionOfQuickPanel = { x: 0, y: 0 };
    let positionOfPointer = {
        x: typeof window !== 'undefined' ? Math.round(window.innerWidth / 2) : 0,
        y: typeof window !== 'undefined' ? Math.round(window.innerHeight / 2) : 0,
        moved: false
    };

    const quickPanelLabel = document.getElementById('quick-panel-label') || (() => {
        const el = buildEl('div', { id: 'quick-panel-label', className: 'quick-panel-label' });
        el.style.display = 'none';
        document.body.appendChild(el);
        return el;
    })();

    function resolveCurrentSettings() {
        if (typeof getSettings === 'function') {
            return getSettings() || {};
        }
        return settings || {};
    }

    function resolveVisualMode() {
        return typeof isVisualMode === 'function' ? Boolean(isVisualMode()) : false;
    }

    function updateLabel(index) {
        if (!quickPanelLabel) return;
        if (index < 0 || index >= activeActions.length) {
            quickPanelLabel.textContent = '';
            quickPanelLabel.setAttribute('data-active', 'false');
            quickPanelLabel.style.display = 'none';
            return;
        }
        const meta = getQuickPanelActionMeta(activeActions[index], { t, commandRegistry });
        quickPanelLabel.textContent = meta.label;
        quickPanelLabel.setAttribute('data-active', 'true');
        quickPanelLabel.style.display = 'inline-flex';
    }

    function setActiveIndex(nextIndex) {
        if (nextIndex === activeIndex) return;
        if (activeIndex >= 0 && itemEls[activeIndex]) {
            itemEls[activeIndex].classList.remove('is-active');
        }
        activeIndex = nextIndex;
        if (activeIndex >= 0 && itemEls[activeIndex]) {
            itemEls[activeIndex].classList.add('is-active');
            quickPanel.setAttribute('data-active-index', String(activeIndex));
        } else {
            quickPanel.removeAttribute('data-active-index');
        }
        updateLabel(activeIndex);
    }

    function renderQuickPanelItems(actions) {
        quickPanel.replaceChildren();
        itemEls = [];
        const visualMode = resolveVisualMode();
        const count = actions.length;

        for (let i = 0; i < count; i++) {
            const actionId = actions[i];
            const meta = getQuickPanelActionMeta(actionId, { t, commandRegistry });
            const { x, y } = getQuickPanelSlotPosition(i, count, QUICK_PANEL_RADIUS);
            const isDisabled = !meta.exists || (meta.visualOnly && !visualMode);

            const itemEl = buildEl('div', {
                className: isDisabled ? 'quick-panel-item is-disabled' : 'quick-panel-item',
                role: 'button',
                tabindex: '0',
                'data-index': String(i),
                'aria-label': meta.label,
            });
            appendQuickPanelIcon(itemEl, meta);
            itemEl.style.setProperty('--qp-x', `${x}px`);
            itemEl.style.setProperty('--qp-y', `${y}px`);

            quickPanel.appendChild(itemEl);
            itemEls.push(itemEl);
        }
    }

    // 關閉並重置面板狀態
    function hideQuickPanel() {
        isCtrlShiftPressed = false;
        activeIndex = -1;
        activeActions = [];
        itemEls = [];
        if (quickPanel) {
            quickPanel.style.display = 'none';
            quickPanel.removeAttribute('data-active-index');
        }
        if (quickPanelLabel) {
            quickPanelLabel.textContent = '';
            quickPanelLabel.setAttribute('data-active', 'false');
            quickPanelLabel.style.display = 'none';
        }
    }

    // 執行選取項目對應的操作
    function executeAction(actionEntry) {
        if (!actionEntry) return;
        if (typeof onExecuteAction === 'function') {
            onExecuteAction(actionEntry);
        }
    }

    // 1. 滑鼠 / 指標移動事件：負責更新位置與即時計算扇區索引
    function updatePointerPosition(event) {
        positionOfPointer.moved = true;
        positionOfPointer.x = event.clientX;
        positionOfPointer.y = event.clientY;

        if (isCtrlShiftPressed && quickPanel) {
            const dx = positionOfPointer.x - positionOfQuickPanel.x;
            const dy = positionOfPointer.y - positionOfQuickPanel.y;
            const nextIndex = resolveQuickPanelIndex(dx, dy, activeActions.length, QUICK_PANEL_DEAD_ZONE);
            setActiveIndex(nextIndex);
        }
    }

    document.addEventListener('mousemove', updatePointerPosition, { passive: true });
    document.addEventListener('pointermove', updatePointerPosition, { passive: true });

    function hasActiveModal() {
        return !!(
            document.querySelector('.popup-backdrop') ||
            document.querySelector('.wmc-welcome-overlay') ||
            document.querySelector('[role="dialog"]') ||
            document.querySelector('dialog[open]')
        );
    }

    // 2. 鍵盤按下事件（在 capture 階段確保優先攔截）
    function handleKeyDown(e) {
        const ready = typeof isInitComplete === 'function' ? isInitComplete() : isInitComplete;
        if (!ready || !quickPanel) return;

        // 若畫面上有任何彈窗開啟中，不應觸發快速面板；若已在按住狀態則重置關閉
        if (hasActiveModal()) {
            if (isCtrlShiftPressed) {
                hideQuickPanel();
            }
            return;
        }

        // 作業系統環境判斷：在 Windows/Linux 上，Windows/Meta 鍵不可被視為快速面板修飾鍵
        const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent || navigator.platform || '');
        if (e.metaKey && !isMac) {
            // Windows 鍵被按下，避免誤攔截 Win+Shift 系統快捷鍵 (如 Win+Shift+S 螢幕截圖)
            return;
        }

        const isCtrlOrCmd = isMac ? (e.ctrlKey || e.metaKey) : e.ctrlKey;
        const isShift = e.shiftKey;

        // 若在按住過程中按了 Escape，則取消並關閉（須優先於 Ctrl+Shift 持續按住檢查）
        if (isCtrlShiftPressed && e.key === 'Escape') {
            e.preventDefault();
            hideQuickPanel();
            return;
        }

        // 當按下 Ctrl + Shift 時
        if (isCtrlOrCmd && isShift) {
            const currentSettings = resolveCurrentSettings();
            // 啟用快速面板預設為開啟 (true)，僅當明確為 false 時停用
            if (currentSettings.enableQuickPanel === false) {
                if (!isCtrlShiftPressed) {
                    simpleToast({
                        content: t('toast.quickPanelDisabled'),
                        type: 'info',
                    });
                }
                return;
            }

            if (!isCtrlShiftPressed) {
                if (!positionOfPointer.moved && positionOfPointer.x === 0 && positionOfPointer.y === 0) {
                    simpleToast({
                        content: t('toast.moveMouseToOpen'),
                        type: 'info',
                    });
                    return;
                }

                const actions = normalizeQuickPanelActions(currentSettings.quickPanelActions);
                if (actions.length === 0) {
                    simpleToast({
                        content: t('toast.quickPanelEmpty'),
                        type: 'info',
                    });
                    return;
                }

                isCtrlShiftPressed = true;
                e.preventDefault();

                activeActions = actions;
                activeIndex = -1;
                renderQuickPanelItems(actions);

                // 鎖定當前滑鼠位置為 QuickPanel 的中心點
                positionOfQuickPanel.x = positionOfPointer.x;
                positionOfQuickPanel.y = positionOfPointer.y;

                // 顯示並定位面板
                quickPanel.style.left = positionOfPointer.x + 'px';
                quickPanel.style.top = positionOfPointer.y + 'px';
                quickPanel.style.display = 'block';
                quickPanel.removeAttribute('data-active-index');

                // 定位面板下方功能標籤，未選中時由 updateLabel 維持隱藏
                if (quickPanelLabel) {
                    quickPanelLabel.style.left = positionOfPointer.x + 'px';
                    quickPanelLabel.style.top = (positionOfPointer.y + 94) + 'px';
                    updateLabel(-1);
                }
            }
        }
    }

    // 3. 鍵盤放開事件：放開修飾鍵時確認執行
    function handleKeyUp(e) {
        if (!isCtrlShiftPressed) return;

        const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent || navigator.platform || '');
        const isCtrlOrCmdReleased = isMac ? (!e.ctrlKey && !e.metaKey) : !e.ctrlKey;
        const isShiftReleased = !e.shiftKey;

        const isModifier =
            e.key === 'Control' || e.key === 'Shift' || (isMac && e.key === 'Meta') ||
            e.code === 'ControlLeft' || e.code === 'ControlRight' ||
            e.code === 'ShiftLeft' || e.code === 'ShiftRight' ||
            (isMac && (e.code === 'MetaLeft' || e.code === 'MetaRight'));

        const modifierReleased = isModifier || isCtrlOrCmdReleased || isShiftReleased;

        if (modifierReleased) {
            const actionEntry = (activeIndex >= 0 && activeIndex < activeActions.length)
                ? activeActions[activeIndex]
                : null;
            hideQuickPanel();
            executeAction(actionEntry);
        }
    }

    // 4. 視窗失焦防護（例如 Alt+Tab 切換視窗）
    function handleBlur() {
        if (isCtrlShiftPressed) {
            hideQuickPanel();
        }
    }

    // 使用 capture: true 優先於編輯器或其他元素攔截
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    window.addEventListener('blur', handleBlur);
}
