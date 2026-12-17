// 行為快照：一個案例一行，方便以 git diff 檢視差異。
// 更新基準：node dev-scripts/test.mjs --update
import assert from 'node:assert/strict';
import fs from 'node:fs';

const dir = new URL('../snapshots/', import.meta.url);
const UPDATE = process.env.UPDATE_SNAPSHOTS === '1';

const round = (n) => (Number.isFinite(n) ? Math.round(n * 1e4) / 1e4 : String(n));

/** 將音符等物件轉成可比對的純資料；保留「欄位存在但為 undefined」的差異 */
export function plain(value, seen = new Set()) {
    if (value === undefined) return '∅';
    if (typeof value === 'number') return round(value);
    if (typeof value === 'function') return 'fn';
    if (value === null || typeof value !== 'object') return value;
    if (value.constructor?.name === 'PathRecorder') {
        return { len: round(value.totalLength), tan: round(value.endTangent()) };
    }
    if (value instanceof Set) return plain([...value], seen);
    if (seen.has(value)) return '↺';
    seen.add(value);
    let out;
    if (Array.isArray(value)) {
        out = value.map((v) => plain(v, seen));
    } else {
        out = {};
        for (const [key, v] of Object.entries(value)) {
            // 連鎖滑星互相參照，只記錄長度
            out[key] = key === 'chainGroup' ? v.length : plain(v, seen);
        }
    }
    seen.delete(value);
    return out;
}

export const line = (label, value) => `${label}\t${JSON.stringify(plain(value))}`;

export function matchSnapshot(name, lines) {
    const file = new URL(`${name}.snap`, dir);
    const actual = lines.join('\n') + '\n';
    if (UPDATE) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, actual, 'utf8');
        return;
    }
    assert.ok(fs.existsSync(file), `缺少快照 ${name}.snap，請先執行 node dev-scripts/test.mjs --update`);
    const expected = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    if (expected === actual) return;
    const a = expected.split('\n');
    const b = actual.split('\n');
    const i = b.findIndex((row, idx) => row !== a[idx]);
    const at = i === -1 ? b.length : i;
    assert.fail(`${name}.snap 第 ${at + 1} 行不符\n預期: ${a[at]?.slice(0, 600)}\n實際: ${b[at]?.slice(0, 600)}`);
}
