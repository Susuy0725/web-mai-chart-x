import { projectList, projectCreate, projectDelete, projectRename, idbGetProject } from '../indexDB.js';
import { popupWindow, simpleToast, createActionDropdown } from '../helper.js';
import { t } from '../i18n.js';
import { buildDriveTab } from './driveManager.js';
import { getDriveMeta, setDriveMeta, checkFileStillValid } from '../services/driveSync.js';
import { ensureSignedIn } from '../services/driveAuth.js';
import { uploadFile } from '../services/driveApi.js';
import { createTransferProgress, TransferTask, bindTaskToProgress } from '../services/transferProgress.js';
import { buildProjectZipById, decideImportTarget, triggerImportFolder, triggerImportZip } from '../features/fileHandler.js';
import { isFeatureEnabled } from '../core/featureFlags.js';
import {
    isDirectEditSupported,
    getDirectEditMeta,
    clearDirectEditMeta,
    triggerOpenDirectFolder,
    reauthorizeAndReloadDirectEdit,
} from '../services/directEdit.js';
import { buildEl } from '../core/dom.js';

/**
 * 模組層級管理所有進行中的專案上傳工作
 * key: projectId, value: UploadTask
 */
const activeUploads = new Map();

function triggerAllListRefresh() {
    window.dispatchEvent(new CustomEvent('wmc:project-changed'));
    window.dispatchEvent(new CustomEvent('wmc:drive-changed'));
}

class UploadTask extends TransferTask {
    constructor(projectId, projectName) {
        super('UploadTask');
        this.projectId = projectId;
        this.projectName = projectName;
    }
}

/**
 * 將上傳進度元件附加至卡片底部，並訂閱任務狀態
 */
function attachUploadProgressToCard(card, task) {
    // 禁用卡片內所有按鈕，避免上傳期間誤操作
    card.querySelectorAll('button').forEach(btn => btn.disabled = true);

    const { el: progressEl, controller: prog } = createTransferProgress({
        preparingText: t('popup.drive.preparingUpload'),
        processingText: t('popup.drive.packaging'),
        completedText: t('popup.drive.uploadSuccess'),
    });

    if (task.projectName) {
        progressEl.title = task.projectName;
    }
    card.appendChild(progressEl);

    const unsubscribe = bindTaskToProgress(task, card, prog);

    return { progressEl, unsubscribe };
}

/**
 * 執行專案上傳邏輯
 */
async function startProjectUpload(proj, card, getFileHandlerCtx) {
    if (typeof getFileHandlerCtx !== 'function') {
        simpleToast({ content: t('popup.projectManager.fileHandlerNotReady'), type: 'error' });
        return;
    }

    if (activeUploads.has(proj.id)) {
        simpleToast({ content: t('popup.projectManager.uploadingWait'), type: 'info' });
        return;
    }

    const task = new UploadTask(proj.id, proj.name);
    activeUploads.set(proj.id, task);

    // 若當前卡片在畫面上，立刻附加進度
    if (card && card.isConnected) {
        attachUploadProgressToCard(card, task);
    }

    try {
        task.notify('preparing', { message: t('popup.drive.preparingUpload') });
        const token = await ensureSignedIn();

        const driveMeta = await getDriveMeta(proj.id);
        let targetFileId = driveMeta?.driveFileId || null;
        if (targetFileId) {
            const isValid = await checkFileStillValid(targetFileId, token);
            if (!isValid) {
                targetFileId = null;
            }
        }

        task.notify('processing', { message: t('popup.drive.packaging') });
        const zipBlob = await buildProjectZipById(proj.id);

        const baseName = proj.name || t('popup.projectManager.untitled');
        const uploadFileName = baseName.endsWith('.wmcx.zip') ? baseName : `${baseName}.wmcx.zip`;

        task.notify('transferring', { loaded: 0, total: zipBlob.size, direction: 'upload' });

        const uploadRes = await uploadFile({
            blob: zipBlob,
            name: uploadFileName,
            token,
            fileId: targetFileId,
            onProgress: ({ loaded, total }) => {
                task.notify('transferring', { loaded, total, direction: 'upload' });
            },
        });

        await setDriveMeta(proj.id, {
            driveFileId: uploadRes.id,
            driveName: uploadRes.name || uploadFileName,
        });

        task.notify('completed', { message: t('popup.drive.uploadSuccess') });
        simpleToast({
            content: t('popup.drive.toastUploadSuccess', { name: proj.name || t('popup.projectManager.untitled') }),
            type: 'success',
            timeout: 2000
        });

        setTimeout(() => {
            activeUploads.delete(proj.id);
            triggerAllListRefresh();
        }, 1200);

    } catch (err) {
        task.notify('error', { message: err.message || t('popup.drive.operationFailed') });
        console.error('[ProjectManager] 上傳失敗:', err);
        setTimeout(() => {
            activeUploads.delete(proj.id);
            triggerAllListRefresh();
        }, 3000);
    }
}

