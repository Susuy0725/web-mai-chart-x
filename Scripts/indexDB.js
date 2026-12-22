// 初始化資料庫
console.log("[IndexDB] 正在初始化 IndexedDB...");
const dbName = "SimaiEditorDB";
const storeName = "editorState";

let _dbPromise = null;
let _persistAttemptPromise = null;
let _persistGranted = null;
let _gestureHookInstalled = false;
let _autoPersistAttempted = false;

/**
 * 偵測目前是否為 Safari 瀏覽器（包含 macOS / iOS / iPadOS Safari）
 * @returns {boolean}
 */
export function isSafariBrowser() {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIOSDevice = /iP(ad|hone|od)/i.test(ua) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIOSDevice) {
        return !/(CriOS|FxiOS|EdgiOS|OPiOS)/i.test(ua);
    }
    return /Safari/i.test(ua) && !/(Chrome|Chromium|CriOS|Edg|EdgA|EdgiOS|Firefox|FxiOS|OPR|Opera|Android)/i.test(ua);
}

/**
 * 偵測是否為 WebKit 引擎（包含 Safari 以及所有 iOS / iPadOS 瀏覽器，皆共用 WebKit IndexedDB 實作）
 * @returns {boolean}
 */
function isWebKitEngine() {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIOSDevice = /iP(ad|hone|od)/i.test(ua) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return isIOSDevice || isSafariBrowser();
}

/**
 * 偵測是否為已安裝的主畫面 / Dock PWA（Standalone 模式）
 * @returns {boolean}
 */
export function isStandalonePWA() {
    try {
        if (typeof navigator !== 'undefined' && navigator.standalone === true) return true;
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            return Boolean(
                window.matchMedia('(display-mode: standalone)')?.matches ||
                window.matchMedia('(display-mode: fullscreen)')?.matches
            );
        }
    } catch (_) { }
    return false;
}

function getNavigatorStorage() {
    try {
        if (typeof navigator !== 'undefined' && navigator.storage) {
            return navigator.storage;
        }
    } catch (_) { }
    return null;
}

function withTimeout(promise, ms = 3000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Storage operation timed out')), ms);
        Promise.resolve(promise).then(
            (val) => { clearTimeout(timer); resolve(val); },
            (err) => { clearTimeout(timer); reject(err); }
        );
    });
}

function installPersistGestureHook() {
    if (_gestureHookInstalled || typeof window === 'undefined') return;
    _gestureHookInstalled = true;

    const events = ['click', 'touchend', 'keydown'];
    const cleanup = () => {
        for (const ev of events) {
            window.removeEventListener(ev, onFirstGesture, true);
        }
    };

    const onFirstGesture = () => {
        cleanup();
        _autoPersistAttempted = true;
        ensurePersistentStorage({ fromGesture: true }).catch(() => { });
    };

    for (const ev of events) {
        window.addEventListener(ev, onFirstGesture, { capture: true, passive: true });
    }
}

/**
 * 向瀏覽器請求 IndexedDB / Storage 持久化儲存 (navigator.storage.persist)
 * 適用於所有支援 Storage Manager API 的瀏覽器（Chrome / Edge / Firefox / Safari），
 * 防止瀏覽器在儲存空間吃緊或 Safari 7 天未開啟網站時自動清除本機資料。
 * @param {{ force?: boolean, fromGesture?: boolean }} [options={}]
 * @returns {Promise<{ supported: boolean, persisted: boolean, alreadyPersisted?: boolean, isSafari: boolean, isStandalone: boolean }>}
 */
