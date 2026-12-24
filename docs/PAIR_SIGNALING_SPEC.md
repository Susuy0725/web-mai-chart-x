# Web mai Chart X 近場配對信令協定 v1 規格書

本文件定義 Web mai Chart X 近場區網同步播放所使用的配對信令協定 v1 對外契約與架構邊界，協助開發者理解連線建立流程、安全要求、配對額度控管原則與第三方自架配對伺服器的實作範圍。

- 協定版本：`roomProtocol: 1`
- 狀態：v1 規格定案
- 適用用途：Web mai Chart X 編輯器與遊玩端近場區網同步播放配對
- 傳輸方式：HTTPS 與 WSS
- 訊息格式：UTF-8 JSON
- 中繼能力：v1 不提供 TURN 能力

---

## 一、概述與 v1 範圍邊界

本協定旨在以最低信令請求量與訊息數，協助同一近場區域網路內的發起端與接收端完成 WebRTC 初始交握並建立點對點資料通道。配對完成後，信令伺服器立即退場，不再參與後續譜面、音源與播放控制傳輸。

### 1.1 設計目標

1. 近場區網同播：專注支援同一區域網路裝置間的同步播放配對。
2. 低額度消耗：不輪詢、不串流候選位址、完成交握即關閉信令連線，將伺服器請求與寫入次數壓至最低。
3. 不綁死後端實作：僅約束 Web mai Chart X 客戶端實際依賴的對外介面契約，不限制第三方伺服器的語言、框架、狀態儲存或部署架構。
4. 交接邊界清晰：資料通道開啟後，所有業務資料改由點對點連線傳輸，信令伺服器不接觸譜面或音訊內容。

### 1.2 規範用語

本文件中的關鍵詞具有以下定義：

- 必須：符合本協定對外契約的必要條件。
- 不得：本協定禁止的行為。
- 建議：基於安全性與配對額度考量所推薦的做法，實作者可視環境調整。
- 可選：由實作者自行決定是否支援的功能。

### 1.3 v1 明確非目標

以下項目明確排除於 v1 規格之外：

- **v1 不提供 TURN 能力**：不提供中繼伺服器，不轉發任何媒體或資料封包。
- 不支援 Trickle ICE：僅透過單次完整 SDP 交換建立連線，不逐條轉發 ICE candidate。
- 不提供房間列表、搜尋、歷史紀錄或使用者帳號驗證功能。
- 不轉發譜面文字、音源檔案、播放狀態或同步校時指令。
- 不保證跨對稱 NAT 或行動網路裝置之間能建立直連。

### 1.4 網路前提與已知限制

1. 客戶端目前僅設定單一公開 STUN 伺服器 `stun:stun.l.google.com:19302`，並採單次 SDP 收集模式；ICE 收集等待上限為 `1200` 毫秒，逾時即送出當下已收集到的 SDP。
2. 即使裝置位於同一無線區域網路內，若路由器啟用 AP 隔離、企業防火牆阻擋 UDP 流量，或受限於瀏覽器 mDNS 隱私規則無法解析區域位址，仍可能導致直連失敗。此類環境限制屬於 v1 規格預期行為，並非配對伺服器故障。

---

## 二、契約與實作的切分

為避免將特定雲端架構綁定給所有自架者，本規格明確區分「對外契約」與「內部實作自由」。

| 面向 | 約束等級 | 說明 |
|---|---|---|
| 端點路徑與 WebSocket 升級 | 必須 | 支援根路徑或子路徑前綴下的房間建立、加入與健康檢查端點 |
| 雙向 JSON 訊息格式與交握順序 | 必須 | 依客戶端既有狀態機回應與轉發指定訊息欄位 |
| 房號格式 | 必須 | 6 位數純數字字串，符合 `^\d{6}$` |
| WebSocket 關閉原因字串 | 必須 | 客戶端仰賴特定關閉原因判斷是否保留已建立的 P2P 連線 |
| 錯誤碼與 101 升級拒絕機制 | 必須 | 業務錯誤須於升級完成後先送出 `error` 訊息再以關閉碼 `1008` 斷線 |
| 後端語言、框架與部署拓撲 | 自由 | 可為單機常駐程式、容器服務、Redis 叢集或無伺服器邊緣架構 |
| 狀態儲存與房號產生演算法 | 自由 | 只要確保單一有效房號對應唯一發起端且碰撞時不覆蓋既有房間即可 |
| 逾時清理排程與限流實作 | 建議 | 依部署成本選擇單一排程計時器、TTL 過期鍵或記憶體清理 |
| 單房成員上限與視窗時長 | 建議 | 可依負載調整，預設建議單房最多 `3` 名接收端、加入視窗 `90` 秒、配對視窗 `30` 秒 |

