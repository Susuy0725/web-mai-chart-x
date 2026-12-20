# Web mai Chart X 統一視覺指南

本文件為專案唯一的前端視覺與介面設計規範，涵蓋主題架構、設計 Token、版面斷點、核心元件、遊戲畫布規範與既有樣式衝突修正清單。後續新增或調整任何介面與樣式時，均須以本文件為準。

---

## 一、設計原則與主題架構

### 1. 暗色優先與亮色動態混色

- **預設主題**：以暗色模式與品牌強調色 `#4499ee` 作為預設體驗。
- **主題切換機制**：支援 `dark`、`light`、`auto` 三種模式，由 `:root` 與 `:root[data-theme="light"]` 控制。
- **動態表面混色**：亮色模式表面色透過 `color-mix(in srgb, var(--accent-color) <比例>, <基準灰階>)` 動態混入強調色，避免各面板產生與品牌色脫節的死灰階。

### 2. 強調色對比文字規則

- 強調色背景上的文字顏色一律取用 `--accent-contrast-text`。
- 由 `index.html` 預繪製內嵌腳本讀取 `localStorage` 內的 `wmcx_boot_prefs`，於首幀渲染前寫入 `data-theme`、`color-scheme`、`--accent-color`、`--accent-contrast-text` 與 `--hl-*`，防止主題閃爍。
- 執行期由 `Scripts/core/themeManager.js` 依 WCAG 相對亮度自動計算並更新 `--accent-contrast-text` 為 `#111827` 或 `#ffffff`。

### 3. 單一來源原則

- 所有正式樣式集中於 `Styles/` 目錄並維持單一來源定義，直接於原處修改。
- 禁止新增無理由的 `!important`，禁止透過提高特異性或重複宣告同名 selector 硬蓋樣式。
- 禁止在 JavaScript 中以 `style.cssText` 建立大片元件樣式，或以滑鼠事件手動賦值模擬 `:hover`。
- 禁止在元件樣式中寫死以暗色背景為前提的色碼，所有前景、背景、邊框與狀態色須取自語意 Token。

---

## 二、設計 Token 規範

### 1. 色彩系統

#### 全域核心 Token，定義於 `Styles/main.css`

| Token 名稱 | 暗色預設或用途 | 亮色與使用規則 |
| --- | --- | --- |
| `--editor-background` | `#1F1F1F`，文字編輯器底色 | 亮色混入 `#dddddd` |
| `--editor-caret` | `#ffffff`，編輯器游標色 | 亮色跟隨深色前景色 |
| `--player-background` | `#111`，播放器控制列底色 | 亮色混入 `#dddddd` |
| `--preview-background` | `#000`，預覽工作區底色 | 亮色混入 `#eeeeee` |
| `--main-color` | `#131313`，主介面框架底色 | 亮色混入 `#efefef` |
| `--accent-color` | `#4499ee`，品牌與強調主色 | 使用者可自訂 Hex 色碼 |
| `--accent-contrast-text` | `#ffffff`，強調色上文字色 | 依亮度自動切換 `#111827` 或 `#ffffff` |
| `--button-outline` | `#2c2c2c`，按鈕與邊框描邊 Token | 亮色混入 `#d5d5d5`；階段二已修正原拼字錯誤 |
| `--timeline-color` | `rgb(212, 49, 57)`，播放頭與時間指示色 | 維持高辨識度對比 |
| `--timeline-color-background` | `#222`，時間軸底軌色 | 須對應主題表面調整 |
| `--ui-text` | 主文字色 | 禁止於亮色會出現白底白字的元件硬編碼 `#ffffff` |
| `--ui-text-secondary` | 次要說明文字色 | 用於輔助標籤與副標題 |
| `--ui-text-muted` | 弱化提示文字色 | 用於占位符與停用資訊 |
| `--ui-hover-bg` / `--ui-hover-strong-bg` | 懸停互動底色 | 統一互動元件回饋強度 |
| `--ui-active-bg` / `--ui-active-text` | 啟用與選取狀態色 | 與懸停色拉開層次 |
| `--ui-border` / `--ui-border-strong` | 基礎與強化邊框線色 | 用於面板分隔與控制項描邊 |
| `--diag-error-text` / `--diag-warning-text` / `--diag-impossible-text` | 診斷清單語意色 | 診斷相關介面一律沿用，禁止另寫死色碼 |