export async function ensurePersistentStorage(options = {}) {
    const { force = false, fromGesture = false } = options;
    const isSafari = isSafariBrowser();
    const isStandalone = isStandalonePWA();
    const storage = getNavigatorStorage();

    if (!storage || typeof storage.persist !== 'function') {
        return { supported: false, persisted: false, isSafari, isStandalone };
    }

    if (_persistGranted === true && !force) {
        return { supported: true, persisted: true, alreadyPersisted: true, isSafari, isStandalone };
    }

    if (_persistAttemptPromise && !force) {
        return _persistAttemptPromise;
    }

    const attempt = (async () => {
        try {
            if (fromGesture) {
                _autoPersistAttempted = true;
            }

            // 僅在非互動啟動時先查詢 persisted()；互動手勢觸發時直接同步呼叫 storage.persist() 以保留瀏覽器使用者手勢授權
            if (!fromGesture && typeof storage.persisted === 'function') {
                const already = await withTimeout(storage.persisted(), 2500).catch(() => false);
                if (already) {
                    _persistGranted = true;
                    return { supported: true, persisted: true, alreadyPersisted: true, isSafari, isStandalone };
                }
            }

            // 不對 storage.persist() 套用短逾時，避免 Firefox 等瀏覽器彈出權限確認對話框時被誤判為失敗
            const granted = Boolean(await storage.persist());
            _persistGranted = granted;

            if (granted) {
                console.log('[IndexDB] 已啟用持久化儲存 (navigator.storage.persist = true)');
            } else {
                console.info(`[IndexDB] 瀏覽器暫未授與持久化儲存${isSafari ? '（Safari 可能需使用者互動或加入主畫面）' : '（部分瀏覽器需在使用者互動後或安裝 PWA／加入書籤後授與）'}`);
                if (!fromGesture && !_autoPersistAttempted) {
                    installPersistGestureHook();
                }
            }

            return { supported: true, persisted: granted, alreadyPersisted: false, isSafari, isStandalone };
        } catch (err) {
            console.warn('[IndexDB] 請求持久化儲存時發生例外:', err);
            if (!fromGesture && !_autoPersistAttempted) {
                installPersistGestureHook();
            }
            return { supported: true, persisted: false, isSafari, isStandalone };
        } finally {
            if (_persistAttemptPromise === attempt) {
                _persistAttemptPromise = null;
            }
        }
    })();

    _persistAttemptPromise = attempt;
    return attempt;
}

/**
 * 查詢目前儲存空間持久化狀態與配額估算
 * @returns {Promise<{ supported: boolean, persisted: boolean, canPersist: boolean, estimate: { usage: number, quota: number } | null, isSafari: boolean, isStandalone: boolean }>}
 */
export async function getStoragePersistenceStatus() {
    const isSafari = isSafariBrowser();
    const isStandalone = isStandalonePWA();
    const storage = getNavigatorStorage();

    if (!storage) {
        return { supported: false, persisted: false, canPersist: false, estimate: null, isSafari, isStandalone };
    }

    const canPersist = typeof storage.persist === 'function';
    let persisted = _persistGranted === true;
    if (typeof storage.persisted === 'function') {
        try {
            persisted = Boolean(await withTimeout(storage.persisted(), 2500));
            _persistGranted = persisted;
        } catch (_) { }
    }

    let estimate = null;
    if (typeof storage.estimate === 'function') {
        try {
            const est = await withTimeout(storage.estimate(), 2500);
            if (est && typeof est.usage === 'number' && typeof est.quota === 'number') {
                estimate = { usage: est.usage, quota: est.quota };
            }
        } catch (_) { }
    }

    return {
        supported: typeof storage.persisted === 'function' || canPersist,
        persisted,
        canPersist,
        estimate,
        isSafari,
        isStandalone,
    };
}

function maybeRequestPersistenceOnWrite() {
    if (_persistGranted === true || _autoPersistAttempted) return;
    if (typeof navigator !== 'undefined' && navigator.userActivation?.isActive) {
        _autoPersistAttempted = true;
        ensurePersistentStorage({ fromGesture: true }).catch(() => { });
    }
}

// ============================================================
// Safari Blob / File 安全序列化與還原層
// ============================================================

function isSerializedBlobRecord(value) {
    return Boolean(
        value &&
        typeof value === 'object' &&
        value.__wmcxBlob === true &&
        (value.buffer instanceof ArrayBuffer || ArrayBuffer.isView(value.buffer))
    );
}

async function serializeBlobToRecord(blob) {
    const buffer = await blob.arrayBuffer();
    return {
        __wmcxBlob: true,
        buffer,
        type: blob.type || '',
        name: typeof blob.name === 'string' && blob.name.length > 0 ? blob.name : null,
        lastModified: typeof blob.lastModified === 'number' ? blob.lastModified : Date.now(),
    };
}

function deserializeValueFromIDB(value) {
    if (!isSerializedBlobRecord(value)) {
        return value;
    }
    const rawBuffer = value.buffer instanceof ArrayBuffer
        ? value.buffer
        : value.buffer.buffer.slice(value.buffer.byteOffset, value.buffer.byteOffset + value.buffer.byteLength);
    const type = typeof value.type === 'string' ? value.type : '';
    if (typeof value.name === 'string' && value.name.length > 0 && typeof File === 'function') {
        try {
            return new File([rawBuffer], value.name, {
                type,
                lastModified: typeof value.lastModified === 'number' ? value.lastModified : Date.now(),
            });
        } catch (_) { }
    }
    return new Blob([rawBuffer], { type });
}

