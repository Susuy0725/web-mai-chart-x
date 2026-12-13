import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCALES = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'];
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DEFAULT_LOCALES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../locales');

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseKeyPath(keyPath) {
    if (typeof keyPath !== 'string' || keyPath.trim() === '') {
        throw new Error('鍵路徑不可為空');
    }
    const segments = keyPath.split('.');
    for (const seg of segments) {
        if (!seg) {
            throw new Error(`鍵路徑格式無效: "${keyPath}"`);
        }
        if (FORBIDDEN_KEYS.has(seg)) {
            throw new Error(`禁止使用保留鍵名: "${seg}"`);
        }
    }
    return segments;
}

function readLocales(dir) {
    return LOCALES.map((locale) => {
        const filePath = path.join(dir, `${locale}.json`);
        if (!fs.existsSync(filePath)) {
            throw new Error(`找不到語系檔: ${filePath}`);
        }
        const raw = fs.readFileSync(filePath, 'utf8');
        const eol = raw.includes('\r\n') ? '\r\n' : '\n';
        const trailingNewline = raw.endsWith('\n');
        const data = JSON.parse(raw);
        if (!isPlainObject(data)) {
            throw new Error(`語系檔根節點必須為物件: ${filePath}`);
        }
        return { locale, filePath, data, eol, trailingNewline };
    });
}

function writeLocales(entries, dryRun) {
    if (dryRun) return;
    for (const entry of entries) {
        let text = JSON.stringify(entry.data, null, 2);
        if (entry.eol === '\r\n') {
            text = text.replace(/\n/g, '\r\n');
        }
        if (entry.trailingNewline) {
            text += entry.eol;
        }
        fs.writeFileSync(entry.filePath, text, 'utf8');
    }
}

function getNode(root, segments) {
    let cur = root;
    for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i];
        if (!isPlainObject(cur) || !Object.hasOwn(cur, seg)) {
            return { exists: false, parent: null, lastKey: segments[segments.length - 1], value: undefined };
        }
        cur = cur[seg];
    }
    const lastKey = segments[segments.length - 1];
    if (!isPlainObject(cur) || !Object.hasOwn(cur, lastKey)) {
        return { exists: false, parent: isPlainObject(cur) ? cur : null, lastKey, value: undefined };
    }
    return { exists: true, parent: cur, lastKey, value: cur[lastKey] };
}

function resolveOrCreateParent(root, segments) {
    let cur = root;
    for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i];
        if (!Object.hasOwn(cur, seg)) {
            cur[seg] = {};
        } else if (!isPlainObject(cur[seg])) {
            throw new Error(`路徑 "${segments.slice(0, i + 1).join('.')}" 為非物件節點，無法寫入子鍵`);
        }
        cur = cur[seg];
    }
    return { parent: cur, lastKey: segments[segments.length - 1] };
}

function setKeyInParent(parent, key, value, afterKey, allowObjectValue = false) {
    if (!allowObjectValue && typeof value !== 'string') {
        throw new Error(`鍵 "${key}" 的值必須為字串`);
    }
    if (Object.hasOwn(parent, key) && isPlainObject(parent[key]) && !allowObjectValue) {
        throw new Error(`目標鍵 "${key}" 為物件群組，禁止以字串覆寫`);
    }

    if (afterKey !== undefined) {
        if (FORBIDDEN_KEYS.has(afterKey) || !afterKey) {
            throw new Error(`無效的 --after 鍵名: "${afterKey}"`);
        }
        if (!Object.hasOwn(parent, afterKey)) {
            throw new Error(`指定的兄弟鍵 "${afterKey}" 不存在`);
        }
        const entries = Object.entries(parent).filter(([k]) => k !== key);
        const rebuilt = {};
        for (const [k, v] of entries) {
            rebuilt[k] = v;
            if (k === afterKey) {
                rebuilt[key] = value;
            }
        }
        for (const k of Object.keys(parent)) {
            delete parent[k];
        }
        Object.assign(parent, rebuilt);
        return;
    }

    parent[key] = value;
}

function applySetItem(entries, item) {
    const segments = parseKeyPath(item.key);
    if (!isPlainObject(item.values)) {
        throw new Error(`鍵 "${item.key}" 缺少 values 物件`);
    }
    for (const locale of LOCALES) {
        if (typeof item.values[locale] !== 'string') {
            throw new Error(`鍵 "${item.key}" 缺少語系 "${locale}" 的字串譯文`);
        }
    }

    for (const entry of entries) {
        const { parent, lastKey } = resolveOrCreateParent(entry.data, segments);
        setKeyInParent(parent, lastKey, item.values[entry.locale], item.after, false);
    }
}

function handleGet(entries, keyPath) {
    const segments = parseKeyPath(keyPath);
    const results = entries.map((entry) => ({
        locale: entry.locale,
        node: getNode(entry.data, segments),
    }));

    const missing = results.filter((r) => !r.node.exists).map((r) => r.locale);
    if (missing.length > 0) {
        throw new Error(`鍵 "${keyPath}" 在以下語系不存在: ${missing.join(', ')}`);
    }

    const baseVal = results[0].node.value;
    if (isPlainObject(baseVal)) {
        console.log(`群組 "${keyPath}" 包含 ${Object.keys(baseVal).length} 個子鍵：`);
        for (const k of Object.keys(baseVal)) {
            console.log(`  ${k}`);
        }
        return;
    }

    for (const { locale, node } of results) {
        console.log(`${locale}: ${JSON.stringify(node.value)}`);
    }
}

