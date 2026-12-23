/**
 * Web mai Chart X - 統一 WebRTC 同步管理器
 * 統一支援編輯器與遊玩端之雙向與對等同步
 */

import { createWebRtcSync, normalizePairServerUrl } from './roomSync.js';
import { AudioTransfer, AudioReceiver } from './audioTransfer.js';
import { ChartReceiver } from './chartTransfer.js';
import { TransferProgressCard, openSyncModal as renderSyncModal, updateSyncButtonUI, formatConnectionError } from '../modals/syncModal.js';
import { simpleToast } from '../helper.js';
import { t } from '../i18n.js';

export { formatConnectionError };

function safeGetStorage(key) {
    try {
        return localStorage.getItem(key);
    } catch (error) {
        console.warn('[SyncManager] Failed to read storage', error);
        return null;
    }
}

function safeSetStorage(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch (error) {
        console.warn('[SyncManager] Failed to write storage', error);
    }
}

export class SyncManager {
    constructor(options = {}) {
        this.options = options;
        this.lockRole = options.lockRole || null;
        this.role = this.lockRole || safeGetStorage('wmcx_webrtc_role') || options.defaultRole || 'client';
        this.pairServerUrl = normalizePairServerUrl(options.pairServerUrl ?? safeGetStorage('wmcx_pair_server_url'));

        this.callbacks = {
            onChart: options.onChart || null,
            onAudio: options.onAudio || null,
            onAudioClear: options.onAudioClear || null,
            onPlay: options.onPlay || null,
            onPause: options.onPause || null,
            onSeek: options.onSeek || null,
            onRestart: options.onRestart || null,
            onSpeed: options.onSpeed || null,
            getProjectData: options.getProjectData || null,
            onStatusChange: options.onStatusChange || null
        };

        this.audioTransfer = new AudioTransfer();
        this.chartReceiver = new ChartReceiver();
        this.transferCard = new TransferProgressCard();
        this._remoteTriggerDepth = 0;
        this._chartRevision = 0;
        this._modalUpdater = null;
        this.receivingProject = null;
        this.lastStatus = null;

        this.audioReceiver = new AudioReceiver({
            onProgress: (evt) => this._handleAudioProgress(evt),
            onAudio: (blob, meta) => this.callbacks.onAudio?.(blob, meta),
            onAudioClear: () => this.callbacks.onAudioClear?.()
        });

        this.sync = createWebRtcSync({
            pairServerUrl: this.pairServerUrl,
            waitForPlaybackReady: async () => {
                await Promise.all([...this.sync.peers.values()].map(peer => peer.chartTransfer));
                await this.audioTransfer.ready();
                await this.incomingTransfer;
                await options.waitForAudio?.();
            },
            getPlaybackState: options.getPlaybackState,
            onStatusChange: (status, detail) => {
                this._handleStatusChange(status, detail);
            },
            onStartCancelled: () => options.onStartCancelled?.(),
            onMessage: (msg, channel) => {
                const handle = () => this._handleIncomingMessage(msg, channel);
                if (['projectBegin', 'chart', 'chart_start', 'chart_chunk', 'chart_end', 'audio_start', 'audio_chunk', 'audio_end', 'audio_clear', 'projectLoaded'].includes(msg.action)) {
                    this.incomingTransfer = (this.incomingTransfer ?? Promise.resolve())
                        .then(() => channel?.readyState === 'open' && handle())
                        .catch(error => {
                            if (this.receivingProject) this.receivingProject.failed = true;
                            this.sync.onError(error);
                        });
                } else {
                    Promise.resolve(handle()).catch(this.sync.onError);
                }
            },
            onError: (err) => {
                simpleToast({ content: formatConnectionError(err), type: 'error', timeout: 3500 });
                if (this._modalUpdater) this._modalUpdater();
            }
        });
    }

    setRole(role) {
        if (this.lockRole) return;
        this.role = role === 'host' ? 'host' : 'client';
        safeSetStorage('wmcx_webrtc_role', this.role);
    }

    isConnected() {
        return this.sync.isConnected();
    }

    getPairServerUrl() {
        return this.sync.pairServerUrl;
    }

    setPairServerUrl(url) {
        const normalized = this.sync.setPairServerUrl(url);
        this.pairServerUrl = normalized;
        safeSetStorage('wmcx_pair_server_url', normalized);
        return normalized;
    }

    get status() {
        return this.sync.status;
    }

    get roomCode() {
        return this.sync.roomCode;
    }

    get _isRemoteTriggered() {
        return this._remoteTriggerDepth > 0;
    }

