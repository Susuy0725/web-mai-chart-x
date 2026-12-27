/**
 * @file quickPanelConfig.js
 * @description 統一管理快速面板（手勢輪盤）動作清單、圖示對應、角度等分計算、扇區命中判定與設定正規化。
 */

import {
    KEYBINDING_CATEGORIES,
    KEYBINDING_DEFINITIONS,
    KEYBINDING_DEF_MAP,
} from './keybindings.js';
import { buildEl } from './dom.js';

export const QUICK_PANEL_MAX_ITEMS = 8;
export const QUICK_PANEL_EXT_PREFIX = 'ext:';
export const QUICK_PANEL_START_ANGLE_DEG = -90;

/**
 * 預設快速面板動作清單（從正上方 12 點鐘方向起點順時針等分排列，與原本八方位完全一致）。
 */
export const DEFAULT_QUICK_PANEL_ACTIONS = Object.freeze([
    'edit.flipVertical',           // 上   (-90°)
    'edit.redo',                   // 右上 (-45°)
    'edit.rotateClockwise',        // 右   (0°)
    'edit.undo',                   // 右下 (45°)
    'edit.flipHorizontal',         // 下   (90°)
    'playback.jumpToCursor',       // 左下 (135°)
    'edit.rotateCounterClockwise', // 左   (180°)
    'edit.rotate180',              // 左上 (225°)
]);

/**
 * 各內建動作對應的圖示設定：
 * - `{ icon }`：單一 Material Symbols 圖示
 * - `{ icon, badge }`：主圖示搭配右下角角標
 * - `{ text }`：簡短文字徽章
 * 所有 `icon` 名稱均由 `.github/scripts/update-icons-font.mjs` 自動掃描並同步至本地子集字體。
 */
export const QUICK_PANEL_ACTION_ICONS = Object.freeze({
    // --- 播放控制 ---
    'playback.toggle': { icon: 'play_pause' },
    'playback.reset': { icon: 'skip_previous' },
    'playback.stop': { icon: 'stop' },
    'playback.speedUp': { icon: 'speed', badge: '+' },
    'playback.speedDown': { icon: 'speed', badge: '-' },
    'playback.seekBackward': { icon: 'fast_rewind' },
    'playback.seekForward': { icon: 'fast_forward' },
    'playback.jumpToCursor': { icon: 'last_page' },
    'playback.cursorToPlayhead': { icon: 'text_select_move_forward_character' },

    // --- 編輯與譜面 ---
    'edit.save': { icon: 'save' },
    'edit.find': { icon: 'search' },
    'edit.replace': { icon: 'find_replace' },
    'edit.undo': { icon: 'undo' },
    'edit.redo': { icon: 'redo' },
    'edit.format': { icon: 'format_align_left' },
    'edit.toggleBk': { text: 'BK' },
    'edit.toggleEx': { text: 'EX' },
    'edit.rotateClockwise': { icon: 'rotate_right' },
    'edit.rotateCounterClockwise': { icon: 'rotate_left' },
    'edit.rotate180': { icon: 'sync' },
    'edit.flipVertical': { icon: 'swap_vert' },
    'edit.flipHorizontal': { icon: 'swap_horiz' },
    'edit.subdivision': { icon: 'grid_on' },

    // --- 檢視與介面 ---
    'view.toggleEditor': { icon: 'right_panel_close' },
    'view.toggleMode': { icon: 'view_timeline' },
    'view.togglePlayControls': { icon: 'visibility' },
    'view.fullscreen': { icon: 'fullscreen' },
    'view.openSettings': { icon: 'settings' },
    'view.editorZoomIn': { icon: 'text_fields', badge: '+' },
    'view.editorZoomOut': { icon: 'text_fields', badge: '-' },
    'view.editorZoomReset': { icon: 'text_fields', badge: '0' },
});

const DEFAULT_ICON_SPEC = Object.freeze({ icon: 'touch_app', badge: '', text: '' });
const EXTENSION_ICON_SPEC = Object.freeze({ icon: 'extension', badge: '', text: '' });

function resolveIconSpec(raw) {
    if (!raw || typeof raw !== 'object') return DEFAULT_ICON_SPEC;
    return {
        icon: typeof raw.icon === 'string' ? raw.icon : '',
        badge: typeof raw.badge === 'string' ? raw.badge : '',
        text: typeof raw.text === 'string' ? raw.text : '',
    };
}