/**
 * 開啟專案總管 UI
 * @param {Object} options
 * @param {Function} options.getCurrentProjectId
 * @param {Function} options.loadProject
 * @param {Function} [options.getFileHandlerCtx]
 */
export function openProjectManager({ getCurrentProjectId, loadProject, getFileHandlerCtx, images }) {
    const fallbackCoverUrl = new URL('../../Skin/Shared/no_image.png', import.meta.url).href;
    const defaultCoverUrl = images?.['no_image']?.src || fallbackCoverUrl;
    let projectManagerPopup;

    const formatLastEdit = (timestamp) => {
        if (!timestamp) return t('popup.projectManager.unknownTime');
        const d = new Date(timestamp);
        if (isNaN(d.getTime())) return t('popup.projectManager.unknownTime');
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const reportActionError = (err) => {
        console.error('[ProjectManager] 專案操作失敗:', err);
        simpleToast({ content: err.message || t('popup.drive.operationFailed'), type: 'error' });
    };

    const makeIconButton = (iconName, tooltip, onClick, variantClass = 'drive-file-btn--download') => {
        const btn = buildEl('button', { type: 'button', title: tooltip, className: `drive-file-btn ${variantClass}` });
        const icon = buildEl('span', { className: 'material-symbols-outlined', 'translate': 'no', textContent: iconName });
        btn.appendChild(icon);

        btn.onclick = (e) => {
            e.stopPropagation();
            onClick().catch(reportActionError);
        };
        return btn;
    };

    let activeRenderVersion = 0;

    const buildList = async (container) => {
        const thisRenderVersion = ++activeRenderVersion;
        const list = await projectList();

        if (thisRenderVersion !== activeRenderVersion) return;

        if (list.length === 0) {
            const emptyEl = buildEl('div', { className: 'popup-empty pm-empty-grid', textContent: t('popup.projectManager.emptyList') });
            container.innerHTML = '';
            container.appendChild(emptyEl);
            return;
        }

        // 按更新時間排序（最近的在上）
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

        const currentProjectId = typeof getCurrentProjectId === 'function' ? getCurrentProjectId() : null;
        const fragment = document.createDocumentFragment();

        for (const proj of list) {
            if (thisRenderVersion !== activeRenderVersion) return;
            const isCurrent = proj.id === currentProjectId;

            const card = buildEl('div', {
                className: isCurrent ? 'drive-file-card pm-local-card pm-local-card--active' : 'drive-file-card pm-local-card',
            });

            card.dataset.projectId = proj.id;

            if (!isCurrent) {
                card.onclick = async (e) => {
                    if (e.target.closest('button')) return;
                    if (activeUploads.has(proj.id)) return;
                    if (typeof loadProject === 'function') {
                        const loaded = await loadProject(proj.id);
                        simpleToast({ content: t('popup.projectManager.toastSwitched', { name: loaded?.name || proj?.name || t('popup.projectManager.untitled') }), type: 'success', timeout: 1500 });
                    }
                    //buildList(container);
                    projectManagerPopup.close();
                };
            }

            // 1:1 正方形封面圖區
            const coverContainer = buildEl('div', { className: 'drive-file-icon-area' });

            const imgEl = buildEl('img', {
                className: 'pm-cover-img',
                alt: proj.name || t('popup.projectManager.untitled'),
                'draggable': 'false',
            });
            imgEl.onerror = () => {
                imgEl.onerror = null;
                imgEl.src = fallbackCoverUrl;
            };
            imgEl.src = defaultCoverUrl;

            // 非同步載入背景圖
            idbGetProject(proj.id, 'background_image').then((bgFile) => {
                if (bgFile instanceof Blob && bgFile.size > 0) {
                    try {
                        const url = URL.createObjectURL(bgFile);
                        imgEl.src = url;
                    } catch (_) {
                        imgEl.src = defaultCoverUrl;
                    }
                }
            }).catch(() => {
                imgEl.src = defaultCoverUrl;
            });

            coverContainer.appendChild(imgEl);

            // 使用中徽章標籤
            if (isCurrent) {
                const badge = buildEl('div', {
                    className: 'drive-badge pm-badge-active',
                    textContent: t('popup.projectManager.badgeCurrent'),
                });
                coverContainer.appendChild(badge);
            }

            // 雲端同步徽章標籤
            const driveMeta = await getDriveMeta(proj.id);
            if (thisRenderVersion !== activeRenderVersion) return;

            if (driveMeta?.driveFileId) {
                const isReadOnly = driveMeta.canEdit === false;
                const cloudBadge = document.createElement('div');
                const cloudFileName = driveMeta.driveName || `${t('popup.projectManager.untitled')}.wmcx.zip`;
                cloudBadge.title = isReadOnly
                    ? t('popup.projectManager.cloudLinkedReadOnly', { name: cloudFileName })
                    : t('popup.projectManager.cloudLinked', { name: cloudFileName });
                cloudBadge.className = isReadOnly
                    ? 'drive-badge drive-badge--readonly pm-badge-cloud-left'
                    : 'drive-badge drive-badge--synced pm-badge-cloud-left';
                const iconName = isReadOnly ? 'visibility' : 'cloud_done';
                const badgeLabel = isReadOnly
                    ? t('popup.drive.badgeReadOnly')
                    : t('popup.drive.badgeLocalSynced');
                cloudBadge.innerHTML = `<span class="material-symbols-outlined" translate="no">${iconName}</span><span>${badgeLabel}</span>`;
                coverContainer.appendChild(cloudBadge);
            }

            // 直接編輯資料夾徽章標籤（僅在啟用實驗功能時顯示）
            const directMeta = isFeatureEnabled('directEdit') ? await getDirectEditMeta(proj.id) : null;
            if (thisRenderVersion !== activeRenderVersion) return;

            if (directMeta?.dirHandle) {
                const directBadge = document.createElement('div');
                const folderName = directMeta.folderName || directMeta.dirHandle.name || '';
                directBadge.title = t('popup.projectManager.directEditLinked', { name: folderName });
                directBadge.className = driveMeta?.driveFileId
                    ? 'drive-badge drive-badge--direct pm-badge-cloud-left pm-badge-direct-stacked'
                    : 'drive-badge drive-badge--direct pm-badge-cloud-left';
                directBadge.innerHTML = `<span class="material-symbols-outlined" translate="no">folder_open</span><span>${t('popup.projectManager.directEditBadge')}</span>`;
                coverContainer.appendChild(directBadge);
            }

            card.appendChild(coverContainer);

            // 下方資訊區
            const body = buildEl('div', { className: 'drive-file-card-body pm-card-body' });

            const titleRow = document.createElement('div');
            const titleSpan = buildEl('div', {
                className: isCurrent ? 'drive-file-card-name pm-card-title--active' : 'drive-file-card-name',
                textContent: proj.name || t('popup.projectManager.untitled'),
                title: proj.name || t('popup.projectManager.untitled'),
            });
            titleRow.appendChild(titleSpan);

            const lastEditSpan = buildEl('div', {
                className: 'drive-file-card-meta',
                textContent: t('popup.projectManager.updatedAt', { time: formatLastEdit(proj.updatedAt || proj.createdAt) }),
            });
            titleRow.appendChild(lastEditSpan);
            body.appendChild(titleRow);

            // 按鈕組
            const btnRow = buildEl('div', { className: 'drive-file-card-btns pm-card-btns' });

            // 上傳／同步至雲端按鈕（唯讀專案不開放上傳複寫）
            const isReadOnly = driveMeta?.canEdit === false;
            if (!isReadOnly) {
                const uploadTooltip = driveMeta?.driveFileId
                    ? t('popup.drive.uploadBtn')
                    : t('popup.drive.uploadInitialBtn');
                const uploadVariant = driveMeta?.driveFileId ? 'drive-file-btn--upload' : 'drive-file-btn--download';

                const uploadBtn = makeIconButton('cloud_upload', uploadTooltip, async () => {
                    if (activeUploads.has(proj.id)) return;
                    startProjectUpload(proj, card, getFileHandlerCtx);
                }, uploadVariant);
                btnRow.appendChild(uploadBtn);
            }

            if (directMeta?.dirHandle && isDirectEditSupported()) {
                const reloadDirectBtn = makeIconButton('sync', t('popup.projectManager.directEditReauth'), async () => {
                    if (activeUploads.has(proj.id)) return;
                    if (typeof getFileHandlerCtx !== 'function') {
                        simpleToast({ content: t('popup.projectManager.fileHandlerNotReady'), type: 'error' });
                        return;
                    }
                    await reauthorizeAndReloadDirectEdit(proj.id, getFileHandlerCtx());
                    triggerAllListRefresh();
                }, 'drive-file-btn--download');
                btnRow.appendChild(reloadDirectBtn);

                const unlinkDirectBtn = makeIconButton('link_off', t('popup.projectManager.directEditUnlink'), async () => {
                    if (activeUploads.has(proj.id)) return;
                    await clearDirectEditMeta(proj.id);
                    triggerAllListRefresh();
                    simpleToast({ content: t('toast.directEditUnlinked'), type: 'info', timeout: 1600 });
                }, 'drive-file-btn--download');
                btnRow.appendChild(unlinkDirectBtn);
            }

            // 重新命名按鈕
            const renameBtn = makeIconButton('edit', t('popup.projectManager.renameBtn'), async () => {
                if (activeUploads.has(proj.id)) return;
                const newName = prompt(t('popup.projectManager.renamePrompt'), proj.name || '');
                if (newName !== null && newName.trim() !== '') {
                    await projectRename(proj.id, newName.trim());
                    triggerAllListRefresh();
                }
            }, 'drive-file-btn--download');
            btnRow.appendChild(renameBtn);

            // 刪除按鈕
            const deleteBtn = makeIconButton('delete', t('popup.projectManager.deleteBtn'), async () => {
                if (activeUploads.has(proj.id)) return;
                const projTitle = proj.name || t('popup.projectManager.untitled');
                if (!confirm(t('popup.projectManager.confirmDelete', { name: projTitle }))) return;

                if (isCurrent) {
                    const allProjects = await projectList();
                    const remaining = allProjects
                        .filter(p => p.id !== proj.id)
                        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

                    if (remaining.length > 0) {
                        const targetProj = remaining[0];
                        if (typeof loadProject === 'function') {
                            await loadProject(targetProj.id);
                        }
                        await projectDelete(proj.id);
                        triggerAllListRefresh();
                        simpleToast({
                            content: t('popup.projectManager.toastDeleteAndSwitch', { name: targetProj.name || t('popup.projectManager.untitled') }),
                            type: 'success',
                            timeout: 1500
                        });
                    } else {
                        const newId = await projectCreate(t('popup.projectManager.untitled'));
                        if (typeof loadProject === 'function') {
                            await loadProject(newId);
                        }
                        await projectDelete(proj.id);
                        triggerAllListRefresh();
                        simpleToast({
                            content: t('popup.projectManager.toastDeleteAndNew'),
                            type: 'success',
                            timeout: 1500
                        });
                    }
                    return;
                }

                await projectDelete(proj.id);
                triggerAllListRefresh();
                simpleToast({ content: t('popup.projectManager.toastDeleted'), type: 'success', timeout: 1200 });
            }, 'drive-file-btn--delete');
            btnRow.appendChild(deleteBtn);

            body.appendChild(btnRow);
            card.appendChild(body);

            // 若該專案正在上傳中，立即掛載進度浮層並自動同步真實進度
            if (activeUploads.has(proj.id)) {
                const task = activeUploads.get(proj.id);
                attachUploadProgressToCard(card, task);
            }

            fragment.appendChild(card);
        }

        if (thisRenderVersion !== activeRenderVersion) return;
        container.innerHTML = '';
        container.appendChild(fragment);
    };

    const mainWrapper = buildEl('div', { className: 'pm-main-container' });

    // 頂部分頁切換列
    const tabBar = buildEl('div', { className: 'pm-tab-bar' });

    const localTabBtn = buildEl('button', {
        type: 'button',
        className: 'pm-tab-btn pm-tab-btn--active',
        textContent: t('popup.drive.localTab'),
    });

    const driveTabBtn = buildEl('button', { type: 'button', className: 'pm-tab-btn', textContent: t('popup.drive.driveTab') });

    tabBar.append(localTabBtn, driveTabBtn);

    // 本地專案容器（含頂部操作工具列）
    const localTabContainer = buildEl('div', { className: 'pm-tab-content pm-tab-content--drive popup-list' });

    const localTabRoot = buildEl('div', { className: 'drive-tab-root' });

    const localToolBar = buildEl('div', { className: 'drive-account-bar pm-local-toolbar' });

    const importDropdown = createActionDropdown({
        label: t('popup.projectManager.importBtn'),
        buttonClass: 'drive-signout-btn',
        items: [
            {
                label: t('popup.projectManager.importFolder'),
                onClick: () => {
                    if (typeof getFileHandlerCtx !== 'function') {
                        simpleToast({ content: t('popup.projectManager.fileHandlerNotReady'), type: 'error' });
                        return;
                    }
                    triggerImportFolder(getFileHandlerCtx(), {
                        onComplete: () => triggerAllListRefresh()
                    });
                },
            },
            {
                label: t('popup.projectManager.importZip'),
                onClick: () => {
                    if (typeof getFileHandlerCtx !== 'function') {
                        simpleToast({ content: t('popup.projectManager.fileHandlerNotReady'), type: 'error' });
                        return;
                    }
                    triggerImportZip(getFileHandlerCtx(), {
                        onComplete: () => triggerAllListRefresh()
                    });
                },
            },
        ],
    });

    const newBlankBtn = buildEl('button', {
        type: 'button',
        className: 'drive-signout-btn',
        textContent: t('popup.projectManager.newBlankProject'),
    });
    newBlankBtn.onclick = async () => {
        const name = prompt(t('popup.projectManager.newProjectPrompt'), t('popup.projectManager.untitled'));
        if (name === null) return;
        let newId;
        try {
            newId = await projectCreate(name.trim() || t('popup.projectManager.untitled'));
        } catch (err) {
            reportActionError(err);
            return;
        }
        if (typeof loadProject === 'function') {
            const proj = await loadProject(newId);
            simpleToast({ content: t('popup.projectManager.toastSwitched', { name: proj?.name || t('popup.projectManager.untitled') }), type: 'success', timeout: 1500 });
        }
        triggerAllListRefresh();
    };

    if (isFeatureEnabled('directEdit') && isDirectEditSupported()) {
        const openDirectFolderBtn = buildEl('button', {
            type: 'button',
            className: 'drive-signout-btn',
            textContent: t('popup.projectManager.openDirectFolder'),
        });
        openDirectFolderBtn.onclick = () => {
            if (typeof getFileHandlerCtx !== 'function') {
                simpleToast({ content: t('popup.projectManager.fileHandlerNotReady'), type: 'error' });
                return;
            }
            triggerOpenDirectFolder(getFileHandlerCtx(), {
                decideImportTarget,
                onComplete: () => triggerAllListRefresh()
            });
        };
        localToolBar.appendChild(openDirectFolderBtn);
    }

    localToolBar.append(importDropdown.wrapper, newBlankBtn);

    const localContainer = buildEl('div', { className: 'project-manager-grid popup-list' });
    buildList(localContainer);

    localTabRoot.append(localToolBar, localContainer);
    localTabContainer.appendChild(localTabRoot);

    let refreshPending = false;
    const scheduleRefresh = () => {
        if (!localContainer.isConnected) {
            window.removeEventListener('wmc:project-changed', onProjectChanged);
            return;
        }
        if (refreshPending) return;
        refreshPending = true;
        queueMicrotask(() => {
            refreshPending = false;
            if (localContainer.isConnected) {
                buildList(localContainer);
            }
        });
    };

    const onProjectChanged = () => {
        scheduleRefresh();
    };
    window.addEventListener('wmc:project-changed', onProjectChanged);

    // 雲端專案容器
    const driveContainer = buildEl('div', { className: 'pm-tab-content pm-tab-content--drive popup-list' });
    driveContainer.style.display = 'none';

    if (typeof getFileHandlerCtx === 'function') {
        const driveTab = buildDriveTab({
            loadProject,
            getCurrentProjectId,
            getFileHandlerCtx,
            refreshLocalList: scheduleRefresh,
        });
        driveContainer.appendChild(driveTab);
    } else {
        const notice = buildEl('div', { className: 'popup-empty', textContent: t('popup.projectManager.fileHandlerNotReady') });
        driveContainer.appendChild(notice);
    }

    // 分頁切換監聽
    localTabBtn.onclick = () => {
        localTabBtn.classList.add('pm-tab-btn--active');
        driveTabBtn.classList.remove('pm-tab-btn--active');
        localTabContainer.style.display = 'flex';
        driveContainer.style.display = 'none';
    };

    driveTabBtn.onclick = () => {
        driveTabBtn.classList.add('pm-tab-btn--active');
        localTabBtn.classList.remove('pm-tab-btn--active');
        localTabContainer.style.display = 'none';
        driveContainer.style.display = 'flex';
    };

    mainWrapper.append(tabBar, localTabContainer, driveContainer);

    projectManagerPopup = popupWindow({
        title: t('popup.projectManager.title'),
        customContent: mainWrapper,
        width: 760,
        maxWidth: 840,
        onClose: () => {
            importDropdown.destroy();
            window.removeEventListener('wmc:project-changed', onProjectChanged);
        },
        buttons: []
    });
    return projectManagerPopup;
}

