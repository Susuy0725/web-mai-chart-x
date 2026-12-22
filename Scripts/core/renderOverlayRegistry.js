/**
 * @file renderOverlayRegistry.js
 * @description 網站共用的疊加圖層註冊表單例：供擴充系統註冊、由宿主傳入渲染器。
 * 自動停用時發送事件，由介面層（extensionManager）負責提示。
 */

import { RenderOverlayRegistry } from '../render/overlayRegistry.js';
import { eventBus, EVENTS } from './eventBus.js';

export const renderOverlayRegistry = new RenderOverlayRegistry({
    onAutoDisabled: (info) => eventBus.emit(EVENTS.RENDER_OVERLAY_AUTO_DISABLED, info),
});
