import { openDB, idbGet, ensurePersistentStorage, getStoragePersistenceStatus } from '../indexDB.js';
import { popupWindow, formatSize, simpleToast } from '../helper.js';
import { t } from '../i18n.js';
import { clearAcceptLog } from '../core/legalVersionManager.js';

const SAFE_IMAGE_MIME_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/bmp',
    'image/avif',
    'image/x-icon',
    'image/vnd.microsoft.icon',
]);

function isSafePreviewMime(mime) {
    if (typeof mime !== 'string') return false;
    const normalized = mime.split(';')[0].trim().toLowerCase();
    if (!normalized) return false;
    return (
        SAFE_IMAGE_MIME_TYPES.has(normalized) ||
        normalized.startsWith('audio/') ||
        normalized.startsWith('video/') ||
        normalized === 'text/plain' ||
        normalized === 'application/json'
    );
}

/**
 * 依二進位檔案標頭判斷常見安全的圖片或音訊 MIME 型別。
 */
function detectBinaryMime(bytes) {
    if (!bytes || bytes.length < 4) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return 'image/png';
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
        return 'image/gif';
    }
    if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    ) {
        if (bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
            return 'image/webp';
        }
        if (bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45) {
            return 'audio/wav';
        }
    }
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
        return 'audio/ogg';
    }
    if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
        return 'audio/flac';
    }
    if (
        (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
        (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
    ) {
        return 'audio/mpeg';
    }
    return null;
}

/**
 * 將 IndexedDB 讀取出的資料封裝為可安全於同源 Blob 分頁預覽的 Blob 物件。
 */
async function createSafePreviewBlob(data) {
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
        if (isSafePreviewMime(data.type)) return data;
        if (!data.type) {
            const headBuf = await data.slice(0, 16).arrayBuffer();
            const detected = detectBinaryMime(new Uint8Array(headBuf));
            if (detected) return new Blob([data], { type: detected });
        }
        return new Blob([data], { type: 'text/plain;charset=utf-8' });
    }

    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        const bytes = data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        const type = detectBinaryMime(bytes) || 'application/octet-stream';
        return new Blob([bytes], { type });
    }

    if (typeof data === 'string') {
        const trimmed = data.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                return new Blob([JSON.stringify(parsed, null, 2)], { type: 'application/json;charset=utf-8' });
            } catch {
                // 非有效 JSON 時改以純文字顯示
            }
        }
        return new Blob([data], { type: 'text/plain;charset=utf-8' });
    }

    const jsonText = JSON.stringify(
        data,
        (_k, val) => {
            if (typeof Blob !== 'undefined' && val instanceof Blob) {
                return `[Blob ${formatSize(val.size)}]`;
            }
            if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) {
                return `[Binary ${formatSize(val.byteLength)}]`;
            }
            return val;
        },
        2
    );
    return new Blob([jsonText ?? String(data)], { type: 'application/json;charset=utf-8' });
}

/**
 * 依鍵名按需讀取資料並於新分頁以 Blob 檢視，同步先開啟分頁以避免非同步讀取遭彈窗攔截。
 */
async function openItemInNewTab(key) {
    const previewWin = window.open('', '_blank');
    if (previewWin) {
        try {
            previewWin.opener = null;
        } catch {}
    }

    try {
        const data = await idbGet(key);
        if (data === null || data === undefined) {
            if (previewWin && !previewWin.closed) previewWin.close();
            return;
        }
        const blob = await createSafePreviewBlob(data);
        const objectUrl = URL.createObjectURL(blob);
        if (previewWin && !previewWin.closed) {
            previewWin.location.href = objectUrl;
        } else {
            console.warn('[ResourceManager] 預覽分頁已關閉或遭攔截');
            URL.revokeObjectURL(objectUrl);
        }
    } catch (err) {
        console.error('[ResourceManager] 開啟資源預覽失敗:', err);
        if (previewWin && !previewWin.closed) previewWin.close();
    }
}

