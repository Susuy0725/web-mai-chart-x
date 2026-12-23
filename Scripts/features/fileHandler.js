import { ensureJSZip, popupWindow, simpleToast, getSimaiDataString, parseMaidata } from '../helper.js';
import { t } from '../i18n.js';
import { hasMaidataContent, idbGetProject, projectHasContent, storeImportedProject } from '../indexDB.js';
import { buildEl, openFilePicker } from '../core/dom.js';

function getFileExt(fileOrName, fallbackExt) {
    const raw = typeof fileOrName === 'string' ? fileOrName.split('?')[0] : fileOrName?.name;
    const dotIdx = raw ? raw.lastIndexOf('.') : -1;
    return dotIdx > 0 && dotIdx < raw.length - 1 ? raw.slice(dotIdx + 1) : fallbackExt;
}

function triggerBlobDownload(blob, downloadName) {
    const url = URL.createObjectURL(blob);
    const a = buildEl('a', { href: url, download: downloadName });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function resolveBgmAsset(audioManager) {
    if (!audioManager || !audioManager.haveBGM()) return null;
    const bgm = audioManager.bgmFile;
    const ext = getFileExt(bgm, 'mp3');
    if (bgm instanceof Blob) {
        return { blob: bgm, ext };
    }
    if (typeof bgm === 'string') {
        const resp = await fetch(bgm);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return { blob: await resp.blob(), ext };
    }
    return null;
}

/**
 * 畫面上是否已載入譜面、歌曲資訊、音樂或背景。
 * 載入中、解碼失敗或剛輸入的內容不會反映在這裡，僅供 decideImportTarget 搭配資料庫內容判斷
 */
function hasLoadedContent(ctx) {
    return Boolean(ctx.getBackgroundImage() || ctx.getBackgroundVideo() || ctx.audioManager.haveBGM())
        || hasMaidataContent(ctx.getMaidata());
}

function promptImportTarget(title, projectId, onDecide) {
    popupWindow({
        title,
        content: t('popup.loadConfirm.content'),
        buttons: [
            { text: t('popup.loadConfirm.overwrite'), onClick: (popup) => { popup.close(); onDecide(projectId); } },
            { text: t('popup.loadConfirm.newProject'), onClick: (popup) => { popup.close(); onDecide(null); } },
            { text: t('popup.cancel'), hideOnClick: true },
        ],
    });
}

/**
 * 決定匯入的目標專案，須在內容備妥、即將寫入時呼叫。目前專案已有內容時詢問要覆寫或新建，沒有內容則直接使用目前專案
 * @param {Object} ctx
 * @param {string} title - 詢問視窗的標題
 * @param {(targetId: string|null) => any} onDecide - 收到要覆寫的專案 ID，null 表示建立新專案；使用者取消時不會呼叫
 */
export async function decideImportTarget(ctx, title, onDecide) {
    const projectId = ctx.getCurrentProjectId();
    let hasContent = hasLoadedContent(ctx);
    if (!hasContent && projectId) {
        try {
            await ctx.flushProjectEdits?.();
            hasContent = hasLoadedContent(ctx) || await projectHasContent(projectId);
        } catch (err) {
            console.warn('[Project] 無法確認目前專案是否有內容，改為詢問使用者:', err);
            hasContent = true;
        }
    }
    if (hasContent) promptImportTarget(title, projectId, onDecide);
    else onDecide(projectId);
}

let importInProgress = false;

async function importSelectedFiles(ctx, files, name, targetId, onComplete) {
    if (importInProgress) {
        simpleToast({ content: t('popup.drive.importing'), type: 'info' });
        return;
    }
    importInProgress = true;
    try {
        await ctx.importProjectFiles(files, name, targetId);
    } catch (error) {
        console.error('[Project] 匯入失敗:', error);
        simpleToast({ content: error.message || t('popup.drive.operationFailed'), type: 'error' });
        return;
    } finally {
        importInProgress = false;
    }
    simpleToast({ content: targetId ? t('toast.projectLoadedCurrent') : t('toast.projectOpenedNew'), type: 'success', timeout: 1500 });
    onComplete?.();
}

export function triggerImportFolder(ctx, { onComplete } = {}) {
    openFilePicker({ webkitdirectory: true, multiple: true }, (files) => {
        const name = files[0].webkitRelativePath?.split('/')[0]?.trim() || t('popup.projectManager.untitled');
        decideImportTarget(ctx, t('popup.loadConfirm.titleFolder'), (targetId) => {
            importSelectedFiles(ctx, files, name, targetId, onComplete);
        });
    });
}

export function triggerImportZip(ctx, { onComplete } = {}) {
    openFilePicker({ accept: '.zip' }, async ([file]) => {
        let zip;
        try {
            const JSZip = await ensureJSZip();
            zip = await JSZip.loadAsync(file);
        } catch (err) {
            simpleToast({ content: t('popup.maintenance.parseZipError', { error: err.message }), type: 'error' });
            return;
        }
        const name = file.name.replace(/\.(wmcx\.)?zip$/i, '').trim() || t('popup.projectManager.untitled');
        decideImportTarget(ctx, t('popup.loadConfirm.titleZip'), (targetId) => {
            importSelectedFiles(ctx, zip.files, name, targetId, onComplete);
        });
    });
}

/**
 * 初始化所有檔案操作按鈕監聽器
 */
export function initFileHandlers(ctx) {
    const {
        readMaidataButton,
        addMusicButton,
        addVideoButton,
        importFromVideoButton,
        downloadButton,
        audioManager,
        getMaidata,
        maidataProcess,
        resize,
        setEndtime,
        getEndTime,
        getBackgroundImage,
        getBackgroundVideo,
        setBackgroundVideo,
        editorBackgroundVideo,
        getSettings,
        applyMovieBrightness,
        openTapBpm,
        onAudioChanged
    } = ctx;
    const projSet = typeof ctx.projSet === 'function' ? ctx.projSet : () => Promise.resolve();

    if (readMaidataButton) {
        readMaidataButton.addEventListener('click', () => {
            openFilePicker({}, ([file]) => {
                const reader = new FileReader();
                reader.onload = (re) => {
                    maidataProcess(re.target.result);
                    resize();
                };
                reader.readAsText(file);
            });
        });
    }

    if (addMusicButton) {
        addMusicButton.addEventListener('click', () => {
            openFilePicker({ accept: '.mp3,.wav,.ogg' }, async ([file]) => {
                const url = URL.createObjectURL(file);
                await audioManager.setBackgroundMusic(url, file);
                setEndtime(getEndTime());
                projSet('resource_bgm', file);
                const hasAudioBuffer = !audioManager || !('bgmBuffer' in audioManager) || Boolean(audioManager.bgmBuffer);
                if (hasAudioBuffer) {
                    onAudioChanged?.();
                }
                if (hasAudioBuffer && typeof openTapBpm === 'function') {
                    popupWindow({
                        title: t('popup.addMusicBpmPrompt.title'),
                        content: t('popup.addMusicBpmPrompt.content'),
                        buttons: [
                            {
                                text: t('popup.addMusicBpmPrompt.yes'),
                                onClick: (popup) => {
                                    popup.close();
                                    openTapBpm();
                                },
                            },
                            {
                                text: t('popup.addMusicBpmPrompt.no'),
                                hideOnClick: true,
                            },
                        ],
                    });
                }
            });
        });
    }

    if (addVideoButton) {
        addVideoButton.addEventListener('click', () => {
            openFilePicker({ accept: 'video/*' }, ([file]) => {
                setBackgroundVideo(file);
                if (editorBackgroundVideo) {
                    editorBackgroundVideo.src = URL.createObjectURL(file);
                    editorBackgroundVideo.style.display = 'none';
                }
                projSet('background_video', file).then(() => {
                    simpleToast({ content: t('toast.videoSaved'), type: 'success' });
                }).catch((error) => {
                    console.error('儲存背景影片失敗:', error);
                    simpleToast({ content: t('toast.videoSaveFailed'), type: 'error' });
                });
                applyMovieBrightness(getSettings().moviebrightness);
            });
        });
    }

    if (importFromVideoButton) {
        importFromVideoButton.addEventListener('click', () => {
            openFilePicker({ accept: 'video/*' }, async ([file]) => {
                setBackgroundVideo(file);
                if (editorBackgroundVideo) {
                    editorBackgroundVideo.src = URL.createObjectURL(file);
                    editorBackgroundVideo.style.display = 'none';
                }
                try {
                    await projSet('background_video', file);

                    const url = URL.createObjectURL(file);
                    const previousBgm = audioManager.bgmBuffer;
                    const previousBgmFile = audioManager.bgmFile;
                    try {
                        await audioManager.setBackgroundMusic(url, file, { throwOnError: true });
                    } catch (decodeError) {
                        if (audioManager.bgmBuffer === null && previousBgm) {
                            audioManager.bgmBuffer = previousBgm;
                            audioManager.bgmFile = previousBgmFile;
                        }
                        throw decodeError;
                    }
                    setEndtime(getEndTime());
                    await projSet('resource_bgm', file);
                    onAudioChanged?.();
                    applyMovieBrightness(getSettings().moviebrightness);

                    simpleToast({ content: t('toast.videoImportSuccess'), type: 'success' });
                } catch (error) {
                    console.error('從影片匯入失敗:', error);
                    simpleToast({ content: t('toast.videoImportFailed'), type: 'error' });
                }
            });
        });
    }

    if (downloadButton) {
        downloadButton.addEventListener('click', () => {
            const getBaseName = (file) => {
                if (!file || !file.name) return null;
                return file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
            };

            const maidata = getMaidata();
            const defaultName = (maidata && maidata.title)
                || getBaseName(audioManager.bgmFile)
                || 'simai_package';

            const container = document.createElement('div');
            let popupCtrl = null;

            const customNameRow = document.createElement('label');
            customNameRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;margin-bottom:0;font-size:12.5px;color:var(--popup-text-sub, #ccc);cursor:pointer;user-select:none;';
            const customNameText = buildEl('span', { textContent: t('popup.download.customFileName') });
            const customNameCheckbox = buildEl('input', {
                type: 'checkbox',
                name: 'customFileName',
                className: 'popup-setting-checkbox',
                checked: false,
            });
            customNameRow.append(customNameText, customNameCheckbox);

            const nameFieldWrap = buildEl('div', { className: 'download-custom-name-field' });
            nameFieldWrap.style.cssText = 'display:none;margin-top:10px;';

            const textEl = buildEl('label', { textContent: t('popup.download.fileName') });
            textEl.style.cssText = "display:block;margin-bottom:5px;font-size:12px;color: lightgray;";
            nameFieldWrap.appendChild(textEl);
            const nameInput = buildEl('input', {
                type: 'text',
                className: 'popup-setting-input',
                placeholder: t('popup.download.placeholder'),
                value: defaultName,
            });
            nameInput.style.cssText = "width:100%;max-width:100%;height:34px;margin-bottom:0;";
            nameFieldWrap.appendChild(nameInput);

            customNameCheckbox.addEventListener('change', () => {
                const enabled = customNameCheckbox.checked;
                nameFieldWrap.style.display = enabled ? 'block' : 'none';
                if (enabled) {
                    setTimeout(() => nameInput.select(), 0);
                }
            });

            const getFinalName = () => {
                if (!customNameCheckbox.checked) {
                    return defaultName;
                }
                const val = nameInput.value.trim();
                return val || getBaseName(audioManager.bgmFile) || 'simai_package';
            };

            const sanitize = (name) => name.replace(/[\\/:*?"<>|]/g, '_');

            const resolveSingleFileName = (defaultBase, ext) => {
                const base = customNameCheckbox.checked ? sanitize(getFinalName()) : defaultBase;
                return `${base}.${ext}`;
            };

            const DOWNLOAD_ICON_PATHS = {
                zip: 'M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-2 6h-2v2h2v2h-2v2h-2v-2h2v-2h-2v-2h2v-2h-2V8h2v2h2v2z',
                maidata: 'M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z',
                music: 'M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z',
                image: 'M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z',
                video: 'M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4h-4z',
            };

            const createInlineDownloadBtn = (iconKey, label, disabled, onClick, variant = 'secondary') => {
                const btn = buildEl('button', { type: 'button', className: `popup-btn popup-btn-${variant}`, disabled: Boolean(disabled) });
                btn.style.cssText = 'width:100%;justify-content:center;padding:8px 12px;font-size:13px;';

                const svgNS = 'http://www.w3.org/2000/svg';
                const svg = document.createElementNS(svgNS, 'svg');
                svg.setAttribute('viewBox', '0 0 24 24');
                svg.setAttribute('width', '16');
                svg.setAttribute('height', '16');
                svg.setAttribute('fill', 'currentColor');
                svg.setAttribute('aria-hidden', 'true');
                svg.style.flexShrink = '0';
                const path = document.createElementNS(svgNS, 'path');
                path.setAttribute('d', DOWNLOAD_ICON_PATHS[iconKey]);
                svg.appendChild(path);

                const textSpan = buildEl('span', { textContent: label });

                btn.append(svg, textSpan);
                btn.addEventListener('click', onClick);
                return btn;
            };

            const actionsList = buildEl('div', { className: 'download-inline-actions' });
            actionsList.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin-top:2px;';

            actionsList.appendChild(createInlineDownloadBtn(
                'zip',
                t('popup.download.packZip'),
                false,
                async (e) => {
                    const btn = e.currentTarget;
                    btn.disabled = true;
                    try {
                        popupCtrl?.setProgress(5);
                        await ensureJSZip();
                        popupCtrl?.setProgress(10);
                        const zip = new window.JSZip();
                        const fileName = sanitize(getFinalName());
                        const curMaidata = getMaidata();

                        zip.file("maidata.txt", typeof getSimaiDataString === 'function' ? getSimaiDataString(curMaidata) : "");

                        const backgroundImage = getBackgroundImage();
                        if (backgroundImage) {
                            zip.file(`bg.${getFileExt(backgroundImage, 'png')}`, backgroundImage);
                        }

                        try {
                            const bgmAsset = await resolveBgmAsset(audioManager);
                            if (bgmAsset) {
                                zip.file(`track.${bgmAsset.ext}`, bgmAsset.blob);
                            }
                        } catch (err) { console.error("BGM 下載失敗", err); }

                        const backgroundVideo = getBackgroundVideo();
                        if (backgroundVideo) {
                            zip.file(`pv.${getFileExt(backgroundVideo, 'mp4')}`, backgroundVideo);
                        }

                        popupCtrl?.setProgress(40);
                        const content = await zip.generateAsync({ type: "blob" }, (m) => popupCtrl?.setProgress(40 + m.percent * 0.6));

                        triggerBlobDownload(content, `${fileName}.zip`);
                        popupCtrl?.close();
                    } finally {
                        btn.disabled = false;
                    }
                },
                'primary popup-btn-flat'
            ));

            actionsList.appendChild(createInlineDownloadBtn(
                'maidata',
                t('popup.download.downloadMaidata'),
                false,
                () => {
                    const curMaidata = getMaidata();
                    const content = typeof getSimaiDataString === 'function' ? getSimaiDataString(curMaidata) : "";
                    const blob = new Blob([content], { type: 'text/plain' });
                    triggerBlobDownload(blob, resolveSingleFileName('maidata', 'txt'));
                }
            ));

            actionsList.appendChild(createInlineDownloadBtn(
                'music',
                t('popup.download.downloadMusic'),
                !audioManager?.haveBGM?.(),
                async (e) => {
                    const btn = e.currentTarget;
                    btn.disabled = true;
                    try {
                        const asset = await resolveBgmAsset(audioManager);
                        if (!asset) return;
                        triggerBlobDownload(asset.blob, resolveSingleFileName('track', asset.ext));
                    } catch (err) {
                        console.error('BGM 下載失敗', err);
                    } finally {
                        btn.disabled = !audioManager?.haveBGM?.();
                    }
                }
            ));

            const hasBgImage = Boolean(getBackgroundImage?.());
            actionsList.appendChild(createInlineDownloadBtn(
                'image',
                t('popup.download.downloadImage'),
                !hasBgImage,
                () => {
                    const backgroundImage = getBackgroundImage?.();
                    if (!(backgroundImage instanceof Blob)) return;
                    triggerBlobDownload(backgroundImage, resolveSingleFileName('bg', getFileExt(backgroundImage, 'png')));
                }
            ));

            const hasBgVideo = Boolean(getBackgroundVideo?.());
            actionsList.appendChild(createInlineDownloadBtn(
                'video',
                t('popup.download.downloadVideo'),
                !hasBgVideo,
                () => {
                    const backgroundVideo = getBackgroundVideo?.();
                    if (!(backgroundVideo instanceof Blob)) return;
                    triggerBlobDownload(backgroundVideo, resolveSingleFileName('pv', getFileExt(backgroundVideo, 'mp4')));
                }
            ));

            container.append(actionsList, customNameRow, nameFieldWrap);

            popupCtrl = popupWindow({
                title: t('popup.download.title'),
                customContent: container,
                buttons: []
            });
        });
    }
}

/**
 * 將當前專案打包為 .wmcx.zip Blob（與現有下載按鈕的 packZip 打包邏輯完全一致）
 * 回傳 Blob，不觸發瀏覽器下載
 * 供 Google Drive 上傳流程調用
 *
 * @param {Object} ctx - 上下文物件，包含 getMaidata, audioManager, getBackgroundImage, getBackgroundVideo
 * @param {Function} [onProgress] - JSZip generateAsync 進度回呼 ({ percent: number }) => void
 * @returns {Promise<Blob>}
 */
export async function buildProjectZip(ctx, onProgress) {
    const {
        getMaidata,
        audioManager,
        getBackgroundImage,
        getBackgroundVideo,
    } = ctx;

    await ensureJSZip();
    const zip = new window.JSZip();
    const curMaidata = typeof getMaidata === 'function' ? getMaidata() : ctx.maidata;

    zip.file("maidata.txt", typeof getSimaiDataString === 'function' ? getSimaiDataString(curMaidata) : "");

    const backgroundImage = typeof getBackgroundImage === 'function' ? getBackgroundImage() : ctx.backgroundImage;
    if (backgroundImage) {
        zip.file(`bg.${getFileExt(backgroundImage, 'png')}`, backgroundImage);
    }

    try {
        const bgmAsset = await resolveBgmAsset(audioManager);
        if (bgmAsset) {
            zip.file(`track.${bgmAsset.ext}`, bgmAsset.blob);
        }
    } catch (e) {
        console.error("[buildProjectZip] 音樂檔案讀取失敗:", e);
    }

    const backgroundVideo = typeof getBackgroundVideo === 'function' ? getBackgroundVideo() : ctx.backgroundVideo;
    if (backgroundVideo) {
        zip.file(`pv.${getFileExt(backgroundVideo, 'mp4')}`, backgroundVideo);
    }

    return await zip.generateAsync({ type: "blob" }, onProgress);
}

/**
 * 直接依據專案 ID 從 IndexedDB 讀取素材資料並打包為 .wmcx.zip Blob
 * 完全無需開啟或切換專案，不打擾主畫面渲染與音訊播放
 *
 * @param {string} projectId - 專案 ID
 * @param {Function} [onProgress] - JSZip generateAsync 進度回呼 ({ percent: number }) => void
 * @returns {Promise<Blob>}
 */
export async function buildProjectZipById(projectId, onProgress) {
    if (!projectId) {
        throw new Error('未指定專案 ID，無法進行打包');
    }

    await ensureJSZip();
    const zip = new window.JSZip();

    const [
        maidata,
        bgm,
        backgroundImage,
        backgroundVideo
    ] = await Promise.all([
        idbGetProject(projectId, 'maidata'),
        idbGetProject(projectId, 'resource_bgm'),
        idbGetProject(projectId, 'background_image'),
        idbGetProject(projectId, 'background_video')
    ]);

    zip.file("maidata.txt", typeof getSimaiDataString === 'function' ? getSimaiDataString(maidata) : "");

    if (backgroundImage instanceof Blob) {
        const bgExt = backgroundImage.name?.split('.').pop() || 'png';
        zip.file(`bg.${bgExt}`, backgroundImage);
    }

    if (bgm instanceof Blob) {
        const bgmExt = bgm.name?.split('.').pop() || 'mp3';
        zip.file(`track.${bgmExt}`, bgm);
    } else if (typeof bgm === 'string') {
        try {
            const resp = await fetch(bgm);
            const blob = await resp.blob();
            zip.file('track.mp3', blob);
        } catch (e) {
            console.warn('[buildProjectZipById] BGM fetch 失敗:', e);
        }
    }

    if (backgroundVideo instanceof Blob) {
        const videoExt = backgroundVideo.name?.split('.').pop() || 'mp4';
        zip.file(`pv.${videoExt}`, backgroundVideo);
    }

    return await zip.generateAsync({ type: "blob" }, onProgress);
}

/**
 * 直接將 .wmcx.zip Blob 在背景解壓並存入 IndexedDB
 * 完全不打擾主畫面、不清空當前編輯器、不切換專案
 *
 * @param {Blob} zipBlob - 下載的 .wmcx.zip Blob
 * @param {string} [defaultName='未命名專案'] - 專案預設名稱
 * @param {string|null} [targetProjectId=null] - 若指定則直接覆寫既有專案，否則建立新專案
 * @returns {Promise<{ projectId: string, projectName: string }>}
 */
export async function saveProjectZipToIDB(zipBlob, defaultName = '未命名專案', targetProjectId = null) {
    await ensureJSZip();
    const zip = await window.JSZip.loadAsync(zipBlob);

    return saveProjectFilesToIDB(zip.files, defaultName.replace(/\.wmcx\.zip$/i, ''), targetProjectId);
}

/**
 * 辨識譜面與影音素材並一次寫入 IndexedDB，不影響目前開啟的專案
 * @param {FileList|File[]|Object} files - 本機檔案，或 JSZip 的 files 物件
 * @param {string} defaultName - 譜面未標示標題時使用的名稱
 * @param {string|null} [targetProjectId=null] - 要覆寫的專案，null 表示建立新專案
 * @param {{ replaceMissing?: boolean }} [options] - replaceMissing 為 true 時，清除匯入內容未包含的項目
 * @returns {Promise<{ projectId: string, projectName: string }>}
 */
export async function saveProjectFilesToIDB(files, defaultName, targetProjectId = null, { replaceMissing = false } = {}) {
    let projectName = defaultName.trim() || t('popup.projectManager.untitled');
    const assets = {};
    const entries = files instanceof FileList ? Array.from(files) : Object.values(files);
    for (const entry of entries) {
        if (entry.dir) continue;
        const name = entry.name.replace(/\\/g, '/').split('/').pop().toLowerCase();
        const ext = name.split('.').pop();
        if (name.startsWith('maidata.')) {
            const text = entry instanceof Blob ? await entry.text() : await entry.async('string');
            assets.maidata = parseMaidata(text);
            assets.now_difficulty = 5;
            projectName = assets.maidata.title?.trim() || projectName;
            continue;
        }

        let key;
        if (name.startsWith('track.')) {
            key = 'resource_bgm';
        } else if ((name.startsWith('pv.') || name.startsWith('bg.')) &&
            (entry.type?.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'ogg'].includes(ext))) {
            key = 'background_video';
        } else if (name.startsWith('bg.') &&
            (entry.type?.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'tif', 'tiff'].includes(ext))) {
            key = 'background_image';
        }
        if (key) {
            assets[key] = entry instanceof Blob ? entry : new File([await entry.async('blob')], name);
        }
    }

    if (Object.keys(assets).length === 0) throw new Error(t('popup.projectManager.noProjectFiles'));
    const projectId = await storeImportedProject(targetProjectId, projectName, assets, {
        replaceMissing,
        rename: replaceMissing || Boolean(assets.maidata?.title?.trim()),
    });
    return { projectId, projectName };
}