function isBlobCloneError(err) {
    if (!err) return false;
    const name = String(err.name || '');
    const msg = String(err.message || err);
    return name === 'DataCloneError' ||
        name === 'UnknownError' ||
        /Blob|File/i.test(msg);
}

function isStaleConnectionError(err) {
    if (!err) return false;
    const name = String(err.name || '');
    const msg = String(err.message || err);
    return name === 'InvalidStateError' ||
        /closing|closed|database connection/i.test(msg);
}

function isQuotaExceededError(err) {
    if (!err) return false;
    const name = String(err.name || '');
    const msg = String(err.message || err);
    return name === 'QuotaExceededError' || /quota/i.test(msg);
}

function notifyQuotaExceeded(key, error) {
    try {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent('wmc:storage-quota-exceeded', { detail: { key, error } }));
        }
    } catch (_) { }
}

function invalidateDBConnection(db = null) {
    if (db) {
        try { db.close(); } catch (_) { }
    }
    _dbPromise = null;
}

openDB().then(() => {
    console.log("[IndexDB] IndexedDB 初始化完成");
    ensurePersistentStorage().catch(() => { });
}).catch((error) => {
    console.error("[IndexDB] IndexedDB 初始化失敗:", error);
});

function _openDBInternal() {
    return new Promise((resolve, reject) => {
        // 先用不帶版本號的 open 取得目前 DB，若發現缺少 objectStore 再進行升級
        const request = indexedDB.open(dbName);

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(storeName)) {
                db.createObjectStore(storeName);
            }
        };

        request.onsuccess = () => {
            const db = request.result;
            if (db.objectStoreNames.contains(storeName)) {
                resolve(db);
                return;
            }

            // 如果目前 DB 沒有我們要的 store，關閉並用更高版本觸發 onupgradeneeded
            const newVersion = db.version + 1;
            db.close();
            const upgradeReq = indexedDB.open(dbName, newVersion);

            upgradeReq.onupgradeneeded = () => {
                const upgradeDb = upgradeReq.result;
                if (!upgradeDb.objectStoreNames.contains(storeName)) {
                    upgradeDb.createObjectStore(storeName);
                }
            };

            upgradeReq.onsuccess = () => resolve(upgradeReq.result);
            upgradeReq.onerror = () => reject(upgradeReq.error);
        };

        request.onerror = () => reject(request.error);
    });
}

export function openDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = _openDBInternal().then((db) => {
        db.onversionchange = () => {
            try { db.close(); } catch (_) { }
            _dbPromise = null;
        };
        db.onclose = () => {
            _dbPromise = null;
        };
        return db;
    }).catch((e) => {
        _dbPromise = null;
        throw e;
    });
    return _dbPromise;
}

async function withDBRetry(fn) {
    let db = null;
    try {
        db = await openDB();
        return await fn(db);
    } catch (err) {
        if (isStaleConnectionError(err)) {
            invalidateDBConnection(db);
            db = await openDB();
            return await fn(db);
        }
        throw err;
    }
}

// 讀取資料
export async function idbGet(key) {
    try {
        const raw = await withDBRetry((db) => new Promise((resolve, reject) => {
            try {
                const transaction = db.transaction(storeName, "readonly");
                const request = transaction.objectStore(storeName).get(key);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => {
                    console.warn("[IndexDB] idbGet request error:", request.error);
                    resolve(null);
                };
                transaction.onabort = () => resolve(null);
            } catch (e) {
                reject(e);
            }
        }));
        return deserializeValueFromIDB(raw);
    } catch (e) {
        console.warn("[IndexDB] idbGet failed:", e);
        return null;
    }
}

async function putRecordInStore(key, storedValue) {
    return await withDBRetry((db) => new Promise((resolve, reject) => {
        let settled = false;
        let requestError = null;
        const finishResolve = () => {
            if (!settled) { settled = true; resolve(true); }
        };
        const finishReject = (err) => {
            if (!settled) { settled = true; reject(err || requestError || new Error('IndexedDB put failed')); }
        };
        try {
            const transaction = db.transaction(storeName, "readwrite");
            transaction.oncomplete = finishResolve;
            transaction.onabort = () => finishReject(transaction.error || requestError || new Error('Transaction aborted'));
            transaction.onerror = () => finishReject(transaction.error || requestError || new Error('Transaction error'));

            const request = transaction.objectStore(storeName).put(storedValue, key);
            request.onerror = () => {
                requestError = request.error;
                if (request.error && isBlobCloneError(request.error)) {
                    finishReject(request.error);
                }
            };
        } catch (e) {
            finishReject(e);
        }
    }));
}

