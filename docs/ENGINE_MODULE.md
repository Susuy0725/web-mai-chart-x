# 譜面引擎模組：外部引用指南

譜面引擎是原生 ES 模組（瀏覽器內建的 `import`），不需要 npm 或打包工具，用網址就能匯入。

| 入口 | 用途 | 執行環境 |
|---|---|---|
| `Scripts/engine/index.js` | 解碼、時間軸、判定、模擬遊玩（沒有畫面） | 瀏覽器、Web Worker、Node |
| `Scripts/render/index.js` | 圓盤渲染器、一鍵播放器、疊加圖層 | 瀏覽器、支援 `OffscreenCanvas` 的 Worker |

只有這兩個入口匯出的項目屬於公開介面。名稱以 `_` 開頭的欄位與方法是內部實作，可能隨時變動。

## 分層

```
core／engine   純計算與判定，不認識渲染器
      ↑
render         圓盤渲染，把判定事件畫成特效
      ↑
網站           編輯器、遊玩頁、擴充系統，負責把上面兩層接起來
```

箭頭方向代表「上層可以引用下層」，反向引用會被 `.github/scripts/check-repo.mjs` 擋下。

## 網址

```js
// 永遠是最新版，適合試用
import { createChartPlayer } from 'https://susuy0725.github.io/web-mai-chart-x/Scripts/render/index.js';
```

最新版可能包含不相容的變更。正式專案建議固定在某個 commit：自行下載存放，或使用能指定 commit 的 CDN。例如 jsDelivr 的格式如下，請把 `<commit>` 換成實際的 commit 編號：

```text
https://cdn.jsdelivr.net/gh/Susuy0725/web-mai-chart-x@<commit>/Scripts/render/index.js
```

皮膚與字型的預設位置會跟著模組網址走，不必另外設定。若自行存放，請一併保留 `Scripts/`、`Skin/`、`Fonts/` 的相對位置，或用 `skinBaseUrl` 指定皮膚位置。

## 播放譜面

```html
<canvas id="disc" style="width: 480px; height: 480px"></canvas>
<script type="module">
    import { createChartPlayer } from 'https://susuy0725.github.io/web-mai-chart-x/Scripts/render/index.js';

    const player = await createChartPlayer({
        canvas: document.getElementById('disc'),
        chart: '(150){8}1,2,3h[4:1],B3/E4,1-5[4:1],,,,E,',
        settings: { speed: 7 },
    });

    player.play(0);          // 從第 0 秒開始播放
    // player.pause();       // 暫停
    // player.renderAt(1.5); // 只畫第 1.5 秒的畫面
    // player.destroy();     // 不再使用時釋放資源
</script>
```

播放器只負責畫面，不含音樂。要搭配音樂時，在每一幀用音樂的目前秒數呼叫 `player.renderAt(秒數)`。

## 只使用判定

不需要畫布或渲染器：

```js
import {
    simaiDecode, prepareChartForPlayJudge, buildPlayScoreRes,
    SimulatedPlayController, createSimplayScrubState,
    stepSimplayLiveGrid, evaluatePlayFrameScoreAndBuckets,
} from './Scripts/engine/index.js';

const datas = simaiDecode('(150){8}1,2,3h[4:1],B3,E,', 0);
prepareChartForPlayJudge(datas);

const playScoreRes = buildPlayScoreRes(datas.notesCounts);
const simplayController = new SimulatedPlayController();
const scrubState = createSimplayScrubState();
const usedSensorsThisFrame = new Set();
const buckets = { slide: [], tapnhold: [], touch: [] };
const settings = { speed: 6.5, touchSpeed: 7 };

let stats;
for (let globalTime = -0.5; globalTime < 4; globalTime += 1 / 60) {
    stepSimplayLiveGrid({
        datas, simplayController, scrubState,
        targetJudgeTime: globalTime, settings, usedSensorsThisFrame,
    });
    stats = evaluatePlayFrameScoreAndBuckets({
        datas, globalTime,
        scoreNow: scrubState.lastSimTime, // 計分必須使用「已經模擬到」的時間
        playing: true, settings, playScoreRes, buckets,
    });
}
console.log(stats.playScore); // 達成率
```

