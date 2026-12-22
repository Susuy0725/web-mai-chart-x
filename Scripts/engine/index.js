/**
 * @file engine/index.js
 * @description 譜面引擎統一出口：解碼、時間軸、判定與純文字工具（無畫面）。圓盤渲染請改用 render/index.js。
 * 此出口與其相依模組不得引用 DOM、語系、IndexedDB 或介面層，
 * 以便在 Worker、Node 或其他宿主中獨立使用（由 .github/scripts/check-repo.mjs 與 check-engine.mjs 守衛）。
 */

export * from '../decode.js';
export * from '../core/chartGeometry.js';
export * from '../core/noteScore.js';
export * from '../core/noteMotion.js';
export * from '../core/sensorGeometry.js';
export * from '../core/simaiLogicControler.js';
export * from '../core/durationSyntax.js';
export * from '../core/simaiTextScan.js';
export * from '../core/bpmDetector.js';
export * from './judgeEngine.js';
export * from './slidetables.js';
export { SimulatedPlayController } from './simplay.js';
