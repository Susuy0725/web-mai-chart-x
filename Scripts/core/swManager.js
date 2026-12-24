import { t, onLanguageChange } from '../i18n.js';

let hasCompletedPrompt = false;
let isCapsuleBound = false;
let isDownloading = false;
let currentProgress = 0;
let mockFlowTimer = null;
let mockCompleteTimer = null;
let swRegistration = null;
let isCheckingUpdate = false;

function isReleaseHost() {
    return self.location.hostname === 'susuy0725.github.io';
}

function getSwUpdateCapsule() {
    return document.getElementById('swUpdateCapsule');
}

function normalizeProgress(payload) {
    let raw = 0;
    if (typeof payload === 'number') {
        raw = payload;
    } else if (payload && typeof payload === 'object') {
        if (typeof payload.progress === 'number') {
            raw = payload.progress;
        } else if (typeof payload.loaded === 'number' && typeof payload.total === 'number' && payload.total > 0) {
            raw = (payload.loaded / payload.total) * 100;
        }
    }
    if (!Number.isFinite(raw)) return 0;
    return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * 同步更新膠囊的提示、無障礙標籤與文字（皆綁定 data-i18n 以支援語系熱切換）
 */
function syncCapsuleText(capsule, i18nKey, detail = null) {
    const label = t(i18nKey);
    capsule.setAttribute('data-i18n-title', i18nKey);
    capsule.setAttribute('data-i18n-aria-label', i18nKey);
    capsule.setAttribute('title', detail ?? label);
    capsule.setAttribute('aria-label', detail ?? label);

    const textEl = capsule.querySelector('.sw-update-capsule-text');
    if (textEl) {
        textEl.setAttribute('data-i18n', i18nKey);
        textEl.textContent = label;
    }
}

function syncDownloadingCapsuleText(capsule) {
    syncCapsuleText(capsule, 'toast.swDownloading', `${t('toast.swDownloading')} ${currentProgress}%`);
}

function syncCompleteCapsuleText(capsule) {
    syncCapsuleText(capsule, 'toast.swApplyUpdate');
}

onLanguageChange(() => {
    const capsule = getSwUpdateCapsule();
    if (!capsule || capsule.hidden) return;
    if (isDownloading) {
        syncDownloadingCapsuleText(capsule);
    } else if (hasCompletedPrompt) {
        syncCompleteCapsuleText(capsule);
    }
});

function bindSwUpdateCapsule() {
    if (isCapsuleBound) return;
    const capsule = getSwUpdateCapsule();
    if (!capsule) return;

    const applyUpdate = () => {
        if (capsule.classList.contains('is-downloading')) return;
        window.location.reload();
    };

    capsule.addEventListener('click', applyUpdate);
    capsule.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            if (capsule.classList.contains('is-downloading')) return;
            event.preventDefault();
            applyUpdate();
        }
    });

    isCapsuleBound = true;
}

export function showSwUpdateProgress(payload = 0, { fromEvent = false } = {}) {
    if (fromEvent && hasCompletedPrompt) return;
    if (!fromEvent) {
        hasCompletedPrompt = false;
    }

    const nextProgress = normalizeProgress(payload);
    if (fromEvent && isDownloading) {
        currentProgress = Math.max(currentProgress, nextProgress);
    } else {
        currentProgress = nextProgress;
    }
    isDownloading = true;

    bindSwUpdateCapsule();
    const capsule = getSwUpdateCapsule();
    if (!capsule) return;

    capsule.hidden = false;
    capsule.classList.add('is-downloading');
    capsule.style.setProperty('--sw-progress', String(currentProgress / 100));
    capsule.setAttribute('aria-disabled', 'true');
    capsule.setAttribute('tabindex', '-1');

    const iconEl = capsule.querySelector('.sw-update-capsule-icon');
    if (iconEl) {
        iconEl.textContent = 'download';
    }

    syncDownloadingCapsuleText(capsule);
}

export function showSwUpdateComplete({ fromEvent = false } = {}) {
    if (fromEvent && hasCompletedPrompt) return;
    if (mockFlowTimer) {
        clearInterval(mockFlowTimer);
        mockFlowTimer = null;
    }
    if (mockCompleteTimer) {
        clearTimeout(mockCompleteTimer);
        mockCompleteTimer = null;
    }
    hasCompletedPrompt = true;
    isDownloading = false;
    currentProgress = 100;

    bindSwUpdateCapsule();
    const capsule = getSwUpdateCapsule();
    if (!capsule) return;

    capsule.hidden = false;
    capsule.classList.remove('is-downloading');
    capsule.style.removeProperty('--sw-progress');
    capsule.removeAttribute('aria-disabled');
    capsule.setAttribute('tabindex', '0');

    const iconEl = capsule.querySelector('.sw-update-capsule-icon');
    if (iconEl) {
        iconEl.textContent = 'restart_alt';
    }

    syncCompleteCapsuleText(capsule);
}

