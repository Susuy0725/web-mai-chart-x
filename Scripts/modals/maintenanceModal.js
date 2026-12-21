/**
 * maintenanceModal.js
 * 
 * 職責：
 * 提供「匯出確認選擇彈窗」與「匯入確認選擇彈窗」，
 * 採用 Material Design 風格（原生 HTML+CSS），
 * 讓使用者確認讀取到的設定與專案清單，自主選擇欲匯出或還原的項目。
 */

import { popupWindow, simpleToast } from '../helper.js';
import { extractSimaiEditorData } from '../core/wmcxExtract.js';
import { packageWmcxData, triggerDownload } from '../features/wmcxPackage.js';
import { inspectWmcxZip, restoreWmcxZip } from '../features/wmcxRestore.js';
import { t } from '../i18n.js';

/**
 * 建立凍結操作式進度彈窗 (Material Design)
 * 彈出時凍結背景所有互動操作，提供 0%~100% 進度顯示與即時狀態訊息。
 * 
 * @param {string} title - 彈窗標題
 * @returns {{
 *   update: (percent: number, message?: string) => void,
 *   finish: (message?: string, duration?: number) => Promise<void>,
 *   error: (errorMessage: string) => void,
 *   close: () => void
 * }}
 */
export function openFrozenProgressModal(title = t('popup.maintenance.processing')) {
    const container = document.createElement('div');
    container.className = 'mm-progress-wrap';

    const msgEl = document.createElement('div');
    msgEl.className = 'mm-progress-msg';
    msgEl.textContent = t('popup.maintenance.preparing');

    const trackEl = document.createElement('div');
    trackEl.className = 'mm-progress-track';

    const barEl = document.createElement('div');
    barEl.className = 'mm-progress-bar';
    trackEl.appendChild(barEl);

    const footerEl = document.createElement('div');
    footerEl.className = 'mm-progress-footer';

    const pctEl = document.createElement('div');
    pctEl.className = 'mm-progress-pct';
    pctEl.textContent = '0%';
    footerEl.appendChild(pctEl);

    container.append(msgEl, trackEl, footerEl);

    const modalCtx = popupWindow({
        title,
        customContent: container,
        width: 460,
        maxWidth: 520,
        unclosable: true,
        mode: 'dialog',
        buttons: []
    });

    return {
        update(pct, msg) {
            const clamped = Math.max(0, Math.min(100, Math.round(pct)));
            barEl.style.width = `${clamped}%`;
            pctEl.textContent = `${clamped}%`;
            if (msg) msgEl.textContent = msg;
        },
        async finish(msg = t('popup.maintenance.restoreDone'), duration = 800) {
            barEl.style.width = '100%';
            pctEl.textContent = '100%';
            if (msg) msgEl.textContent = msg;
            await new Promise(r => setTimeout(r, duration));
            modalCtx.close();
        },
        error(errMsg) {
            barEl.classList.add('error');
            barEl.style.width = '100%';
            msgEl.classList.add('mm-error-text');
            msgEl.textContent = errMsg || t('popup.maintenance.restoreFailed', { error: 'Unknown' });
            modalCtx.setButtons([
                {
                    text: t('popup.maintenance.confirm') || '確定',
                    onClick: (ctx) => ctx.close()
                }
            ]);
        },
        close() {
            modalCtx.close();
        }
    };
}

/**
 * 建立匯出／匯入共用的選擇介面：統計看板、設定檔開關、三態全選與專案卡片列表
 * @returns {{ container: HTMLElement, settingsCheckbox: HTMLInputElement, selectedKeys: Set, bindConfirmButton: (btn: HTMLElement|null) => void }}
 */
