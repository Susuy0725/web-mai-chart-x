/**
 * @file quickPanelConfig.js
 * @description 統一管理快速面板（手勢輪盤）動作清單、參數選項、圖示對應、角度等分計算、扇區命中判定與設定正規化。
 */

import {
    KEYBINDING_CATEGORIES,
    KEYBINDING_DEFINITIONS,
    KEYBINDING_DEF_MAP,
} from './keybindings.js';
import { buildEl } from './dom.js';

export const QUICK_PANEL_MIN_ITEMS = 1;
export const QUICK_PANEL_MAX_ITEMS = 8;
export const QUICK_PANEL_EXT_PREFIX = 'ext:';
export const QUICK_PANEL_START_ANGLE_DEG = -90;

/**
 * 支援下拉式參數調整的快速面板動作白名單。
 */
export const QUICK_PANEL_ACTION_PARAMS = Object.freeze({
    'playback.speedUp': Object.freeze({
        defaultValue: '0.25',
        baseLabelKey: 'quickPanel.custom.actionLabels.speedUp',
        paramLabelKey: 'quickPanel.custom.paramLabels.speedDelta',
        options: Object.freeze([
            { value: '0.05', label: '+0.05x' },
            { value: '0.1', label: '+0.1x' },
            { value: '0.25', label: '+0.25x' },
            { value: '0.5', label: '+0.5x' },
            { value: '1', label: '+1x' },
        ]),
    }),
    'playback.speedDown': Object.freeze({
        defaultValue: '0.25',
        baseLabelKey: 'quickPanel.custom.actionLabels.speedDown',
        paramLabelKey: 'quickPanel.custom.paramLabels.speedDelta',
        options: Object.freeze([
            { value: '0.05', label: '-0.05x' },
            { value: '0.1', label: '-0.1x' },
            { value: '0.25', label: '-0.25x' },
            { value: '0.5', label: '-0.5x' },
            { value: '1', label: '-1x' },
        ]),
    }),
    'playback.seekForward': Object.freeze({
        defaultValue: 'default',
        paramLabelKey: 'quickPanel.custom.paramLabels.seekSeconds',
        options: Object.freeze([
            { value: 'default', labelKey: 'quickPanel.custom.paramFollowSetting', hideInDisplay: true },
            { value: '1', label: '1s' },
            { value: '2', label: '2s' },
            { value: '3', label: '3s' },
            { value: '5', label: '5s' },
            { value: '10', label: '10s' },
            { value: '15', label: '15s' },
            { value: '30', label: '30s' },
        ]),
    }),
    'playback.seekBackward': Object.freeze({
        defaultValue: 'default',
        paramLabelKey: 'quickPanel.custom.paramLabels.seekSeconds',
        options: Object.freeze([
            { value: 'default', labelKey: 'quickPanel.custom.paramFollowSetting', hideInDisplay: true },
            { value: '1', label: '1s' },
            { value: '2', label: '2s' },
            { value: '3', label: '3s' },
            { value: '5', label: '5s' },
            { value: '10', label: '10s' },
            { value: '15', label: '15s' },
            { value: '30', label: '30s' },
        ]),
    }),
    'edit.rotateClockwise': Object.freeze({
        defaultValue: '1',
        baseLabelKey: 'quickPanel.custom.actionLabels.rotateClockwise',
        paramLabelKey: 'quickPanel.custom.paramLabels.rotateAngle',
        options: Object.freeze([
            { value: '1', label: '45°' },
            { value: '2', label: '90°' },
            { value: '3', label: '135°' },
        ]),
    }),
    'edit.rotateCounterClockwise': Object.freeze({
        defaultValue: '1',
        baseLabelKey: 'quickPanel.custom.actionLabels.rotateCounterClockwise',
        paramLabelKey: 'quickPanel.custom.paramLabels.rotateAngle',
        options: Object.freeze([
            { value: '1', label: '45°' },
            { value: '2', label: '90°' },
            { value: '3', label: '135°' },
        ]),
    }),
    'edit.subdivision': Object.freeze({
        defaultValue: 'modal',
        paramLabelKey: 'subdivision.scaleLabel',
        options: Object.freeze([
            { value: 'modal', labelKey: 'quickPanel.custom.paramOpenModal', hideInDisplay: true },
            { value: '2x', label: '2x', badge: '2x' },
            { value: '4x', label: '4x', badge: '4x' },
            { value: '1/2', label: '1/2', badge: '1/2' },
            { value: '1/4', label: '1/4', badge: '1/4' },
        ]),
    }),
});

/**
 * 預設快速面板動作識別碼順序（從正上方 12 點鐘方向起點順時針等分排列，與原本八方位完全一致）。
 */
