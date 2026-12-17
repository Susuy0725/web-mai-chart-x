/**
 * @file editorNotes.js
 * @description 視覺化編輯器（時間軸軌道）各種音符的繪製函式。
 * editor 為 SimaiVisualEditor 實例，座標換算、顏色與貼圖快取仍由它提供。
 */

import { imgNotExists } from '../renderPrimitives.js';
import { getFastSprite } from '../simaiRenderer.js';
import { tapSkinKey, starSkinKey, holdSkinKey, slideSkinKey, touchSkinKey, touchPointSkinKey, touchHoldPieceSkinKeys } from '../../notes/skinKeys.js';

/** Tap */
export function drawEditorTap(editor, s) {
    const { time: noteTime, pos, isBreak, isDouble, isMine } = s;
    const t = (noteTime - editor.globalTime);

    const rawImg = editor.images[tapSkinKey(isMine, isBreak, isDouble)];
    if (imgNotExists(rawImg)) return;
    const size = editor.settings.noteBaseSize;
    const x = editor._getNoteX(s);
    if (x === undefined) return;
    const y = editor.timeToY(noteTime);

    const colorInfo = editor._resolveVisualColor(s);
    const img = editor._getVisualColoredSprite(rawImg, colorInfo);
    const alpha = editor._getVisualNoteAlpha(t <= 0, colorInfo);
    if (alpha !== 1) {
        editor.ctx.globalAlpha = alpha;
    }
    editor.drawImgAtcenter(img, size, x, y);
    if (s.isEx && !isMine) {
        editor._tempColorConfig.colorCode = colorInfo ? colorInfo.hex : editor.exColor[isBreak ? "break" : (isDouble ? "double" : "tap")];
        const ex = editor.getMemoizedTintedImage("tap_ex", 0.6, editor._tempColorConfig);
        editor.drawImgAtcenter(ex, size, x, y);
    }
    if (alpha !== 1) {
        editor.ctx.globalAlpha = 1;
    }
}

/** 星星（滑星頭） */
export function drawEditorStar(editor, s) {
    const { time: noteTime, pos, isBreak, isDouble, isMultiple, isMine } = s;
    const t = (noteTime - editor.globalTime);

    const isPink = Boolean(editor.settings.pinkStars);
    const rawImg = editor.images[starSkinKey(isMine, isBreak, isDouble, isMultiple, isPink)];
    if (imgNotExists(rawImg)) return;
    const size = editor.settings.noteBaseSize;
    const x = editor._getNoteX(s);
    if (x === undefined) return;
    const y = editor.timeToY(noteTime);

    const colorInfo = editor._resolveVisualColor(s);
    const img = editor._getVisualColoredSprite(rawImg, colorInfo);
    const alpha = editor._getVisualNoteAlpha(t <= 0, colorInfo);
    if (alpha !== 1) {
        editor.ctx.globalAlpha = alpha;
    }
    editor.drawImgAtcenter(img, size, x, y);
    if (s.isEx && !isMine) {
        editor._tempColorConfig.colorCode = colorInfo ? colorInfo.hex : editor.exColor[isBreak ? "break" : (isDouble ? "double" : "star")];
        const ex = editor.getMemoizedTintedImage(isMultiple ? "star_ex_double" : "star_ex", 0.4, editor._tempColorConfig);
        editor.drawImgAtcenter(ex, size * 0.95, x, y);
    }
    if (alpha !== 1) {
        editor.ctx.globalAlpha = 1;
    }
}

