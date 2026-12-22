import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { verifyIconsFontState } from './update-icons-font.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPTS_DIR = path.join(ROOT_DIR, 'Scripts');
const LOCALES_DIR = path.join(ROOT_DIR, 'locales');
const REQUIRED_LOCALES = ['zh-TW.json', 'zh-CN.json', 'en.json', 'ja.json', 'ko.json'];

function walkJsFiles(dir) {
    const results = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...walkJsFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            results.push(fullPath);
        }
    }
    return results;
}

function checkSyntax(files) {
    const errors = [];
    for (const file of files) {
        try {
            execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
        } catch (err) {
            const msg = err.stderr ? err.stderr.toString('utf8').trim() : err.message;
            errors.push(`${path.relative(ROOT_DIR, file)}: ${msg}`);
        }
    }
    return errors;
}

function stripCommentsAndTemplateStrings(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
}

function checkEsmExtensions(files) {
    const errors = [];
    const staticImportRe = /(?:^|[;\n])\s*(?:import|export)\s+(?:[^'"\n;]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
    const dynamicImportRe = /\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
    const validExtRe = /\.(?:js|mjs|cjs|json)(?:[?#].*)?$/;

    for (const file of files) {
        const raw = fs.readFileSync(file, 'utf8');
        const cleaned = stripCommentsAndTemplateStrings(raw);
        const rel = path.relative(ROOT_DIR, file);

        for (const re of [staticImportRe, dynamicImportRe]) {
            re.lastIndex = 0;
            let match;
            while ((match = re.exec(cleaned)) !== null) {
                const specifier = match[1];
                if (!validExtRe.test(specifier)) {
                    errors.push(`${rel}: 相對路徑缺少副檔名 "${specifier}"`);
                }
            }
        }
    }
    return errors;
}

function checkLayering(files) {
    const errors = [];
    const pageImportRe = /(?:\bfrom\s+|\bimport\s*\(?\s*)['"](?:\.\.\/)+_(?:play|test)\//;

    for (const file of files) {
        const cleaned = stripCommentsAndTemplateStrings(fs.readFileSync(file, 'utf8'));
        if (pageImportRe.test(cleaned)) {
            errors.push(`${path.relative(ROOT_DIR, file)}: Scripts/ 不得匯入頁面目錄 (_play、_test)`);
        }
    }
    return errors;
}

const HOST_MODULES = [
    'Scripts/i18n.js', 'Scripts/indexDB.js', 'Scripts/audioManager.js', 'Scripts/helper.js',
    'Scripts/main.js', 'Scripts/renderer.js', 'Scripts/core/appContext.js', 'Scripts/core/eventBus.js',
    'Scripts/core/renderOverlayRegistry.js', 'Scripts/core/panelLayout.js', 'Scripts/modals/', 'Scripts/features/',
];

/**
 * 可供外部匯入的模組入口。整張相依圖都必須遵守分層：
 *   engine（判定，不認識渲染器）← render（圓盤渲染）← 網站介面層
 */
const MODULE_ENTRIES = [
    {
        name: '引擎出口',
        entry: 'Scripts/engine/index.js',
        forbidden: [...HOST_MODULES, 'Scripts/render/'],
        forbiddenIdentifiers: /\brenderer\b/,
    },
    {
        name: '渲染出口',
        entry: 'Scripts/render/index.js',
        forbidden: HOST_MODULES,
        forbiddenIdentifiers: null,
    },
];

/**
 * 模組入口的相依圖不得觸及介面層，引擎亦不得引用渲染器，確保可獨立於宿主使用
 */
function checkModuleIsolation() {
    const errors = [];
    const importRe = /(?:\bfrom\s+|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
    const toRel = (file) => path.relative(ROOT_DIR, file).split(path.sep).join('/');

    for (const { name, entry, forbidden, forbiddenIdentifiers } of MODULE_ENTRIES) {
        const visited = new Map();
        const stack = [[path.join(ROOT_DIR, entry), null]];
        while (stack.length > 0) {
            const [file, parent] = stack.pop();
            if (visited.has(file)) continue;
            visited.set(file, parent);
            const rel = toRel(file);
            if (forbidden.some((p) => rel === p || (p.endsWith('/') && rel.startsWith(p)))) {
                const chain = [];
                for (let cur = file; cur; cur = visited.get(cur)) chain.unshift(toRel(cur));
                errors.push(`${name}不得相依 ${rel}：${chain.join(' → ')}`);
                continue;
            }
            if (!fs.existsSync(file)) {
                errors.push(`${name}相依的檔案不存在：${rel}`);
                continue;
            }
            const cleaned = stripCommentsAndTemplateStrings(fs.readFileSync(file, 'utf8'));
            const identifier = forbiddenIdentifiers?.exec(cleaned.replace(/\s\/\/.*$/gm, ''));
            if (identifier) {
                errors.push(`${rel}: ${name}的模組不得使用 "${identifier[0]}"，請改由參數或 effects 回報`);
            }
            for (const match of cleaned.matchAll(importRe)) {
                stack.push([path.resolve(path.dirname(file), match[1]), file]);
            }
        }
    }
    return errors;
}

function flattenKeys(obj, prefix = '') {
    const keys = new Set();
    for (const [k, v] of Object.entries(obj)) {
        const nextKey = prefix ? `${prefix}.${k}` : k;
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
            for (const child of flattenKeys(v, nextKey)) {
                keys.add(child);
            }
        } else {
            keys.add(nextKey);
        }
    }
    return keys;
}

function checkLocales() {
    const errors = [];
    const maps = new Map();

    for (const file of REQUIRED_LOCALES) {
        const fullPath = path.join(LOCALES_DIR, file);
        if (!fs.existsSync(fullPath)) {
            errors.push(`缺少語系檔: locales/${file}`);
            continue;
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
            maps.set(file, flattenKeys(parsed));
        } catch (err) {
            errors.push(`locales/${file} JSON 解析失敗: ${err.message}`);
        }
    }

    const base = maps.get('zh-TW.json');
    if (!base) return errors;

    for (const [file, keys] of maps.entries()) {
        if (file === 'zh-TW.json') continue;
        const missing = [...base].filter((k) => !keys.has(k));
        const extra = [...keys].filter((k) => !base.has(k));
        if (missing.length > 0) {
            errors.push(`locales/${file} 缺少 ${missing.length} 個鍵值（例如: ${missing.slice(0, 5).join(', ')}）`);
        }
        if (extra.length > 0) {
            errors.push(`locales/${file} 多出 ${extra.length} 個鍵值（例如: ${extra.slice(0, 5).join(', ')}）`);
        }
    }
    return errors;
}

function checkSwGuards() {
    const errors = [];
    const swPath = path.join(ROOT_DIR, 'sw.js');
    const swMgrPath = path.join(SCRIPTS_DIR, 'core', 'swManager.js');

    if (!fs.existsSync(swPath)) {
        errors.push('缺少 sw.js');
    } else {
        const swText = fs.readFileSync(swPath, 'utf8');
        if (!/self\.registration\.active/.test(swText)) {
            errors.push('sw.js 缺少 self.registration.active 雙層守衛判定');
        }
    }

    if (!fs.existsSync(swMgrPath)) {
        errors.push('缺少 Scripts/core/swManager.js');
    } else {
        const swMgrText = fs.readFileSync(swMgrPath, 'utf8');
        if (!/navigator\.serviceWorker\.controller/.test(swMgrText)) {
            errors.push('Scripts/core/swManager.js 缺少 navigator.serviceWorker.controller 雙層守衛判定');
        }
        if (!/!\s*hasExistingController/.test(swMgrText)) {
            errors.push('Scripts/core/swManager.js 缺少初次安裝靜默快取守衛');
        }
    }
    return errors;
}

function checkMaterialIcons() {
    const errors = [];
    const state = verifyIconsFontState(ROOT_DIR);
    if (!state.fontExists || !state.fontValid) {
        errors.push('Fonts/MaterialSymbolsOutlined.woff2 遺失或格式無效，請執行 node .github/scripts/update-icons-font.mjs');
    } else if (state.missingInRendered.length > 0) {
        errors.push(
            `本機圖示字體缺少圖示（${state.missingInRendered.join(', ')}），請執行 node .github/scripts/update-icons-font.mjs`
        );
    }
    return errors;
}

function checkFeatureFlags() {
    const errors = [];
    const warnings = [];
    const registryPath = path.join(SCRIPTS_DIR, 'core', 'featureFlags.js');
    // 只求值註冊表陣列，不執行整個模組（它依賴瀏覽器環境）
    const registrySource = stripCommentsAndTemplateStrings(fs.readFileSync(registryPath, 'utf8'));
    const literal = registrySource.match(/FEATURE_FLAGS\s*=\s*Object\.freeze\((\[[\s\S]*?\])\);/);
    if (!literal) return { errors: ['Scripts/core/featureFlags.js: 找不到 FEATURE_FLAGS 註冊表'], warnings };
    const FEATURE_FLAGS = vm.runInNewContext(literal[1]);

    const playDir = path.join(ROOT_DIR, '_play');
    const playFiles = fs.readdirSync(playDir)
        .filter((name) => name.endsWith('.js') || name.endsWith('.html'))
        .map((name) => path.join(playDir, name));
    const targets = [...walkJsFiles(SCRIPTS_DIR), ...playFiles, path.join(ROOT_DIR, 'index.html')];
    const usageRes = [
        /\bisFeatureEnabled\(\s*['"`]([\w-]+)['"`]/g,
        /\bdata-feature\s*=\s*\\?['"]([\w-]+)/g,
        /\bdataset\.feature\s*=\s*['"`]([\w-]+)['"`]/g,
    ];

    const registered = new Set(FEATURE_FLAGS.map((flag) => flag.id));
    const used = new Set();
    for (const file of targets) {
        const cleaned = stripCommentsAndTemplateStrings(fs.readFileSync(file, 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
        for (const re of usageRes) {
            for (const [, id] of cleaned.matchAll(re)) {
                used.add(id);
                if (!registered.has(id)) {
                    errors.push(`${path.relative(ROOT_DIR, file)}: 使用了未註冊的功能旗標 "${id}"`);
                }
            }
        }
    }

    // 以本地日期比較，格式固定為 YYYY-MM-DD
    const today = new Date().toLocaleDateString('sv-SE');
    for (const { id, expires } of FEATURE_FLAGS) {
        if (!used.has(id)) errors.push(`功能旗標 "${id}" 已註冊但沒有任何地方使用`);
        if (expires && expires < today) {
            warnings.push(`功能旗標 "${id}" 已超過預定日期 ${expires}，請決定畢業或移除`);
        }
    }
    return { errors, warnings };
}

const featureFlagResult = checkFeatureFlags();
for (const line of featureFlagResult.warnings) {
    console.warn(`[check-repo] 提醒：${line}`);
}

const scriptFiles = walkJsFiles(SCRIPTS_DIR);
const syntaxFiles = [...scriptFiles, path.join(ROOT_DIR, 'sw.js')];

const failures = [
    ...checkSyntax(syntaxFiles),
    ...checkEsmExtensions(scriptFiles),
    ...checkLayering(scriptFiles),
    ...checkModuleIsolation(),
    ...checkLocales(),
    ...checkSwGuards(),
    ...checkMaterialIcons(),
    ...featureFlagResult.errors,
];

if (failures.length > 0) {
    console.error(`[check-repo] 檢查失敗，共 ${failures.length} 項問題：`);
    for (const line of failures) {
        console.error(`  - ${line}`);
    }
    process.exit(1);
}

console.log(
    `[check-repo] 全部通過：語法 ${syntaxFiles.length} 檔、ESM 相對路徑 ${scriptFiles.length} 檔、語系 ${REQUIRED_LOCALES.length} 檔、Service Worker 雙層守衛正常、引擎與渲染出口分層正常。`
);