// 寫入資料
export async function idbSet(key, value) {
    maybeRequestPersistenceOnWrite();
    try {
        let storedValue = value;
        const isBlob = typeof Blob !== 'undefined' && value instanceof Blob;
        // WebKit (Safari 與所有 iOS 瀏覽器) 直接寫入 File/Blob 至 IndexedDB 常出現 DataCloneError 或重啟後無法讀取，預先轉為 ArrayBuffer 封裝
        if (isBlob && isWebKitEngine()) {
            storedValue = await serializeBlobToRecord(value);
        }

        try {
            return await putRecordInStore(key, storedValue);
        } catch (err) {
            if (isBlob && storedValue === value && isBlobCloneError(err)) {
                const fallbackRecord = await serializeBlobToRecord(value);
                return await putRecordInStore(key, fallbackRecord);
            }
            throw err;
        }
    } catch (e) {
        if (isQuotaExceededError(e)) {
            console.warn("[IndexDB] 儲存空間配額已滿 (QuotaExceededError):", key, e);
            notifyQuotaExceeded(key, e);
        } else {
            console.warn("[IndexDB] idbSet failed:", e);
        }
        return false;
    }
}

// 刪除資料
export async function idbDelete(key) {
    try {
        return await withDBRetry((db) => new Promise((resolve, reject) => {
            let settled = false;
            let requestError = null;
            const finishResolve = () => {
                if (!settled) { settled = true; resolve(true); }
            };
            const finishReject = (err) => {
                if (!settled) { settled = true; reject(err || requestError || new Error('IndexedDB delete failed')); }
            };
            try {
                const transaction = db.transaction(storeName, "readwrite");
                transaction.oncomplete = finishResolve;
                transaction.onabort = () => finishReject(transaction.error || requestError);
                transaction.onerror = () => finishReject(transaction.error || requestError);
                const request = transaction.objectStore(storeName).delete(key);
                request.onerror = () => {
                    requestError = request.error;
                    console.warn("[IndexDB] idbDelete request error:", request.error);
                };
            } catch (e) {
                finishReject(e);
            }
        }));
    } catch (e) {
        console.warn("[IndexDB] idbDelete failed:", e);
        return false;
    }
}

// ============================================================
// 專案管理層 (Project Management Layer)
// ============================================================

const PROJECT_LIST_KEY = '__project_list__';

/**
 * 在單一讀寫交易內讀取、修改並寫回專案清單。
 * 讀寫不可拆成兩個交易：其他分頁可能在中間寫入，讀取失敗也會被當成空清單寫回，兩者都會遺失其他專案。
 * @param {(list: Array, store: IDBObjectStore) => any} mutate - 同步修改清單，可一併寫入同交易的其他鍵值；回傳 false 表示清單不需寫回
 * @returns {Promise<any>} 交易完成後回傳 mutate 的結果，失敗時整筆復原並拋出錯誤
 */
async function mutateProjectList(mutate) {
    const run = (db) => new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        let result;
        let failure = null;

        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure || tx.error || new Error('Project list transaction aborted'));

        const request = store.get(PROJECT_LIST_KEY);
        request.onsuccess = () => {
            try {
                const list = Array.isArray(request.result) ? request.result : [];
                result = mutate(list, store);
                if (result !== false) store.put(list, PROJECT_LIST_KEY);
            } catch (e) {
                failure = e;
                tx.abort();
            }
        };
    });

    try {
        return await withDBRetry(run);
    } catch (err) {
        if (isQuotaExceededError(err)) notifyQuotaExceeded(PROJECT_LIST_KEY, err);
        throw err;
    }
}

// 專案命名空間下的 key：proj_{projectId}_{key}
function projKey(projectId, key) {
    return `proj_${projectId}_${key}`;
}

/**
 * 讀取專案專屬資料
 */
export function idbGetProject(projectId, key) {
    return idbGet(projKey(projectId, key));
}

/**
 * 寫入專案專屬資料
 */
