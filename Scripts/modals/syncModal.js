import { popupWindow, simpleToast } from '../helper.js';
import { t, onLanguageChange } from '../i18n.js';

const TRANSFER_ERROR_PATTERNS = [
    /^Project transfer disconnected$/i,
    /^Chart transfer disconnected$/i,
    /^Data channel message limit is too small/i,
    /^Invalid chart /i,
    /^Unexpected chart /i,
    /^Chart exceeds /i,
    /^Incomplete chart /i,
    /^Audio exceeds /i,
    /^HTTP \d+$/i,
];

/**
 * 格式化配對連線錯誤訊息為目前語系文案
 * @param {Error|string} err
 * @returns {string}
 */
export function formatConnectionError(err) {
    const message = err?.message || String(err || '');
    if (!message) return '';
    const key = `settings.connection.${message}`;
    const translated = t(key);
    if (translated !== key) return translated;
    if (TRANSFER_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
        return t('settings.connection.transferFailed');
    }
    return message;
}

/**
 * 同步工具列連線按鈕的外觀狀態與提示文字
 * @param {HTMLElement|null} connectionBtn
 * @param {string} status
 */
export function updateSyncButtonUI(connectionBtn, status) {
    if (!connectionBtn) return;
    const isConnected = status === 'connected';
    const isConnecting = status === 'connecting';

    connectionBtn.classList.add('wmcx-sync-trigger');
    connectionBtn.classList.remove('is-connected', 'is-connecting');

    let titleKey = 'settings.connection.syncRole';
    let fallbackTitle = '連線同步設定';
    if (isConnected) {
        connectionBtn.classList.add('is-connected');
        titleKey = 'settings.connection.clientP2P';
        fallbackTitle = 'WebRTC P2P 已連線';
    } else if (isConnecting) {
        connectionBtn.classList.add('is-connecting');
        titleKey = 'settings.connection.statusConnecting';
        fallbackTitle = '正在連線...';
    }
    connectionBtn.dataset.i18nTitle = titleKey;
    connectionBtn.title = t(titleKey) || fallbackTitle;
}

/**
 * 右下角非侵入式懸浮傳輸進度卡片
 */
export class TransferProgressCard {
    constructor() {
        this._el = null;
        this._parts = null;
        this._hideTimer = null;
        this._collapseTimer = null;
    }

    _ensureElement() {
        if (this._el) return;

        const card = document.createElement('div');
        card.className = 'wmcx-sync-transfer-card';
        card.style.display = 'none';

        const headerRow = document.createElement('div');
        headerRow.className = 'wmcx-sync-transfer-header';

        const titleGroup = document.createElement('div');
        titleGroup.className = 'wmcx-sync-transfer-title-group';

        const iconEl = document.createElement('span');
        iconEl.className = 'material-symbols-outlined wmcx-sync-transfer-icon';
        iconEl.setAttribute('translate', 'no');

        const titleEl = document.createElement('span');
        titleGroup.append(iconEl, titleEl);

        const pctEl = document.createElement('span');
        pctEl.className = 'wmcx-sync-transfer-pct';

        headerRow.append(titleGroup, pctEl);

        const textEl = document.createElement('div');
        textEl.className = 'wmcx-sync-transfer-text';

        const barTrack = document.createElement('div');
        barTrack.className = 'wmcx-sync-transfer-track';

        const barEl = document.createElement('div');
        barEl.className = 'wmcx-sync-transfer-bar';
        barTrack.appendChild(barEl);

        card.append(headerRow, textEl, barTrack);
        document.body.appendChild(card);

        this._el = card;
        this._parts = { iconEl, titleEl, pctEl, textEl, barEl };
    }

    clearTimers() {
        clearTimeout(this._hideTimer);
        clearTimeout(this._collapseTimer);
        this._hideTimer = null;
        this._collapseTimer = null;
    }

