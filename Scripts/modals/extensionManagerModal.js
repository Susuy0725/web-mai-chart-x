/**
 * @file extensionManagerModal.js
 * @description 參照專案總管版面設計的擴充程式管理視窗，支援手動匯入 .zip 外掛、權限確認、啟用切換與移除。
 */

import { extensionManager, EXTENSION_PERMISSIONS } from '../core/extensionManager.js';
import {
    parseExtensionZip,
    installExtensionPackage,
    toggleInstalledExtension,
    uninstallExtension
} from '../core/extensionLoader.js';
import { listStoredExtensionMeta } from '../core/extensionStorage.js';
import {
    fetchAndValidateRegistry,
    resolveRepoInputUrl,
    listExtensionRepos,
    addExtensionRepo,
    removeExtensionRepo,
    refreshExtensionRepo,
    refreshAllExtensionRepos,
    downloadAndVerifyPackage,
    getRepoExtensionStatus
} from '../core/extensionRepo.js';
import { popupWindow, simpleToast } from '../helper.js';
import { t } from '../i18n.js';
import { buildEl } from '../core/dom.js';

const PERMISSION_I18N_MAP = Object.freeze({
    [EXTENSION_PERMISSIONS.EDITOR_READ]: 'editor_read',
    [EXTENSION_PERMISSIONS.EDITOR_WRITE]: 'editor_write',
    [EXTENSION_PERMISSIONS.CHART_READ]: 'chart_read',
    [EXTENSION_PERMISSIONS.VIEW_READ]: 'view_read',
    [EXTENSION_PERMISSIONS.PLAYBACK_READ]: 'playback_read',
    [EXTENSION_PERMISSIONS.PLAYBACK_SEEK]: 'playback_seek',
    [EXTENSION_PERMISSIONS.RENDER_OVERLAY]: 'render_overlay',
    [EXTENSION_PERMISSIONS.COMMANDS_REGISTER]: 'commands_register',
    [EXTENSION_PERMISSIONS.EVENTS_SUBSCRIBE]: 'events_subscribe',
    [EXTENSION_PERMISSIONS.UI_TOAST]: 'ui_toast',
    [EXTENSION_PERMISSIONS.UI_MENU]: 'ui_menu',
    [EXTENSION_PERMISSIONS.UI_POPOVER]: 'ui_popover',
    [EXTENSION_PERMISSIONS.UI_OVERLAY]: 'ui_overlay',
    [EXTENSION_PERMISSIONS.I18N_REGISTER]: 'i18n_register',
    [EXTENSION_PERMISSIONS.STORAGE]: 'storage',
    [EXTENSION_PERMISSIONS.SETTINGS_READ]: 'settings_read',
    [EXTENSION_PERMISSIONS.SETTINGS_OVERRIDE]: 'settings_override',
    [EXTENSION_PERMISSIONS.ASSETS_READ]: 'assets_read',
    [EXTENSION_PERMISSIONS.ASSETS_OVERRIDE]: 'assets_override'
});

function getPermissionDescription(perm) {
    const key = PERMISSION_I18N_MAP[perm];
    if (!key) {
        return {
            titleKey: 'extensions.unknownPermissionTitle',
            descKey: 'extensions.unknownPermissionDesc'
        };
    }
    return {
        titleKey: `extensions.perm.${key}.title`,
        descKey: `extensions.perm.${key}.desc`
    };
}

function getStatusKey(status) {
    if (status === 'active') return 'extensions.statusActive';
    if (status === 'error') return 'extensions.statusError';
    return 'extensions.statusInactive';
}

function getStatusText(status) {
    return t(getStatusKey(status));
}

function getStatusClass(status) {
    if (status === 'active') return 'is-active';
    if (status === 'error') return 'is-error';
    return 'is-inactive';
}

function createMetaRow(labelKey, valueText, isMono = false) {
    const row = buildEl('div', { className: 'ext-detail-meta-row' });

    const dt = buildEl('dt', { className: 'ext-detail-meta-label', 'data-i18n': labelKey, textContent: t(labelKey) });

    const dd = buildEl('dd', { className: isMono ? 'ext-detail-meta-value is-mono' : 'ext-detail-meta-value', textContent: valueText });

    row.append(dt, dd);
    return row;
}

/**
 * 建構共用的擴充程式詳情內容（供安裝確認與已安裝檢視子彈窗復用）
 * @param {Object} manifest
 * @param {Object} [options={}]
 * @returns {HTMLElement}
 */