export function idbSetProject(projectId, key, value) {
    return idbSet(projKey(projectId, key), value);
}

/**
 * 產生唯一的專案 ID（時間戳 base36 + 隨機碼）
 */
function generateProjectId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/**
 * 取得所有專案的 metadata 清單
 * @returns {Promise<Array<{id: string, name: string, createdAt: number, updatedAt: number}>>}
 */
export async function projectList() {
    const list = await idbGet(PROJECT_LIST_KEY);
    return Array.isArray(list) ? list : [];
}

/**
 * 建立新專案
 * @param {string} name - 專案名稱
 * @returns {Promise<string>} 新專案的 ID
 */
export async function projectCreate(name = '未命名專案') {
    const id = generateProjectId();
    const now = Date.now();
    await mutateProjectList((list) => {
        list.push({ id, name, createdAt: now, updatedAt: now });
    });
    console.log(`[Project] 已建立專案: "${name}" (${id})`);
    return id;
}

async function prepareAssetsForIDB(assets, forceSerializeBlobs = false) {
    const prepared = {};
    const useBlobSerialization = forceSerializeBlobs || isWebKitEngine();
    for (const [key, value] of Object.entries(assets || {})) {
        if (useBlobSerialization && typeof Blob !== 'undefined' && value instanceof Blob) {
            prepared[key] = await serializeBlobToRecord(value);
        } else {
            prepared[key] = value;
        }
    }
    return prepared;
}

// 專案的譜面與素材內容。拍號、雲端關聯等專案設定不屬於內容，整組覆寫時予以保留
const PROJECT_CONTENT_KEYS = ['maidata', 'now_difficulty', 'timeControl', 'resource_bgm', 'background_image', 'background_video'];

/**
 * 譜面資料是否含有使用者填寫的內容，包含譜面與歌曲資訊
 */
export function hasMaidataContent(maidata) {
    return Object.entries(maidata || {}).some(([key, value]) =>
        key === 'first' ? Boolean(Number(value)) : String(value ?? '').trim() !== '');
}

/**
 * 專案在資料庫中是否已有譜面或素材。讀取失敗時拋出錯誤，不會與沒有內容混淆
 * @param {string} projectId
 * @returns {Promise<boolean>}
 */
export function projectHasContent(projectId) {
    return withDBRetry((db) => new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const maidata = store.get(projKey(projectId, 'maidata'));
        const assets = ['resource_bgm', 'background_image', 'background_video'].map(key => store.get(projKey(projectId, key)));
        tx.oncomplete = () => resolve(hasMaidataContent(maidata.result) || assets.some(request => Boolean(request.result)));
        tx.onabort = () => reject(tx.error || new Error('Project content transaction aborted'));
    }));
}

/**
 * 建立或覆寫專案的唯一入口：內容與專案清單項目寫入同一筆交易，成功則全部生效，失敗則維持原狀
 * @param {string|null} targetId - 要覆寫的專案 ID，null 表示建立新專案
 * @param {string} name - 專案名稱
 * @param {Object} contents - 專案鍵值
 * @param {Object} [options] - 僅於覆寫既有專案時有作用
 * @param {boolean} [options.replaceMissing=false] - 是否清空 contents 未提供的內容
 * @param {boolean} [options.rename=replaceMissing] - 是否一併更新名稱
 * @returns {Promise<string>} 寫入的專案 ID
 */
export async function storeImportedProject(targetId, name, contents, { replaceMissing = false, rename = replaceMissing } = {}) {
    maybeRequestPersistenceOnWrite();
    const projectId = targetId || generateProjectId();
    const assets = { ...contents };
    if (targetId && replaceMissing) {
        for (const key of PROJECT_CONTENT_KEYS) assets[key] ??= null;
    }

    const writeAll = async (forceSerializeBlobs) => {
        const entries = Object.entries(await prepareAssetsForIDB(assets, forceSerializeBlobs));
        await mutateProjectList((list, store) => {
            const now = Date.now();
            if (targetId) {
                const project = list.find(item => item.id === targetId);
                if (!project) throw new Error(`找不到要覆寫的專案：${targetId}`);
                project.updatedAt = now;
                if (rename) project.name = name;
            } else {
                list.push({ id: projectId, name, createdAt: now, updatedAt: now });
            }
            for (const [key, value] of entries) {
                store.put(value, projKey(projectId, key));
            }
        });
    };

    try {
        await writeAll(false);
    } catch (err) {
        if (isWebKitEngine() || !isBlobCloneError(err)) throw err;
        await writeAll(true);
    }
    return projectId;
}

