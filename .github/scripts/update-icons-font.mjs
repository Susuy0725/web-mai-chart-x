import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHROME_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const AXES_SPEC = 'opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200';

function walkSourceFiles(dir, exts, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkSourceFiles(fullPath, exts, out);
        } else if (entry.isFile() && exts.has(path.extname(entry.name))) {
            out.push(fullPath);
        }
    }
    return out;
}

/**
 * 掃描專案 HTML / JS 中靜態使用的 Material Symbols 圖示名稱。
 * @param {string} [rootDir=DEFAULT_ROOT]
 * @returns {string[]}
 */
export function scanRepoMaterialIcons(rootDir = DEFAULT_ROOT) {
    const files = [
        path.join(rootDir, 'index.html'),
        ...walkSourceFiles(path.join(rootDir, 'Scripts'), new Set(['.js'])),
        ...walkSourceFiles(path.join(rootDir, '_play'), new Set(['.html', '.js'])),
    ].filter((p) => fs.existsSync(p));

    const found = new Set();
    const spanRe = /material-symbols-outlined[^>]*>\s*([a-z0-9_]+)\s*</g;
    const iconObjRe = /\bicon\s*:\s*['"]([a-z0-9_]+)['"]/g;

    for (const filePath of files) {
        const text = fs.readFileSync(filePath, 'utf8');
        for (const re of [spanRe, iconObjRe]) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(text)) !== null) {
                found.add(m[1]);
            }
        }
    }
    return Array.from(found).sort();
}

/**
 * 讀取 config/icons.json。
 * @param {string} [rootDir=DEFAULT_ROOT]
 */
export function readIconsConfig(rootDir = DEFAULT_ROOT) {
    const configPath = path.join(rootDir, 'config', 'icons.json');
    if (!fs.existsSync(configPath)) {
        return { icons: [], renderedIcons: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return {
        icons: Array.isArray(parsed.icons) ? Array.from(new Set(parsed.icons)).sort() : [],
        renderedIcons: Array.isArray(parsed.renderedIcons) ? Array.from(new Set(parsed.renderedIcons)).sort() : [],
    };
}

export function isValidWoff2(filePath) {
    if (!fs.existsSync(filePath)) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
        const header = Buffer.alloc(4);
        const bytesRead = fs.readSync(fd, header, 0, 4, 0);
        return bytesRead === 4 && header.toString('ascii') === 'wOF2';
    } finally {
        fs.closeSync(fd);
    }
}

/**
 * 比對程式內掃描圖示、config/icons.json 與本地 Fonts/MaterialSymbolsOutlined.woff2 是否一致。
 * @param {string} [rootDir=DEFAULT_ROOT]
 */
export function verifyIconsFontState(rootDir = DEFAULT_ROOT) {
    const fontPath = path.join(rootDir, 'Fonts', 'MaterialSymbolsOutlined.woff2');
    const config = readIconsConfig(rootDir);
    const scanned = scanRepoMaterialIcons(rootDir);
    const renderedSet = new Set(config.renderedIcons);
    const desired = Array.from(new Set([...config.icons, ...scanned])).sort();
    const missingInRendered = desired.filter((name) => !renderedSet.has(name));

    return {
        fontExists: fs.existsSync(fontPath),
        fontValid: isValidWoff2(fontPath),
        desiredIcons: desired,
        missingInRendered,
    };
}

/**
 * 依掃描結果與 config/icons.json 更新 Fonts/MaterialSymbolsOutlined.woff2。
 * 若本地字體已存在、有效且涵蓋全部圖示，預設略過網路請求。
 */
export async function updateIconsFont({ rootDir = DEFAULT_ROOT, force = false } = {}) {
    const state = verifyIconsFontState(rootDir);
    if (!force && state.fontValid && state.missingInRendered.length === 0) {
        console.log(`[update-icons-font] 本地字體已是最新（共 ${state.desiredIcons.length} 個圖示），無需重新下載。`);
        return { updated: false, count: state.desiredIcons.length };
    }

    const iconParam = state.desiredIcons.join(',');
    const cssUrl = `https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:${AXES_SPEC}&display=swap&icon_names=${iconParam}`;
    const cssResp = await fetch(cssUrl, {
        headers: { 'User-Agent': CHROME_USER_AGENT },
    });
    if (!cssResp.ok) {
        throw new Error(`[update-icons-font] 下載 Google Fonts CSS 失敗: HTTP ${cssResp.status}`);
    }
    const cssText = await cssResp.text();
    const match = cssText.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/);
    if (!match) {
        throw new Error('[update-icons-font] 無法從 Google Fonts CSS 解析 .woff2 網址');
    }

    const fontResp = await fetch(match[1], {
        headers: { 'User-Agent': CHROME_USER_AGENT },
    });
    if (!fontResp.ok) {
        throw new Error(`[update-icons-font] 下載 .woff2 失敗: HTTP ${fontResp.status}`);
    }
    const buf = Buffer.from(await fontResp.arrayBuffer());
    if (buf.length < 4 || buf.subarray(0, 4).toString('ascii') !== 'wOF2') {
        throw new Error('[update-icons-font] 下載結果並非有效的 WOFF2 檔案');
    }

    const fontPath = path.join(rootDir, 'Fonts', 'MaterialSymbolsOutlined.woff2');
    fs.mkdirSync(path.dirname(fontPath), { recursive: true });
    fs.writeFileSync(fontPath, buf);

    const configPath = path.join(rootDir, 'config', 'icons.json');
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(
        configPath,
        `${JSON.stringify({ icons: state.desiredIcons, renderedIcons: state.desiredIcons }, null, 2)}\n`,
        'utf8'
    );

    console.log(`[update-icons-font] 已更新 Fonts/MaterialSymbolsOutlined.woff2（${state.desiredIcons.length} 個圖示，${buf.length} bytes）。`);
    return { updated: true, count: state.desiredIcons.length, bytes: buf.length };
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isDirectRun) {
    const args = new Set(process.argv.slice(2));
    if (args.has('--check')) {
        const s = verifyIconsFontState();
        if (!s.fontValid || s.missingInRendered.length > 0) {
            console.error('[update-icons-font] 本地圖示字體尚未同步：', {
                fontValid: s.fontValid,
                missing: s.missingInRendered,
            });
            process.exit(1);
        }
        console.log(`[update-icons-font] 驗證通過（共 ${s.desiredIcons.length} 個圖示）。`);
    } else {
        await updateIconsFont({ force: args.has('--force') });
    }
}
