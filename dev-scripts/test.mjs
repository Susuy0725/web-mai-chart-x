// 執行行為快照測試。加上 --update 重新產生快照基準。
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const update = process.argv.includes('--update');
const result = spawnSync(process.execPath, ['--test', '--test-force-exit', 'tests/behavior.test.mjs', 'tests/flags.test.mjs', 'tests/kinds.test.mjs', 'tests/play.test.mjs', 'tests/render.test.mjs'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'inherit',
    env: { ...process.env, ...(update ? { UPDATE_SNAPSHOTS: '1' } : {}) },
});
process.exit(result.status ?? 1);
