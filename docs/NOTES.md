# 新增音符的步驟

音符的定義集中在 `Scripts/notes/`。這個資料夾會被解析用的 Web Worker 引用，只能放純資料與純函式。

| 檔案 | 內容 |
| --- | --- |
| `notes/slideShapes.js` | 滑星形狀：符號、合法性、路徑、判定範本、翻轉與旋轉 |
| `notes/flags.js` | 修飾旗標：字元、欄位、可出現位置、互斥、高亮、選單按鈕、計分類別 |
| `notes/kinds.js` | 音符種類判斷與計分類別 |
| `notes/createNote.js` | 解析器產出音符的預設欄位 |
| `notes/sfxRules.js` | 是否有結尾音效 |
| `notes/skinKeys.js` | 音符狀態對應的貼圖鍵名 |
| `engine/noteJudge/` | 判定窗口與輸入方式（按鍵、感應區） |
| `render/notes/editorNotes.js` | 視覺化編輯器的音符繪製 |

## 新增修飾旗標

以虛構的 `g` 旗標為例，寫在 `notes/flags.js` 的 `allFlags` 之前：

```js
defineFlag({
    id: 'ghost', char: 'g', field: 'isGhost', order: 5,
    slots: ['tap', 'hold', 'touch', 'slideHead', 'slideTrack'],
    modifierId: 'ghost', highlightClass: 'hl-ghost',
    decodeStrip: 'nonSlide',
    toolbar: { order: 5, labelKey: 'visualToolbar.modGhost', title: 'Ghost', text: 'G' },
});
```

`decodeStrip`：可寫在滑星軌跡上的旗標用 `'nonSlide'`。用 `'always'` 會讓寫在軌跡上的旗標套到星星頭。

加完後自動生效的部分：

- 解析與音符欄位
- 語法高亮與自動完成
- 視覺化編輯器的修飾選單、套用與清除效果
- `scoreCategory` 指定的計分類別

還要手動做的部分：

- `npm run i18n -- set` 新增 `labelKey` 的五語系字串
- `Styles/main.css` 新增高亮樣式
- 繪製：`render/notes/editorNotes.js`、`render/simaiRenderer.js`、`render/playRenderer.js`，需要新貼圖時改 `notes/skinKeys.js` 與 `render/skinLoader.js`
- 會影響判定或音效時：`engine/judgeEngine.js`、`audioManager.js`
- Touch 群組視窗的效果按鈕（`modals/touchGroupModal.js`）與滑星編輯視窗（`modals/slideEditorModal.js`）
- 只能用在 Touch 的旗標，目前共用「煙火僅限 Touch」的提示文字

## 新增滑星形狀

1. 在 `notes/slideShapes.js` 呼叫 `defineSlideShape`，欄位說明在該檔開頭。註冊順序就是滑星編輯視窗的顯示順序。
2. `judge` 回傳的 `baseKey` 需要在 `engine/slidetables.js` 有對應的判定區資料。
3. 鏡像後會變成另一種形狀時，兩種都要定義，並填好 `mirrorH`、`mirrorV`、`rotateSwap`。
4. 解析、高亮、自動完成、翻轉旋轉與編輯視窗的可選終點會自動跟上。

## 新增音符種類

這部分還沒有註冊表，需要逐一修改：

1. `decode.js`：語法解析，用 `createNote` 建立物件。
2. `notes/kinds.js`：種類判斷與計分類別（須為現有的 TAP、HOLD、SLIDE、TOUCH、BREAK 之一）。
3. `engine/noteJudge/profiles.js`：沿用按鍵或感應區判定時在此對應；判定方式不同時還要改 `engine/judgeEngine.js` 與 `engine/simplay.js`。
4. `audioManager.js` 與 `notes/sfxRules.js`：音效。
5. 三套繪製與 `notes/skinKeys.js`。
6. 視覺化編輯器的音符工具（`index.html`、`main.js`、`features/visualEditor.js`）。

建議在加第一種新音符時，依它的需求把判定與繪製的分派抽出來。

## 驗證

`tests/` 是行為快照。新增內容前執行 `node dev-scripts/test.mjs` 應全數通過；新增後用 `--update` 重建快照，並確認差異只出現在預期的項目。新檔案記得加入 `sw.js` 的 `ASSETS`。