function buildSelectionUI({ idPrefix, stats, settingsAvailable, settingsLabelHtml, headerKey, confirmKeys, projects, keyOf, datasetKey, flagsOf }) {
    const container = document.createElement('div');
    container.className = 'mm-container';

    // 1. 統計看板
    const statsGrid = document.createElement('div');
    statsGrid.className = 'mm-stats-grid';
    statsGrid.innerHTML = stats.map(([labelKey, value]) => `
        <div class="popup-card mm-stat-card">
            <span class="mm-stat-label">${t(`popup.maintenance.${labelKey}`)}</span>
            <span class="mm-stat-value">${value}</span>
        </div>`).join('');
    container.appendChild(statsGrid);

    // 2. 設定檔開關
    const settingsSec = document.createElement('div');
    settingsSec.className = 'popup-card mm-section';
    const settingsRow = document.createElement('div');
    settingsRow.className = 'mm-toggle-row';

    const settingsCheckbox = document.createElement('input');
    settingsCheckbox.type = 'checkbox';
    settingsCheckbox.className = 'popup-setting-checkbox';
    settingsCheckbox.id = `${idPrefix}-settings-cb`;
    settingsCheckbox.checked = settingsAvailable;
    settingsCheckbox.disabled = !settingsAvailable;
    settingsCheckbox.addEventListener('click', (e) => e.stopPropagation());

    const settingsText = document.createElement('label');
    settingsText.htmlFor = settingsCheckbox.id;
    settingsText.style.cursor = settingsAvailable ? 'pointer' : 'default';
    settingsText.style.flex = '1';
    settingsText.innerHTML = settingsLabelHtml;

    settingsRow.append(settingsCheckbox, settingsText);
    settingsSec.appendChild(settingsRow);
    container.appendChild(settingsSec);

    // 3. 專案選擇區
    const projectSec = document.createElement('div');
    projectSec.className = 'popup-card mm-section';

    const projectSecHeader = document.createElement('div');
    projectSecHeader.className = 'mm-section-header';

    const projectSecTitle = document.createElement('span');
    projectSecTitle.className = 'mm-section-title';
    const updateHeader = (checked) => {
        projectSecTitle.textContent = t(`popup.maintenance.${headerKey}`, { checked, total: projects.length });
    };
    updateHeader(projects.length);

    const masterToggle = document.createElement('div');
    masterToggle.className = 'mm-master-toggle';
    masterToggle.tabIndex = 0;
    masterToggle.setAttribute('role', 'checkbox');
    masterToggle.setAttribute('aria-label', t('popup.maintenance.selectAll'));

    const masterCheckbox = document.createElement('input');
    masterCheckbox.type = 'checkbox';
    masterCheckbox.className = 'popup-setting-checkbox';
    masterCheckbox.checked = projects.length > 0;
    masterCheckbox.tabIndex = -1;
    masterCheckbox.id = `${idPrefix}-master-cb`;

    const masterLabelText = document.createElement('span');
    masterLabelText.textContent = t('popup.maintenance.selectAll');
    masterToggle.append(masterCheckbox, masterLabelText);

    projectSecHeader.append(projectSecTitle, masterToggle);
    projectSec.appendChild(projectSecHeader);

    // 專案列表
    const projectListEl = document.createElement('div');
    projectListEl.className = 'mm-project-list';

    const projectCards = [];
    const selectedKeys = new Set(projects.map(keyOf));
    const tagKeys = ['tagChart', 'tagBgm', 'tagBg', 'tagPv'];

    projects.forEach((proj) => {
        const key = keyOf(proj);
        const item = document.createElement('div');
        item.className = 'mm-project-item selected';
        item.dataset[datasetKey] = key;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'mm-project-name';
        nameSpan.textContent = proj.name;

        const tags = document.createElement('div');
        tags.className = 'mm-tag-group';
        const flags = flagsOf(proj);
        tags.innerHTML = tagKeys.map((tagKey, i) =>
            `<span class="popup-badge mm-tag ${flags[i] ? 'popup-badge-accent' : 'popup-badge-muted'}">${t(`popup.maintenance.${tagKey}`)}</span>`
        ).join('');

        item.append(nameSpan, tags);

        // 點擊卡片任何位置直接切換選取狀態
        item.addEventListener('click', () => {
            if (selectedKeys.has(key)) {
                selectedKeys.delete(key);
                item.classList.remove('selected');
            } else {
                selectedKeys.add(key);
                item.classList.add('selected');
            }
            updateConfirmState();
        });

        projectCards.push(item);
        projectListEl.appendChild(item);
    });

    projectSec.appendChild(projectListEl);
    container.appendChild(projectSec);

    // 更新計數、三態全選與確認按鈕狀態
    let confirmBtnRef = null;
    const updateConfirmState = () => {
        const checkedCount = selectedKeys.size;
        updateHeader(checkedCount);

        const total = projects.length;
        const all = total > 0 && checkedCount === total;
        const mixed = checkedCount > 0 && checkedCount < total;
        masterCheckbox.checked = all;
        masterCheckbox.indeterminate = mixed;
        masterCheckbox.disabled = total === 0;
        masterToggle.setAttribute('aria-checked', all ? 'true' : (mixed ? 'mixed' : 'false'));

        if (!confirmBtnRef) return;
        const hasSelectedProjects = checkedCount > 0;
        const hasSettings = settingsCheckbox.checked;
        const [bothKey, noSettingsKey, settingsOnlyKey] = confirmKeys;
        confirmBtnRef.disabled = !hasSelectedProjects && !hasSettings;
        if (hasSelectedProjects && hasSettings) {
            confirmBtnRef.innerText = t(`popup.maintenance.${bothKey}`, { count: checkedCount });
        } else if (hasSelectedProjects) {
            confirmBtnRef.innerText = t(`popup.maintenance.${noSettingsKey}`, { count: checkedCount });
        } else if (hasSettings) {
            confirmBtnRef.innerText = t(`popup.maintenance.${settingsOnlyKey}`);
        } else {
            confirmBtnRef.innerText = t('popup.maintenance.selectAtLeastOne');
        }
    };

    settingsCheckbox.addEventListener('change', updateConfirmState);

    // 全選區域點擊與鍵盤事件：已全選則全部取消，否則全部選取
    const toggleMaster = () => {
        if (projects.length === 0) return;
        if (selectedKeys.size === projects.length) {
            selectedKeys.clear();
            projectCards.forEach(c => c.classList.remove('selected'));
        } else {
            projects.forEach(p => selectedKeys.add(keyOf(p)));
            projectCards.forEach(c => c.classList.add('selected'));
        }
        updateConfirmState();
    };

    masterToggle.addEventListener('click', toggleMaster);
    masterToggle.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            toggleMaster();
        }
    });

    return {
        container,
        settingsCheckbox,
        selectedKeys,
        bindConfirmButton: (btn) => { confirmBtnRef = btn; },
    };
}