function buildExtensionDetailContent(manifest, options = {}) {
    const { mode = 'detail', status = null, error = null } = options;

    const body = buildEl('div', { className: 'ext-perm-confirm' });

    const scrollBody = buildEl('div', { className: 'ext-detail-scroll-body' });

    const metaCard = buildEl('div', { className: 'ext-detail-meta-card' });

    const headRow = buildEl('div', { className: 'ext-detail-head' });

    const titleWrap = buildEl('div', { className: 'ext-card-title-wrap' });

    const nameEl = buildEl('strong', { className: 'ext-detail-name', textContent: manifest.name });

    const versionEl = buildEl('span', { className: 'ext-card-version', textContent: `v${manifest.version}` });

    titleWrap.append(nameEl, versionEl);
    headRow.appendChild(titleWrap);

    if (mode === 'detail' && status) {
        const statusBadge = buildEl('span', {
            className: `ext-status-badge ${getStatusClass(status)}`,
            'data-i18n': getStatusKey(status),
            textContent: getStatusText(status),
        });
        headRow.appendChild(statusBadge);
    }

    metaCard.appendChild(headRow);

    const descEl = document.createElement('p');
    if (manifest.description) {
        descEl.className = 'ext-detail-desc';
        descEl.textContent = manifest.description;
    } else {
        descEl.className = 'ext-detail-desc is-empty';
        descEl.setAttribute('data-i18n', 'extensions.noDescription');
        descEl.textContent = t('extensions.noDescription');
    }
    metaCard.appendChild(descEl);

    const metaGrid = buildEl('dl', { className: 'ext-detail-meta-grid' });
    metaGrid.appendChild(createMetaRow('extensions.metaId', manifest.id, true));

    const authorText = manifest.author || t('extensions.metaAuthorUnknown');
    metaGrid.appendChild(createMetaRow('extensions.metaAuthor', authorText));

    const runtimeKey = manifest.runtime === 'worker'
        ? 'extensions.runtimeWorker'
        : 'extensions.runtimeTrusted';
    metaGrid.appendChild(createMetaRow('extensions.metaRuntime', t(runtimeKey)));

    metaCard.appendChild(metaGrid);

    const linkEntries = [
        { url: manifest.homepage, labelKey: 'extensions.linkHomepage' },
        { url: manifest.privacyUrl, labelKey: 'popup.about.privacyPolicy' },
        { url: manifest.termsUrl, labelKey: 'popup.about.termsOfService' }
    ].filter((entry) => {
        if (!entry.url || typeof entry.url !== 'string') return false;
        try {
            return new URL(entry.url).protocol === 'https:';
        } catch (_) {
            return false;
        }
    });

    if (linkEntries.length > 0) {
        const linksSection = buildEl('div', { className: 'ext-detail-links-section' });

        const linksTitle = buildEl('div', {
            className: 'ext-detail-meta-label',
            'data-i18n': 'extensions.metaLinks',
            textContent: t('extensions.metaLinks'),
        });

        const linksWrap = buildEl('div', { className: 'about-legal-links' });

        for (const entry of linkEntries) {
            const anchor = buildEl('a', { href: entry.url, target: '_blank', rel: 'noopener noreferrer', className: 'about-legal-link' });

            const labelSpan = buildEl('span', { 'data-i18n': entry.labelKey, textContent: t(entry.labelKey) });
            anchor.appendChild(labelSpan);

            linksWrap.appendChild(anchor);
        }

        linksSection.append(linksTitle, linksWrap);
        metaCard.appendChild(linksSection);
    }

    scrollBody.appendChild(metaCard);

    if (mode === 'detail' && error) {
        const errEl = buildEl('div', { className: 'ext-card-error', textContent: error });
        scrollBody.appendChild(errEl);
    }

    const listTitleKey = mode === 'install'
        ? 'extensions.requestedPermissions'
        : 'extensions.grantedPermissions';

    const listTitle = buildEl('div', { className: 'ext-perm-title', 'data-i18n': listTitleKey, textContent: t(listTitleKey) });
    scrollBody.appendChild(listTitle);

    const permList = buildEl('ul', { className: 'ext-perm-detail-list' });
    const perms = manifest.permissions || [];
    if (perms.length === 0) {
        const emptyLi = buildEl('li', {
            className: 'ext-perm-detail-empty',
            'data-i18n': 'extensions.noPermissions',
            textContent: t('extensions.noPermissions'),
        });
        permList.appendChild(emptyLi);
    } else {
        for (const perm of perms) {
            const { titleKey, descKey } = getPermissionDescription(perm);
            const li = buildEl('li', { className: 'ext-perm-detail-item' });

            const permHeader = buildEl('div', { className: 'ext-perm-detail-header' });

            const permTitle = buildEl('strong', { className: 'ext-perm-detail-title', 'data-i18n': titleKey, textContent: t(titleKey) });

            const permCode = buildEl('code', { className: 'ext-perm-code', textContent: perm });

            permHeader.append(permTitle, permCode);

            const permDesc = buildEl('p', { className: 'ext-perm-detail-desc', 'data-i18n': descKey, textContent: t(descKey) });

            li.append(permHeader, permDesc);
            permList.appendChild(li);
        }
    }
    scrollBody.appendChild(permList);
    body.appendChild(scrollBody);

    if (mode === 'install') {
        const warning = buildEl('p', {
            className: 'ext-perm-warning',
            'data-i18n': 'extensions.securityWarning',
            textContent: t('extensions.securityWarning'),
        });
        body.appendChild(warning);
    }

    return body;
}

/**
 * 開啟已安裝擴充程式的詳細資訊子彈窗
 * @param {{ manifest: Object, status: string, error: string|null }} item
 */
function openExtensionDetailModal(item) {
    const body = buildExtensionDetailContent(item.manifest, {
        mode: 'detail',
        status: item.status,
        error: item.error
    });

    popupWindow({
        title: t('extensions.detailTitle'),
        customContent: body,
        width: 520,
        maxWidth: 600,
        buttons: []
    });
}

/**
 * 顯示安裝前權限確認視窗，避免未經授權即執行第三方腳本
 * @param {Object} pkg
 * @returns {Promise<boolean>}
 */