/** Touch 與 Touch Hold */
export function drawEditorTouch(editor, s) {
    let { time: noteTime, isBreak, isDouble, isMine, holdDuration } = s;
    if (editor.draggingHold) {
        const holdEntry = editor.draggingHold.holdTargetsMap?.get(s);
        if (holdEntry) holdDuration = holdEntry.currentDuration;
        else if (editor.draggingHold.note === s) holdDuration = editor.draggingHold.currentDuration;
    }
    const t = (noteTime - editor.globalTime);
    const touchX = editor._getNoteX(s) ?? 0;
    const colorInfo = editor._resolveVisualColor(s);

    if (holdDuration) {
        const imgs = [];
        for (let i = 0; i < 4; i++) {
            const rawImg = editor.images[touchHoldPieceSkinKeys(isMine, isBreak)[i]];
            if (imgNotExists(rawImg)) return;
            imgs.push(editor._getVisualColoredSprite(rawImg, colorInfo));
        }
        const rawPoint = editor.images[touchPointSkinKey(isMine, isBreak, isDouble)];
        const touchPoint = editor._getVisualColoredSprite(rawPoint, colorInfo);

        editor.ctx.save();

        const size = editor.settings.noteBaseSize * 0.6;
        const startY = editor.timeToY(noteTime);
        const endY = editor.timeToY(noteTime + holdDuration);

        editor.ctx.translate(touchX, startY);
        editor.ctx.lineWidth = size * 0.6;
        let hp = (endY - startY) / 4;

        if (colorInfo) {
            editor.ctx.globalAlpha = 0.6 * Math.max(0.15, colorInfo.alpha);
            editor.ctx.globalCompositeOperation = "source-over";
            editor.ctx.strokeStyle = colorInfo.hex;
            editor.ctx.beginPath();
            editor.ctx.moveTo(0, 0);
            editor.ctx.lineTo(0, hp * 4);
            editor.ctx.stroke();
        } else if (isMine) {
            editor.ctx.globalAlpha = 0.6;
            editor.ctx.globalCompositeOperation = "source-over";
            editor.ctx.strokeStyle = "#737373";
            editor.ctx.beginPath();
            editor.ctx.moveTo(0, 0);
            editor.ctx.lineTo(0, hp * 4);
            editor.ctx.closePath();
            editor.ctx.stroke();
        } else {
            editor.ctx.globalAlpha = 0.4;
            editor.ctx.globalCompositeOperation = "lighter";
            for (let i = 0; i < 4; i++) {
                editor.ctx.beginPath();
                editor.ctx.moveTo(0, hp * i);
                editor.ctx.lineTo(0, hp * (i + 1));
                editor.ctx.closePath();
                switch (i) {
                    case 0:
                        editor.ctx.strokeStyle = "#EC4402";
                        break;
                    case 1:
                        editor.ctx.strokeStyle = "#F6EE01";
                        break;
                    case 2:
                        editor.ctx.strokeStyle = "#0CA163";
                        break;
                    case 3:
                        editor.ctx.strokeStyle = "#0197F5";
                        break;
                }
                editor.ctx.stroke();
            }
        }
        editor.ctx.globalCompositeOperation = "source-over";
        editor.ctx.globalAlpha = editor._getVisualNoteAlpha(t <= 0, colorInfo);
        editor.ctx.rotate(Math.PI * -0.75);
        for (let i = 0; i < 4; i++) {
            editor.ctx.drawImage(imgs[i], -size * 1.365 * 0.5, 0, size * 1.365, size);
            editor.ctx.rotate(Math.PI / 2);
        }
        editor.drawImgAtcenter(touchPoint, size * 0.4);
        editor.ctx.restore();
        return;
    }

    const rawImg = editor.images[touchSkinKey(isMine, isBreak, isDouble)];
    const rawPoint = editor.images[touchPointSkinKey(isMine, isBreak, isDouble)];
    if (imgNotExists(rawImg)) return;
    const img = editor._getVisualColoredSprite(rawImg, colorInfo);
    const touchPoint = editor._getVisualColoredSprite(rawPoint, colorInfo);

    editor.ctx.save();

    const size = editor.settings.noteBaseSize * 0.6;
    const a = 1.5;

    editor.ctx.translate(touchX, editor.timeToY(noteTime));
    editor.ctx.globalAlpha = editor._getVisualNoteAlpha(t <= 0, colorInfo);
    for (let i = 0; i < 4; i++) {
        editor.ctx.drawImage(img, -size * 1.365 * 0.5, size * 0.15 * (a - 1.5), size * 1.365, size);
        editor.ctx.rotate(Math.PI / 2);
    }
    editor.drawImgAtcenter(touchPoint, size * 0.4);

    editor.ctx.restore();
}