/**
 * 開啟「匯出確認選擇彈窗」
 */
export async function openExportSelectionModal() {
    simpleToast({ content: t('popup.maintenance.loadingData'), type: 'info', timeout: 1500 });
    let extractedData;
    try {
        extractedData = await extractSimaiEditorData();
    } catch (err) {
        console.error('[ExportModal] 讀取資料失敗:', err);
        simpleToast({ content: t('popup.maintenance.loadError', { error: err.message || err }), type: 'error' });
        return;
    }

    const { settingsEnvelope, projects } = extractedData;
    const settingsObj = settingsEnvelope.settings || {};
    const settingsCount = Object.keys(settingsObj).length;

    let trackTotal = 0;
    let mediaTotal = 0;
    projects.forEach(p => {
        if (p.track) trackTotal++;
        if (p.bg) mediaTotal++;
        if (p.pv) mediaTotal++;
    });

    if (projects.length === 0 && settingsCount === 0) {
        simpleToast({ content: t('popup.maintenance.noExportData'), type: 'warning' });
        return;
    }

    const ui = buildSelectionUI({
        idPrefix: 'mm-export',
        stats: [
            ['statExportableProjects', projects.length],
            ['statSettingsCount', settingsCount],
            ['statAudioTracks', trackTotal],
            ['statMediaCount', mediaTotal],
        ],
        settingsAvailable: settingsCount > 0,
        settingsLabelHtml: `<strong>${t('popup.maintenance.exportSettingsTitle')}</strong> <span class="mm-muted-hint">(${settingsCount > 0 ? t('popup.maintenance.exportSettingsDesc') : t('popup.maintenance.noSettingsData')})</span>`,
        headerKey: 'exportProjectsHeader',
        confirmKeys: ['confirmExport', 'confirmExportNoSettings', 'confirmExportSettingsOnly'],
        projects,
        keyOf: p => p.id,
        datasetKey: 'projectId',
        flagsOf: p => [p.maidataText, p.track, p.bg, p.pv],
    });
    const { container, settingsCheckbox, selectedKeys: selectedProjectIds } = ui;

    // 建立彈窗
    let modalInstance = null;
    modalInstance = popupWindow({
        title: t('popup.maintenance.titleExport'),
        customContent: container,
        width: 600,
        maxWidth: 720,
        buttons: [
            {
                text: settingsCount > 0
                    ? t('popup.maintenance.confirmExport', { count: projects.length })
                    : t('popup.maintenance.confirmExportNoSettings', { count: projects.length }),
                onClick: async (ctx) => {
                    const selectedIds = Array.from(selectedProjectIds);
                    const includeSettings = settingsCheckbox.checked;

                    if (selectedIds.length === 0 && !includeSettings) return;

                    ctx.close();

                    const progressModal = openFrozenProgressModal(t('popup.maintenance.exportProgressTitle'));
                    progressModal.update(0, t('popup.maintenance.initExport'));

                    try {
                        const zipBlob = await packageWmcxData(extractedData, {
                            rootFolderName: 'wmcx_output',
                            selectedProjectIds: selectedIds,
                            includeSettings,
                            onProgress: ({ percent, message }) => {
                                progressModal.update(percent, message);
                            }
                        });
                        progressModal.update(100, t('popup.maintenance.packaging'));
                        triggerDownload(zipBlob, 'wmcx_output.zip');
                        await progressModal.finish(t('popup.maintenance.exportDone'), 800);
                        simpleToast({ content: t('popup.maintenance.exportSuccess'), type: 'success' });
                    } catch (err) {
                        console.error('[ExportModal] 打包失敗:', err);
                        progressModal.error(t('popup.maintenance.exportFailed', { error: err.message || err }));
                    }
                }
            }
        ]
    });

    // 綁定確認按鈕參照
    ui.bindConfirmButton(modalInstance?.elements?.buttons?.querySelector('.popup-btn') || null);
}

