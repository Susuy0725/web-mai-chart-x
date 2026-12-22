/**
 * wmcxRestore.js
 * 
 * 職責：
 * 與 wmcxPackage.js / wmcxExtract.js 成對的還原模組。
 * 負責讀取並解壓 wmcx_output.zip，將其內的 settings.json 與各專案資料夾
 * （maidata.txt、track.*、bg.*、pv.*）完整還原至本機 IndexedDB (SimaiEditorDB)。
 */

import { ensureJSZip } from '../helper.js';
import { projectList, storeImportedProject, idbSet } from '../indexDB.js';
import { t, getLangSetting, setLang } from '../i18n.js';
import { normalizeBootLang, syncBootPrefsFromSettings } from '../core/bootCache.js';
import { applyThemeSettings, DEFAULT_THEME_MODE, DEFAULT_ACCENT_COLOR } from '../core/themeManager.js';
import { parseMaidata } from '../render/renderPrimitives.js';

// 備份內各素材檔的檔名前綴、對應的專案鍵值與預設類型
const BACKUP_ASSET_TYPES = [
    { prefix: 'track.', key: 'resource_bgm', mime: 'audio/mpeg' },
    { prefix: 'bg.', key: 'background_image', mime: 'image/png' },
    { prefix: 'pv.', key: 'background_video', mime: 'video/mp4' },
];

/**
 * 快速預覽並檢測 ZIP 檔案結構（不解壓大二進制檔）
 * @param {File|Blob} zipFile 
 * @returns {Promise<{
 *   hasSettings: boolean,
 *   settingsCount: number,
 *   projects: Array<{
 *     dirName: string,
 *     name: string,
 *     hasMaidata: boolean,
 *     trackFilename: string|null,
 *     bgFilename: string|null,
 *     pvFilename: string|null
 *   }>
 * }>}
 */
export async function inspectWmcxZip(zipFile) {
    const JSZip = await ensureJSZip();
    const zip = await JSZip.loadAsync(zipFile);

    let rootPrefix = '';
    const fileKeys = Object.keys(zip.files);
    if (fileKeys.some(k => k.startsWith('wmcx_output/'))) {
        rootPrefix = 'wmcx_output/';
    }

    // 檢查 settings.json
    let hasSettings = false;
    let settingsCount = 0;
    let projectsMeta = {};
    const settingsEntry = zip.file(`${rootPrefix}settings.json`) || zip.file('settings.json');
    if (settingsEntry) {
        hasSettings = true;
        try {
            const text = await settingsEntry.async('string');
            const parsed = JSON.parse(text);
            const settingsObj = parsed.settings || parsed;
            settingsCount = Object.keys(settingsObj).length;
            projectsMeta = parsed.projectsMeta || {};
        } catch (_) {}
    }

    // 取得所有專案資料夾名稱
    const projectFolderNames = new Set();
    fileKeys.forEach(k => {
        const relativePath = rootPrefix ? (k.startsWith(rootPrefix) ? k.slice(rootPrefix.length) : '') : k;
        if (!relativePath || relativePath.startsWith('settings.json')) return;
        if (relativePath.includes('../') || relativePath.includes('..\\')) return;

        const segments = relativePath.split('/');
        if (segments.length >= 2 && segments[0].trim().length > 0) {
            projectFolderNames.add(segments[0]);
        }
    });

    const projects = [];
    for (const folderName of projectFolderNames) {
        const folderPath = `${rootPrefix}${folderName}/`;
        const projectFiles = fileKeys.filter(k => k.startsWith(folderPath) && !k.endsWith('/'));

        let maidataTitle = '';
        let hasMaidata = false;
        const maidataFile = zip.file(`${folderPath}maidata.txt`);
        if (maidataFile) {
            hasMaidata = true;
            try {
                const text = await maidataFile.async('string');
                const parsed = parseMaidata(text);
                if (parsed.title) maidataTitle = parsed.title.trim();
            } catch (_) {}
        }

        let trackFilename = null;
        let bgFilename = null;
        let pvFilename = null;

        for (const fullPath of projectFiles) {
            const fileName = fullPath.slice(folderPath.length);
            const lowerName = fileName.toLowerCase();
            if (lowerName.startsWith('track.')) trackFilename = fileName;
            else if (lowerName.startsWith('bg.')) bgFilename = fileName;
            else if (lowerName.startsWith('pv.')) pvFilename = fileName;
        }

        const displayName = maidataTitle || folderName;
        projects.push({
            dirName: folderName,
            name: displayName,
            hasMaidata,
            trackFilename,
            bgFilename,
            pvFilename,
            meta: projectsMeta[folderName] || projectsMeta[displayName] || null
        });
    }

    return {
        hasSettings,
        settingsCount,
        projects
    };
}