function confirmInstallPermissions(pkg) {
    return new Promise((resolve) => {
        let resolved = false;
        const finish = (accepted) => {
            if (resolved) return;
            resolved = true;
            resolve(accepted);
        };

        const body = buildExtensionDetailContent(pkg.manifest, { mode: 'install' });

        popupWindow({
            title: t('extensions.confirmInstallTitle'),
            customContent: body,
            width: 520,
            maxWidth: 600,
            onClose: () => finish(false),
            buttons: [
                {
                    text: t('extensions.cancel'),
                    hideOnClick: true,
                    onClick: () => finish(false)
                },
                {
                    text: t('extensions.installAndEnable'),
                    hideOnClick: true,
                    onClick: () => finish(true)
                }
            ]
        });
    });
}

function triggerZipPicker(onInstalled) {
    const input = buildEl('input', { type: 'file', accept: '.zip,application/zip' });
    input.style.display = 'none';

    input.addEventListener('change', async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return;

        try {
            const pkg = await parseExtensionZip(file);
            const approved = await confirmInstallPermissions(pkg);
            if (!approved) return;

            await installExtensionPackage(pkg);
            simpleToast({
                content: t('extensions.installSuccess', { name: pkg.manifest.name }),
                type: 'success'
            });
            if (typeof onInstalled === 'function') {
                onInstalled();
            }
        } catch (error) {
            console.error('[ExtensionManagerModal] 匯入外掛失敗:', error);
            simpleToast({
                content: t('extensions.installFailed', { error: error.message }),
                type: 'error'
            });
        }
    });

    document.body.appendChild(input);
    input.click();
}

function formatRepoSyncTime(timestamp) {
    if (!timestamp) return t('extensions.repoNeverSynced');
    try {
        return new Date(timestamp).toLocaleString();
    } catch (_) {
        return String(timestamp);
    }
}

/**
 * 開啟資料源設定彈窗（整合新增資料源預檢與已加入資料源管理）
 * @param {Function} onChanged
 */