const STORAGE_CATEGORIES = Object.freeze([
    {
        id: 'projects',
        labelKey: 'popup.resource.categoryProjects',
        colorVar: 'var(--res-cat-projects, #4da3ff)',
    },
    {
        id: 'assets',
        labelKey: 'popup.resource.categoryAssets',
        colorVar: 'var(--res-cat-assets, #34c785)',
    },
    {
        id: 'extensions',
        labelKey: 'popup.resource.categoryExtensions',
        colorVar: 'var(--res-cat-extensions, #b07cff)',
    },
    {
        id: 'settingsOther',
        labelKey: 'popup.resource.categorySettingsOther',
        colorVar: 'var(--res-cat-other, #f0a848)',
    },
]);

const BROWSER_OTHER_CATEGORY = Object.freeze({
    id: 'browserOther',
    labelKey: 'popup.resource.categoryBrowserOther',
    colorVar: 'var(--res-cat-browser, #7c8a9e)',
});

/**
 * 估算 IndexedDB 單筆資料的記憶體/儲存占用位元組數。
 * 正確處理 Blob、ArrayBuffer、TypedArray 與內嵌二進位欄位的巢狀物件。
 */
function estimateValueSize(value, seen = new WeakSet()) {
    if (value == null) return 0;
    if (typeof Blob !== 'undefined' && value instanceof Blob) return value.size;
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;

    const valueType = typeof value;
    if (valueType === 'string') return value.length * 2;
    if (valueType === 'number') return 8;
    if (valueType === 'boolean') return 4;
    if (valueType !== 'object') return 0;

    if (seen.has(value)) return 0;
    seen.add(value);

    let total = 0;
    if (Array.isArray(value)) {
        for (const item of value) {
            total += estimateValueSize(item, seen);
        }
        return total;
    }

    for (const [propKey, propVal] of Object.entries(value)) {
        total += propKey.length * 2 + estimateValueSize(propVal, seen);
    }
    return total;
}

/**
 * 依鍵名規則將 IndexedDB 項目歸類。
 */
function classifyStorageKey(key) {
    if (typeof key !== 'string') return 'settingsOther';
    if (
        key === '__project_list__' ||
        key.startsWith('proj_') ||
        (key.startsWith('simai_') && key !== 'simai_settings')
    ) {
        return 'projects';
    }
    if (key.startsWith('sfx_cache_') || key.startsWith('img_cache_')) {
        return 'assets';
    }
    if (
        key.startsWith('ext_pkg_') ||
        key === '__extensions_index__' ||
        key === '__extension_repos__' ||
        key === '__extension_repos_seeded__'
    ) {
        return 'extensions';
    }
    return 'settingsOther';
}

const PROJECT_SUBKEY_I18N = Object.freeze({
    maidata: 'popup.resource.projectKeys.maidata',
    resource_bgm: 'popup.resource.projectKeys.resource_bgm',
    background_image: 'popup.resource.projectKeys.background_image',
    background_video: 'popup.resource.projectKeys.background_video',
    now_difficulty: 'popup.resource.projectKeys.now_difficulty',
    timeControl: 'popup.resource.projectKeys.timeControl',
    ready_beat: 'popup.resource.projectKeys.ready_beat',
    hide_editor: 'popup.resource.projectKeys.hide_editor',
    drive_meta: 'popup.resource.projectKeys.drive_meta',
    tb1: 'popup.resource.projectKeys.tb1',
    tb2: 'popup.resource.projectKeys.tb2',
});

/**
 * 將專案子鍵名稱轉換為對應語系翻譯，未收錄的鍵名則維持原字串。
 */
function translateProjectSubKey(subKey) {
    const i18nKey = PROJECT_SUBKEY_I18N[subKey];
    return i18nKey ? t(i18nKey) : subKey;
}

/**
 * 清除特定 IndexedDB 鍵值或清空 store
 */