/**
 * 開啟「匯入確認選擇彈窗」
 * @param {File} zipFile - 使用者選取的 ZIP 檔案
 */
export async function openImportSelectionModal(zipFile, options = {}) {
    simpleToast({ content: t('popup.maintenance.parsingZip'), type: 'info', timeout: 1500 });
    let inspection;
    try {
        inspection = await inspectWmcxZip(zipFile);
    } catch (err) {
        console.error('[ImportModal] 預檢失敗:', err);
        simpleToast({ content: t('popup.maintenance.parseZipError', { error: err.message || err }), type: 'error' });
        options.onCancel?.(err);
        return;
    }

    const { hasSettings, settingsCount, projects } = inspection;

    if (projects.length === 0 && !hasSettings) {
        simpleToast({ content: t('popup.maintenance.emptyZip'), type: 'warning' });
        options.onCancel?.();
        return;
    }

    let trackTotal = 0;
    let mediaTotal = 0;
    projects.forEach(p => {
        if (p.trackFilename) trackTotal++;
        if (p.bgFilename) mediaTotal++;
        if (p.pvFilename) mediaTotal++;
    });

    const ui = buildSelectionUI({
        idPrefix: 'mm-import',
        stats: [
            ['statArchiveProjects', projects.length],
            ['statSettingsCount', settingsCount],
            ['statAudioTracks', trackTotal],
            ['statMediaCount', mediaTotal],
        ],
        settingsAvailable: hasSettings,
        settingsLabelHtml: hasSettings
            ? `<strong>${t('popup.maintenance.importSettingsTitle')}</strong> <span class="mm-muted-hint">${t('popup.maintenance.importSettingsCount', { count: settingsCount })}</span>`
            : `<span class="mm-muted-hint">${t('popup.maintenance.archiveNoSettings')}</span>`,
        headerKey: 'importProjectsHeader',
        confirmKeys: ['confirmImport', 'confirmImportNoSettings', 'confirmImportSettingsOnly'],
        projects,
        keyOf: p => p.dirName,
        datasetKey: 'dirName',
        flagsOf: p => [p.hasMaidata, p.trackFilename, p.bgFilename, p.pvFilename],
    });
    const { container, settingsCheckbox, selectedKeys: selectedDirNames } = ui;

    // 建立彈窗
    options.onReady?.();
    let modalInstance = null;
    let importExecuted = false;
    modalInstance = popupWindow({
        title: t('popup.maintenance.titleImport'),
        customContent: container,
        width: 600,
        maxWidth: 720,
        onClose: () => {
            if (!importExecuted) {
                options.onCancel?.();
            }
        },
        buttons: [
            {
                text: hasSettings
                    ? t('popup.maintenance.confirmImport', { count: projects.length })
                    : t('popup.maintenance.confirmImportNoSettings', { count: projects.length }),
                onClick: async (ctx) => {
                    const selectedFolders = Array.from(selectedDirNames);
                    const includeSettings = settingsCheckbox.checked;

                    if (selectedFolders.length === 0 && !includeSettings) return;

                    importExecuted = true;
                    ctx.close();

                    const progressModal = openFrozenProgressModal(t('popup.maintenance.importProgressTitle'));
                    progressModal.update(0, t('popup.maintenance.initRestore'));

                    try {
                        const res = await restoreWmcxZip(zipFile, {
                            selectedFolderNames: selectedFolders,
                            includeSettings,
                            onProgress: ({ percent, message }) => {
                                progressModal.update(percent, message);
                            }
                        });
                        const settingsText = res.settingsRestored ? t('popup.maintenance.withSettings') : '';
                        const doneMsg = t('popup.maintenance.importSuccess', {
                            count: res.importedProjectsCount,
                            settings: settingsText
                        });
                        await progressModal.finish(doneMsg, 1000);
                        simpleToast({
                            content: doneMsg,
                            type: 'success',
                            timeout: 3500
                        });
                        if (typeof options.onComplete === 'function') {
                            options.onComplete(res);
                        }
                    } catch (err) {
                        console.error('[ImportModal] 還原失敗:', err);
                        progressModal.error(t('popup.maintenance.restoreFailed', { error: err.message || err }));
                        if (typeof options.onCancel === 'function') {
                            options.onCancel(err);
                        }
                    }
                }
            }
        ]
    });

    // 綁定確認按鈕參照
    ui.bindConfirmButton(modalInstance?.elements?.buttons?.querySelector('.popup-btn') || null);
}