#### 彈窗與通知 Token，定義於 `Styles/popup.css`

| Token 名稱 | 用途 | 規則 |
| --- | --- | --- |
| `--popup-background` | 彈窗本體底色 | 所有彈窗與獨立導覽遮罩內容區須沿用 |
| `--popup-surface` / `--popup-surface-hover` / `--popup-surface-active` | 卡片與次級表面層 | 禁止以寫死白透明層取代 |
| `--popup-border` / `--popup-border-light` | 彈窗與卡片邊框 | 統一亮暗對比 |
| `--popup-text-main` / `--popup-text-sub` / `--popup-text-muted` | 彈窗文字三階層 | 禁止寫死 `#888` 或 `#666` |
| `--popup-title-color` | 彈窗標題與高對比文字 | 作為主要標題前景色 |
| `--popup-accent` / `--popup-accent-hover` / `--popup-accent-glow` | 彈窗強調色系 | 應連動 `--accent-color` |
| `--popup-danger` / `--popup-danger-bg` / `--popup-danger-hover` | 危險與刪除語意色 | 統一刪除確認與警告按鈕 |
| `--popup-success` / `--popup-success-bg` / `--popup-success-hover` | 成功與完成語意色 | 統一完成徽章與成功按鈕 |
| `--toast-info` / `--toast-error` / `--toast-success` / `--toast-warning` | 通知狀態色 | 亮色模式已定義深階高對比色如 `#0284c7`、`#dc2626`、`#059669`、`#d97706` |

### 2. 字體與字級尺度

#### 字體家族

- **介面正文字體**：`"Plus Jakarta Sans", "Noto Sans TC", sans-serif`，於 `index.html` 非阻塞載入。
- **數值與等寬資訊**：`@font-face` `'mono'`，對應 `Fonts/ShareTechMono-Regular.ttf`。
- **程式碼文字編輯器**：`'Consolas', monospace`。
- **介面圖示**：本地子集化 `Fonts/MaterialSymbolsOutlined.woff2`，預設變數軸為 `FILL 1, wght 400, GRAD 0, opsz 32`；頂部工具列為 `FILL 0, wght 300, opsz 22`。
- **遊戲畫布專用字體**：`'combo'` 對應 `Fonts/Inter.ttf`、`'title'` 對應 `Fonts/FOT-NewRodin Pro B.otf`、`'ending'` 對應 `Fonts/Audiowide-Regular.ttf`。

#### 收斂字級階梯

新撰寫或整併後的元件僅採用以下 7 階標準字級，禁止新增 `0.5px` 微調值或混用 `px` 與 `rem`：

| 層級 | 尺寸 | 適用場景 |
| --- | --- | --- |
| 極小 | `11px` | 徽章、輔助標註、鍵帽提示 |
| 輔助 | `12px` | 次要說明、工具提示、表單註解 |
| 正文小 | `13px` | 緊湊清單、按鈕文字、工具列標籤 |
| 正文 | `14px` | 預設表單控制項、彈窗內文 |
| 強調 | `16px` | 區塊小標題、卡片標題 |
| 標題 | `18px` | 彈窗標題 |
| 大標 | `22px` | 導覽或重要入口頁主標題 |

### 3. 間距與圓角尺度

- **標準間距基準**：以 `4px` 倍數為原則，採用 `4px`、`8px`、`12px`、`16px`、`24px`。
- **標準圓角階梯**：

| 層級 | 數值或 Token | 適用元件 |
| --- | --- | --- |
| 小 | `--popup-radius-sm` 為 `4px` | 徽章、微型標籤、核取方塊 |
| 中 | `--popup-radius-md` 為 `6px` | 按鈕、輸入框、清單項目 |
| 大 | `--popup-radius-lg` 為 `10px` | 卡片、一般彈窗容器 |
| 浮層 | `16px` | 浮動下拉選單與大型面板 |
| 全圓角 | `9999px` | 膠囊按鈕、捲軸滑塊、進度條 |