function openManageReposModal(onChanged) {
    const body = buildEl('div', { className: 'ext-perm-confirm' });

    // ── 新增資料源區塊（WERP 5.1：取得、驗證並顯示儲存庫資訊供使用者確認） ──
    const addSection = buildEl('div', { className: 'ext-detail-meta-card' });

    const hint = buildEl('p', { className: 'ext-perm-intro', textContent: t('extensions.repoAddDesc') });

    const inputRow = buildEl('div', { className: 'ext-repo-input-row' });

    const urlInput = buildEl('input', {
        type: 'text',
        inputMode: 'url',
        autocapitalize: 'off',
        className: 'popup-input ext-repo-input',
        placeholder: t('extensions.repoAddInputPlaceholder'),
        autocomplete: 'off',
        spellcheck: false,
    });

    const checkBtn = buildEl('button', { type: 'button', className: 'ext-card-btn', textContent: t('extensions.repoFetchPreview') });

    inputRow.append(urlInput, checkBtn);

    const resolvedBar = buildEl('div', { className: 'ext-repo-resolved-hint', hidden: true });

    const resolvedLabel = buildEl('span', { className: 'ext-repo-resolved-label', textContent: t('extensions.repoResolvedLabel') });

    const resolvedChip = buildEl('button', { type: 'button', className: 'ext-repo-resolved-chip' });

    const resolvedTabHint = buildEl('kbd', { className: 'popup-kbd', textContent: t('extensions.repoTabToFill') });

    resolvedBar.append(resolvedLabel, resolvedChip, resolvedTabHint);

    const statusBox = buildEl('div', { className: 'ext-repo-preview-area' });

    let validatedRepo = null;
    let autoSearchTimer = null;
    let activeController = null;
    let fetchSeq = 0;
    let lastSearchedUrl = '';

    const listEl = buildEl('div', { className: 'ext-repo-manage-list' });

    const renderRepoList = async () => {
        listEl.textContent = '';
        const repos = await listExtensionRepos();

        if (repos.length === 0) {
            const emptyEl = buildEl('div', { className: 'ext-perm-detail-empty', textContent: t('extensions.repoEmptyTitle') });
            listEl.appendChild(emptyEl);
            return;
        }

        for (const repo of repos) {
            const item = buildEl('div', { className: 'ext-repo-manage-item' });

            const head = buildEl('div', { className: 'ext-card-header' });

            const titleWrap = buildEl('div', { className: 'ext-card-title-wrap' });
            const nameEl = buildEl('strong', { className: 'ext-card-title', textContent: repo.name || repo.identifier });
            const idEl = buildEl('span', { className: 'ext-card-version', textContent: repo.identifier });
            titleWrap.append(nameEl, idEl);

            const statusBadge = buildEl('span', {
                className: repo.lastError ? 'ext-status-badge is-error' : 'ext-status-badge is-active',
                textContent: repo.lastError ? t('extensions.statusError') : t('extensions.repoStatusOk'),
            });

            head.append(titleWrap, statusBadge);

            const urlEl = buildEl('div', { className: 'ext-card-id', textContent: repo.url });

            const metaEl = buildEl('div', {
                className: 'ext-card-summary',
                textContent: t('extensions.repoLastSynced', { time: formatRepoSyncTime(repo.lastFetchedAt) }),
            });

            item.append(head, urlEl, metaEl);

            if (repo.lastError) {
                const errEl = buildEl('div', {
                    className: 'ext-card-error',
                    textContent: `[${repo.lastError.code}] ${repo.lastError.message}`,
                });
                item.appendChild(errEl);
            }

            const actions = buildEl('div', { className: 'ext-card-actions' });

            const refreshBtn = buildEl('button', {
                type: 'button',
                className: 'ext-card-btn',
                textContent: t('extensions.repoRefreshOne'),
            });
            refreshBtn.addEventListener('click', async () => {
                refreshBtn.disabled = true;
                await refreshExtensionRepo(repo.url);
                await renderRepoList();
                if (typeof onChanged === 'function') onChanged();
            });

            const removeBtn = buildEl('button', {
                type: 'button',
                className: 'ext-card-btn is-danger',
                textContent: t('extensions.remove'),
            });
            removeBtn.addEventListener('click', async () => {
                await removeExtensionRepo(repo.url);
                simpleToast({
                    content: t('extensions.repoRemovedSuccess', { name: repo.name || repo.url }),
                    type: 'info'
                });
                await renderRepoList();
                if (typeof onChanged === 'function') onChanged();
            });

            actions.append(refreshBtn, removeBtn);
            item.appendChild(actions);
            listEl.appendChild(item);
        }
    };

    const renderPreview = (validated) => {
        statusBox.textContent = '';
        const card = buildEl('div', { className: 'ext-repo-manage-item' });

        const head = buildEl('div', { className: 'ext-detail-head' });
        const nameEl = buildEl('strong', { className: 'ext-detail-name', textContent: validated.index.name });
        const countBadge = buildEl('span', {
            className: 'ext-status-badge is-active',
            textContent: t('extensions.repoExtCount', { count: validated.index.extensions.length }),
        });
        head.append(nameEl, countBadge);

        const descEl = buildEl('p', {
            className: validated.index.description ? 'ext-detail-desc' : 'ext-detail-desc is-empty',
            textContent: validated.index.description || t('extensions.noDescription'),
        });

        const metaGrid = buildEl('dl', { className: 'ext-detail-meta-grid' });
        metaGrid.appendChild(createMetaRow('extensions.metaId', validated.index.identifier, true));
        metaGrid.appendChild(createMetaRow('extensions.repoUrlLabel', validated.url, true));

        const previewActions = buildEl('div', { className: 'ext-card-actions' });

        const confirmBtn = buildEl('button', {
            type: 'button',
            className: 'ext-card-btn is-primary',
            textContent: t('extensions.repoConfirmAdd'),
        });
        confirmBtn.addEventListener('click', async () => {
            if (!validatedRepo) return;
            confirmBtn.disabled = true;
            try {
                await addExtensionRepo(validatedRepo);
                simpleToast({
                    content: t('extensions.repoAddedSuccess', { name: validatedRepo.index.name }),
                    type: 'success'
                });
                validatedRepo = null;
                lastSearchedUrl = '';
                urlInput.value = '';
                resolvedBar.hidden = true;
                statusBox.textContent = '';
                await renderRepoList();
                if (typeof onChanged === 'function') onChanged();
            } catch (error) {
                confirmBtn.disabled = false;
                simpleToast({ content: error.message, type: 'error' });
            }
        });

        previewActions.appendChild(confirmBtn);
        card.append(head, descEl, metaGrid, previewActions);
        statusBox.appendChild(card);
    };

    const updateResolvedHint = (resolved) => {
        const rawTrimmed = urlInput.value.trim();
        if (resolved && resolved.url && resolved.url !== rawTrimmed) {
            resolvedChip.textContent = resolved.url;
            resolvedBar.hidden = false;
        } else {
            resolvedChip.textContent = '';
            resolvedBar.hidden = true;
        }
    };

    const cancelPendingFetch = () => {
        if (autoSearchTimer !== null) {
            clearTimeout(autoSearchTimer);
            autoSearchTimer = null;
        }
        if (activeController) {
            activeController.abort();
            activeController = null;
        }
    };

    const runPreviewFetch = async (overrideUrl = null, { isAuto = false, applyCompletion = false } = {}) => {
        if (autoSearchTimer !== null) {
            clearTimeout(autoSearchTimer);
            autoSearchTimer = null;
        }
        if (activeController) {
            activeController.abort();
        }

        const resolved = overrideUrl ? null : resolveRepoInputUrl(urlInput.value);
        const targetUrl = overrideUrl || (resolved ? resolved.url : urlInput.value);
        if (!String(targetUrl || '').trim()) {
            return;
        }

        if (applyCompletion && resolved && resolved.url && resolved.url !== urlInput.value.trim()) {
            urlInput.value = resolved.url;
            updateResolvedHint(null);
        }

        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        activeController = controller;
        const seq = ++fetchSeq;

        validatedRepo = null;
        lastSearchedUrl = targetUrl;
        if (!isAuto) {
            checkBtn.disabled = true;
        }
        statusBox.textContent = '';

        const loadingEl = buildEl('p', { className: 'ext-perm-intro', textContent: t('extensions.repoFetching') });
        statusBox.appendChild(loadingEl);

        try {
            const result = await fetchAndValidateRegistry(targetUrl, { signal: controller?.signal });
            if (seq !== fetchSeq) return;
            validatedRepo = result;
            lastSearchedUrl = result.url;
            renderPreview(result);
        } catch (error) {
            if (error?.name === 'AbortError' || seq !== fetchSeq) return;
            statusBox.textContent = '';
            const errEl = buildEl('div', { className: 'ext-card-error', textContent: error.message });
            statusBox.appendChild(errEl);
        } finally {
            if (activeController === controller) {
                activeController = null;
            }
            if (seq === fetchSeq) {
                checkBtn.disabled = false;
            }
        }
    };

    const applyChipCompletionAndSearch = () => {
        const resolved = resolveRepoInputUrl(urlInput.value);
        if (!resolved || !resolved.url) return false;
        if (urlInput.value.trim() !== resolved.url) {
            urlInput.value = resolved.url;
            updateResolvedHint(null);
        }
        if (validatedRepo && validatedRepo.url === resolved.url) {
            return true;
        }
        runPreviewFetch(resolved.url, { isAuto: false });
        return true;
    };

    const scheduleAutoSearch = (delayMs = 420) => {
        const resolved = resolveRepoInputUrl(urlInput.value);
        updateResolvedHint(resolved);

        if (validatedRepo && (!resolved || resolved.url !== validatedRepo.url)) {
            validatedRepo = null;
            statusBox.textContent = '';
        }

        if (!resolved || !resolved.autoSearchable) {
            cancelPendingFetch();
            lastSearchedUrl = '';
            if (!validatedRepo) {
                statusBox.textContent = '';
            }
            return;
        }

        if (resolved.url === lastSearchedUrl && (validatedRepo?.url === resolved.url || activeController)) {
            return;
        }

        if (autoSearchTimer !== null) {
            clearTimeout(autoSearchTimer);
        }
        autoSearchTimer = setTimeout(() => {
            autoSearchTimer = null;
            if (!urlInput.isConnected) return;
            const latest = resolveRepoInputUrl(urlInput.value);
            if (!latest || !latest.autoSearchable) return;
            if (latest.url === lastSearchedUrl && validatedRepo?.url === latest.url) return;
            runPreviewFetch(latest.url, { isAuto: true });
        }, delayMs);
    };

    resolvedChip.addEventListener('click', applyChipCompletionAndSearch);
    checkBtn.addEventListener('click', () => runPreviewFetch(null, { isAuto: false, applyCompletion: true }));
    urlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            runPreviewFetch(null, { isAuto: false, applyCompletion: true });
        } else if (e.key === 'Tab' && !e.shiftKey) {
            const resolved = resolveRepoInputUrl(urlInput.value);
            if (resolved && resolved.url && resolved.url !== urlInput.value.trim()) {
                e.preventDefault();
                applyChipCompletionAndSearch();
            }
        }
    });
    urlInput.addEventListener('input', () => scheduleAutoSearch(420));
    urlInput.addEventListener('paste', () => {
        setTimeout(() => {
            if (urlInput.isConnected) {
                scheduleAutoSearch(60);
            }
        }, 0);
    });

    addSection.append(hint, inputRow, resolvedBar, statusBox);

    renderRepoList();

    const noteEl = buildEl('p', { className: 'ext-perm-intro', textContent: t('extensions.repoRemoveNote') });

    body.append(addSection, listEl, noteEl);

    popupWindow({
        title: t('extensions.repoManageTitle'),
        customContent: body,
        width: 580,
        maxWidth: 660,
        onClose: cancelPendingFetch
    });
}