---

## 三、端點與傳輸契約

### 3.1 子路徑前綴相容規則

客戶端將使用者設定的配對伺服器網址正規化後去除結尾斜線，並透過以下方式組合連線網址：

```js
new URL(`api/room/${path}`, `${pairServerUrl}/`)
```

其中 `path` 為 `create` 或 `join/{code}`，協定為 `https:` 或 `wss:` 時自動轉為 `wss:`，其餘合法 HTTP/WS 協定轉為 `ws:`。第三方伺服器可部署於網域根路徑或任意子路徑前綴下，但必須在該前綴內保留 `api/room/create` 與 `api/room/join/{code}` 路由。

### 3.2 端點定義

| 方法與路徑 | 升級要求 | 預期回應 | 用途 |
|---|---|---|---|
| `GET /` 或 `GET /health` | 無 | HTTP `200` JSON，建議包含 `service`、`status`、`roomProtocol: 1` | 健康檢查與協定版本探測 |
| `GET /api/room/create` | 必須為 `GET` 且含 `Upgrade: websocket` | 成功回傳 `101 Switching Protocols` 並送出 `created`；非升級請求回傳 `426` | 發起端建立房間 |
| `GET /api/room/join/{code}` | 必須為 `GET` 且含 `Upgrade: websocket` | `{code}` 必須符合 `^\d{6}$`；成功升級後送出 `joined` 或拒絕錯誤；非升級請求回傳 `426` | 接收端加入房間 |
| 其他路徑 | 無 | HTTP `404` | 拒絕未定義端點 |

---

## 四、雙向 JSON 訊息契約

所有信令訊息皆必須為 UTF-8 編碼的 JSON 物件，且包含字串型別的 `type` 欄位。

### 4.1 伺服器傳送至發起端

| `type` | 欄位與型別 | 觸發時機 |
|---|---|---|
| `created` | `code`: String、`expiresAt`: Number、`occupied`: Number、`connected`: Number | 發起端房間建立完成時立即送出；`expiresAt` 為 Unix 毫秒時間戳記 |
| `occupancy` | `occupied`: Number、`connected`: Number | 成員加入、配對完成、逾期釋放或連線狀態異動時推送；人數包含發起端本身 |
| `offer` | `memberId`: String、`sdp`: String | 轉發接收端送出的 SDP offer；`memberId` 必須由伺服器依來源連線指派 |
| `error` | `code`: String | 發生限流、無效訊號或房間建立失敗時送出 |

### 4.2 伺服器傳送至接收端

| `type` | 欄位與型別 | 觸發時機 |
|---|---|---|
| `joined` | `memberId`: String、`pairUntil`: Number | 接收端成功保留席位時立即送出；`pairUntil` 為 Unix 毫秒時間戳記 |
| `answer` | `memberId`: String、`sdp`: String | 轉發發起端針對該成員回應的 SDP answer |
| `error` | `code`: String | 房號無效、額滿、已截止加入、配對逾時、限流或無效訊號時送出 |

### 4.3 接收端傳送至伺服器

| `type` | 欄位與型別 | 處理規則與安全性要求 |
|---|---|---|
| `offer` | `sdp`: String | 僅於該席位處於 `joined` 狀態且 `sdp` 為非空字串時轉發給發起端；伺服器必須忽略訊息內自填的 `memberId`，改用與該 WebSocket 連線綁定的識別碼 |

### 4.4 發起端傳送至伺服器

| `type` | 欄位與型別 | 處理規則與狀態前提 |
|---|---|---|
| `answer` | `memberId`: String、`sdp`: String | 僅於該成員處於 `offered` 狀態且 `sdp` 為非空字串時，轉發給對應的接收端連線並更新為 `answered` |
| `connected` | `memberId`: String | 僅於該成員處於 `answered` 狀態且資料通道開啟後送出；伺服器將該席位標記為 `connected`、更新 `occupancy`，並以 `1000` / `paired` 關閉該接收端信令連線 |
| `release` | `memberId`: String | 發起端偵測到對端離開或連線失敗時送出；伺服器釋放該席位、更新 `occupancy`，並以 `1000` / `slotReleased` 關閉對應接收端仍開啟的信令連線 |

### 4.5 訊息驗證規則