    show({ title = '', text = '', percent = 0, completed = false, onDone = null } = {}) {
        this.clearTimers();
        this._ensureElement();

        const pct = Math.max(0, Math.min(100, Math.round(percent)));
        this._el.classList.toggle('is-complete', Boolean(completed));
        this._el.style.display = 'flex';
        this._el.style.opacity = '1';
        this._el.style.transform = 'translateY(0)';

        this._parts.iconEl.textContent = completed ? 'check_circle' : 'sync';
        this._parts.titleEl.textContent = title || t('settings.connection.syncView');
        this._parts.pctEl.textContent = `${pct}%`;
        this._parts.textEl.textContent = text || t('settings.connection.transferAudio');
        this._parts.barEl.style.width = `${pct}%`;

        if (completed) {
            this._hideTimer = setTimeout(() => {
                this._hideTimer = null;
                this.hide(onDone);
            }, 1200);
        }
    }

    hide(onDone = null) {
        this.clearTimers();
        if (!this._el) return;
        this._el.style.opacity = '0';
        this._el.style.transform = 'translateY(10px)';
        this._collapseTimer = setTimeout(() => {
            this._collapseTimer = null;
            if (this._el) this._el.style.display = 'none';
            if (typeof onDone === 'function') onDone();
        }, 350);
    }
}

function createSettingRow(labelText, element) {
    const row = document.createElement('div');
    row.className = 'popup-setting-row';
    const label = document.createElement('span');
    label.className = 'popup-setting-label';
    label.textContent = labelText;
    row.append(label, element);
    return row;
}

/**
 * 開啟統一的 WebRTC P2P 連線同步彈窗
 * @param {import('../sync/syncManager.js').SyncManager} syncManager
 * @param {Object} [options]
 */