/**
 * 刪除專案（清除其所有 key 與 metadata）
 * @param {string} projectId
 */
export async function projectDelete(projectId) {
    await mutateProjectList((list, store) => {
        const index = list.findIndex(p => p.id === projectId);
        if (index >= 0) list.splice(index, 1);
        const prefix = projKey(projectId, '');
        store.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
    });
    console.log(`[Project] 已刪除專案: ${projectId}`);
}

/**
 * 重新命名專案
 */
export async function projectRename(projectId, newName) {
    await mutateProjectList((list) => {
        const project = list.find(p => p.id === projectId);
        if (!project) return false;
        project.name = newName;
        project.updatedAt = Date.now();
    });
    console.log(`[Project] 專案重新命名為: "${newName}"`);
}

/**
 * 更新專案的 updatedAt 時間戳
 */
export async function projectTouch(projectId) {
    await mutateProjectList((list) => {
        const project = list.find(p => p.id === projectId);
        if (!project) return false;
        project.updatedAt = Date.now();
    });
}

/**
 * 更新專案名稱（通常在 saveMaidata 時一併呼叫）
 */
export async function projectUpdateName(projectId, name) {
    if (!name) return;
    await mutateProjectList((list) => {
        const project = list.find(p => p.id === projectId);
        if (!project || project.name === name) return false;
        project.name = name;
        project.updatedAt = Date.now();
    });
}

/**
 * 從舊版 simai_* key 遷移至專案系統
 * 只在首次升級時執行一次
 * @returns {Promise<string|null>} 遷移後的專案 ID，若無需遷移則回傳 null
 */
export async function migrateFromLegacy(existingList = null) {
    // 如果已經有專案清單了，代表已遷移過或已在新系統
    const list = existingList || await projectList();
    if (list.length > 0) return null;

    // 平行檢查是否存在舊 key (Promise.all 替代序列 await)
    const [
        legacyMaidata,
        legacyBgm,
        legacyBg,
        legacyBgVideo,
        legacyDiff,
        legacyTime,
        legacyReady,
        legacyHide
    ] = await Promise.all([
        idbGet('simai_maidata'),
        idbGet('simai_resource_bgm'),
        idbGet('simai_background_image'),
        idbGet('simai_background_video'),
        idbGet('simai_now_difficulty'),
        idbGet('simai_timeControl'),
        idbGet('simai_ready_beat'),
        idbGet('simai_hide_editor'),
    ]);

    const hasLegacy = legacyMaidata || legacyBgm || legacyBg || legacyBgVideo;

    if (!hasLegacy) {
        // 沒有任何舊資料，不需要遷移
        return null;
    }

    console.log("[Project] 偵測到舊版資料，正在遷移...");

    // 將舊 key 搬到新命名空間
    const contents = Object.fromEntries(Object.entries({
        maidata: legacyMaidata,
        resource_bgm: legacyBgm,
        background_image: legacyBg,
        background_video: legacyBgVideo,
        now_difficulty: legacyDiff,
        timeControl: legacyTime,
        ready_beat: legacyReady,
        hide_editor: legacyHide,
    }).filter(([, value]) => value !== undefined && value !== null));
    const projectName = (legacyMaidata && legacyMaidata.title) || '預設專案';
    const projectId = await storeImportedProject(null, projectName, contents);

    console.log(`[Project] 遷移完成，已建立專案 "${projectName}" (${projectId})`);
    return projectId;
}

/**
 * 輔助函數：清理 IndexedDB editorState 中的特定資料或全部資料
 * @param {Function} [filterFn] - 過濾鍵值的函式，未傳入則 clear 全部
 * @returns {Promise<number>} 刪除的筆數
 */
export async function clearEditorStateKeys(filterFn) {
    const db = await openDB();
    const transaction = db.transaction("editorState", "readwrite");
    const store = transaction.objectStore("editorState");

    let deleteCount = 0;

    if (!filterFn) {
        store.clear();
    } else {
        const keys = await new Promise((resolve, reject) => {
            const req = store.getAllKeys();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });

        for (const key of keys) {
            if (filterFn(key)) {
                store.delete(key);
                deleteCount++;
            }
        }
    }

    await new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = (err) => reject(err);
    });

    return deleteCount;
}