- 伺服器必須檢查 JSON 解析是否成功；格式錯誤或超出大小上限時，應送出 `invalidSignal` 並關閉連線。
- 伺服器必須驗證 `sdp` 為長度大於 0 的字串。
- 對於不存在的 `memberId` 或不符合目前狀態階段的訊息，伺服器應忽略或拒絕，不得將訊號誤轉給其他成員。
- 已標記為 `connected` 的席位不再接收或轉發任何 `offer`、`answer` 或 `connected` 訊息。

---

## 五、配對交握流程與 WebSocket 關閉原因契約

### 5.1 標準配對時序

```mermaid
sequenceDiagram
    participant H as "發起端"
    participant S as "信令伺服器"
    participant C as "接收端"

    H->>S: "WSS GET /api/room/create"
    S-->>H: "created (code, expiresAt, occupied, connected)"
    C->>S: "WSS GET /api/room/join/{code}"
    S-->>H: "occupancy (occupied, connected)"
    S-->>C: "joined (memberId, pairUntil)"
    C->>S: "offer (sdp)"
    S-->>H: "offer (memberId, sdp)"
    H->>S: "answer (memberId, sdp)"
    S-->>C: "answer (memberId, sdp)"
    C<<->>H: "WebRTC DataChannel wmcx-sync 開啟"
    H->>S: "connected (memberId)"
    S-->>H: "occupancy (occupied, connected)"
    S--xC: "Close 1000, reason: paired"
    Note over H,C: "後續同步皆透過 DataChannel，信令不再介入"
    H--xS: "主動結束 pairingFinished 或到期 signalingComplete"
```

### 5.2 WebSocket 關閉原因契約

Web mai Chart X 客戶端直接依據 WebSocket 關閉事件中的 `reason` 字串判斷連線生命週期狀態，伺服器實作必須遵守以下關閉原因語意：

| 關閉原因字串 | 關閉碼 | 發送方與接收方 | 客戶端行為語意 |
|---|---|---|---|
| `paired` | `1000` | 伺服器 → 接收端 | 收到 `connected` 確認後關閉；接收端據此保留已建立的 P2P 連線，不視為斷線 |
| `signalingComplete` | `1000` | 伺服器 → 發起端 | 加入視窗到期且已無進行中配對席位；若已有成員直連則保留 P2P 並清除倒數，否則中斷並提示已截止加入 |
| `hostLeft` | `1000` | 伺服器 → 接收端 | 發起端於配對期間離線；接收端若尚未直連則中斷並提示房主已關閉房間 |
| `slotReleased` | `1000` | 伺服器 → 接收端 | 發起端送出 `release` 釋放該席位後由伺服器關閉殘留信令連線 |
| `pairingFinished` | `1000` | 發起端 → 伺服器 | 發起端手動點擊完成配對，主動結束加入視窗並保留既有 P2P 連線 |

若伺服器於其他錯誤情況關閉連線，應使用第六節定義的錯誤碼作為 `reason`，並搭配關閉碼 `1008`。

---

## 六、錯誤碼與拒絕機制

### 6.1 升級後回傳錯誤的必要性

瀏覽器 WebSocket API 無法讓前端 JavaScript 讀取 HTTP 握手失敗時的回應本文，也無法可靠取得自訂狀態碼。因此，伺服器在處理業務層拒絕條件時，必須先完成 `101 Switching Protocols` 升級，立即傳送 JSON 錯誤訊息，再以關閉碼 `1008` 與相同錯誤碼字串關閉連線：

```json
{ "type": "error", "code": "roomFull" }
```

例外情況為協定升級前之安全或路由攔截，例如缺少 `Upgrade: websocket` 回傳 HTTP `426`、未定義路徑回傳 HTTP `404`、Origin 不在白名單內回傳 HTTP `403`。

### 6.2 標準錯誤碼

| 錯誤碼 | 觸發情境 | 適用對象 |
|---|---|---|
| `roomFull` | 房間目前有效與保留中的接收端人數已達上限 | 接收端 |
| `joinClosed` | 房間已超過加入視窗期限，不接受新成員加入 | 接收端 |
| `roomUnavailable` | 房號不存在、發起端已離線，或建立房間重試碰撞仍失敗 | 發起端與接收端 |
| `pairExpired` | 單一席位超過配對視窗仍未完成交握 | 接收端 |
| `rateLimited` | 觸發來源 IP 或房號維度的速率限制 | 發起端與接收端 |
| `invalidSignal` | 訊息非合法 JSON、格式不符或超過大小上限 | 發起端與接收端 |

客戶端遇到未列於上表的錯誤碼時，會退回顯示 `roomUnavailable`。

---

## 七、安全建議與配對額度控管原則

### 7.1 安全防護建議

