import fs from 'node:fs';
import path from 'node:path';

/**
 * 將建置版本的短雜湊與 UTC 時間戳記注入目標模組，供正式環境顯示並於本地套用更新前保持不變。
 *
 * @param {string} [targetPath='Scripts/modals/aboutModal.js']
 * @param {string} [rawSha=process.env.GITHUB_SHA || '']
 * @param {string} [utcTimestamp=new Date().toISOString()]
 */
export function injectBuildInfo(
    targetPath = 'Scripts/modals/aboutModal.js',
    rawSha = process.env.GITHUB_SHA || '',
    utcTimestamp = new Date().toISOString()
) {
    const shortHash = String(rawSha || '').trim().slice(0, 7);
    if (!shortHash) {
        throw new Error('[inject-build-info] 缺少有效的建置版本雜湊');
    }

    const parsedDate = new Date(utcTimestamp);
    if (Number.isNaN(parsedDate.getTime())) {
        throw new Error(`[inject-build-info] 無效的 UTC 時間戳記: ${utcTimestamp}`);
    }
    const normalizedTimestamp = parsedDate.toISOString();

    const content = fs.readFileSync(targetPath, 'utf8');
    const hashPlaceholder = /const\s+BUILD_HASH\s*=\s*null;\s*\/\/\s*__BUILD_HASH__/;
    const timestampPlaceholder = /const\s+BUILD_TIMESTAMP\s*=\s*null;\s*\/\/\s*__BUILD_TIMESTAMP__/;

    if (!hashPlaceholder.test(content)) {
        throw new Error(`[inject-build-info] 無法在 ${targetPath} 中找到 BUILD_HASH 佔位符`);
    }
    if (!timestampPlaceholder.test(content)) {
        throw new Error(`[inject-build-info] 無法在 ${targetPath} 中找到 BUILD_TIMESTAMP 佔位符`);
    }

    const updated = content
        .replace(hashPlaceholder, `const BUILD_HASH = ${JSON.stringify(shortHash)};`)
        .replace(timestampPlaceholder, `const BUILD_TIMESTAMP = ${JSON.stringify(normalizedTimestamp)};`);

    fs.writeFileSync(targetPath, updated, 'utf8');
    console.log(`[inject-build-info] 已注入 ${shortHash} ‧ ${normalizedTimestamp} 至 ${targetPath}`);
    return { shortHash, utcTimestamp: normalizedTimestamp };
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isDirectRun) {
    const target = process.argv[2] || 'Scripts/modals/aboutModal.js';
    const sha = process.argv[3] || process.env.GITHUB_SHA || '';
    const timestamp = process.argv[4] || new Date().toISOString();
    injectBuildInfo(target, sha, timestamp);
}