const DEFAULT_QUICK_PANEL_ACTION_IDS = Object.freeze([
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
 * 預設快速面板動作清單（不可變物件陣列）。
 */
export const DEFAULT_QUICK_PANEL_ACTIONS = Object.freeze(
    DEFAULT_QUICK_PANEL_ACTION_IDS.map((id) => {
        const paramCfg = QUICK_PANEL_ACTION_PARAMS[id];
        return paramCfg
            ? Object.freeze({ id, param: paramCfg.defaultValue })
            : Object.freeze({ id });
    })
);

/**
 * 各內建動作對應的圖示設定：
 * - `{ icon }`：單一 Material Symbols 圖示
 * - `{ icon, badge }`：主圖示搭配右下角文字角標
 * - `{ icon, badgeIcon }`：主圖示搭配右下角迷你圖示角標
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
    'playback.speedReset': { icon: 'speed', badgeIcon: 'restart_alt' },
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
    'edit.subdivision': { text: '{×}' },
});

const DEFAULT_ICON_SPEC = Object.freeze({ icon: 'touch_app', badge: '', badgeIcon: '', text: '' });
const EXTENSION_ICON_SPEC = Object.freeze({ icon: 'extension', badge: '', badgeIcon: '', text: '' });

function resolveIconSpec(raw) {
    if (!raw || typeof raw !== 'object') return DEFAULT_ICON_SPEC;
    return {
        icon: typeof raw.icon === 'string' ? raw.icon : '',
        badge: typeof raw.badge === 'string' ? raw.badge : '',
        badgeIcon: typeof raw.badgeIcon === 'string' ? raw.badgeIcon : '',
        text: typeof raw.text === 'string' ? raw.text : '',
    };
}

/**
 * 將快速面板圖示（單一圖示、組合角標或文字徽章）附加至目標元素。
 * @param {HTMLElement} container
 * @param {{ icon?: string, badge?: string, badgeIcon?: string, text?: string }} meta
 */
export function appendQuickPanelIcon(container, meta) {
    if (!container) return;
    const text = typeof meta?.text === 'string' ? meta.text : '';
    const icon = typeof meta?.icon === 'string' && meta.icon ? meta.icon : 'touch_app';
    const badgeIcon = typeof meta?.badgeIcon === 'string' ? meta.badgeIcon : '';
    const badge = typeof meta?.badge === 'string' ? meta.badge : '';

    if (text) {
        if (badge) {
            const wrap = buildEl('span', { className: 'qp-icon-composite' });
            wrap.appendChild(buildEl('span', {
                className: 'qp-icon-text',
                translate: 'no',
                textContent: text,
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
            className: 'qp-icon-text',
            translate: 'no',
            textContent: text,
        }));
        return;
    }

    if (badgeIcon) {
        const wrap = buildEl('span', { className: 'qp-icon-composite' });
        wrap.appendChild(buildEl('span', {
            className: 'material-symbols-outlined',
            translate: 'no',
            textContent: icon,
        }));
        wrap.appendChild(buildEl('span', {
            className: 'qp-icon-badge is-icon material-symbols-outlined',
            translate: 'no',
            textContent: badgeIcon,
        }));
        container.appendChild(wrap);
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
 * 檢查動作識別碼是否合法（僅接受非視覺/非檢視的內建動作或非空且無控制字元的擴充指令）。
 * @param {unknown} actionId
 * @returns {boolean}
 */
export function isValidQuickPanelActionId(actionId) {
    if (typeof actionId !== 'string' || actionId.length === 0) return false;
    const def = KEYBINDING_DEF_MAP.get(actionId);
    if (def) {
        return !def.visualOnly && def.category !== 'visual' && def.category !== 'view';
    }
    if (actionId.startsWith(QUICK_PANEL_EXT_PREFIX)) {
        const cmdId = actionId.slice(QUICK_PANEL_EXT_PREFIX.length);
        return cmdId.length > 0 && !CONTROL_CHAR_RE.test(cmdId);
    }
    return false;
}

/**
 * 取得指定動作的下拉參數設定；無參數設定時回傳 null。
 * @param {string} actionId
 * @returns {{ defaultValue: string, baseLabelKey?: string, options: ReadonlyArray<{ value: string, label?: string, labelKey?: string, hideInDisplay?: boolean }> } | null}
 */
export function getQuickPanelParamConfig(actionId) {
    if (typeof actionId !== 'string') return null;
    return QUICK_PANEL_ACTION_PARAMS[actionId] || null;
}

/**
 * 依白名單校驗並正規化動作參數值。
 * @param {string} actionId
 * @param {unknown} rawParam
 * @returns {string|undefined}
 */
export function normalizeQuickPanelParam(actionId, rawParam) {
    const cfg = getQuickPanelParamConfig(actionId);
    if (!cfg) return undefined;
    const candidate = rawParam === undefined || rawParam === null ? '' : String(rawParam);
    const matched = cfg.options.find((opt) => opt.value === candidate);
    return matched ? matched.value : cfg.defaultValue;
}

/**
 * 正規化單筆快速面板項目（支援向下相容舊版純字串格式與新版 `{ id, param }` 物件格式）。
 * @param {unknown} raw
 * @returns {{ id: string, param?: string } | null}
 */
export function normalizeQuickPanelEntry(raw) {
    const id = typeof raw === 'string' ? raw : raw?.id;
    if (!isValidQuickPanelActionId(id)) return null;
    const cfg = getQuickPanelParamConfig(id);
    if (!cfg) {
        return { id };
    }
    const rawParam = typeof raw === 'object' && raw !== null ? raw.param : undefined;
    return { id, param: normalizeQuickPanelParam(id, rawParam) };
}

/**
 * 正規化快速面板動作清單；若輸入非陣列或過濾後為空則回傳預設清單深拷貝，最多保留 8 筆。
 * @param {unknown} raw
 * @returns {Array<{ id: string, param?: string }>}
 */
export function normalizeQuickPanelActions(raw) {
    if (!Array.isArray(raw)) {
        return DEFAULT_QUICK_PANEL_ACTIONS.map((entry) => ({ ...entry }));
    }
    const result = [];
    for (const item of raw) {
        if (result.length >= QUICK_PANEL_MAX_ITEMS) break;
        const normalized = normalizeQuickPanelEntry(item);
        if (normalized) {
            result.push(normalized);
        }
    }
    if (result.length < QUICK_PANEL_MIN_ITEMS) {
        return DEFAULT_QUICK_PANEL_ACTIONS.map((entry) => ({ ...entry }));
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
 * 取得單一快速面板動作的顯示名稱、圖示與狀態資訊（同時相容字串與 `{ id, param }` 物件）。
 * @param {string | { id: string, param?: string }} actionOrEntry
 * @param {{ t?: Function, commandRegistry?: Object }} [options]
 * @returns {{ id: string, param?: string, label: string, icon: string, badge: string, badgeIcon: string, text: string, visualOnly: boolean, isExtension: boolean, exists: boolean }}
 */
export function getQuickPanelActionMeta(actionOrEntry, { t, commandRegistry } = {}) {
    const actionId = typeof actionOrEntry === 'string' ? actionOrEntry : actionOrEntry?.id;
    const rawParam = typeof actionOrEntry === 'object' && actionOrEntry !== null ? actionOrEntry.param : undefined;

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
        const paramCfg = getQuickPanelParamConfig(actionId);
        let label = typeof t === 'function' ? t(def.labelKey) : def.id;
        let param;
        let paramBadge = '';
        if (paramCfg) {
            param = normalizeQuickPanelParam(actionId, rawParam);
            const baseLabel = paramCfg.baseLabelKey && typeof t === 'function'
                ? t(paramCfg.baseLabelKey)
                : label;
            const opt = paramCfg.options.find((item) => item.value === param);
            const optLabel = opt
                ? (opt.labelKey ? (typeof t === 'function' ? t(opt.labelKey) : opt.value) : opt.label)
                : '';
            label = (opt && !opt.hideInDisplay && optLabel)
                ? `${baseLabel} ${optLabel}`
                : baseLabel;
            if (opt && typeof opt.badge === 'string') {
                paramBadge = opt.badge;
            }
        }
        const iconSpec = resolveIconSpec(QUICK_PANEL_ACTION_ICONS[actionId]);
        return {
            id: actionId,
            ...(param !== undefined ? { param } : {}),
            label,
            ...iconSpec,
            ...(paramBadge ? { badge: paramBadge } : {}),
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
 * @returns {Array<{ id: string, label: string, items: Array<{ id: string, label: string, icon: string, badge: string, badgeIcon: string, text: string, visualOnly: boolean }> }>}
 */
export function getQuickPanelActionGroups({ t, commandRegistry } = {}) {
    const groups = [];

    for (const category of KEYBINDING_CATEGORIES) {
        if (category === 'visual' || category === 'view') continue;
        const items = KEYBINDING_DEFINITIONS
            .filter((def) => def.category === category && !def.visualOnly)
            .map((def) => {
                const paramCfg = getQuickPanelParamConfig(def.id);
                const labelKey = paramCfg?.baseLabelKey || def.labelKey;
                const baseLabel = typeof t === 'function' ? t(labelKey) : def.id;
                const label = paramCfg ? `${baseLabel}...` : baseLabel;
                return {
                    id: def.id,
                    label,
                    ...resolveIconSpec(QUICK_PANEL_ACTION_ICONS[def.id]),
                    visualOnly: Boolean(def.visualOnly),
                };
            });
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
