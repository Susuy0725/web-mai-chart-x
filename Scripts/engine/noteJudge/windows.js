/**
 * @file windows.js
 * @description 各類音符的判定時間窗口（秒）。
 */

export const FRAME_SEC = 1 / 60; // 0.0166667s (16.67ms)

export const JUDGE_WINDOWS = {
    TAP: {
        CRITICAL_PERFECT: 1 * FRAME_SEC,            // <= 16.67ms (嚴格 1 幀大P / CP)
        PERMISSIVE_CRITICAL_PERFECT: 2.5 * FRAME_SEC, // <= 41.67ms (寬鬆：補償 60fps / 行動裝置幀率誤差)
        PERFECT_2ND: 2 * FRAME_SEC,                 // <= 33.33ms (2nd Perfect，分 Fast/Late)
        PERFECT_3RD: 3 * FRAME_SEC,                 // <= 50.00ms (3rd Perfect，分 Fast/Late)
        GREAT_1ST: 4 * FRAME_SEC,                   // <= 66.67ms (1st Great，分 Fast/Late)
        GREAT_2ND: 5 * FRAME_SEC,                   // <= 83.33ms (2nd Great，分 Fast/Late)
        GREAT_3RD: 6 * FRAME_SEC,                   // <= 100.00ms (3rd Great，分 Fast/Late)
        GOOD: 9 * FRAME_SEC                         // <= 150.00ms (Good，分 Fast/Late)
    },
    TOUCH: {
        FAST_WINDOW: 9 * FRAME_SEC,                 // -9 至 0 幀 (-150ms) 起進入 Touch 判定窗口 (NoteJudge.GetNoteCheckStart(Touch) = -9f)
        CRITICAL_PERFECT: 9 * FRAME_SEC,            // -9 至 +9 幀 (±150ms) 均為 Critical Perfect
        PERMISSIVE_CRITICAL_PERFECT: 9 * FRAME_SEC, // Touch CP 已達 ±9 幀 (300ms)，維持 +9 幀以保留 +9~+10.5 幀 LatePerfect (Break 2550)
        PERFECT_LATE_2ND: 10.5 * FRAME_SEC,         // +9 至 +10.5 幀 (LatePerfect, Break 2550)
        PERFECT_LATE: 12 * FRAME_SEC,               // +10.5 至 +12 幀 (LatePerfect2nd, Break 2500, 200ms)
        GREAT_LATE_1ST: 13 * FRAME_SEC,        // +12 至 +13 幀 (LateGreat, Break 2000)
        GREAT_LATE_2ND: 14 * FRAME_SEC,        // +13 至 +14 幀 (LateGreat2nd, Break 1500)
        GREAT_LATE: 15 * FRAME_SEC,            // +14 至 +15 幀 (LateGreat3rd, Break 1250, 250ms)
        GOOD_LATE: 18 * FRAME_SEC              // +15 至 +18 幀 (LateGood, Break 1000, 300ms)
    },
    SLIDE: {
        BASE_3RD_PERFECT_SEC: 14 * FRAME_SEC,  // 基礎 ±14 幀
        FAST_GREAT_1ST_SEC: 18 * FRAME_SEC,    // Fast -14 ~ -18 幀
        FAST_GREAT_2ND_SEC: 22 * FRAME_SEC,    // Fast -18 ~ -22 幀
        FAST_GREAT_3RD_SEC: 26 * FRAME_SEC,    // Fast -22 ~ -26 幀
        LATE_GREAT_1ST_SEC: 16 * FRAME_SEC,    // Late +14 ~ +16 幀
        LATE_GREAT_2ND_SEC: 22 * FRAME_SEC,    // Late +16 ~ +22 幀
        LATE_GREAT_3RD_SEC: 26 * FRAME_SEC,    // Late +22 ~ +26 幀
        GOOD_AREA_SEC: 36 * FRAME_SEC          // ±36 幀 (600.00ms)
    },
    HOLD: {
        RELEASE_IGNORE_SEC: 3 * FRAME_SEC,     // 0.0500s (3 幀鬆開等待保護)
        HEAD_IGNORE_SEC: 6 * FRAME_SEC,        // 0.1000s (Hold 起始忽略 6 幀)
        TOUCH_HEAD_IGNORE_SEC: 15 * FRAME_SEC, // 0.2500s (Touch-Hold 起始忽略 15 幀)
        TAIL_IGNORE_SEC: 12 * FRAME_SEC        // 0.2000s (結尾提前放開忽略 12 幀)
    }
};