/**
 * 從 ZIP 檔案還原使用者設定與所有專案
 * @param {File|Blob} zipFile - 使用者上傳的 .zip 檔案
 * @param {object} [options]
 * @param {boolean} [options.includeSettings=true] - 是否還原全域設定
 * @param {Array<string>|null} [options.selectedFolderNames=null] - 欲還原的專案目錄清單（若為 null 則還原全部）
 * @param {(progress: { percent: number, message: string, currentProject: string }) => void} [options.onProgress]
 * @returns {Promise<{ importedProjectsCount: number, settingsRestored: boolean, projects: Array<{ id: string, name: string }>, incompleteProjects: string[] }>}
 *   incompleteProjects 為寫入失敗或缺少部分檔案的專案名稱
 */
export async function restoreWmcxZip(zipFile, options = {}) {
    const {
        includeSettings = true,
        selectedFolderNames = null,
        onProgress
    } = options;

    const report = (percent, message, currentProject = '') => {
        if (typeof onProgress === 'function') {
            try {
                onProgress({ percent, message, currentProject });
            } catch (_) {}
        }
    };

    report(5, t('popup.maintenance.readingZip'));
    const JSZip = await ensureJSZip();
    const zip = await JSZip.loadAsync(zipFile);

    // 1. 判定根目錄位置（支援包含外層 wmcx_output/ 或直接位於根層）
    let rootPrefix = '';
    const fileKeys = Object.keys(zip.files);

    const hasWmcxPrefix = fileKeys.some(k => k.startsWith('wmcx_output/'));
    if (hasWmcxPrefix) {
        rootPrefix = 'wmcx_output/';
    }

    // 2. 尋找並還原 settings.json
    let settingsRestored = false;
    let projectsMeta = {};
    const settingsEntry = zip.file(`${rootPrefix}settings.json`) || zip.file('settings.json');

    if (includeSettings && settingsEntry) {
        report(15, t('popup.maintenance.restoringSettings'));
        try {
            const settingsJsonText = await settingsEntry.async('string');
            const envelope = JSON.parse(settingsJsonText);

            // 取出 settings 本體與 projectsMeta
            const hasEnvelopeSettings = envelope && typeof envelope === 'object' && !Array.isArray(envelope) && envelope.settings !== undefined;
            const settingsToSave = hasEnvelopeSettings ? envelope.settings : envelope;
            projectsMeta = (envelope && typeof envelope === 'object' && !Array.isArray(envelope) && envelope.projectsMeta) || {};

            if (!settingsToSave || typeof settingsToSave !== 'object' || Array.isArray(settingsToSave)) {
                console.warn('[wmcxRestore] 略過無效的 settings.json 結構');
            } else {
                const validLang = normalizeBootLang(settingsToSave.lang);

                // 寫入 IndexedDB
                await idbSet('simai_settings', JSON.stringify(settingsToSave));
                try {
                    localStorage.setItem('simai_settings_backup', JSON.stringify(settingsToSave));
                    if (validLang) {
                        localStorage.setItem('simai_lang', validLang);
                    }
                } catch (storageErr) {
                    console.warn('[wmcxRestore] 寫入本機設定快取失敗:', storageErr);
                }
                syncBootPrefsFromSettings(settingsToSave, { resetMissing: true });

                // 若在視窗環境，同步更新全域 settings 並即時套用主題與語系
                if (typeof window !== 'undefined') {
                    if (window.settings) {
                        Object.assign(window.settings, settingsToSave);
                    }
                    applyThemeSettings({
                        themeMode: settingsToSave.themeMode ?? DEFAULT_THEME_MODE,
                        accentColor: settingsToSave.accentColor ?? DEFAULT_ACCENT_COLOR,
                    });
                    if (validLang && validLang !== getLangSetting()) {
                        await setLang(validLang);
                    }
                }

                settingsRestored = true;
            }
        } catch (e) {
            console.warn('[wmcxRestore] 還原 settings.json 失敗:', e);
        }
    } else if (settingsEntry) {
        // 即使不還原設定，也嘗試解析 projectsMeta 供專案狀態還原
        try {
            const settingsJsonText = await settingsEntry.async('string');
            const envelope = JSON.parse(settingsJsonText);
            projectsMeta = envelope.projectsMeta || {};
        } catch (_) {}
    }

    // 3. 識別各專案資料夾
    // 目標資料夾路徑形如: `${rootPrefix}{folderName}/...`
    report(25, t('popup.maintenance.analyzingProjects'));
    const projectFolderNames = new Set();

    fileKeys.forEach(k => {
        // 去除外層 rootPrefix
        const relativePath = rootPrefix ? (k.startsWith(rootPrefix) ? k.slice(rootPrefix.length) : '') : k;
        if (!relativePath || relativePath.startsWith('settings.json')) return;

        // 安全檢驗：嚴格禁止路徑穿透
        if (relativePath.includes('../') || relativePath.includes('..\\')) {
            console.warn('[wmcxRestore] 略過危險路徑:', relativePath);
            return;
        }

        const segments = relativePath.split('/');
        if (segments.length >= 2 && segments[0].trim().length > 0) {
            projectFolderNames.add(segments[0]);
        }
    });

    let folderList = Array.from(projectFolderNames);

    // 根據 selectedFolderNames 進行過濾
    if (Array.isArray(selectedFolderNames)) {
        const folderSet = new Set(selectedFolderNames);
        folderList = folderList.filter(f => folderSet.has(f));
    }
    const totalProjects = folderList.length;
    const importedProjects = [];
    const incompleteProjects = [];

    // 取得目前已有的專案名稱以供防衝突對照
    const existingList = await projectList();
    const existingNames = new Set(existingList.map(p => p.name));

    // 4. 逐一還原每個專案
    for (let i = 0; i < totalProjects; i++) {
        const folderName = folderList[i];
        const folderPath = `${rootPrefix}${folderName}/`;

        const percent = 25 + Math.round(((i + 1) / totalProjects) * 70);
        report(percent, t('popup.maintenance.restoringProject', { current: i + 1, total: totalProjects, name: folderName }), folderName);

        // 個別檔案讀取失敗時略過該檔案，讓專案其餘內容仍可還原
        const contents = {};
        let isComplete = true;
        const skipUnreadableFile = (fileName, err) => {
            isComplete = false;
            console.warn(`[wmcxRestore] 讀取 ${folderName}/${fileName} 失敗:`, err);
        };

        const maidataFile = zip.file(`${folderPath}maidata.txt`);
        if (maidataFile) {
            try {
                contents.maidata = parseMaidata(await maidataFile.async('string'));
            } catch (e) {
                skipUnreadableFile('maidata.txt', e);
            }
        }

        // 決定專案名稱（優先取 maidata 標題，次取資料夾名稱）
        const baseName = contents.maidata?.title?.trim() || folderName;

        // 避免與現有專案同名衝突
        let targetProjectName = baseName;
        if (existingNames.has(targetProjectName)) {
            let counter = 1;
            while (existingNames.has(`${baseName} (匯入 ${counter})`)) {
                counter++;
            }
            targetProjectName = `${baseName} (匯入 ${counter})`;
        }
        existingNames.add(targetProjectName);

        // 掃描專案目錄下的所有檔案以找出素材
        const projectFiles = fileKeys.filter(k => k.startsWith(folderPath) && !k.endsWith('/'));
        for (const fullPath of projectFiles) {
            const fileName = fullPath.slice(folderPath.length);
            const assetType = BACKUP_ASSET_TYPES.find(({ prefix }) => fileName.toLowerCase().startsWith(prefix));
            if (!assetType) continue;
            try {
                const blob = await zip.file(fullPath).async('blob');
                contents[assetType.key] = new File([blob], fileName, { type: blob.type || assetType.mime });
            } catch (e) {
                skipUnreadableFile(fileName, e);
            }
        }

        // 還原專案狀態中繼資料 (若 projectsMeta 中有記錄)
        const meta = projectsMeta[folderName] || projectsMeta[baseName] || {};
        contents.now_difficulty = typeof meta.nowDifficulty === 'number' ? meta.nowDifficulty : 5;
        contents.ready_beat = typeof meta.readyBeat === 'boolean' ? meta.readyBeat : true;
        if (meta.timeControl !== undefined && meta.timeControl !== null) {
            contents.timeControl = meta.timeControl;
        }
        if (meta.hideEditor !== undefined && meta.hideEditor !== null) {
            contents.hide_editor = meta.hideEditor;
        }

        try {
            const id = await storeImportedProject(null, targetProjectName, contents);
            importedProjects.push({ id, name: targetProjectName });
        } catch (e) {
            isComplete = false;
            console.error(`[wmcxRestore] 寫入專案 ${targetProjectName} 失敗:`, e);
        }
        if (!isComplete) incompleteProjects.push(targetProjectName);
    }

    report(100, t('popup.maintenance.restoreDone'));

    // 觸發全域專案變更事件，通知各介面刷新清單
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('wmc:project-changed'));
    }

    return {
        importedProjectsCount: importedProjects.length,
        settingsRestored,
        projects: importedProjects,
        incompleteProjects
    };
}
