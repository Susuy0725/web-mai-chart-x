// 繪製快照：各音符變體在三套渲染器用到的貼圖與繪圖呼叫。
import test from 'node:test';
import { load } from './helpers/env.mjs';
import { createRecorder } from './helpers/canvas.mjs';
import { line, matchSnapshot } from './helpers/snapshot.mjs';

const { simaiDecode } = await load('decode.js');
const trackModule = await load('renderer.js');
const mainModule = await load('render/simaiRenderer.js');
const playModule = await load('render/playRenderer.js');

const heads = ['1', '1b', '1x', '1m', '1bm', '1bx', '1$', '1$b', '1$m', '1$x'];
const holds = ['1h[4:1]', '1bh[4:1]', '1hx[4:1]', '1hm[4:1]', '1bhm[4:1]'];
const touches = ['E1', 'E1b', 'E1x', 'E1m', 'E1bm', 'E1f', 'C', 'Ch[4:1]', 'Chb[4:1]', 'Chm[4:1]', 'Chbm[4:1]', 'Chf[4:1]'];
const slides = ['1-5[8:1]', '1-5b[8:1]', '1b-5[8:1]', '1-5m[8:1]', '1-5bm[8:1]', '1m-5[8:1]', '1x-5[8:1]', '1w5[8:1]', '1w5b[8:1]', '1w5m[8:1]', '1-5[8:1]*-3[8:1]', '1$-5[8:1]'];
const singles = [...heads, ...holds, ...touches, ...slides];
// 加上同時出現（黃色 each）的版本
const SEGMENTS = [...singles, ...singles.map((s) => `${s}/${/^[CE]/.test(s) ? 'B4' : '4'}`), '1/4/6'];
const OFFSETS = [-1.5, -0.3, 0, 0.3];

const notesOf = (segment) => simaiDecode(`(120){4},,,,${segment},`, true, { forceFull: true }).notes;

function drawEach(name, renderer, recorder, draw, settingsList) {
    const rows = [];
    for (const [label, settings] of settingsList) {
        Object.assign(renderer.settings, settings);
        for (const segment of SEGMENTS) {
            for (const offset of OFFSETS) {
                const notes = notesOf(segment);
                renderer.globalTime = notes[0].time + offset;
                recorder.take();
                let error = null;
                try {
                    for (const note of notes) {
                        // 已開始的 Hold 視為按住中，涵蓋按住時的貼圖
                        if (note.holdDuration > 0) note.isHolding = offset >= 0;
                        draw(renderer, note);
                    }
                } catch (e) {
                    error = e.message;
                }
                rows.push(line(`${label} ${segment} ${offset}`, error ? { error } : recorder.take()));
            }
        }
    }
    matchSnapshot(name, rows);
}

const settingsList = [['預設', { pinkStars: false }], ['粉紅星', { pinkStars: true }]];

test('預覽軌道的音符繪製', () => {
    const recorder = createRecorder();
    const track = Object.create(trackModule.SimaiVisualEditor.prototype);
    Object.assign(track, {
        ctx: recorder.ctx, canvas: recorder.canvas, images: recorder.images,
        settings: { noteBaseSize: 40 }, zoom: 1, passOpacity: 0.4, layerMode: 'note',
        exColor: { tap: '#f00', break: '#ff0', double: '#0ff', star: '#00f' },
        _tempColorConfig: { colorCode: '' }, draggingHold: null,
        _getNoteX: (s) => Number(s.pos) * 50,
        timeToY: (t) => t * 100,
        timeToBeatPos: (t) => t * 2,
        _resolveVisualColor: () => null,
        _getVisualColoredSprite: (img) => img,
        _getVisualNoteAlpha: (passed) => (passed ? 0.4 : 1),
        getMemoizedTintedImage: (key, alpha, config) => ({ name: `${key}:${config.colorCode}`, width: 122, height: 200 }),
        _getNoteSpanTimes: (s) => ({ startTime: s.time, endTime: s.time + (s.slideDelay ?? 0) + (s.slideDuration ?? 0), delay: s.slideDelay ?? 0, duration: s.slideDuration ?? 0 }),
        drawPathWithArrows(img) { recorder.ctx.drawImage(img, 0, 0); },
    });
    drawEach('render-track', track, recorder, (r, n) => {
        if (n.type === 'touch') r.drawTouch(n);
        else if (n.type === 'hold') r.drawHold(n);
        else if (n.type === 'slide') { r.drawSlide(n); r.drawStar(n); }
        else if (n.isStar) r.drawStar(n);
        else r.drawTap(n);
    }, settingsList);
});

function playfield(Renderer, name) {
    const recorder = createRecorder();
    const renderer = new Renderer(recorder.canvas, { ...mainModule.DEFAULT_RENDER_SETTINGS }, { createCanvas: () => recorder.canvas });
    // 這些值平常由 resize()／drawFrame() 設定
    Object.assign(renderer, { _speedFactor: 6, _touchSpeedFactor: 6, _p: 6 });
    renderer.images = recorder.images;
    drawEach(name, renderer, recorder, (r, n) => {
        if (n.type === 'touch') r.drawTouch(n);
        else if (n.type === 'slide') r.drawSlide(n);
        else r.drawTapAndHoldList([n]);
    }, settingsList);
}

test('主畫面的音符繪製', () => playfield(mainModule.SimaiRenderer, 'render-main'));
test('遊玩模式的音符繪製', () => playfield(playModule.SimaiRenderer, 'render-play'));
