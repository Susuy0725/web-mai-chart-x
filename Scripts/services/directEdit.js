/**
 * @file directEdit.js
 * @description 實驗性「直接編輯模式」：透過 File System Access API 直接讀寫本機資料夾內的譜面與素材。
 * 專案關聯資訊（包含 FileSystemDirectoryHandle）沿用 IndexedDB 專案命名空間 (direct_edit_meta)。
 */

import { idbGetProject, idbSetProject } from '../indexDB.js';
import { getSimaiDataString, simpleToast } from '../helper.js';
import { t } from '../i18n.js';

const DIRECT_EDIT_META_KEY = 'direct_edit_meta';
export const DIRECT_EDIT_KEYS = Object.freeze([
    'maidata',
    'resource_bgm',
    'background_image',
    'background_video',
]);

const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'ogg']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'tif', 'tiff']);

/** 每個專案的序列化寫入佇列，避免防抖連續儲存時同時開啟同一個 writable stream */
const writeQueues = new Map();
/** 針對每個專案僅提示一次權限失效，避免每次按鍵洗版 toast */
const warnedPermissionProjects = new Set();

/**
 * 偵測目前環境是否支援 File System Access API 的資料夾讀寫
 * @returns {boolean}
 */
export function isDirectEditSupported() {
    return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

function getFileExt(fileOrName, fallbackExt) {
    const raw = typeof fileOrName === 'string' ? fileOrName.split('?')[0] : fileOrName?.name;
    const dotIdx = raw ? raw.lastIndexOf('.') : -1;
    return dotIdx > 0 && dotIdx < raw.length - 1 ? raw.slice(dotIdx + 1).toLowerCase() : fallbackExt;
}

/**
 * 依據檔名與 MIME 類型辨識專案資產鍵值（與 fileHandler.saveProjectFilesToIDB 規則一致）
 * @param {string} name
 * @param {string} [mimeType='']
 * @returns {'maidata'|'resource_bgm'|'background_image'|'background_video'|null}
 */
export function classifyProjectFileName(name, mimeType = '') {
    const lower = String(name || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
    if (!lower) return null;
    if (lower.startsWith('maidata.')) return 'maidata';
    const ext = lower.split('.').pop();
    if (lower.startsWith('track.')) return 'resource_bgm';
    if ((lower.startsWith('pv.') || lower.startsWith('bg.')) && (mimeType.startsWith('video/') || VIDEO_EXTS.has(ext))) {
        return 'background_video';
    }
    if (lower.startsWith('bg.') && (mimeType.startsWith('image/') || IMAGE_EXTS.has(ext))) {
        return 'background_image';
    }
    return null;
}

/**
 * 取得指定專案的直接編輯資料夾關聯資訊
 * @param {string} projectId
 * @returns {Promise<{ dirHandle: FileSystemDirectoryHandle, folderName: string, files: Record<string, string>, linkedAt: number, lastSyncedAt: number }|null>}
 */
export async function getDirectEditMeta(projectId) {
    if (!projectId) return null;
    try {
        const meta = await idbGetProject(projectId, DIRECT_EDIT_META_KEY);
        if (!meta || !meta.dirHandle) return null;
        return meta;
    } catch (err) {
        console.warn('[DirectEdit] 讀取關聯資料失敗:', err);
        return null;
    }
}

/**
 * 儲存或更新專案的直接編輯資料夾關聯資訊
 */
export async function setDirectEditMeta(projectId, { dirHandle, folderName, files = {}, lastSyncedAt = Date.now() }) {
    if (!projectId || !dirHandle) return null;
    const prev = await getDirectEditMeta(projectId);
    const meta = {
        dirHandle,
        folderName: folderName || dirHandle.name || '',
        files: { ...(files || {}) },
        linkedAt: prev?.linkedAt || Date.now(),
        lastSyncedAt,
    };
    await idbSetProject(projectId, DIRECT_EDIT_META_KEY, meta);
    warnedPermissionProjects.delete(projectId);
    return meta;
}

/**
 * 解除指定專案與本機資料夾的直接編輯連結（不會刪除硬碟檔案）
 * @param {string} projectId
 */
export async function clearDirectEditMeta(projectId) {
    if (!projectId) return;
    warnedPermissionProjects.delete(projectId);
    writeQueues.delete(projectId);
    try {
        await idbSetProject(projectId, DIRECT_EDIT_META_KEY, null);
    } catch (err) {
        console.warn('[DirectEdit] 清除關聯資料失敗:', err);
    }
}

/**
 * 檢查或請求資料夾讀寫權限
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {'read'|'readwrite'} [mode='readwrite']
 * @param {boolean} [request=true]
 * @returns {Promise<boolean>}
 */
export async function ensureDirectoryPermission(dirHandle, mode = 'readwrite', request = true) {
    if (!dirHandle) return false;
    try {
        if (typeof dirHandle.queryPermission === 'function') {
            const current = await dirHandle.queryPermission({ mode });
            if (current === 'granted') return true;
        }
        if (request && typeof dirHandle.requestPermission === 'function') {
            const next = await dirHandle.requestPermission({ mode });
            return next === 'granted';
        }
        return false;
    } catch (err) {
        console.warn('[DirectEdit] 權限檢查失敗:', err);
        return false;
    }
}

/**
 * 掃描資料夾根目錄下的譜面與影音資產
 * @param {FileSystemDirectoryHandle} dirHandle
 * @returns {Promise<{ files: File[], fileNames: Record<string, string> }>}
 */
export async function scanDirectoryAssets(dirHandle) {
    const files = [];
    const fileNames = {};
    for await (const [entryName, handle] of dirHandle.entries()) {
        if (handle.kind !== 'file') continue;
        const file = await handle.getFile();
        const key = classifyProjectFileName(entryName, file.type || '');
        if (!key) continue;
        files.push(file);
        fileNames[key] = entryName;
    }
    return { files, fileNames };
}

function resolveTargetFileName(key, value, existingFiles = {}) {
    if (key === 'maidata') return existingFiles.maidata || 'maidata.txt';
    if (key === 'resource_bgm') return existingFiles.resource_bgm || `track.${getFileExt(value, 'mp3')}`;
    if (key === 'background_image') return existingFiles.background_image || `bg.${getFileExt(value, 'png')}`;
    if (key === 'background_video') return existingFiles.background_video || `pv.${getFileExt(value, 'mp4')}`;
    return null;
}

async function writeFileToDirectory(dirHandle, fileName, data) {
    const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
        await writable.write(data);
        await writable.close();
    } catch (err) {
        try { await writable.abort(); } catch (_) { }
        throw err;
    }
}

function enqueueProjectWrite(projectId, task) {
    const prev = writeQueues.get(projectId) || Promise.resolve();
    const next = prev.catch(() => { }).then(task);
    writeQueues.set(projectId, next);
    next.finally(() => {
        if (writeQueues.get(projectId) === next) {
            writeQueues.delete(projectId);
        }
    });
    return next;
}

/**
 * 將專案變更直接寫回已連結的本機資料夾（無提示背景寫入，權限失效時僅通知一次）
 * @param {string} projectId
 * @param {string} key
 * @param {any} value
 * @returns {Promise<boolean>}
 */
export function syncDirectEditKey(projectId, key, value) {
    if (!projectId || !isDirectEditSupported() || !DIRECT_EDIT_KEYS.includes(key)) {
        return Promise.resolve(false);
    }
    if (key !== 'maidata' && !(value instanceof Blob)) {
        // 避免清空或非 Blob 資料意外覆寫使用者硬碟上的影音檔
        return Promise.resolve(false);
    }

    return enqueueProjectWrite(projectId, async () => {
        const meta = await getDirectEditMeta(projectId);
        if (!meta?.dirHandle) return false;

        const granted = await ensureDirectoryPermission(meta.dirHandle, 'readwrite', false);
        if (!granted) {
            if (!warnedPermissionProjects.has(projectId)) {
                warnedPermissionProjects.add(projectId);
                simpleToast({ content: t('toast.directEditNeedReauth', { name: meta.folderName || '' }), type: 'warning', timeout: 2800 });
            }
            return false;
        }

        const fileName = resolveTargetFileName(key, value, meta.files);
        if (!fileName) return false;
        const payload = key === 'maidata'
            ? (typeof getSimaiDataString === 'function' ? getSimaiDataString(value) : '')
            : value;

        try {
            await writeFileToDirectory(meta.dirHandle, fileName, payload);
            const nextFiles = meta.files?.[key] === fileName ? meta.files : { ...(meta.files || {}), [key]: fileName };
            await idbSetProject(projectId, DIRECT_EDIT_META_KEY, {
                ...meta,
                files: nextFiles,
                lastSyncedAt: Date.now(),
            });
            warnedPermissionProjects.delete(projectId);
            return true;
        } catch (err) {
            console.error('[DirectEdit] 寫入本機檔案失敗:', fileName, err);
            simpleToast({ content: t('toast.directEditWriteFailed', { name: fileName }), type: 'error', timeout: 2600 });
            return false;
        }
    });
}

/**
 * 透過系統資料夾選擇器開啟並連結直接編輯資料夾
 * @param {Object} ctx - 匯入流程上下文（與 triggerImportFolder 相同）
 * @param {Object} [options]
 * @param {Function} [options.decideImportTarget]
 * @param {Function} [options.onComplete]
 * @returns {Promise<boolean>}
 */
export async function triggerOpenDirectFolder(ctx, { decideImportTarget, onComplete } = {}) {
    if (!isDirectEditSupported()) {
        simpleToast({ content: t('toast.directEditUnsupported'), type: 'warning', timeout: 2800 });
        return false;
    }

    let dirHandle;
    try {
        dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    } catch (err) {
        if (err?.name === 'AbortError') return false;
        console.error('[DirectEdit] 開啟資料夾失敗:', err);
        simpleToast({ content: err?.message || t('toast.directEditPermissionDenied'), type: 'error' });
        return false;
    }

    const granted = await ensureDirectoryPermission(dirHandle, 'readwrite', true);
    if (!granted) {
        simpleToast({ content: t('toast.directEditPermissionDenied'), type: 'warning', timeout: 2400 });
        return false;
    }

    let scanned;
    try {
        scanned = await scanDirectoryAssets(dirHandle);
    } catch (err) {
        console.error('[DirectEdit] 讀取資料夾失敗:', err);
        simpleToast({ content: err?.message || t('popup.drive.operationFailed'), type: 'error' });
        return false;
    }

    if (scanned.files.length === 0) {
        simpleToast({ content: t('popup.projectManager.noProjectFiles'), type: 'warning', timeout: 2400 });
        return false;
    }

    const folderName = dirHandle.name || t('popup.projectManager.untitled');
    const performImport = async (targetId) => {
        try {
            const projectId = await ctx.importProjectFiles(scanned.files, folderName, targetId, {
                afterWrite: async (id) => {
                    await setDirectEditMeta(id, {
                        dirHandle,
                        folderName,
                        files: scanned.fileNames,
                    });
                },
            });
            window.dispatchEvent(new CustomEvent('wmc:project-changed'));
            simpleToast({ content: t('toast.directEditOpened', { name: folderName }), type: 'success', timeout: 2000 });
            onComplete?.(projectId);
        } catch (err) {
            console.error('[DirectEdit] 載入直接編輯資料夾失敗:', err);
            simpleToast({ content: err?.message || t('popup.drive.operationFailed'), type: 'error' });
        }
    };

    if (typeof decideImportTarget === 'function') {
        await decideImportTarget(ctx, t('popup.loadConfirm.titleFolder'), (targetId) => {
            performImport(targetId);
        });
    } else {
        await performImport(null);
    }
    return true;
}

/**
 * 重新請求已連結資料夾的讀寫權限並從硬碟重新載入內容至該專案
 * @param {string} projectId
 * @param {Object} ctx
 * @returns {Promise<boolean>}
 */
export async function reauthorizeAndReloadDirectEdit(projectId, ctx) {
    if (!isDirectEditSupported()) {
        simpleToast({ content: t('toast.directEditUnsupported'), type: 'warning', timeout: 2800 });
        return false;
    }
    const meta = await getDirectEditMeta(projectId);
    if (!meta?.dirHandle) return false;

    const granted = await ensureDirectoryPermission(meta.dirHandle, 'readwrite', true);
    if (!granted) {
        simpleToast({ content: t('toast.directEditPermissionDenied'), type: 'warning', timeout: 2400 });
        return false;
    }

    let scanned;
    try {
        scanned = await scanDirectoryAssets(meta.dirHandle);
    } catch (err) {
        console.error('[DirectEdit] 重新讀取資料夾失敗:', err);
        simpleToast({ content: err?.message || t('popup.drive.operationFailed'), type: 'error' });
        return false;
    }

    if (scanned.files.length === 0) {
        simpleToast({ content: t('popup.projectManager.noProjectFiles'), type: 'warning', timeout: 2400 });
        return false;
    }

    await ctx.importProjectFiles(scanned.files, meta.folderName || meta.dirHandle.name, projectId, {
        afterWrite: async (id) => {
            await setDirectEditMeta(id, {
                dirHandle: meta.dirHandle,
                folderName: meta.folderName || meta.dirHandle.name,
                files: scanned.fileNames,
            });
        },
    });
    window.dispatchEvent(new CustomEvent('wmc:project-changed'));
    simpleToast({ content: t('popup.projectManager.directEditReloaded', { name: meta.folderName || '' }), type: 'success', timeout: 2000 });
    return true;
}