/** Hold */
export function drawEditorHold(editor, s) {
    let { time: noteTime, pos, isBreak, isDouble, isMine, holdDuration } = s;
    if (editor.draggingHold) {
        const holdEntry = editor.draggingHold.holdTargetsMap?.get(s);
        if (holdEntry) holdDuration = holdEntry.currentDuration;
        else if (editor.draggingHold.note === s) holdDuration = editor.draggingHold.currentDuration;
    }
    const t = (noteTime - editor.globalTime);
    const x = editor._getNoteX(s);
    if (x === undefined) return;

    const rawImg = editor.images[holdSkinKey(isMine, isBreak, isDouble)];
    if (imgNotExists(rawImg)) return;

    const colorInfo = editor._resolveVisualColor(s);
    const img = editor._getVisualColoredSprite(rawImg, colorInfo);

    const size = editor.settings.noteBaseSize;
    const startY = editor.timeToY(noteTime);
    const beatDur = Math.max(0, editor.timeToBeatPos(noteTime + holdDuration) - editor.timeToBeatPos(noteTime));
    const sizeOffset = beatDur * 0.0555 * editor.zoom;

    const ctx = editor.ctx;
    ctx.save();
    ctx.translate(x, startY);
    ctx.rotate(Math.PI);
    ctx.globalAlpha = editor._getVisualNoteAlpha(t <= -holdDuration, colorInfo);

    const halfW = -size * 0.5;
    const s164 = size * 1.64;
    ctx.drawImage(img, 0, 0, 122, 55, halfW, -s164 * 0.35, size, s164 * 0.275);
    ctx.drawImage(img, 0, 55, 122, 90, halfW, -s164 * 0.0785, size, s164 * (0.17 + sizeOffset));
    ctx.drawImage(img, 0, 145, 122, 55, halfW, s164 * (0.09 + sizeOffset), size, s164 * 0.275);

    if (s.isEx && !isMine) {
        editor._tempColorConfig.colorCode = colorInfo ? colorInfo.hex : (isBreak ? editor.exColor.break : (isDouble ? editor.exColor.double : editor.exColor.tap));
        const ex = getFastSprite(editor.getMemoizedTintedImage("hold_ex", 0.6, editor._tempColorConfig));
        if (ex) {
            ctx.drawImage(ex, 0, 0, 122, 55, halfW, -s164 * 0.35, size, s164 * 0.275);
            ctx.drawImage(ex, 0, 55, 122, 90, halfW, -s164 * 0.0785, size, s164 * (0.17 + sizeOffset));
            ctx.drawImage(ex, 0, 145, 122, 55, halfW, s164 * (0.09 + sizeOffset), size, s164 * 0.275);
        }
    }
    ctx.restore();
}

/** 滑星軌道 */
export function drawEditorSlide(editor, s) {
    const rawTarget = editor.images[slideSkinKey(s.isMine, s.isBreak, s.isDouble)];
    if (imgNotExists(rawTarget)) return;

    const { time: noteTime } = s;
    const span = editor._getNoteSpanTimes(s);
    const slideDelay = span.delay;
    const slideDuration = span.duration;
    const t = noteTime - editor.globalTime;
    const startY = editor.timeToY(noteTime + slideDelay);
    const beatLen = Math.max(0, editor.timeToBeatPos(noteTime + slideDelay + slideDuration) - editor.timeToBeatPos(noteTime + slideDelay));

    const targetX = editor._getNoteX(s);
    if (targetX === undefined) return;
    const colorInfo = editor._resolveVisualColor(s);
    const target = editor._getVisualColoredSprite(rawTarget, colorInfo);
    editor.drawPathWithArrows(target, targetX, startY, beatLen, -(t + slideDelay) / slideDuration, undefined, colorInfo);
}