/**
 * 建構第二頁「擴充來源」分頁內容（排版參照專案總管雲端分頁）
 * @param {Function} onExtensionInstalled
 */
function buildRepositoriesTab(onExtensionInstalled) {
    const root = buildEl('div', { className: 'drive-tab-root ext-repo-tab-root' });

    // 1. 頂部來源工具列（參照 drive-account-bar）
    const topBar = buildEl('div', { className: 'drive-account-bar ext-repo-bar' });

    const iconWrap = buildEl('div', { className: 'drive-account-avatar-placeholder' });
    const iconSpan = buildEl('span', { className: 'material-symbols-outlined', 'translate': 'no' });
    iconSpan.style.fontSize = '20px';
    iconSpan.textContent = 'extension';
    iconWrap.appendChild(iconSpan);

    const searchInput = buildEl('input', {
        type: 'search',
        className: 'popup-input ext-repo-search',
        placeholder: t('extensions.repoSearchPlaceholder'),
        'aria-label': t('extensions.repoSearchPlaceholder'),
        autocomplete: 'off',
        spellcheck: false,
    });

    const actionsWrap = buildEl('div', { className: 'drive-account-actions' });

    const settingsBtn = buildEl('button', {
        type: 'button',
        className: 'drive-refresh-btn',
        title: t('extensions.repoManageTitle'),
        'aria-label': t('extensions.repoManageTitle'),
    });
    const settingsIcon = buildEl('span', { className: 'material-symbols-outlined', 'translate': 'no', textContent: 'settings' });
    settingsBtn.appendChild(settingsIcon);

    const refreshAllBtn = buildEl('button', { type: 'button', className: 'drive-refresh-btn', title: t('extensions.repoRefreshAll') });
    const refreshIcon = buildEl('span', { className: 'material-symbols-outlined', 'translate': 'no', textContent: 'sync' });
    refreshAllBtn.appendChild(refreshIcon);

    actionsWrap.append(settingsBtn, refreshAllBtn);
    topBar.append(iconWrap, searchInput, actionsWrap);

    // 2. 尚未加入資料源時的引導視圖（參照 drive-not-signed-in）
    const emptyGuide = buildEl('div', { className: 'drive-not-signed-in ext-repo-empty' });
    emptyGuide.style.display = 'none';

    const emptyIcon = buildEl('span', {
        className: 'material-symbols-outlined drive-cloud-icon',
        'translate': 'no',
        textContent: 'cloud_off',
    });

    const emptyTitle = buildEl('div', { className: 'drive-not-signed-in-title', textContent: t('extensions.repoEmptyTitle') });

    const emptySub = buildEl('div', { className: 'drive-not-signed-in-sub', textContent: t('extensions.repoEmptyHint') });

    const emptyAddBtn = buildEl('button', {
        type: 'button',
        className: 'ext-card-btn is-primary',
        textContent: t('extensions.repoAddBtn'),
    });

    emptyGuide.append(emptyIcon, emptyTitle, emptySub, emptyAddBtn);

    // 4. 資料源擴充套件卡片網格
    const repoGrid = buildEl('div', { className: 'ext-card-grid ext-repo-grid' });

    root.append(emptyGuide, repoGrid);

    let searchQuery = '';
    let isRefreshing = false;

    const getInstalledMetaMap = async () => {
        const storedMetaList = await listStoredExtensionMeta();
        const storedById = new Map(storedMetaList.map((m) => [m.id, m]));
        const installedMap = new Map();
        for (const item of extensionManager.list()) {
            const meta = storedById.get(item.manifest.id);
            installedMap.set(item.manifest.id, {
                version: item.manifest.version,
                sourceRepoUrl: meta?.sourceRepoUrl || null,
                packageSha256: meta?.packageSha256 || null
            });
        }
        return installedMap;
    };

    const handleInstallFromRepo = async (repo, ext, actionBtn) => {
        actionBtn.disabled = true;
        const originalText = actionBtn.textContent;
        actionBtn.textContent = t('extensions.repoDownloading');

        try {
            const zipBlob = await downloadAndVerifyPackage(ext, repo.url);
            const pkg = await parseExtensionZip(zipBlob);
            if (pkg.manifest.id !== ext.id) {
                throw new Error(t('extensions.repoErrIdMismatch'));
            }
            const approved = await confirmInstallPermissions(pkg);
            if (!approved) {
                actionBtn.disabled = false;
                actionBtn.textContent = originalText;
                return;
            }

            await installExtensionPackage(pkg, {
                sourceRepoUrl: repo.url,
                packageSha256: ext.sha256
            });

            simpleToast({
                content: t('extensions.installSuccess', { name: pkg.manifest.name }),
                type: 'success'
            });
            if (typeof onExtensionInstalled === 'function') {
                onExtensionInstalled();
            }
            await renderRepoTab();
        } catch (error) {
            console.error('[ExtensionManagerModal] 從資料源安裝失敗:', error);
            simpleToast({
                content: t('extensions.installFailed', { error: error.message }),
                type: 'error'
            });
            actionBtn.disabled = false;
            actionBtn.textContent = originalText;
        }
    };

    // WERP 8：同步失敗須明確告知，避免誤以為目前清單是即時更新結果
    const notifyStaleRepos = async () => {
        const count = (await listExtensionRepos()).filter((r) => r.lastError).length;
        if (count === 0) return;
        simpleToast({
            id: 'extension-repo-cache',
            type: 'warning',
            content: t('extensions.repoCacheNotice', { count }),
            timeout: 5000
        });
    };

    const renderRepoTab = async () => {
        const repos = await listExtensionRepos();

        searchInput.disabled = repos.length === 0;
        refreshAllBtn.disabled = repos.length === 0 || isRefreshing;

        if (repos.length === 0) {
            emptyGuide.style.display = 'flex';
            repoGrid.style.display = 'none';
            return;
        }

        emptyGuide.style.display = 'none';
        repoGrid.style.display = '';

        const installedMap = await getInstalledMetaMap();
        repoGrid.textContent = '';

        const keyword = searchQuery.trim().toLowerCase();
        const entries = [];
        for (const repo of repos) {
            const list = repo.cachedIndex?.extensions || [];
            for (const ext of list) {
                if (keyword) {
                    const haystack = `${ext.name}\n${ext.id}\n${ext.description || ''}\n${repo.name || ''}`.toLowerCase();
                    if (!haystack.includes(keyword)) continue;
                }
                entries.push({ repo, ext });
            }
        }

        if (entries.length === 0) {
            const emptyBox = buildEl('div', { className: 'popup-empty ext-empty-grid' });
            const emptyMsg = buildEl('p', { className: 'popup-empty-title' });
            emptyMsg.textContent = keyword
                ? t('extensions.repoNoSearchResults')
                : t('extensions.repoNoExtensions');
            emptyBox.appendChild(emptyMsg);
            repoGrid.appendChild(emptyBox);
            return;
        }

        for (const { repo, ext } of entries) {
            const status = getRepoExtensionStatus(ext, repo.url, installedMap);
            const card = buildEl('div', { className: 'ext-card' });

            const header = buildEl('div', { className: 'ext-card-header' });

            const titleWrap = buildEl('div', { className: 'ext-card-title-wrap' });

            const titleEl = buildEl('strong', { className: 'ext-card-title', textContent: ext.name });

            const versionEl = buildEl('span', { className: 'ext-card-version', textContent: `v${ext.version}` });

            titleWrap.append(titleEl, versionEl);
            header.appendChild(titleWrap);

            if (status !== 'not_installed') {
                const badge = document.createElement('span');
                if (status === 'update_available') {
                    badge.className = 'ext-status-badge is-update';
                    badge.textContent = t('extensions.repoBadgeUpdate');
                } else if (status === 'hash_changed') {
                    badge.className = 'ext-status-badge is-error';
                    badge.textContent = t('extensions.repoBadgeHashChanged');
                } else if (status === 'installed_other_source') {
                    badge.className = 'ext-status-badge is-inactive';
                    badge.textContent = t('extensions.repoBadgeOtherSource');
                } else {
                    badge.className = 'ext-status-badge is-active';
                    badge.textContent = t('extensions.repoInstalled');
                }
                header.appendChild(badge);
            }

            card.appendChild(header);

            const idEl = buildEl('div', { className: 'ext-card-id', textContent: `${ext.id} · ${repo.name}` });
            card.appendChild(idEl);

            const summaryEl = buildEl('div', {
                className: 'ext-card-summary',
                textContent: ext.description || t('extensions.noDescription'),
            });
            card.appendChild(summaryEl);

            const actions = buildEl('div', { className: 'ext-card-actions' });

            const actionBtn = buildEl('button', { type: 'button', className: 'ext-card-btn' });

            if (status === 'not_installed') {
                actionBtn.classList.add('is-primary');
                actionBtn.textContent = t('extensions.repoInstall');
                actionBtn.addEventListener('click', () => handleInstallFromRepo(repo, ext, actionBtn));
            } else if (status === 'update_available') {
                actionBtn.classList.add('is-primary');
                actionBtn.textContent = t('extensions.repoUpdate');
                actionBtn.addEventListener('click', () => handleInstallFromRepo(repo, ext, actionBtn));
            } else if (status === 'hash_changed') {
                actionBtn.classList.add('is-danger');
                actionBtn.textContent = t('extensions.repoReinstall');
                actionBtn.addEventListener('click', () => handleInstallFromRepo(repo, ext, actionBtn));
            } else if (status === 'installed_other_source') {
                actionBtn.textContent = t('extensions.repoOtherSource');
                actionBtn.disabled = true;
            } else {
                actionBtn.textContent = t('extensions.repoInstalled');
                actionBtn.disabled = true;
            }

            actions.appendChild(actionBtn);
            card.appendChild(actions);
            repoGrid.appendChild(card);
        }
    };

    searchInput.addEventListener('input', () => {
        searchQuery = searchInput.value;
        renderRepoTab();
    });

    const openManageModal = () => openManageReposModal(renderRepoTab);

    settingsBtn.addEventListener('click', openManageModal);
    emptyAddBtn.addEventListener('click', openManageModal);

    refreshAllBtn.addEventListener('click', async () => {
        if (isRefreshing) return;
        isRefreshing = true;
        refreshAllBtn.disabled = true;
        refreshIcon.classList.add('is-spinning');
        try {
            await refreshAllExtensionRepos();
            await renderRepoTab();
            await notifyStaleRepos();
        } finally {
            isRefreshing = false;
            refreshIcon.classList.remove('is-spinning');
            refreshAllBtn.disabled = false;
        }
    });

    return {
        topBar,
        element: root,
        refresh: async () => {
            await renderRepoTab();
            await notifyStaleRepos();
        }
    };
}