禁止再混用 `500px` 或 `999px` 作為全圓角，亦禁止於備援值將 `--popup-radius-lg` 誤寫為 `12px`。

### 4. 陰影與 `z-index` 分層規範

- **陰影階層**：僅使用 `--ui-shadow-floating` 與 `--ui-shadow-menu` 兩階語意陰影，避免各自撰寫任意 `box-shadow` 表達式。
- **`z-index` 標準分層表**：後續新增浮層與整理既有樣式時須依下表收斂，禁止任意寫入 `99999` 或 `100000` 級別數值。

| 層級名稱 | 建議範圍 | 涵蓋元件 |
| --- | --- | --- |
| 畫布與工作區 | `0` 至 `10`；`--z-base: 0` | 預覽畫布、編輯器背景與高亮層 |
| 分隔線與工具列 | `20` 至 `50`；`--z-toolbar: 30` | 分割把手、底部播放列、右側視覺工具欄 |
| 浮動選單與子選單 | `100` 至 `200`；`--z-menu: 120` | 下拉選單、子選單、自動補全與快速面板 |
| 彈窗與遮罩 | `2000`；`--z-modal: 2000` | `.popup-backdrop` 與標準彈窗本體 |
| 全域阻斷導覽與更新提示 | `3000`；`--z-overlay: 3000` | 初次啟動導覽、條款更新與 Service Worker 更新浮層 |
| 最高層提示氣泡 | `3100`；`--z-tooltip: 3100` | 設定項資訊 Tooltip 與需高於彈窗的瞬時提示 |
| 通知浮層 | `3200`；`--z-toast: 3200` | `#hint-container` 內的 SimpleToast 通知，確保永遠位於遮罩之上 |

共用元件基礎已於階段二擴充至 `Styles/popup.css`，後續階段請優先重用：`.popup-segmented` / `.popup-segmented-btn`、`.popup-empty`、`.popup-callout` 及其四種語意變體、`.popup-kbd`、`.popup-chip-del`、`.popup-disclosure` / `.popup-disclosure-summary`、`@keyframes popup-spin` 與 `.popup-spinner`。

### 5. 動畫與轉場時長

- **微互動回饋**：按鈕底色、邊框、懸停與縮放採用 `120ms` 至 `150ms`。
- **面板與彈窗轉場**：彈窗進出、抽屜滑入與折疊展開採用 `200ms` 至 `250ms`。
- **動態減弱支援**：新增動畫與大幅度位移轉場時，須考量 `prefers-reduced-motion: reduce` 並提供降級行為。

---

## 三、版面幾何與響應式斷點

### 1. 工作區幾何變數，定義於 `Styles/main.css`

版面尺寸計算應透過下列 CSS 變數串聯，避免在多處重複寫死像素值：

- `--split-ratio`：預覽區與編輯區分割比例，預設 `0.5`。
- `--utility-row-height`：單列頂部工具列高度，預設 `40px`。
- `--utility-rows`：頂部工具列列數，桌面預設 `1`。
- `--utility-height` / `--utility-hidden-height`：工具列總高與收合保留高度 `24px`。
- `--const-mini-preview-height` / `--mini-preview-height`：迷你預覽軌道高度，預設 `60px`。
- `--top-preview-height`：頂部預覽占位高度。
- `--const-collapsed-playControls-height` / `--const-max-playControls-height` / `--playControls-height`：底部播放控制列高度範圍。
- `--workspace-top` / `--workspace-height`：中間工作區頂部偏移與可用高度。

### 2. 標準響應式斷點與輸入裝置分流

- **主要行動端切換點**：`@media (max-width: 440px)`，用於 `popup-page` 全螢幕化、關閉鈕切換為返回箭頭、側邊欄收窄與卡片改為自適應高度。
- **中等容器換行點**：`@media (max-width: 640px)`，用於雙欄彈窗改為上下堆疊或緊湊佈局。
- **直向或正方形工作區**：`@media (max-aspect-ratio: 1/1)`，頂部工具列切換為雙排高度並改為向下展開子選單。
- **輸入裝置分流**：
  - 滑鼠精準裝置使用 `@media (hover: hover) and (pointer: fine)` 處理懸停展開行為。
  - 觸控裝置使用 `@media (hover: none), (pointer: coarse)` 切換虛擬數字調整鈕與點擊友善尺寸。