/**
 * 將快速面板圖示（單一圖示、組合角標或文字徽章）附加至目標元素。
 * @param {HTMLElement} container
 * @param {{ icon?: string, badge?: string, text?: string }} meta
 */
export function appendQuickPanelIcon(container, meta) {
    if (!container) return;
    const text = typeof meta?.text === 'string' ? meta.text : '';
    const icon = typeof meta?.icon === 'string' && meta.icon ? meta.icon : 'touch_app';
    const badge = typeof meta?.badge === 'string' ? meta.badge : '';

    if (text) {
        container.appendChild(buildEl('span', {
            className: 'qp-icon-text',
            translate: 'no',
            textContent: text,
        }));
        return;
    }

    if (badge) {
        const wrap = buildEl('span', { className: 'qp-icon-composite' });
        wrap.appendChild(buildEl('span', {
            className: 'material-symbols-outlined',
            translate: 'no',
            textContent: icon,
        }));
        wrap.appendChild(buildEl('span', {
            className: 'qp-icon-badge',
            translate: 'no',
            textContent: badge,
        }));
        container.appendChild(wrap);
        return;
    }

    container.appendChild(buildEl('span', {
        className: 'material-symbols-outlined',
        translate: 'no',
        textContent: icon,
    }));
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * 檢查動作識別碼是否合法（內建動作或非空且無控制字元的擴充指令）。
 * @param {unknown} actionId
 * @returns {boolean}
 */
export function isValidQuickPanelActionId(actionId) {
    if (typeof actionId !== 'string' || actionId.length === 0) return false;
    const def = KEYBINDING_DEF_MAP.get(actionId);
    if (def) {
        return !def.visualOnly && def.category !== 'visual';
    }
    if (actionId.startsWith(QUICK_PANEL_EXT_PREFIX)) {
        const cmdId = actionId.slice(QUICK_PANEL_EXT_PREFIX.length);
        return cmdId.length > 0 && !CONTROL_CHAR_RE.test(cmdId);
    }
    return false;
}

/**
 * 正規化快速面板動作清單；若輸入非陣列則回傳預設清單，否則過濾合法項目並截斷至上限 8 筆。
 * 允許空陣列（代表使用者明確清空所有選項）。
 * @param {unknown} raw
 * @returns {string[]}
 */
export function normalizeQuickPanelActions(raw) {
    if (!Array.isArray(raw)) {
        return [...DEFAULT_QUICK_PANEL_ACTIONS];
    }
    const result = [];
    for (const item of raw) {
        if (result.length >= QUICK_PANEL_MAX_ITEMS) break;
        if (isValidQuickPanelActionId(item)) {
            result.push(item);
        }
    }
    return result;
}

/**
 * 計算指定數量項目從正上方起點順時針等分 360° 的角度清單。
 * @param {number} count
 * @returns {number[]}
 */
export function getQuickPanelSlotAngles(count) {
    const n = Number.isInteger(count) ? count : 0;
    if (n <= 0) return [];
    const angles = [];
    for (let i = 0; i < n; i++) {
        angles.push(QUICK_PANEL_START_ANGLE_DEG + (i * 360) / n);
    }
    return angles;
}

/**
 * 計算第 index 個項目在圓周上的相對座標（正上方為起點，順時針排列）。
 * @param {number} index
 * @param {number} count
 * @param {number} [radius=62]
 * @returns {{ angleDeg: number, x: number, y: number }}
 */
export function getQuickPanelSlotPosition(index, count, radius = 62) {
    if (!Number.isInteger(count) || count <= 0) {
        return { angleDeg: QUICK_PANEL_START_ANGLE_DEG, x: 0, y: 0 };
    }
    const angleDeg = QUICK_PANEL_START_ANGLE_DEG + (index * 360) / count;
    const rad = (angleDeg * Math.PI) / 180;
    return {
        angleDeg,
        x: Math.round(Math.cos(rad) * radius * 100) / 100,
        y: Math.round(Math.sin(rad) * radius * 100) / 100,
    };
}

/**
 * 依相對偏移量 (dx, dy) 與總項目數判定目前命中的扇區索引；落在死區或無項目時回傳 -1。
 * @param {number} dx
 * @param {number} dy
 * @param {number} count
 * @param {number} [deadZoneRadius=20]
 * @returns {number}
 */
export function resolveQuickPanelIndex(dx, dy, count, deadZoneRadius = 20) {
    if (!Number.isInteger(count) || count <= 0) return -1;
    if (dx * dx + dy * dy < deadZoneRadius * deadZoneRadius) return -1;
    const rawDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    const relativeDeg = (((rawDeg - QUICK_PANEL_START_ANGLE_DEG) % 360) + 360) % 360;
    const step = 360 / count;
    return Math.floor(((relativeDeg + step / 2) % 360) / step) % count;
}

/**
 * 取得單一快速面板動作的顯示名稱、圖示與狀態資訊。
 * @param {string} actionId
 * @param {{ t?: Function, commandRegistry?: Object }} [options]
 * @returns {{ id: string, label: string, icon: string, badge: string, text: string, visualOnly: boolean, isExtension: boolean, exists: boolean }}
 */
export function getQuickPanelActionMeta(actionId, { t, commandRegistry } = {}) {
    if (typeof actionId === 'string' && actionId.startsWith(QUICK_PANEL_EXT_PREFIX)) {
        const cmdId = actionId.slice(QUICK_PANEL_EXT_PREFIX.length);
        const list = typeof commandRegistry?.list === 'function' ? commandRegistry.list() : [];
        const matched = list.find((entry) => entry && entry.id === cmdId);
        if (matched) {
            const label = matched.meta?.label || matched.meta?.title || cmdId;
            return {
                id: actionId,
                label: String(label),
                ...EXTENSION_ICON_SPEC,
                visualOnly: false,
                isExtension: true,
                exists: true,
            };
        }
        const missingLabel = typeof t === 'function'
            ? t('quickPanel.custom.missingExtension', { id: cmdId })
            : cmdId;
        return {
            id: actionId,
            label: missingLabel,
            ...EXTENSION_ICON_SPEC,
            visualOnly: false,
            isExtension: true,
            exists: false,
        };
    }

    const def = KEYBINDING_DEF_MAP.get(actionId);
    if (def) {
        return {
            id: actionId,
            label: typeof t === 'function' ? t(def.labelKey) : def.id,
            ...resolveIconSpec(QUICK_PANEL_ACTION_ICONS[actionId]),
            visualOnly: Boolean(def.visualOnly),
            isExtension: false,
            exists: true,
        };
    }

    return {
        id: String(actionId || ''),
        label: String(actionId || ''),
        ...DEFAULT_ICON_SPEC,
        visualOnly: false,
        isExtension: false,
        exists: false,
    };
}

/**
 * 依分類回傳所有可綁定至快速面板的動作群組（含已註冊的擴充程式指令）。
 * @param {{ t?: Function, commandRegistry?: Object }} [options]
 * @returns {Array<{ id: string, label: string, items: Array<{ id: string, label: string, icon: string, badge: string, text: string, visualOnly: boolean }> }>}
 */
export function getQuickPanelActionGroups({ t, commandRegistry } = {}) {
    const groups = [];

    for (const category of KEYBINDING_CATEGORIES) {
        if (category === 'visual') continue;
        const items = KEYBINDING_DEFINITIONS
            .filter((def) => def.category === category && !def.visualOnly)
            .map((def) => ({
                id: def.id,
                label: typeof t === 'function' ? t(def.labelKey) : def.id,
                ...resolveIconSpec(QUICK_PANEL_ACTION_ICONS[def.id]),
                visualOnly: Boolean(def.visualOnly),
            }));
        if (items.length > 0) {
            groups.push({
                id: category,
                label: typeof t === 'function' ? t(`keybindings.categories.${category}`) : category,
                items,
            });
        }
    }

    const extCommands = typeof commandRegistry?.list === 'function' ? commandRegistry.list() : [];
    if (Array.isArray(extCommands) && extCommands.length > 0) {
        const extItems = extCommands
            .filter((entry) => entry && typeof entry.id === 'string' && entry.id.length > 0 && !CONTROL_CHAR_RE.test(entry.id))
            .map((entry) => ({
                id: `${QUICK_PANEL_EXT_PREFIX}${entry.id}`,
                label: String(entry.meta?.label || entry.meta?.title || entry.id),
                ...EXTENSION_ICON_SPEC,
                visualOnly: false,
            }));
        if (extItems.length > 0) {
            groups.push({
                id: 'extensions',
                label: typeof t === 'function' ? t('quickPanel.custom.categoryExtensions') : 'extensions',
                items: extItems,
            });
        }
    }

    return groups;
}