    _setModalUpdater(updater, expected = null) {
        if (updater === null && expected !== null && this._modalUpdater !== expected) {
            return;
        }
        this._modalUpdater = updater;
    }

    requestPlay(startAt, speed) {
        return !this._isRemoteTriggered && this.sync.requestPlay(startAt, speed);
    }

    sendPlay(startAt, speed = 1) {
        if (!this.sync.isConnected() || this._isRemoteTriggered) return;
        this.sync.sendPlay(startAt, speed);
    }

    sendPause() {
        if (!this.sync.isConnected() || this._isRemoteTriggered) return;
        this.sync.sendPause();
    }

    sendSeek(time) {
        if (!this.sync.isConnected() || this._isRemoteTriggered) return;
        this.sync.sendSeek(time);
    }

    sendRestart() {
        if (!this.sync.isConnected() || this._isRemoteTriggered) return;
        this.sync.sendRestart();
    }

    sendSpeed(speed) {
        if (!this.sync.isConnected() || this._isRemoteTriggered) return;
        this.sync.sendSpeed(speed);
    }

    requestChart() {
        if (!this.sync.isConnected()) return;
        this.sync.send({ action: 'requestChart' });
    }

    sendClearAudio() {
        if (!this.sync.isConnected()) return;
        this.sync.send({ action: 'audio_clear' });
    }

    /**
     * 發送譜面資料，並附帶遞增版號與選用的專案識別碼以預留增量與快取擴充
     */
    sendChart({
        projectKey = null,
        projectId = null,
        fumen = '',
        fullMaidata = '',
        title = '',
        artist = '',
        musicDelay = 0,
        selectedDifficulty = '3'
    } = {}, channel, { preservePlayback = false } = {}) {
        if (!this.sync.isConnected()) return;
        const resolvedKey = projectKey ?? projectId;
        const payload = {
            fumen,
            fullMaidata,
            title,
            artist,
            musicDelay,
            selectedDifficulty,
            revision: ++this._chartRevision,
            ...(resolvedKey ? { projectKey: resolvedKey } : {}),
            ...(preservePlayback ? { preservePlayback: true } : {})
        };
        return this.sync.sendChart(payload, channel);
    }

    /**
     * 僅推播目前譜面內容（預設保留對端播放進度，供編輯時即時同步）
     */
    async pushChart(customChart = null, channel = null, { preservePlayback = true } = {}) {
        if (!this.sync.isConnected()) return;
        let chart = customChart;
        if (!chart && typeof this.callbacks.getProjectData === 'function') {
            const proj = await this.callbacks.getProjectData();
            chart = proj?.chart || null;
        }
        if (!chart) return;
        await this.sendChart(chart, channel, { preservePlayback });
    }

    async sendAudioFile(fileOrBlob, channels = this.sync.channels()) {
        const peers = Array.from(this.sync.peers.values());
        const targets = channels.map((channel) => {
            const peer = peers.find((item) => item.channel === channel);
            const maxMessageSize = peer?.pc?.sctp?.maxMessageSize ?? 65536;
            return { channel, maxMessageSize };
        });
        await this.audioTransfer.send(fileOrBlob, targets);
    }

    /**
     * 完整推播當前專案資料（譜面與音源）
     */
    async pushProject(customData = null, channel = null) {
        if (!this.sync.isConnected()) return;

        let proj = customData;
        if (!proj && typeof this.callbacks.getProjectData === 'function') {
            proj = await this.callbacks.getProjectData();
        }
        if (!proj) return;

        const projectKey = proj.chart?.projectKey ?? proj.chart?.projectId ?? null;
        await this.sync.transferProject(channel, async (targetChannel) => {
            if (proj.chart) {
                await this.sendChart(proj.chart, targetChannel, { preservePlayback: false });
            }
            if (proj.audio) {
                await this.sendAudioFile(proj.audio, [targetChannel]);
            } else {
                await this.audioTransfer.clear([targetChannel]);
            }
        }, { projectKey });
    }

    _handleAudioProgress({ stage, fileName, percent, completed }) {
        if (stage === 'start') {
            this.transferCard.show({
                text: `${t('settings.connection.transferAudio') || '正在同步音源'} (${fileName})...`,
                percent,
                completed
            });
        } else if (stage === 'chunk') {
            this.transferCard.show({
                text: `${t('settings.connection.transferAudio') || '正在同步音源'} (${percent}%)...`,
                percent,
                completed
            });
        } else if (stage === 'assembling') {
            this.transferCard.show({
                text: t('settings.connection.audioSyncing') || '正在配置音源...',
                percent,
                completed
            });
        } else if (stage === 'complete' || stage === 'cleared') {
            this.transferCard.show({
                text: t('settings.connection.transferComplete') || '同步完成',
                percent: 100,
                completed: true
            });
        }
    }