新樣式應優先對齊上述三個標準斷點，避免再零散新增 `480px`、`520px`、`600px`、`720px` 等近似斷點。

---

## 四、核心元件與無障礙規範

### 1. 按鈕階層

- **彈窗與一般頁面按鈕**：一律採用 `.popup-btn` 搭配語意變體 `.popup-btn-primary`、`.popup-btn-secondary`、`.popup-btn-danger`、`.popup-btn-success`、`.popup-btn-ghost` 與尺寸變體 `.popup-btn-sm`。
- **工具列圖示鈕**：採用 `.utilityButton` 或 `.splitter-toolbar-btn`，維持透明底色、懸停亮底與點擊輕微縮放。
- **播放控制圓鈕**：採用 `.controlButton`，尺寸 `40px` 乘以 `40px`，具擴散漣漪與底色回饋。
- **禁則**：新功能禁止沿用舊式 `.popup-button` 或自行新增與 `.popup-btn` 平行的按鈕系統。

### 2. 表單控制項

- **文字與數值輸入框**：統一採用描邊方框輸入風格並搭配語意邊框與背景變數；觸控環境下數值欄位沿用 `.popup-setting-number-wrap` 的增減按鈕模式。
- **範圍滑桿**：沿用 `.popup-setting-range` 並透過 `--range-pct` 驅動漸層填充軌道。
- **下拉選單**：在支援 `appearance: base-select` 的瀏覽器沿用 `select::picker(select)` 純 CSS 圓角面板樣式，並維持跨瀏覽器備援外觀。
- **折疊區塊**：新元件優先採用原生 `<details>` 搭配 `::details-content` 與 `allow-discrete` 轉場，減少重複的 JS 高度計算邏輯。

### 3. 彈窗與通知

- **彈窗容器**：一律透過 `Scripts/helper.js` 的 `popupWindow()` 建立，依內容自動歸類為 `popup-page` 或 `popup-dialog`。彈窗幾何尺寸應優先透過 CSS class 或自訂屬性傳遞，而非直接寫入內聯 `style`。
- **通知系統**：一律使用右上角 `#hint-container` 的 SimpleToast 四狀態體系，隨彈窗開啟狀態自動調整頂部距離。
- **狀態徽章**：統一使用 `.popup-badge` 及其語意變體，禁止於各頁面另外寫死暗底標籤色票。

### 4. 捲軸與鍵盤無障礙

- **捲軸樣式**：統一採用 `scrollbar-width: thin` 與 `@supports not (scrollbar-color: auto)` WebKit 備援，並維持 `@media (prefers-contrast: more)` 高對比顯示。
- **焦點外框**：所有可互動元件必須具備明確的 `:focus-visible` 外框，標準樣式為 `2px solid var(--accent-color)`。
- **禁則**：禁止僅撰寫 `outline: none` 而未提供等效的鍵盤焦點指示。

---

## 五、遊戲畫布與編輯器視覺規範

### 1. 幾何座標系

- **圓盤渲染基準**：定義於 `Scripts/core/chartGeometry.js`，邏輯半徑基準 `scaleBase = 100`，判定線內圓比例 `innerCirleScale = 0.889`。
- **時間軸視覺編輯器**：`SimaiVisualEditor` 以 `scaleBase = 114` 作為九軌基準寬度。

### 2. 畫布比例與背景

- **支援比例**：`auto`、`16:9`、`4:3`、`1:1`、`3:4`、`9:16`。
- **底層色彩與縮放**：底層背景固定純黑 `#000`；`#backgroundImage` 與 `#backgroundVideo` 固定 `scale: 0.98`；`#canvasOutline` 固定 `scale: 0.89`。
- **背景亮度公式**：依 `Scripts/main.js` 實作，透過 `opacity` 以 `1 + 0.1875 * moviebrightness` 階段式控制，預設值 `-3`。

### 3. 音符色彩與語法高亮色板