function handleSet(entries, items, dryRun) {
    if (!Array.isArray(items) || items.length === 0) {
        throw new Error('沒有可寫入的翻譯項目');
    }
    for (const item of items) {
        applySetItem(entries, item);
    }
    writeLocales(entries, dryRun);
    const prefix = dryRun ? '[dry-run] 預覽完成' : '已寫入';
    console.log(`${prefix}：共處理 ${items.length} 個鍵值，同步 ${LOCALES.length} 個語系檔。`);
}

function handleRemove(entries, keyPath, dryRun) {
    const segments = parseKeyPath(keyPath);
    const nodes = entries.map((entry) => ({
        entry,
        node: getNode(entry.data, segments),
    }));

    const missing = nodes.filter((n) => !n.node.exists).map((n) => n.entry.locale);
    if (missing.length > 0) {
        throw new Error(`鍵 "${keyPath}" 在以下語系不存在，無法刪除: ${missing.join(', ')}`);
    }

    for (const { node } of nodes) {
        delete node.parent[node.lastKey];
    }
    writeLocales(entries, dryRun);
    const prefix = dryRun ? '[dry-run] 預覽刪除' : '已刪除';
    console.log(`${prefix} "${keyPath}"，同步 ${LOCALES.length} 個語系檔。`);
}

function handleRename(entries, oldKeyPath, newKeyPath, afterKey, dryRun) {
    const oldSegs = parseKeyPath(oldKeyPath);
    const newSegs = parseKeyPath(newKeyPath);

    const oldNodes = entries.map((e) => ({ entry: e, node: getNode(e.data, oldSegs) }));
    const missingOld = oldNodes.filter((n) => !n.node.exists).map((n) => n.entry.locale);
    if (missingOld.length > 0) {
        throw new Error(`來源鍵 "${oldKeyPath}" 在以下語系不存在: ${missingOld.join(', ')}`);
    }

    const newNodes = entries.map((e) => ({ entry: e, node: getNode(e.data, newSegs) }));
    const existingNew = newNodes.filter((n) => n.node.exists).map((n) => n.entry.locale);
    if (existingNew.length > 0) {
        throw new Error(`目標鍵 "${newKeyPath}" 在以下語系已存在: ${existingNew.join(', ')}`);
    }

    const sameParent =
        oldSegs.slice(0, -1).join('.') === newSegs.slice(0, -1).join('.') &&
        afterKey === undefined;

    for (const { entry, node } of oldNodes) {
        const oldVal = node.value;
        if (sameParent) {
            const rebuilt = {};
            const newLast = newSegs[newSegs.length - 1];
            for (const [k, v] of Object.entries(node.parent)) {
                rebuilt[k === node.lastKey ? newLast : k] = v;
            }
            for (const k of Object.keys(node.parent)) {
                delete node.parent[k];
            }
            Object.assign(node.parent, rebuilt);
        } else {
            delete node.parent[node.lastKey];
            const { parent, lastKey } = resolveOrCreateParent(entry.data, newSegs);
            setKeyInParent(parent, lastKey, oldVal, afterKey, true);
        }
    }

    writeLocales(entries, dryRun);
    const prefix = dryRun ? '[dry-run] 預覽更名' : '已更名';
    console.log(`${prefix} "${oldKeyPath}" -> "${newKeyPath}"，同步 ${LOCALES.length} 個語系檔。`);
}

function parseCliArgs(argv) {
    const positionals = [];
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--dry-run' || arg === '--stdin') {
            flags[arg.slice(2)] = true;
        } else if (arg.startsWith('--')) {
            const name = arg.slice(2);
            const next = argv[i + 1];
            if (next === undefined || next.startsWith('--')) {
                throw new Error(`參數 --${name} 缺少數值`);
            }
            flags[name] = next;
            i++;
        } else {
            positionals.push(arg);
        }
    }
    return { positionals, flags };
}

function normalizeBatchPayload(rawText) {
    const parsed = JSON.parse(rawText);
    return Array.isArray(parsed) ? parsed : [parsed];
}

function main() {
    const { positionals, flags } = parseCliArgs(process.argv.slice(2));
    const command = positionals[0];
    if (!command) {
        throw new Error('請指定子指令: get | set | remove | rename');
    }

    const localesDir = flags.dir ? path.resolve(flags.dir) : DEFAULT_LOCALES_DIR;
    const dryRun = Boolean(flags['dry-run']);
    const entries = readLocales(localesDir);

    if (command === 'get') {
        handleGet(entries, positionals[1]);
        return;
    }

    if (command === 'set') {
        let items;
        if (flags.from) {
            const raw = fs.readFileSync(path.resolve(flags.from), 'utf8');
            items = normalizeBatchPayload(raw);
        } else if (flags.stdin) {
            const raw = fs.readFileSync(0, 'utf8');
            items = normalizeBatchPayload(raw);
        } else {
            const key = positionals[1];
            const values = {};
            for (const locale of LOCALES) {
                if (flags[locale] !== undefined) {
                    values[locale] = flags[locale];
                }
            }
            items = [{ key, after: flags.after, values }];
        }
        handleSet(entries, items, dryRun);
        return;
    }

    if (command === 'remove') {
        handleRemove(entries, positionals[1], dryRun);
        return;
    }

    if (command === 'rename') {
        handleRename(entries, positionals[1], positionals[2], flags.after, dryRun);
        return;
    }

    throw new Error(`未知子指令: ${command}`);
}

try {
    main();
} catch (err) {
    console.error(`[i18n-tool] 錯誤: ${err.message}`);
    process.exit(1);
}