1. **Origin 驗證與預設拒絕**：正式部署環境必須驗證 HTTP `Origin` 標頭是否位於明確設定的白名單內；未設定白名單且未顯式開放全部來源時，伺服器應預設回傳 HTTP `403` 拒絕連線。
2. **雙層速率限制**：6 位數房號僅有一百萬種組合，單獨依賴房號無法防止暴力列舉。建議至少實作兩層限流：依來源 IP 限制建立與加入頻率，以及依房號加來源 IP 限制加入嘗試頻率，避免單一攻擊者影響其他正常使用者加入同一房間。
3. **資源與訊息邊界**：建議限制單則信令訊息長度上限為 `32768` 字元、單房接收端上限為 `3` 席、房間加入視窗為 `90` 秒、單席配對視窗為 `30` 秒。
4. **成員識別碼隔離**：伺服器必須為每條加入連線產生不可預測的 `memberId` 並於伺服器端綁定，不得信任接收端在訊息中自報的身份欄位。

### 7.2 低額度消耗設計原則

本協定 v1 設計以不增加現有配對額度消耗為核心前提。未來若對客戶端連線機制進行重構，仍須維持以下基準：

- 不得導入 HTTP 或 WebSocket 輪詢來查詢房間狀態或人數。
- 不得於 v1 導入 Trickle ICE 候選位址串流，避免每次配對暴增數十則信令訊息。
- 每次建立房間僅允許 `1` 次 WebSocket 升級；每位接收端每次加入僅允許 `1` 次 WebSocket 升級。
- 每席完成配對的標準訊息交換維持最少必要封包：`joined`、`offer`、`answer`、`connected` 與必要的 `occupancy` 更新。
- 成員完成配對後應立即關閉其信令連線；房間不再接受新成員且無進行中席位時，應立即關閉發起端信令連線並清除排程。

---

## 八、P2P 交接邊界

1. WebRTC 資料通道固定由接收端以名稱 `wmcx-sync` 建立，發起端透過 `ondatachannel` 事件接收。
2. 資料通道狀態進入 `open` 後，發起端會向信令伺服器送出 `connected` 並停止該席位的配對逾時計時器。
3. 自此之後，所有譜面同步、音源分塊傳輸、同步起播校時以及播放、暫停、跳轉、重播與倍速控制指令皆直接透過 `wmcx-sync` 點對點傳輸，與信令伺服器完全無關。
4. 若發起端與接收端已完成直連，即使信令連線因到期收到 `signalingComplete` 或因手動結束送出 `pairingFinished` 而關閉，既有的 P2P 同步播放仍會持續運作。

---

## 九、官方參考實作與架構說明

本節說明 Web mai Chart X 倉庫內附的官方參考實作架構，僅供評估效能與成本之用，並非第三方自架後端的強制要求。

官方參考實作位於 `signaling/worker.mjs` 與 `signaling/syncRoom.mjs`，採「無伺服器邊緣運算閘道」搭配「單房有狀態實例」架構；實際部署平台為 Cloudflare Workers 與 Durable Objects，具備以下節省配對額度的設計：

1. **無外部資料庫依賴**：入口閘道僅負責健康檢查、Origin 檢查、限流與依 6 位數房號導向對應的房間實例；房間狀態完全由該房間的單一有狀態實例持有。
2. **休眠式 WebSocket 與附著狀態**：使用休眠式 WebSocket API 接收連線，並將 `expiresAt`、`alarmAt` 與各席位的配對狀態序列化附著於發起端 WebSocket 上，讓實例於閒置等待期間可安全釋放記憶體而不遺失房間狀態。
3. **單一到期排程計時器**：建立房間時先設定單一 `alarm` 於 `expiresAt` 觸發，避免寫入競態；後續成員加入、配對完成與成員斷線皆沿用既有排程而不額外寫入儲存。當 `90` 秒加入視窗到期時，若仍有未完成配對的保留席位，排程會延後至最早到期的 `pairUntil` 再執行清理並關閉連線。
4. **房號碰撞重試**：建立房間時透過加密安全亂數產生 6 位數房號，若目標房間實例已存在發起端則回傳 HTTP `409`，入口閘道最多自動重試 `5` 次；全部碰撞才回傳 `roomUnavailable`。
5. **官方預設參數**：`JOIN_WINDOW_MS = 90_000`、`PAIR_WINDOW_MS = 30_000`、`MEMBER_LIMIT = 3`、`MAX_SIGNAL_LENGTH = 32_768`。官方正式部署設定範例見 `signaling/wrangler.production.example.jsonc`。