    _handleStatusChange(status, detail) {
        if (status === 'connected' && this.lastStatus !== 'connected') {
            if (this.sync.role === 'host') {
                simpleToast({ content: t('settings.connection.toastConnected') || '已成功建立 P2P 直連！', type: 'success', timeout: 3000 });
            } else if (this.sync.role === 'client') {
                this.requestChart();
            }
        } else if (status === 'disconnected') {
            this.audioReceiver.reset();
            this.chartReceiver = new ChartReceiver();
            this.receivingProject = null;
            this._remoteTriggerDepth = 0;
            this.transferCard.hide();
            if (detail === 'allMembersLeft') {
                simpleToast({ content: t('settings.connection.allMembersLeft') || '所有成員已離開，房間已關閉', type: 'info', timeout: 2500 });
            } else if (detail === 'hostLeft') {
                simpleToast({ content: t('settings.connection.hostLeft') || '房主已關閉房間', type: 'info', timeout: 2500 });
            } else if (detail === 'joinClosed') {
                simpleToast({ content: t('settings.connection.joinClosed') || '已截止加入', type: 'info', timeout: 2500 });
            }
        }

        this.lastStatus = status;

        if (this._modalUpdater) this._modalUpdater();
        if (typeof this.callbacks.onStatusChange === 'function') {
            this.callbacks.onStatusChange(status, detail);
        }
    }

    async _handleIncomingMessage(msg, channel) {
        if (!msg || !msg.action) return;

        if (msg.action === 'requestChart') {
            await this.pushProject(null, channel);
            return;
        }

        if (msg.action === 'projectBegin') {
            this.receivingProject = { id: msg.id, projectKey: msg.projectKey ?? null, failed: false };
            return;
        }
        if (msg.action === 'projectLoaded') {
            if (this.receivingProject?.id === msg.id && !this.receivingProject.failed && !this.chartReceiver.pending) {
                this.sync.send({ action: 'projectReady', id: msg.id });
            }
            return;
        }

        if (['chart', 'chart_start', 'chart_chunk', 'chart_end'].includes(msg.action)) {
            const chart = this.chartReceiver.receive(msg);
            if (chart) await this._applyRemoteControl(chart);
            return;
        }

        if (['play', 'pause', 'seek', 'restart', 'speed'].includes(msg.action)) {
            await this._applyRemoteControl(msg);
            return;
        }

        try {
            const res = await this.audioReceiver.handleMessage(msg);
            if (res?.failed && this.receivingProject) {
                this.receivingProject.failed = true;
            }
        } catch (err) {
            if (this.receivingProject) this.receivingProject.failed = true;
            console.error('[SyncManager Error assembling audio]', err);
            this.transferCard.show({
                text: formatConnectionError(err),
                percent: 100,
                completed: true
            });
        }
    }

    async _applyRemoteControl(msg) {
        this._remoteTriggerDepth += 1;
        try {
            if (msg.action === 'play') {
                const speed = msg.speed || 1;
                const startAt = typeof msg.startAt === 'number' ? msg.startAt : 0;
                if (typeof this.callbacks.onPlay === 'function') {
                    this.callbacks.onPlay(startAt, speed);
                }
            } else if (msg.action === 'pause') {
                if (typeof this.callbacks.onPause === 'function') {
                    this.callbacks.onPause();
                }
            } else if (msg.action === 'seek') {
                if (typeof this.callbacks.onSeek === 'function') {
                    this.callbacks.onSeek(msg.time || 0);
                }
            } else if (msg.action === 'restart') {
                if (typeof this.callbacks.onRestart === 'function') {
                    this.callbacks.onRestart();
                }
            } else if (msg.action === 'speed') {
                if (typeof this.callbacks.onSpeed === 'function') {
                    this.callbacks.onSpeed(msg.speed || 1);
                }
            } else if (msg.action === 'chart') {
                if (msg.data && typeof this.callbacks.onChart === 'function') {
                    await this.callbacks.onChart(msg.data);
                }
            }
        } finally {
            this._remoteTriggerDepth = Math.max(0, this._remoteTriggerDepth - 1);
        }
    }

    openSyncModal(options = {}) {
        return renderSyncModal(this, options);
    }

    updateButtonUI(connectionBtn) {
        updateSyncButtonUI(connectionBtn, this.status);
    }
}