/**
 * 開啟參照專案總管設計的擴充程式管理視窗
 */
export function openExtensionManagerModal() {
    const mainWrapper = buildEl('div', { className: 'ext-modal-wrapper' });

    const tabBar = buildEl('div', { className: 'pm-tab-bar' });

    const installedTabBtn = buildEl('button', {
        type: 'button',
        className: 'pm-tab-btn pm-tab-btn--active',
        'data-i18n': 'extensions.tabInstalled',
        textContent: t('extensions.tabInstalled'),
    });

    const reposTabBtn = buildEl('button', {
        type: 'button',
        className: 'pm-tab-btn',
        'data-i18n': 'extensions.tabRepositories',
        textContent: t('extensions.tabRepositories'),
    });

    tabBar.append(installedTabBtn, reposTabBtn);

    const installedToolBar = buildEl('div', { className: 'drive-account-bar ext-installed-toolbar' });

    const installedIconWrap = buildEl('div', { className: 'drive-account-avatar-placeholder' });
    const installedIcon = buildEl('span', { className: 'material-symbols-outlined', 'translate': 'no' });
    installedIcon.style.fontSize = '20px';
    installedIcon.textContent = 'extension';
    installedIconWrap.appendChild(installedIcon);

    const installedBarLabel = buildEl('div', {
        className: 'drive-account-name',
        'data-i18n': 'extensions.tabInstalled',
        textContent: t('extensions.tabInstalled'),
    });

    const installedActions = buildEl('div', { className: 'drive-account-actions' });

    const importBtn = buildEl('button', {
        type: 'button',
        className: 'drive-signout-btn',
        'data-i18n': 'extensions.importZip',
        textContent: t('extensions.importZip'),
    });

    const disableAllBtn = buildEl('button', {
        type: 'button',
        className: 'drive-signout-btn',
        'data-i18n': 'extensions.disableAll',
        textContent: t('extensions.disableAll'),
    });

    installedActions.append(importBtn, disableAllBtn);
    installedToolBar.append(installedIconWrap, installedBarLabel, installedActions);

    const listContainer = buildEl('div', { className: 'popup-list' });

    const grid = buildEl('div', { className: 'ext-card-grid' });
    listContainer.appendChild(grid);

    const renderGrid = () => {
        grid.textContent = '';
        const list = extensionManager.list();
        disableAllBtn.disabled = !list.some((item) => item.status === 'active');

        if (list.length === 0) {
            const emptyBox = buildEl('div', { className: 'popup-empty ext-empty-grid' });

            const emptyTitle = buildEl('p', {
                className: 'popup-empty-title',
                'data-i18n': 'extensions.empty',
                textContent: t('extensions.empty'),
            });

            const emptyHint = buildEl('p', {
                className: 'popup-empty-hint',
                'data-i18n': 'extensions.emptyHint',
                textContent: t('extensions.emptyHint'),
            });

            emptyBox.append(emptyTitle, emptyHint);
            grid.appendChild(emptyBox);
            return;
        }

        for (const item of list) {
            const card = buildEl('div', { className: 'ext-card' });

            const header = buildEl('div', { className: 'ext-card-header' });

            const titleWrap = buildEl('div', { className: 'ext-card-title-wrap' });

            const titleEl = buildEl('strong', { className: 'ext-card-title', textContent: item.manifest.name });

            const versionEl = buildEl('span', { className: 'ext-card-version', textContent: `v${item.manifest.version}` });

            titleWrap.append(titleEl, versionEl);

            const statusBadge = buildEl('span', {
                className: `ext-status-badge ${getStatusClass(item.status)}`,
                'data-i18n': getStatusKey(item.status),
                textContent: getStatusText(item.status),
            });

            header.append(titleWrap, statusBadge);
            card.appendChild(header);

            const idEl = buildEl('div', { className: 'ext-card-id', textContent: item.manifest.id });
            card.appendChild(idEl);

            const summaryEl = document.createElement('div');
            if (item.error) {
                summaryEl.className = 'ext-card-summary is-error';
                summaryEl.setAttribute('data-i18n', 'extensions.hasErrorHint');
                summaryEl.textContent = t('extensions.hasErrorHint');
            } else {
                const permCount = (item.manifest.permissions || []).length;
                summaryEl.className = 'ext-card-summary';
                summaryEl.textContent = permCount > 0
                    ? t('extensions.permCount', { count: permCount })
                    : t('extensions.noPermissions');
            }
            card.appendChild(summaryEl);

            const actions = buildEl('div', { className: 'ext-card-actions' });

            const viewBtn = buildEl('button', {
                type: 'button',
                className: 'ext-card-btn',
                'data-i18n': 'extensions.view',
                textContent: t('extensions.view'),
            });
            viewBtn.addEventListener('click', () => {
                openExtensionDetailModal(item);
            });

            const isActive = item.status === 'active';
            const toggleBtn = buildEl('button', {
                type: 'button',
                className: 'ext-card-btn',
                'data-i18n': isActive ? 'extensions.disable' : 'extensions.enable',
                textContent: isActive ? t('extensions.disable') : t('extensions.enable'),
            });
            toggleBtn.addEventListener('click', async () => {
                await toggleInstalledExtension(item.manifest.id, !isActive);
                renderGrid();
            });

            const removeBtn = buildEl('button', {
                type: 'button',
                className: 'ext-card-btn is-danger',
                'data-i18n': 'extensions.remove',
                textContent: t('extensions.remove'),
            });
            removeBtn.addEventListener('click', async () => {
                await uninstallExtension(item.manifest.id);
                simpleToast({
                    content: t('extensions.removedSuccess', { name: item.manifest.name }),
                    type: 'info'
                });
                renderGrid();
            });

            actions.append(viewBtn, toggleBtn, removeBtn);
            card.appendChild(actions);
            grid.appendChild(card);
        }
    };

    renderGrid();

    importBtn.addEventListener('click', () => {
        triggerZipPicker(renderGrid);
    });

    disableAllBtn.addEventListener('click', async () => {
        const activeItems = extensionManager.list().filter((item) => item.status === 'active');
        if (activeItems.length === 0) {
            renderGrid();
            return;
        }

        disableAllBtn.disabled = true;
        try {
            for (const item of activeItems) {
                await toggleInstalledExtension(item.manifest.id, false);
            }
            simpleToast({
                content: t('extensions.disableAllSuccess'),
                type: 'info'
            });
        } catch (error) {
            console.error('[ExtensionManagerModal] 停用所有擴充程式失敗:', error);
            simpleToast({
                content: t('extensions.disableAllFailed', { error: error.message }),
                type: 'error'
            });
        } finally {
            renderGrid();
        }
    });

    const reposContainer = buildEl('div', { className: 'popup-list' });
    reposContainer.style.display = 'none';

    const reposTab = buildRepositoriesTab(() => {
        renderGrid();
    });
    reposTab.topBar.style.display = 'none';
    reposContainer.appendChild(reposTab.element);

    installedTabBtn.addEventListener('click', () => {
        installedTabBtn.classList.add('pm-tab-btn--active');
        reposTabBtn.classList.remove('pm-tab-btn--active');
        installedToolBar.style.display = '';
        reposTab.topBar.style.display = 'none';
        listContainer.style.display = '';
        reposContainer.style.display = 'none';
        renderGrid();
    });

    reposTabBtn.addEventListener('click', () => {
        reposTabBtn.classList.add('pm-tab-btn--active');
        installedTabBtn.classList.remove('pm-tab-btn--active');
        installedToolBar.style.display = 'none';
        reposTab.topBar.style.display = '';
        listContainer.style.display = 'none';
        reposContainer.style.display = 'flex';
        reposTab.refresh();
    });

    const betaBanner = buildEl('p', {
        className: 'ext-perm-warning',
        'data-i18n': 'extensions.betaNotice',
        textContent: t('extensions.betaNotice'),
    });

    mainWrapper.append(tabBar, installedToolBar, reposTab.topBar, listContainer, reposContainer, betaBanner);

    return popupWindow({
        title: t('extensions.title'),
        customContent: mainWrapper,
        width: 760,
        maxWidth: 840,
        buttons: []
    });
}