export function openSyncModal(syncManager, options = {}) {
    const isLockedHost = syncManager.lockRole === 'host';

    const container = document.createElement('div');
    container.className = 'wmcx-sync-modal';

    const desc = document.createElement('div');
    desc.className = 'wmcx-sync-desc';
    desc.textContent = t('settings.connection.modalDesc') || '請在 Web mai Chart X Play 輸入以下房間號碼以建立同步連線';
    if (isLockedHost) {
        container.appendChild(desc);
    }

    const roleSelect = document.createElement('select');
    roleSelect.className = 'popup-setting-dropdown';

    const optClient = document.createElement('option');
    optClient.value = 'client';
    optClient.textContent = t('settings.connection.roleReceiver') || '接收端';

    const optHost = document.createElement('option');
    optHost.value = 'host';
    optHost.textContent = t('settings.connection.roleSender') || '發起端';

    roleSelect.append(optClient, optHost);
    roleSelect.value = syncManager.role;

    const roleRow = createSettingRow(t('settings.connection.syncRole') || '同步角色', roleSelect);
    const roleLabel = roleRow.querySelector('.popup-setting-label');
    if (!isLockedHost) {
        container.appendChild(roleRow);
    }

    const clientBox = document.createElement('div');
    clientBox.className = 'wmcx-sync-panel';

    const codeInput = document.createElement('input');
    codeInput.type = 'text';
    codeInput.inputMode = 'numeric';
    codeInput.autocomplete = 'one-time-code';
    codeInput.pattern = '[0-9]*';
    codeInput.className = 'popup-setting-input wmcx-sync-code-input';
    codeInput.maxLength = 6;
    codeInput.placeholder = '000000';
    codeInput.addEventListener('input', () => {
        codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
    });

    clientBox.appendChild(createSettingRow(t('settings.connection.pairCode') || '房間號碼', codeInput));
    const pairCodeLabel = clientBox.querySelector('.popup-setting-label');

    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.className = 'popup-btn popup-btn-primary wmcx-sync-btn-full';
    joinBtn.textContent = t('settings.connection.joinBtn') || '手動加入連線';
    clientBox.appendChild(joinBtn);

    codeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !joinBtn.disabled) {
            e.preventDefault();
            joinBtn.click();
        }
    });

    if (!isLockedHost) {
        container.appendChild(clientBox);
    }

    const hostBox = document.createElement('div');
    hostBox.className = 'wmcx-sync-panel';

    const hostCodeDisplay = document.createElement('div');
    hostCodeDisplay.className = 'wmcx-sync-code';
    hostCodeDisplay.setAttribute('role', 'button');
    hostCodeDisplay.tabIndex = 0;
    hostCodeDisplay.textContent = syncManager.roomCode || '------';

    const copyHostCode = async () => {
        if (!syncManager.roomCode) return;
        try {
            await navigator.clipboard?.writeText(syncManager.roomCode);
            simpleToast({ content: t('settings.connection.pairCodeCopied') || '已複製房間號碼', type: 'success', timeout: 1500 });
        } catch (error) {
            console.warn('[Sync] Failed to copy room code', error);
        }
    };
    hostCodeDisplay.addEventListener('click', copyHostCode);
    hostCodeDisplay.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            copyHostCode();
        }
    });

    const hostCodeCard = document.createElement('div');
    hostCodeCard.className = 'wmcx-sync-card';
    const hostCodeTitle = document.createElement('span');
    hostCodeTitle.className = 'wmcx-sync-card-title';
    hostCodeTitle.textContent = t('settings.connection.pairCode') || '房間號碼';
    const cardCountdown = document.createElement('div');
    cardCountdown.className = 'wmcx-sync-countdown';
    const cardStatus = document.createElement('div');
    cardStatus.className = 'wmcx-sync-status';
    hostCodeCard.append(hostCodeTitle, hostCodeDisplay, cardCountdown, cardStatus);
    container.appendChild(hostCodeCard);

    const createCodeBtn = document.createElement('button');
    createCodeBtn.type = 'button';
    createCodeBtn.className = 'popup-btn popup-btn-primary wmcx-sync-btn-full';
    createCodeBtn.textContent = t('settings.connection.createBtn') || '開始配對';
    hostBox.appendChild(createCodeBtn);
    container.appendChild(hostBox);

    const pushProjectBtn = document.createElement('button');
    pushProjectBtn.type = 'button';
    pushProjectBtn.className = 'popup-btn popup-btn-secondary wmcx-sync-btn-full';
    pushProjectBtn.textContent = t('settings.connection.btnManualPush') || '同步資料';
    pushProjectBtn.addEventListener('click', async () => {
        if (syncManager.sync.role === 'client') {
            syncManager.requestChart();
            return;
        }
        pushProjectBtn.disabled = true;
        try {
            await syncManager.pushProject();
            simpleToast({ content: t('settings.connection.manualPushed') || '已發送專案至對端', type: 'success', timeout: 1500 });
        } catch (err) {
            simpleToast({ content: formatConnectionError(err), type: 'error', timeout: 3000 });
        } finally {
            pushProjectBtn.disabled = false;
        }
    });
    container.appendChild(pushProjectBtn);

    let popup = null;
    let currentButtonKey = null;
    const syncPopupButtons = () => {
        if (!popup) return;
        const phase = syncManager.sync.phase();
        const isHost = syncManager.sync.role === 'host';
        const mode = phase === 'idle'
            ? 'idle'
            : phase === 'pairing'
                ? (isHost && syncManager.sync.isConnected() ? 'pairing-connected' : 'pairing-waiting')
                : 'connected';
        const buttonKey = `${mode}:${syncManager.sync.role || ''}`;
        if (buttonKey === currentButtonKey) return;
        currentButtonKey = buttonKey;
        if (mode === 'idle') {
            popup.setButtons([{
                text: t('popup.close') || '關閉',
                hideOnClick: true
            }]);
        } else if (mode === 'pairing-waiting') {
            popup.setButtons([{
                text: t('settings.connection.cancelPairing') || '取消配對',
                onClick: (ctx) => {
                    syncManager.sync.disconnect();
                    ctx.close();
                }
            }]);
        } else if (mode === 'pairing-connected') {
            popup.setButtons([
                {
                    text: t('settings.connection.cancelPairing') || '取消配對',
                    onClick: (ctx) => {
                        syncManager.sync.disconnect();
                        ctx.close();
                    }
                },
                {
                    text: t('settings.connection.finishPairing') || '完成配對',
                    onClick: (ctx) => {
                        syncManager.sync.finishPairing();
                        ctx.close();
                    }
                }
            ]);
        } else {
            popup.setButtons([
                {
                    text: t(isHost ? 'settings.connection.closeRoom' : 'settings.connection.leaveRoom'),
                    onClick: () => {
                        syncManager.sync.disconnect();
                        renderSyncUI();
                        simpleToast({ content: t('settings.connection.webrtcDisconnectedToast') || '已中斷 WebRTC 連線', type: 'info', timeout: 1500 });
                    }
                },
                {
                    text: t('popup.close') || '關閉',
                    hideOnClick: true
                }
            ]);
        }
    };

    let roomTimer = null;
    const renderSyncUI = () => {
        const phase = syncManager.sync.phase();
        const isHost = syncManager.sync.role === 'host';
        const connected = syncManager.sync.isConnected();
        const displayCode = syncManager.roomCode || (phase === 'pairing' && !isHost ? codeInput.value.trim() : '') || '------';

        hostCodeDisplay.textContent = displayCode;
        pushProjectBtn.style.display = connected ? 'block' : 'none';

        cardStatus.classList.remove('is-connecting', 'is-connected');
        cardCountdown.classList.remove('is-expired');

        if (phase === 'idle') {
            desc.style.display = isLockedHost ? 'block' : 'none';
            roleRow.style.display = isLockedHost ? 'none' : 'flex';
            clientBox.style.display = (!isLockedHost && syncManager.role === 'client') ? 'flex' : 'none';
            hostBox.style.display = (isLockedHost || syncManager.role === 'host') ? 'flex' : 'none';
            hostCodeCard.style.display = (isLockedHost || syncManager.role === 'host') ? 'flex' : 'none';
            hostCodeDisplay.classList.remove('is-copyable');
            cardCountdown.style.display = 'none';
            cardStatus.textContent = t('settings.connection.promptGenCode') || '點擊下方按鈕開始配對';
        } else if (phase === 'pairing') {
            desc.style.display = isLockedHost ? 'block' : 'none';
            roleRow.style.display = 'none';
            clientBox.style.display = 'none';
            hostBox.style.display = 'none';
            hostCodeCard.style.display = 'flex';
            hostCodeDisplay.classList.toggle('is-copyable', Boolean(syncManager.roomCode));
            if (isHost) {
                const ready = syncManager.sync.channels().length + 1;
                cardStatus.textContent = t('settings.connection.roomOccupancy', {
                    occupied: Math.max(ready, syncManager.sync.occupied),
                    connected: ready
                });
                cardStatus.classList.add(connected ? 'is-connected' : 'is-connecting');
                if (syncManager.sync.expiresAt) {
                    const remaining = Math.max(0, Math.ceil((syncManager.sync.expiresAt - Date.now()) / 1000));
                    const time = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
                    cardCountdown.style.display = 'block';
                    if (remaining <= 0) {
                        cardCountdown.textContent = t('settings.connection.countdownExpired') || '房間號碼已逾期';
                        cardCountdown.classList.add('is-expired');
                    } else {
                        cardCountdown.textContent = t('settings.connection.countdownRemaining', { time }) || `${time} remaining`;
                    }
                } else {
                    cardCountdown.style.display = 'none';
                }
            } else {
                cardCountdown.style.display = 'none';
                cardStatus.textContent = t('settings.connection.statusConnecting') || '狀態：正在連線...';
                cardStatus.classList.add('is-connecting');
            }
        } else {
            desc.style.display = 'none';
            roleRow.style.display = 'none';
            clientBox.style.display = 'none';
            hostBox.style.display = 'none';
            hostCodeCard.style.display = 'flex';
            hostCodeDisplay.classList.toggle('is-copyable', Boolean(syncManager.roomCode));
            cardCountdown.style.display = 'none';
            cardStatus.classList.add('is-connected');
            if (isHost) {
                const ready = syncManager.sync.channels().length + 1;
                cardStatus.textContent = t('settings.connection.roomOccupancy', {
                    occupied: ready,
                    connected: ready
                });
            } else {
                cardStatus.textContent = t('settings.connection.statusConnected') || '已連線';
            }
        }
        syncPopupButtons();
    };

    const applyModalLocale = () => {
        desc.textContent = t('settings.connection.modalDesc') || '請在 Web mai Chart X Play 輸入以下房間號碼以建立同步連線';
        if (roleLabel) roleLabel.textContent = t('settings.connection.syncRole') || '同步角色';
        optClient.textContent = t('settings.connection.roleReceiver') || '接收端';
        optHost.textContent = t('settings.connection.roleSender') || '發起端';
        if (pairCodeLabel) pairCodeLabel.textContent = t('settings.connection.pairCode') || '房間號碼';
        if (!joinBtn.disabled) joinBtn.textContent = t('settings.connection.joinBtn') || '手動加入連線';
        hostCodeTitle.textContent = t('settings.connection.pairCode') || '房間號碼';
        if (!createCodeBtn.disabled) createCodeBtn.textContent = t('settings.connection.createBtn') || '開始配對';
        pushProjectBtn.textContent = t('settings.connection.btnManualPush') || '同步資料';
        const titleEl = popup?.backdrop?.querySelector?.('.popup-title') || container.closest?.('.popup-window')?.querySelector?.('.popup-title');
        if (titleEl && (options.titleKey || !options.title)) {
            titleEl.textContent = (options.titleKey ? t(options.titleKey) : t('settings.connection.syncView')) || '同步播放';
        }
    };

    syncManager._setModalUpdater(renderSyncUI);
    renderSyncUI();
    roomTimer = setInterval(renderSyncUI, 1000);
    const unsubLang = onLanguageChange(() => {
        applyModalLocale();
        currentButtonKey = null;
        renderSyncUI();
    });

    if (!isLockedHost) {
        roleSelect.addEventListener('change', (e) => {
            syncManager.setRole(e.target.value);
            renderSyncUI();
        });
    }

    joinBtn.addEventListener('click', async () => {
        if (options.onBeforeConnect) {
            try {
                await options.onBeforeConnect();
            } catch (err) {
                console.warn('[Sync] onBeforeConnect hook failed', err);
            }
        }
        const code = codeInput.value.trim();
        if (!/^\d{6}$/.test(code)) {
            simpleToast({ content: t('settings.connection.pairCodePlaceholder') || '請輸入完整的 6 位數房間號碼', type: 'warning', timeout: 2000 });
            return;
        }
        joinBtn.disabled = true;
        joinBtn.textContent = t('settings.connection.joining') || '加入中...';
        try {
            await syncManager.sync.joinRoom(code);
            simpleToast({ content: `${t('settings.connection.statusConnecting') || '正在連線...'} (${code})`, type: 'info', timeout: 2000 });
        } catch (e) {
            simpleToast({ content: formatConnectionError(e), type: 'error', timeout: 3000 });
        } finally {
            joinBtn.disabled = false;
            joinBtn.textContent = t('settings.connection.joinBtn') || '手動加入連線';
            renderSyncUI();
        }
    });

    createCodeBtn.addEventListener('click', async () => {
        createCodeBtn.disabled = true;
        createCodeBtn.textContent = t('settings.connection.creating') || '產生中...';
        try {
            const code = await syncManager.sync.createRoom();
            hostCodeDisplay.textContent = code;
            simpleToast({ content: t('settings.connection.toastPairCodeReady', { code }) || `房間號碼 ${code} 已就緒，請在另一端輸入`, type: 'success', timeout: 3000 });
        } catch (e) {
            simpleToast({ content: t('settings.connection.genCodeFailed', { error: formatConnectionError(e) }), type: 'error', timeout: 3000 });
        } finally {
            createCodeBtn.disabled = false;
            createCodeBtn.textContent = t('settings.connection.createBtn') || '開始配對';
            renderSyncUI();
        }
    });

    popup = popupWindow({
        title: (options.titleKey ? t(options.titleKey) : options.title) || t('settings.connection.syncView') || '同步播放',
        customContent: container,
        width: 400,
        maxWidth: '90%',
        unclosable: true,
        buttons: [],
        onClose: () => {
            clearInterval(roomTimer);
            unsubLang?.();
            syncManager._setModalUpdater(null, renderSyncUI);
        }
    });
    syncPopupButtons();
    return popup;
}
