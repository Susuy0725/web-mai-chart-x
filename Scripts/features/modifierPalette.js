/**
 * @file modifierPalette.js
 * @description 依旗標定義產生視覺化編輯器的修飾選單。
 */

import { getToolbarFlags } from '../notes/flags.js';
import { t } from '../i18n.js';

/** 將修飾按鈕加到「無效果」之後；語系切換由 data-i18n-title 處理 */
export function buildModifierPalette(paletteEl) {
    if (!paletteEl) return;
    for (const { modifierId, toolbar } of getToolbarFlags()) {
        const item = document.createElement('div');
        item.className = 'palette-item';
        item.dataset.modifierType = modifierId;
        if (toolbar.layer) item.dataset.layerOnly = toolbar.layer;
        item.setAttribute('data-i18n-title', toolbar.labelKey);
        item.title = toolbar.title;
        item.innerHTML = toolbar.icon
            ? `<img src="${toolbar.icon}" alt="${toolbar.title}">`
            : `<span class="modifier-text-btn" translate="no">${toolbar.text}</span>`;
        paletteEl.appendChild(item);
    }
}

/** 主按鈕上顯示目前選取效果用的圖示定義 */
export function getModifierItemDefinitions(getIconUrl) {
    return Object.fromEntries(getToolbarFlags().map(({ modifierId, toolbar }) => [modifierId, {
        render: () => (toolbar.icon
            ? `<img src="${getIconUrl(modifierId)}" alt="${toolbar.label ?? t(toolbar.labelKey)}" style="width: 20px; height: 20px; object-fit: contain;">`
            : `<span class="modifier-text-btn" translate="no">${toolbar.text}</span>`),
    }]));
}

/** 貼圖載入或觸控圖層切換後更新按鈕圖示 */
export function syncModifierIcons(paletteEl, getIconUrl) {
    for (const { modifierId, toolbar } of getToolbarFlags()) {
        if (!toolbar.icon) continue;
        const img = paletteEl.querySelector(`[data-modifier-type="${modifierId}"] img`);
        if (img) img.src = getIconUrl(modifierId);
    }
}

/** 目前圖層是否允許該效果 */
export function isModifierAllowed(modifierId, isTouchView) {
    const layer = getToolbarFlags().find((flag) => flag.modifierId === modifierId)?.toolbar.layer;
    return !layer || layer === (isTouchView ? 'touch' : 'note');
}