window.showSwUpdateProgress = showSwUpdateProgress;
window.showSwUpdateComplete = showSwUpdateComplete;

export function mockSwUpdateFlow() {
    if (mockFlowTimer) {
        clearInterval(mockFlowTimer);
        mockFlowTimer = null;
    }
    if (mockCompleteTimer) {
        clearTimeout(mockCompleteTimer);
        mockCompleteTimer = null;
    }

    hasCompletedPrompt = false;
    let progress = 0;
    showSwUpdateProgress({ progress });

    mockFlowTimer = setInterval(() => {
        progress += 10;
        if (progress <= 100) {
            showSwUpdateProgress({ progress });
        }
        if (progress >= 100) {
            clearInterval(mockFlowTimer);
            mockFlowTimer = null;
            mockCompleteTimer = setTimeout(() => {
                mockCompleteTimer = null;
                showSwUpdateComplete();
                console.log('[MockSW] 已顯示套用更新膠囊，點擊即可重新整理。');
            }, 220);
        }
    }, 120);
}
window.mockSwUpdateFlow = mockSwUpdateFlow;

export async function checkForAppUpdate() {
    if (!('serviceWorker' in navigator) || !isReleaseHost()) {
        return { status: 'unsupported' };
    }

    if (hasCompletedPrompt) {
        showSwUpdateComplete();
        return { status: 'ready' };
    }

    if (isDownloading) {
        return { status: 'downloading' };
    }

    if (isCheckingUpdate) {
        return { status: 'checking' };
    }

    const reg = swRegistration || await navigator.serviceWorker.getRegistration();
    if (!reg) {
        return { status: 'unsupported' };
    }
    swRegistration = reg;

    if (reg.waiting) {
        showSwUpdateComplete();
        return { status: 'ready' };
    }

    if (reg.installing) {
        return { status: 'downloading' };
    }

    isCheckingUpdate = true;
    const prevActive = reg.active;
    let foundUpdate = false;
    const handleUpdateFound = () => {
        foundUpdate = true;
    };
    reg.addEventListener('updatefound', handleUpdateFound);

    try {
        await reg.update();

        if (hasCompletedPrompt || Boolean(reg.waiting)) {
            showSwUpdateComplete();
            return { status: 'ready' };
        }

        if (foundUpdate || isDownloading || Boolean(reg.installing) || (prevActive && reg.active !== prevActive)) {
            return { status: 'update-found' };
        }

        return { status: 'up-to-date' };
    } catch (err) {
        console.warn('Service worker manual update check failed:', err);
        return { status: 'error', error: err };
    } finally {
        reg.removeEventListener('updatefound', handleUpdateFound);
        isCheckingUpdate = false;
    }
}

export function initServiceWorker() {
    bindSwUpdateCapsule();

    const isRelease = isReleaseHost();

    if (!isRelease) {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.getRegistrations().then((registrations) => {
                for (const reg of registrations) {
                    reg.unregister();
                }
            }).catch(() => { });
        }
        if ('caches' in window) {
            caches.keys().then((keys) => {
                for (const key of keys) caches.delete(key);
            }).catch(() => { });
        }
        return;
    }

    if ('serviceWorker' in navigator && isRelease) {
        // 核心檢查：僅當頁面啟動時已由既有的 Service Worker 控制，才屬於「版本更新」，否則為「首次載入安裝」
        const hasExistingController = Boolean(navigator.serviceWorker.controller);

        navigator.serviceWorker.addEventListener('message', (event) => {
            const data = event.data;
            if (!data) return;

            // 首次載入時由 SW 背景靜默快取，不顯示更新膠囊
            if (!hasExistingController || data.isUpdate === false) return;

            if (data.type === 'SW_UPDATE_START') {
                hasCompletedPrompt = false;
                isDownloading = false;
                currentProgress = 0;
                showSwUpdateProgress(data, { fromEvent: true });
            } else if (data.type === 'SW_UPDATE_PROGRESS') {
                showSwUpdateProgress(data, { fromEvent: true });
            } else if (data.type === 'SW_UPDATE_COMPLETE') {
                showSwUpdateComplete({ fromEvent: true });
            }
        });

        navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
            .then((reg) => {
                swRegistration = reg;
                console.log('Service worker registered:', reg);

                if (reg.waiting && hasExistingController) {
                    showSwUpdateComplete({ fromEvent: true });
                }

                reg.addEventListener('updatefound', () => {
                    const newWorker = reg.installing;
                    if (!newWorker) return;
                    newWorker.addEventListener('statechange', () => {
                        if (newWorker.state === 'installed' && hasExistingController) {
                            showSwUpdateComplete({ fromEvent: true });
                        }
                    });
                });

                reg.update().catch((err) => {
                    console.warn('Service worker update failed:', err);
                });
            })
            .catch((err) => {
                console.warn('Service worker registration failed:', err);
            });
    }
}