- **EX 保護色票**：定義於 `Scripts/render/renderPrimitives.js`，`tap` 為 `#D8A2C9`、`star` 為 `#00DBF4`、`double` 為 `#DCDA6B`、`break` 為 `#EBBA63`。
- **絢麗花火順時針五色**：定義於 `Scripts/render/simaiRenderer.js`，依序為 `#0086d6`、`#9cb800`、`#eab900`、`#e64b00`、`#d81b78`。
- **Each 預設線色**：`#fdfd33`。
- **語法高亮色板**：提供 `default`、`arcade`、`vscode`、`monokai`、`tokyoNight`、`cyberpunk` 六組預設色板；`default` 於亮色模式自動切換為 `defaultLightSyntaxColors`，所有高亮變數 `--hl-*` 均須於首幀預繪製與主題切換時同步更新。

---

## 六、既有設計衝突盤點與分級修正清單

以下為建立本指南時盤點出的既有樣式與架構衝突。高優先級項目已於階段一完成修正，其餘中與低優先級項目請依排程分階段處理。

### 1. 高優先級

| 問題 | 涉及檔案與行號 | 現象說明 | 修正狀態與備註 |
| --- | --- | --- | --- |
| 亮色陰影 Token 自覆寫 Bug | `Styles/main.css:87-90` | 亮色主題先定義淺色 `--ui-shadow-floating`，隨即於下一行重複宣告暗色陰影將其覆蓋，導致亮色模式浮動元件陰影過重 | 已修正：移除重複暗色宣告，恢復亮色淺陰影定義 |
| `settings.css` 重複載入 | `index.html:214`、`_play/index.html:34`、`Styles/popup.css:7` | HTML 已以 `<link>` 載入，而 `popup.css` 又透過 `@import` 重複載入，造成重複解析與權重順序錯位 | 已修正：移除 `Styles/popup.css` 內的 `@import`，保留 HTML 顯式載入順序 |
| 寫死色碼破壞亮色主題對比 | `Styles/welcome.css:95-105, 294-306, 325-351`、`Styles/main.css:642-683, 1829-1831, 3436-3439, 3524-3544`、`Styles/settings.css:1032-1081, 1669-1694`、`Styles/popup.css:810-824, 1897-1914`、`Styles/drive.css:443-456` | 全樣式表於 `:root` 與備援之外共 170 處寫死色碼，多數假設深色底，造成亮色主題文字過淺、白底白字或色系脫節 | 階段一已完成主要亮色失衡區段替換；階段二已刪除 `Styles/popup.css` 內舊版 `.sw-update-toast*` 死碼 |
| 鍵盤焦點與無障礙覆蓋不全 | `.utilityButton`、`.controlButton`、`.palette-item`、`.ext-card-btn`、`.popup-close-btn` 與多處輸入框 | 缺少 `:focus-visible` 外框，部分元件僅寫 `outline: none` | 階段一已補齊五類主要按鈕 `:focus-visible` 外框；其餘輸入框於後續階段收斂 |

### 2. 中優先級