async function clearStoreKeys(filterFn) {
    const db = await openDB();
    const transaction = db.transaction("editorState", "readwrite");
    const store = transaction.objectStore("editorState");
    let count = 0;

    if (!filterFn) {
        store.clear();
    } else {
        const keys = await new Promise((res, rej) => {
            const req = store.getAllKeys();
            req.onsuccess = () => res(req.result);
            req.onerror = () => rej(req.error);
        });

        for (const key of keys) {
            if (filterFn(key)) {
                store.delete(key);
                count++;
            }
        }
    }

    await new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onerror = reject;
    });

    return count;
}

/**
 * 開啟資源與儲存空間管理彈窗
 */
export async function openResourceManager() {
    async function getStorageData() {
        const db = await openDB();
        const rawItems = [];
        const projectNameMap = new Map();

        await new Promise((resolve, reject) => {
            const transaction = db.transaction('editorState', 'readonly');
            const store = transaction.objectStore('editorState');
            const cursorReq = store.openCursor();

            cursorReq.onsuccess = (event) => {
                const cursor = event.target.result;
                if (!cursor) {
                    resolve();
                    return;
                }
                const { key, value } = cursor;
                if (key === '__project_list__' && Array.isArray(value)) {
                    for (const proj of value) {
                        if (proj && typeof proj.id === 'string' && typeof proj.name === 'string' && proj.name.trim()) {
                            projectNameMap.set(proj.id, proj.name.trim());
                        }
                    }
                }
                rawItems.push({
                    key: String(key),
                    size: estimateValueSize(value),
                });
                cursor.continue();
            };

            cursorReq.onerror = () => reject(cursorReq.error);
            transaction.onerror = () => reject(transaction.error);
        });

        let estimateResult = null;
        if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
            try {
                estimateResult = await navigator.storage.estimate();
            } catch (e) {
                console.warn('[ResourceManager] 取得瀏覽器儲存配額失敗:', e);
            }
        }

        const groupedMap = new Map(
            STORAGE_CATEGORIES.map((cat) => [
                cat.id,
                cat.id === 'projects'
                    ? { ...cat, totalSize: 0, itemCount: 0, items: [], subGroups: [], standaloneItems: [] }
                    : { ...cat, totalSize: 0, itemCount: 0, items: [] },
            ])
        );

        const projectGroupsMap = new Map();
        const ensureProjectSubGroup = (id, name) => {
            if (!projectGroupsMap.has(id)) {
                projectGroupsMap.set(id, { id, name, totalSize: 0, items: [] });
            }
            return projectGroupsMap.get(id);
        };

        let indexedDbTotal = 0;
        for (const entry of rawItems) {
            const catId = classifyStorageKey(entry.key);
            const group = groupedMap.get(catId);
            group.totalSize += entry.size;
            group.itemCount += 1;
            indexedDbTotal += entry.size;

            if (catId === 'projects') {
                if (entry.key === '__project_list__') {
                    group.standaloneItems.push({
                        key: entry.key,
                        label: t('popup.resource.projectKeys.projectList'),
                        size: entry.size,
                    });
                } else if (entry.key.startsWith('proj_')) {
                    const rest = entry.key.slice(5);
                    const sepIdx = rest.indexOf('_');
                    if (sepIdx > 0) {
                        const projectId = rest.slice(0, sepIdx);
                        const subKey = rest.slice(sepIdx + 1);
                        const projectName =
                            projectNameMap.get(projectId) || t('popup.resource.unknownProject', { id: projectId });
                        const subGroup = ensureProjectSubGroup(projectId, projectName);
                        subGroup.items.push({
                            key: entry.key,
                            label: translateProjectSubKey(subKey),
                            size: entry.size,
                        });
                        subGroup.totalSize += entry.size;
                    } else {
                        group.standaloneItems.push({
                            key: entry.key,
                            label: entry.key,
                            size: entry.size,
                        });
                    }
                } else if (entry.key.startsWith('simai_')) {
                    const subKey = entry.key.slice(6);
                    const legacyGroup = ensureProjectSubGroup('__legacy__', t('popup.resource.legacyProjectGroup'));
                    legacyGroup.items.push({
                        key: entry.key,
                        label: translateProjectSubKey(subKey),
                        size: entry.size,
                    });
                    legacyGroup.totalSize += entry.size;
                } else {
                    group.standaloneItems.push({
                        key: entry.key,
                        label: entry.key,
                        size: entry.size,
                    });
                }
            } else {
                group.items.push({
                    key: entry.key,
                    label: entry.key,
                    size: entry.size,
                });
            }
        }

        const categories = [];
        for (const group of groupedMap.values()) {
            if (group.itemCount === 0) continue;
            if (group.id === 'projects') {
                const subGroups = Array.from(projectGroupsMap.values());
                for (const sub of subGroups) {
                    sub.items.sort((a, b) => b.size - a.size);
                }
                subGroups.sort((a, b) => b.totalSize - a.totalSize);
                group.standaloneItems.sort((a, b) => b.size - a.size);
                group.subGroups = subGroups;
            } else {
                group.items.sort((a, b) => b.size - a.size);
            }
            categories.push(group);
        }

        const rawQuota = estimateResult?.quota;
        const rawUsage = estimateResult?.usage;
        const hasQuota = typeof rawQuota === 'number' && Number.isFinite(rawQuota) && rawQuota > 0;
        const quota = hasQuota ? rawQuota : null;
        const browserUsage =
            typeof rawUsage === 'number' && Number.isFinite(rawUsage) && rawUsage >= 0
                ? rawUsage
                : indexedDbTotal;
        const browserOtherSize = hasQuota ? Math.max(0, browserUsage - indexedDbTotal) : 0;
        const effectiveUsed = hasQuota ? Math.max(browserUsage, indexedDbTotal) : indexedDbTotal;
        const remaining = hasQuota ? Math.max(0, quota - effectiveUsed) : null;

        return {
            totalItemsCount: rawItems.length,
            indexedDbTotal,
            effectiveUsed,
            quota,
            remaining,
            browserOtherSize,
            categories,
        };
    }

    const renderContent = async (container) => {
        container.innerHTML = '';
        const [
            {
                indexedDbTotal,
                effectiveUsed,
                quota,
                remaining,
                browserOtherSize,
                categories,
            },
            persistStatus,
        ] = await Promise.all([
            getStorageData(),
            getStoragePersistenceStatus(),
        ]);

        // 頂部統計摘要與配額長條卡片
        const summaryCard = document.createElement('div');
        summaryCard.className = 'resource-summary-card';

        const summaryHeader = document.createElement('div');
        summaryHeader.className = 'resource-summary-header';

        const summaryLeft = document.createElement('div');
        summaryLeft.className = 'resource-summary-meta';

        const summaryLabel = document.createElement('span');
        summaryLabel.className = 'resource-summary-label';
        summaryLabel.textContent = t('popup.resource.totalUsageLabel');

        const summaryValue = document.createElement('span');
        summaryValue.className = 'resource-summary-value';
        summaryValue.textContent = formatSize(quota !== null ? effectiveUsed : indexedDbTotal);
        if (quota !== null) {
            const summaryQuota = document.createElement('span');
            summaryQuota.className = 'resource-summary-quota';
            summaryQuota.textContent = ` / ${formatSize(quota)}`;
            summaryValue.appendChild(summaryQuota);
        }

        summaryLeft.append(summaryLabel, summaryValue);

        if (quota === null) {
            const summarySub = document.createElement('span');
            summarySub.className = 'resource-summary-sub';
            summarySub.textContent = t('popup.resource.quotaUnavailable');
            summaryLeft.appendChild(summarySub);
        }

        summaryHeader.appendChild(summaryLeft);
        summaryCard.appendChild(summaryHeader);

        // 分類占比與配額剩餘空間長條
        const barSegments = categories
            .filter((cat) => cat.totalSize > 0)
            .map((cat) => ({
                label: t(cat.labelKey),
                size: cat.totalSize,
                colorVar: cat.colorVar,
            }));

        if (browserOtherSize > 0) {
            barSegments.push({
                label: t(BROWSER_OTHER_CATEGORY.labelKey),
                size: browserOtherSize,
                colorVar: BROWSER_OTHER_CATEGORY.colorVar,
            });
        }

        const baseTotal = quota !== null ? Math.max(quota, effectiveUsed) : indexedDbTotal;

        const barEl = document.createElement('div');
        barEl.className = 'resource-quota-bar';
        barEl.setAttribute('role', 'img');
        barEl.setAttribute('aria-label', t('popup.resource.barAriaLabel'));

        if (baseTotal > 0) {
            for (const seg of barSegments) {
                const segEl = document.createElement('div');
                segEl.className = 'resource-quota-segment';
                const pct = (seg.size / baseTotal) * 100;
                segEl.style.width = `${pct}%`;
                segEl.style.backgroundColor = seg.colorVar;
                segEl.title = `${seg.label}: ${formatSize(seg.size)}`;
                barEl.appendChild(segEl);
            }
        }
        summaryCard.appendChild(barEl);

        // 圖例列
        if (barSegments.length > 0 || quota !== null) {
            const legendEl = document.createElement('div');
            legendEl.className = 'resource-quota-legend';

            const appendLegendItem = (colorVar, label, sizeText, isRemaining = false) => {
                const item = document.createElement('span');
                item.className = 'resource-legend-item';

                const dot = document.createElement('span');
                dot.className = isRemaining ? 'resource-cat-dot is-remaining' : 'resource-cat-dot';
                if (!isRemaining) {
                    dot.style.backgroundColor = colorVar;
                }

                const text = document.createElement('span');
                text.textContent = `${label} ${sizeText}`;

                item.append(dot, text);
                legendEl.appendChild(item);
            };

            for (const seg of barSegments) {
                appendLegendItem(seg.colorVar, seg.label, formatSize(seg.size));
            }
            if (quota !== null) {
                appendLegendItem(null, t('popup.resource.legendRemaining'), formatSize(remaining), true);
            }

            summaryCard.appendChild(legendEl);
        }

        container.appendChild(summaryCard);

        // 持久化儲存狀態卡片（包含 Safari 7 天清除風險提示與手動請求按鈕）
        const persistenceCard = document.createElement('div');
        persistenceCard.className = 'resource-persistence-card';

        const persistenceHeader = document.createElement('div');
        persistenceHeader.className = 'resource-persistence-header';

        const persistenceLabel = document.createElement('span');
        persistenceLabel.className = 'resource-summary-label';
        persistenceLabel.textContent = t('popup.resource.persistenceLabel');

        const persistenceActions = document.createElement('div');
        persistenceActions.className = 'resource-persistence-actions';

        const statusBadge = document.createElement('span');
        if (!persistStatus.supported) {
            statusBadge.className = 'popup-setting-kb-badge resource-persistence-badge is-warn';
            statusBadge.textContent = t('popup.resource.persistenceUnsupported');
        } else if (persistStatus.persisted) {
            statusBadge.className = 'popup-setting-kb-badge is-custom resource-persistence-badge';
            statusBadge.textContent = t('popup.resource.persistenceEnabled');
        } else {
            statusBadge.className = 'popup-setting-kb-badge resource-persistence-badge is-warn';
            statusBadge.textContent = t('popup.resource.persistenceBestEffort');
        }
        persistenceActions.appendChild(statusBadge);

        if (persistStatus.supported && persistStatus.canPersist && !persistStatus.persisted) {
            const enableBtn = document.createElement('button');
            enableBtn.type = 'button';
            enableBtn.className = 'resource-persistence-enable-btn';
            enableBtn.textContent = t('popup.resource.persistenceEnableBtn');
            enableBtn.addEventListener('click', async () => {
                enableBtn.disabled = true;
                try {
                    const res = await ensurePersistentStorage({ force: true, fromGesture: true });
                    simpleToast({
                        content: res.persisted
                            ? t('popup.resource.persistenceGrantedToast')
                            : t('popup.resource.persistenceDeniedToast'),
                        type: res.persisted ? 'success' : 'warning',
                        timeout: 3200,
                    });
                    if (container.isConnected) {
                        await renderContent(container);
                    }
                } catch (_) {
                    if (container.isConnected) {
                        enableBtn.disabled = false;
                    }
                }
            });
            persistenceActions.appendChild(enableBtn);
        }

        persistenceHeader.append(persistenceLabel, persistenceActions);
        persistenceCard.appendChild(persistenceHeader);

        if (persistStatus.estimate && persistStatus.estimate.quota > 0) {
            const quotaEl = document.createElement('div');
            quotaEl.className = 'resource-persistence-quota';
            quotaEl.textContent = t('popup.resource.persistenceQuota', {
                used: formatSize(persistStatus.estimate.usage),
                quota: formatSize(persistStatus.estimate.quota),
            });
            persistenceCard.appendChild(quotaEl);
        }

        if (persistStatus.supported && !persistStatus.persisted) {
            const hintEl = document.createElement('div');
            hintEl.className = 'resource-persistence-hint';
            hintEl.textContent = persistStatus.isSafari
                ? t('popup.resource.persistenceSafariHint')
                : t('popup.resource.persistenceBrowserHint');
            persistenceCard.appendChild(hintEl);
        }

        container.appendChild(persistenceCard);

        // 下方按類歸類的可展開資源清單
        const listWrapper = document.createElement('div');
        listWrapper.className = 'resource-category-list';

        const createItemRow = (item) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'resource-item-row';
            row.addEventListener('click', () => {
                openItemInNewTab(item.key);
            });

            const itemNameEl = document.createElement('span');
            itemNameEl.className = 'resource-item-key';
            itemNameEl.title = item.key;
            itemNameEl.textContent = item.label;

            const itemSizeEl = document.createElement('span');
            itemSizeEl.className = 'popup-setting-kb-kbd resource-item-size';
            itemSizeEl.textContent = formatSize(item.size);

            row.append(itemNameEl, itemSizeEl);
            return row;
        };

        if (categories.length === 0) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'popup-setting-kb-no-results';
            emptyEl.textContent = t('popup.resource.emptyCache');
            listWrapper.appendChild(emptyEl);
        } else {
            for (const cat of categories) {
                const detailsEl = document.createElement('details');
                detailsEl.className = 'resource-category-group';

                const summaryEl = document.createElement('summary');
                summaryEl.className = 'resource-category-summary';

                const chevronEl = document.createElement('span');
                chevronEl.className = 'resource-category-chevron';
                chevronEl.setAttribute('aria-hidden', 'true');
                chevronEl.textContent = '▸';

                const dotEl = document.createElement('span');
                dotEl.className = 'resource-cat-dot';
                dotEl.style.backgroundColor = cat.colorVar;

                const nameEl = document.createElement('span');
                nameEl.className = 'resource-category-name';
                nameEl.textContent = t(cat.labelKey);

                const countEl = document.createElement('span');
                countEl.className = 'resource-category-count';
                countEl.textContent = t('popup.resource.categoryItemsCount', { count: cat.itemCount });

                const catSizeEl = document.createElement('span');
                catSizeEl.className = 'popup-setting-kb-kbd resource-item-size';
                catSizeEl.textContent = formatSize(cat.totalSize);

                summaryEl.append(chevronEl, dotEl, nameEl, countEl, catSizeEl);
                detailsEl.appendChild(summaryEl);

                const itemsEl = document.createElement('div');
                itemsEl.className = 'resource-category-items';

                if (cat.id === 'projects') {
                    for (const sub of cat.subGroups) {
                        const subDetailsEl = document.createElement('details');
                        subDetailsEl.className = 'resource-sub-group';

                        const subSummaryEl = document.createElement('summary');
                        subSummaryEl.className = 'resource-sub-summary';

                        const subChevronEl = document.createElement('span');
                        subChevronEl.className = 'resource-sub-chevron';
                        subChevronEl.setAttribute('aria-hidden', 'true');
                        subChevronEl.textContent = '▸';

                        const subNameEl = document.createElement('span');
                        subNameEl.className = 'resource-sub-name';
                        subNameEl.title = sub.name;
                        subNameEl.textContent = sub.name;

                        const subCountEl = document.createElement('span');
                        subCountEl.className = 'resource-category-count';
                        subCountEl.textContent = t('popup.resource.categoryItemsCount', { count: sub.items.length });

                        const subSizeEl = document.createElement('span');
                        subSizeEl.className = 'popup-setting-kb-kbd resource-item-size';
                        subSizeEl.textContent = formatSize(sub.totalSize);

                        subSummaryEl.append(subChevronEl, subNameEl, subCountEl, subSizeEl);
                        subDetailsEl.appendChild(subSummaryEl);

                        const subItemsEl = document.createElement('div');
                        subItemsEl.className = 'resource-sub-items';
                        for (const item of sub.items) {
                            subItemsEl.appendChild(createItemRow(item));
                        }

                        subDetailsEl.appendChild(subItemsEl);
                        itemsEl.appendChild(subDetailsEl);
                    }
                    for (const item of cat.standaloneItems) {
                        itemsEl.appendChild(createItemRow(item));
                    }
                } else {
                    for (const item of cat.items) {
                        itemsEl.appendChild(createItemRow(item));
                    }
                }

                detailsEl.appendChild(itemsEl);
                listWrapper.appendChild(detailsEl);
            }
        }

        container.appendChild(listWrapper);
    };

    const container = document.createElement('div');
    container.className = 'resource-manager-modal';

    await renderContent(container);

    function promptReloadAfterClear() {
        popupWindow({
            title: t('popup.resource.cleanCompleteTitle') || '清理完成',
            content: t('popup.resource.cleanCompleteReloadNotice') || '清理完成，請重新整理以完成清理。',
            width: 380,
            unclosable: true,
            mode: 'dialog',
            buttons: [
                {
                    text: t('popup.resource.reloadButton') || '重新整理',
                    onClick: () => {
                        window.location.reload();
                    }
                }
            ]
        });
    }

    popupWindow({
        title: t('popup.resource.title'),
        customContent: container,
        width: 520,
        maxWidth: 600,
        buttons: [
            {
                text: t('popup.resource.clearCache'),
                onClick: () => {
                    popupWindow({
                        title: t('popup.resource.clearOptionsTitle'),
                        width: 380,
                        buttons: [
                            {
                                text: t('popup.resource.clearAll'),
                                onClick: async (optCtx) => {
                                    if (!confirm(t('popup.resource.confirmClearAll'))) return;
                                    try {
                                        await clearStoreKeys();
                                        clearAcceptLog();
                                        try {
                                            localStorage.removeItem('simai_lastProjectId');
                                        } catch {}
                                        await renderContent(container);
                                        optCtx.close();
                                        promptReloadAfterClear();
                                    } catch (e) {
                                        console.error("清除資料失敗:", e);
                                    }
                                }
                            },
                            {
                                text: t('popup.resource.clearChartCache'),
                                onClick: async (optCtx) => {
                                    if (!confirm(t('popup.resource.confirmClearChart'))) return;
                                    try {
                                        await clearStoreKeys(
                                            (key) =>
                                                typeof key === 'string' &&
                                                (key === '__project_list__' ||
                                                    key.startsWith('proj_') ||
                                                    (key.startsWith('simai_') && key !== 'simai_settings'))
                                        );
                                        try {
                                            localStorage.removeItem('simai_lastProjectId');
                                        } catch {}
                                        await renderContent(container);
                                        optCtx.close();
                                        promptReloadAfterClear();
                                    } catch (e) {
                                        console.error("清除譜面失敗:", e);
                                    }
                                }
                            },
                            {
                                text: t('popup.resource.clearAssetCache'),
                                onClick: async (optCtx) => {
                                    if (!confirm(t('popup.resource.confirmClearAsset'))) return;
                                    try {
                                        await clearStoreKeys(key => typeof key === 'string' && (key.startsWith('sfx_cache_') || key.startsWith('img_cache_')));
                                        await renderContent(container);
                                        optCtx.close();
                                        promptReloadAfterClear();
                                    } catch (e) {
                                        console.error("清除素材失敗:", e);
                                    }
                                }
                            }
                        ]
                    });
                }
            }
        ]
    });
}
