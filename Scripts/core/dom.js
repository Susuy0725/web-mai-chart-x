/**
 * @file dom.js
 * @description 精簡 DOM 建構工具，取代「createElement 後逐行指派屬性」的樣板程式。
 */

const ATTRIBUTE_KEYS = new Set(['role', 'translate', 'tabindex', 'for', 'inputmode', 'autocomplete', 'spellcheck', 'draggable']);

/**
 * 建立元素並依序套用屬性：含連字號（aria-*、data-* 等）或列於 ATTRIBUTE_KEYS 的鍵以 setAttribute 設定，其餘直接指派為 DOM 屬性。
 * @param {string} tag
 * @param {Record<string, any>} [props]
 * @returns {HTMLElement}
 */
export function buildEl(tag, props = null) {
    const node = document.createElement(tag);
    if (props) {
        for (const key in props) {
            if (key.includes('-') || ATTRIBUTE_KEYS.has(key)) {
                node.setAttribute(key, props[key]);
            } else {
                node[key] = props[key];
            }
        }
    }
    return node;
}
