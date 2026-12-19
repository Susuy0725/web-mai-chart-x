import { popupWindow } from '../helper.js';
import { t, onLanguageChange } from '../i18n.js';
import { appContext } from '../core/appContext.js';
import {
    KEYBINDING_CATEGORIES,
    KEYBINDING_DEFINITIONS,
    formatShortcutParts,
    getEffectiveShortcut,
} from '../core/keybindings.js';
import { openSettingsModal } from './settingsModal.js';

// 新手指南卡片圖示（沿用字型子集內既有圖示）
const GUIDE_CARD_ICONS = ['edit', 'volume_up', 'play_arrow', 'menu', 'extension', 'splitscreen', 'keyboard'];

const guideRerenders = new Set();
onLanguageChange(() => {
    guideRerenders.forEach((rerender) => rerender());
});

/**
 * 開啟新手指南彈窗：首頁為功能卡片，點擊後以子彈窗開啟對應主題
 */
function openGuideModal() {
    const container = document.createElement('div');
    container.className = 'help-dialog-content';

    const makeIcon = (name) => {
        const glyph = document.createElement('span');
        glyph.className = 'material-symbols-outlined';
        glyph.setAttribute('translate', 'no');
        glyph.textContent = name;
        return glyph;
    };

    const getCards = () => {
        const cards = t('popup.help.guideCards');
        return Array.isArray(cards) ? cards : [];
    };

    const openTopic = (index) => {
        const topic = document.createElement('div');
        topic.className = 'help-dialog-content';
        const renderTopic = () => {
            const card = getCards()[index];
            topic.innerHTML = '';
            if (!card) return;
            topicCtx.elements.title.textContent = card.title;
            const appendItems = (items) => {
                const ul = document.createElement('ul');
                (items || []).forEach((itemHtml) => {
                    const li = document.createElement('li');
                    li.innerHTML = itemHtml;
                    ul.appendChild(li);
                });
                topic.appendChild(ul);
            };
            if (card.dynamicShortcuts) {
                Array.from(buildShortcutContent().childNodes).forEach((node) => topic.appendChild(node));
            } else if (Array.isArray(card.sections)) {
                card.sections.forEach((section) => {
                    const heading = document.createElement('div');
                    heading.className = 'guide-section-title';
                    heading.textContent = section.heading;
                    topic.appendChild(heading);
                    appendItems(section.items);
                });
            } else {
                appendItems(card.items);
            }
        };
        const topicCtx = popupWindow({
            title: getCards()[index]?.title || '',
            customContent: topic,
            width: 480,
            height: "80%",
            buttons: getCards()[index]?.dynamicShortcuts ? [{
                text: t('popup.help.customizeShortcutsBtn'),
                onClick: (pwCtx) => {
                    pwCtx.close();
                    openSettingsModal({ initialTab: 'keybindings' });
                }
            }] : [],
            onClose: () => guideRerenders.delete(renderTopic)
        });
        guideRerenders.add(renderTopic);
        renderTopic();
    };

    const render = () => {
        container.innerHTML = '';
        guideCtx.elements.title.textContent = t('popup.help.basicTab');
        const wrap = document.createElement('div');
        wrap.className = 'guide-card-list';
        getCards().forEach((card, index) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'guide-card';

            const icon = document.createElement('span');
            icon.className = 'guide-card-icon';
            icon.appendChild(makeIcon(GUIDE_CARD_ICONS[index] || 'help'));

            const text = document.createElement('span');
            text.className = 'guide-card-text';
            const heading = document.createElement('span');
            heading.className = 'guide-card-title';
            heading.textContent = card.title;
            const desc = document.createElement('span');
            desc.className = 'guide-card-desc';
            desc.textContent = card.desc;
            text.append(heading, desc);

            btn.append(icon, text);
            btn.addEventListener('click', () => openTopic(index));
            wrap.appendChild(btn);
        });
        container.appendChild(wrap);
    };

    const guideCtx = popupWindow({
        title: t('popup.help.basicTab'),
        customContent: container,
        width: 520,
        height: "80%",
        buttons: [],
        onClose: () => guideRerenders.delete(render)
    });
    guideRerenders.add(render);
    render();
}

/**
 * 開啟新手指南彈窗（說明選單與歡迎畫面共用）
 */
export function openHelpModal() {
    openGuideModal();
}

/**
 * 依目前的快速鍵設定產生清單內容（說明彈窗與新手指南共用）
 * @returns {HTMLElement}
 */
function buildShortcutContent() {
    const customKeybindings = appContext.settings?.customKeybindings || {};
    const container = document.createElement('div');
    container.className = 'help-dialog-content';

    KEYBINDING_CATEGORIES.forEach((cat) => {
        const defs = KEYBINDING_DEFINITIONS.filter((def) => {
            if (def.category !== cat) return false;
            return Boolean(getEffectiveShortcut(def.id, customKeybindings));
        });
        if (defs.length === 0) return;

        const catHeading = document.createElement('div');
        catHeading.className = 'help-shortcut-category';
        catHeading.textContent = t(`keybindings.categories.${cat}`);
        container.appendChild(catHeading);

        const ul = document.createElement('ul');
        defs.forEach((def) => {
            const li = document.createElement('li');
            const strong = document.createElement('b');
            strong.textContent = t(def.labelKey);
            li.appendChild(strong);
            li.appendChild(document.createTextNode('：'));

            const parts = formatShortcutParts(getEffectiveShortcut(def.id, customKeybindings));
            parts.forEach((part) => {
                const span = document.createElement('span');
                span.className = 'code-highlight';
                span.textContent = part;
                li.appendChild(span);
            });

            if (def.visualOnly && def.category !== 'visual') {
                const scope = document.createElement('span');
                scope.className = 'help-shortcut-scope';
                scope.textContent = `(${t('popup.help.shortcutScopeVisual')})`;
                li.appendChild(scope);
            }
            ul.appendChild(li);
        });
        container.appendChild(ul);
    });

    // 保留非單鍵綁定類型的進階操作說明（如 Ctrl+滾輪、Ctrl+Shift 快速面板）
    const legacyItems = t('popup.help.shortcutItems');
    if (Array.isArray(legacyItems) && legacyItems.length > 6) {
        const extraUl = document.createElement('ul');
        legacyItems.slice(6).forEach((itemHtml) => {
            const li = document.createElement('li');
            li.innerHTML = itemHtml;
            extraUl.appendChild(li);
        });
        container.appendChild(extraUl);
    }

    return container;
}