在 Node 執行時，`.js` 檔預設不被當作 ES 模組，請在放置 `Scripts/` 的資料夾加入內容為 `{"type":"module"}` 的 `package.json`。

`simaiDecode` 對相同的譜面文字可能回傳同一批音符物件，而判定會把結果寫在音符上。同一份譜面要重新判定時，請先呼叫 `clearIncrementalCache()` 再解碼。

## `effects`：接收判定事件

判定函式只回報「發生了什麼」，不會自己畫圖。三個方法都可以省略：

| 方法 | 時機 |
|---|---|
| `judge(note, judgeResult, time)` | 音符結算。`time` 是譜面時間（秒） |
| `hit(note, judgeResult)` | Touch 群組連帶觸發的音符需要顯示打擊特效 |
| `clear({ hitOnly })` | 倒帶或重演後要清除特效；`hitOnly` 為 `true` 時保留判定文字 |

```js
const effects = {
    judge(note, result, time) {
        console.log(time.toFixed(2), note.type, result.grade);
    },
};
stepSimplayLiveGrid({ /* 其餘參數同上 */ effects });
```

要直接畫成圓盤特效，使用現成的轉接器：

```js
import { createJudgeEffectSink, PlaySimaiRenderer } from './Scripts/render/index.js';

const renderer = new PlaySimaiRenderer(canvas, settings);
const effects = createJudgeEffectSink(renderer);
```

## 感應區

```js
import { getSensorAtPoint, getSensorsInRadius } from './Scripts/engine/index.js';

getSensorAtPoint(0, 0);        // 'C'
getSensorsInRadius(0, 0, 4.2); // 手指半徑 4.2 內碰到的所有區域（Set）
```

座標以圓盤中心為原點，向右為 x 正方向、向下為 y 正方向，圓盤半徑為 `innerCirleBase`。

## 自訂圖層

在圓盤的固定繪製階段之間插入自己的畫面：

```js
import { RenderOverlayRegistry, createChartPlayer } from './Scripts/render/index.js';

const overlays = new RenderOverlayRegistry({
    onAutoDisabled: ({ name }) => console.warn(`${name} 太慢，已自動停用`),
});

const remove = overlays.register({
    phase: 'afterNotes',
    draw({ ctx }) {
        ctx.fillStyle = 'red';
        ctx.fillRect(-2, -2, 4, 4);
    },
});

const player = await createChartPlayer({
    canvas,
    chart,
    rendererOptions: { overlayRegistry: overlays },
});
// remove(); // 移除圖層
```

依繪製順序，可用階段有 `afterClear`、`beforeNotes`、`afterSensors`、`afterMiddleDisplay`、`afterNoteObjects`、`afterEffects`、`afterBorder`、`afterNotes`。

每個註冊表互相獨立。網站的擴充系統使用自己的註冊表，不會影響外部專案。

## 渲染器常用方法

| 方法 | 用途 |
|---|---|
| `setImages(images)` | 設定皮膚圖片，可由 `loadSkinImages()` 取得 |
| `resize(width, height, dpr)` | 設定畫布尺寸 |
| `updateSettings(patch)` | 更新部分設定，並清除受影響的快取 |
| `drawFrame(state)` | 繪製一幀 |
| `setVideoMode(enabled)`、`isVideoMode` | 影片匯出模式，固定以最高品質繪製 |
| `onFontsLoaded()` | 字型載入後呼叫，讓文字改用正確字型 |
| `hasActiveEffects()` | 是否還有播放中的特效 |
| `destroy()` | 釋放資源 |

渲染器不會更改音符資料。設定項目與預設值請參考 `DEFAULT_RENDER_SETTINGS`。