| 問題 | 涉及檔案與行號 | 現象說明 | 修正狀態與備註 |
| --- | --- | --- | --- |
| 彈窗內聯尺寸與行動端 `!important` 對抗 | `Scripts/helper.js`、`Styles/popup.css` | `popupWindow()` 直接寫入 `style.width`、`maxWidth`、`height`、`maxHeight`，迫使行動端斷點大量使用 `!important` 覆蓋 | 已修正：改用 `--popup-width`、`--popup-max-width`、`--popup-height`、`--popup-max-height` 與 `.has-content`，移除行動端寬高 `!important` |
| JS 動態注入 `<style>` 充斥 `!important` | `Styles/modals.css`、`Scripts/modals/slideEditorModal.js`、`touchGroupModal.js`、`noteDurationModal.js`、`subdivisionModal.js`、`maintenanceModal.js` | 五個彈窗以動態注入 `<style>` 管理樣式並夾帶超過 70 處 `!important` 與 `:has()` 歸零規則 | 已修正：全數收編至 `Styles/modals.css` 並改用共用元件 class，全程零 `!important`；已同步加入 `index.html`、`_play/index.html` 與 `sw.js` |
| JS 內嵌樣式繞過樣式表 | `Scripts/modals/projectManager.js`、`Scripts/features/visualEditor.js`、`Scripts/modals/maintenanceModal.js`、`Styles/drive.css` | `projectManager.js` 以 `style.cssText` 建立卡片並手動模擬 hover；其餘檔案內嵌固定灰階色碼與表單排版 | 已修正：全數改掛 `.drive-file-card`、`.drive-file-btn`、`.popup-empty`、`.ve-*`、`.mm-muted-hint` 等樣式表 class，並清除 `extensionManagerModal.js` 未定義的 `pm-*` class |
| `z-index` 缺乏分層且極端跳躍 | `Styles/settings.css`、`Styles/welcome.css`、`Styles/popup.css`、`_play/main.css` | 數值自 `-1` 跳躍至 `100005`；多項浮層擠在 `99999` 與 `100000` 區間，`_play/main.css` 的 `999` 又會被後載入的 `2000` 蓋掉 | 已修正：核心浮層全面改用 `--z-modal`、`--z-overlay`、`--z-tooltip`、`--z-toast` 並移除 `_play/main.css` 無效覆寫 |

### 3. 低優先級

| 問題 | 涉及檔案與行號 | 現象說明 | 建議修正方向 |
| --- | --- | --- | --- |
| 同檔重複 selector 與屬性覆寫 | `Styles/main.css`、`Styles/drive.css`、`Styles/popup.css`、`Styles/settings.css` | `.utilityButton.expanded`、`.trigger-icon-slot`、`.modifier-text-btn`、`.drive-refresh-btn` 存在無效覆寫；下拉箭頭樣式橫跨兩檔互相遷就 | 階段二已清理前四項重複定義並刪除舊版殘留死碼；下拉箭頭整併留待後續階段 |
| Token 拼字與備援值不一致 | `Styles/main.css`、`Styles/popup.css`、`Styles/playControls.css`、`_play/main.css`、`_test/main.css` | `--button-ouline` 漏字 `t`；註解殘留 `--top-utility-button-ouline`；`--popup-radius-lg` 實際為 `10px` 但備援寫 `12px` | 階段二已全數修正拼字、移除廢棄註解並統一備援值為 `10px` |
| 視覺尺度高度發散 | 全域 `Styles/*.css` | 共混用 37 種 `border-radius`、30 種 `font-size` 與 48 種 `box-shadow`，全圓角混用 `500px`、`999px`、`9999px` | 階段四已將全圓角統一收斂為 `9999px` 並統一四處重複旋轉動畫為 `popup-spin`；字級與陰影可配合後續改版漸進收斂 |
| 元件世代並存 | `.popup-btn` 與 `.popup-button`、核取方塊、表單輸入、捲軸與鍵帽 | 多套按鈕、輸入、核取方塊與捲軸同時存在，增加維護與學習成本 | 階段四已收斂 `.wmc-welcome-checkbox`、`.popup-form-input`/`select`、`.popup-search-btn`、跨界借用的 `popup-setting-kb-*` 與共用彈窗捲軸至 `popup.css` |
| 子頁面與獨立頁面風格斷裂 | `_play/main.css`、`privacy.html`、`terms.html` | Slide 除錯面板採獨立螢光色且無亮色模式；隱私與條款頁僅跟隨系統深淺色且字體與主系統無關聯 | 已修正：Slide 除錯面板全面接入 `--popup-*`、`--accent-color`、`--toast-*` 並補齊亮色五環對比；隱私與條款頁讀取 `wmcx_boot_prefs` 主題與強調色，並統一字體與 `:focus-visible` |
| HTML 大量內嵌 `style` 與 JS `.style` 操作 | `index.html` 約 29 處、`Scripts/main.js` 142 處、`Scripts/helper.js` 64 處 | 初始隱藏與動態版面大量使用內聯樣式，提高響應式覆寫與狀態衝突風險 | 保留為長期漸進收斂項目，後續功能改版時逐步改以 `hidden` 屬性、語意狀態 class 與 CSS 變數切換 |
