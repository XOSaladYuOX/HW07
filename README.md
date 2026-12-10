# 1142927-HW07 黑白棋 Othello（Web 版）

把期中作業的 C# 視窗版黑白棋（Mid-1142927）改寫成 **Web 版**：只用 HTML + CSS + 原生 JavaScript，不需要建置，直接用 GitHub Pages 發布。

- 🎮 **線上試玩（GitHub Pages）**：<https://xosaladyuox.github.io/HW07/>
- 🎬 **功能介紹影片**：[docs/demo.mp4](docs/demo.mp4)（1920×1080，約 1 分 43 秒，H.264 + AAC，含繁中旁白）
- 📋 分鏡表：[docs/storyboard.md](docs/storyboard.md)　🗣 旁白稿：[docs/narration.md](docs/narration.md)　✅ 測試清單：[docs/TESTING.md](docs/TESTING.md)

## 功能列表

| 類別 | 功能 |
|---|---|
| 規則 | 8×8 標準棋盤，開局 D4、E5 白，D5、E4 黑，黑先；合法步判定、八方向翻子；沒有合法步時**自動 Pass**；雙方都無步（含棋盤下滿、提早結束）時結算 |
| 模式 | 玩家（黑・先手）vs 電腦、玩家（白・後手）vs 電腦、玩家 vs 玩家 |
| 電腦難度 | 簡單、普通、困難、**地獄**（對局中可隨時切換，從電腦下一步生效） |
| 介面 | 即時黑白子數＋比例條、輪到誰、狀態說明、最後一手紅點、結算畫面（勝／負／平手與比數） |
| 操作 | 可下位置提示（可開關）、落子預覽（可開關）、悔棋（Ctrl+Z 也可以）、重新開始、步數紀錄（含 Pass 與翻子數）、電腦嘲諷台詞（可開關，沿用視窗版的設計） |
| 動畫 | 落子掉落彈跳＋漣漪；**3D 翻子**（`rotateY`，翻轉時棋子跳起），依距離**由近到遠**依序翻；滑鼠移到合法位置出現半透明預覽、會被翻的棋子發出金框；電腦「思考中」動畫；勝利彩帶＋煙火、失敗下雨、平手星光；計分數字跳動 |
| 聲音 | 背景音樂（開關、音量）；落子、翻子、非法落點、Pass、勝利、失敗、平手、悔棋、按鈕音效（開關、音量）。全部由 **Web Audio API 即時合成**，沒有使用外部素材；第一次點擊「開始遊戲」後才開始播放（瀏覽器自動播放限制） |
| 其他 | AI 在 **Web Worker** 中運算，畫面不會卡住；設定會存在 localStorage；響應式版面（桌機三欄、平板兩欄、手機單欄）；用 `file://` 直接開也能玩（Worker 不能用時自動改在主執行緒計算） |

## 操作方式

1. 開啟網頁，按「**開始遊戲**」（同時開始播放背景音樂）。
2. 在右側選擇**模式**與**電腦難度**。改變模式會開新局。
3. 輪到你時，棋盤上的小圓點就是可以下的位置。滑鼠移過去會出現預覽，**左鍵點擊**落子。點到不能下的位置，格子會搖晃並顯示原因。
4. 「↶ 悔棋」：對電腦時退回到你上一次下棋前；雙人模式退一手。電腦思考中也可以悔棋。
5. 「⟳ 重新開始」：任何時候都能立即開新局。
6. 右上角 🎵／🔊 或右側面板可以開關音樂、音效並調整音量。

## 檔案結構

```
HW07/
├─ index.html              主頁面（<title> 與頁面標題都有「1142927-HW07」）
├─ css/style.css           版面、棋盤、3D 棋子、所有動畫、響應式
├─ js/
│  ├─ rules.js             規則（陣列版，畫面與測試共用）
│  ├─ engine.js            AI 引擎（Bitboard、搜尋、評估、開局庫）
│  ├─ ai-worker.js         Web Worker：載入 rules.js + engine.js，在背景思考
│  ├─ audio.js             Web Audio 合成器（背景音樂、音效、離線輸出 WAV）
│  ├─ effects.js           Canvas 粒子特效（彩帶、煙火、雨、星光）
│  └─ main.js              回合流程、介面、動畫、悔棋、設定
├─ assets/audio/           由同一套合成器輸出的 WAV（影片合成用；網頁本身不需要）
├─ docs/
│  ├─ demo.mp4             功能介紹影片
│  ├─ storyboard.md        分鏡表
│  ├─ narration.md         旁白稿
│  └─ TESTING.md           測試清單
├─ tests/rules.test.mjs    自動測試（perft、Bitboard 一致性、邊界情況、AI）
├─ tools/record/           自動錄影流程（Playwright + ffmpeg + edge-tts）
│  ├─ storyboard.mjs       分鏡與旁白資料
│  ├─ server.mjs           本機靜態伺服器
│  ├─ render-audio.mjs     輸出 assets/audio/*.wav
│  ├─ tts.mjs              edge-tts 產生旁白
│  ├─ record.mjs           Playwright 錄影 + timeline.json
│  ├─ mix.mjs              ffmpeg 混音、ducking、輸出 MP4
│  └─ run-all.mjs          npm run record 的主程式
└─ package.json
```

## AI 演算法

### 難度設定

| 難度 | 做法 |
|---|---|
| 簡單 | 只看 1 步，分數加上 ±9 子左右的隨機雜訊，25% 機率隨手亂下 |
| 普通 | 搜尋 3 層，加少量隨機雜訊；剩 8 空格時算到終局 |
| 困難 | 迭代加深最多 6 層、每步 1 秒；剩 12 空格完全搜尋 |
| **地獄** | 開局庫 → 迭代加深（每步約 2.5 秒，中盤通常可搜到 10～12 層）→ **剩 20 空格以內完全搜尋終局** |

### 1. Bitboard
每種顏色用**兩個 32-bit 整數**表示（`lo` = 第 1～4 列，`hi` = 第 5～8 列），不用 BigInt，速度快很多。
合法步用 Dumb7Fill 對 8 個方向做位移與遮罩（水平／斜向要遮掉 A、H 欄避免繞行），64 位元的位移拆成兩個 32-bit 的位移合成。
自動測試用 1.8 萬個隨機局面比對：Bitboard 的合法步和陣列版完全一致。

### 2. Negamax + Alpha-Beta + PVS + 迭代加深
- Negamax：`分數(盤面) = max{ −分數(下完後輪到對手的盤面) }`，Max/Min 合併成一個函式。
- Alpha-Beta 剪枝；第一個走法用完整窗口，其餘用**零窗口試探（PVS）**，失敗才重搜。
- **迭代加深**：深度 1、2、3……直到時間用完，採用最後一個完整搜完的深度；上一層的最佳著手下一層先搜。每 1024 個節點檢查一次時間，超時立刻中止。
- 搜尋中某方無步 → Pass（深度不減）；雙方都無步 → 直接以勝負計分。

### 3. 置換表（Zobrist Hashing）
每個格子 × 顏色各有一組隨機數，盤面雜湊 = 所有棋子的隨機數 XOR（加上輪到誰）。落子與翻子時**增量更新**（翻一顆 = XOR 黑 ⊕ 白）。
用兩組 32-bit 雜湊：一組當索引（2²⁰ 格），一組當驗證碼。表中存分數、深度、上下界旗標與最佳著手。

### 4. 走法排序
置換表的最佳著手 → Killer moves（每層 2 個）→ History heuristic → 靜態優先度（**角最先、X 格最後**）。

### 5. 評估函數（依開局／中盤／殘局調整比重）
| 項目 | 說明 |
|---|---|
| 行動力 | 自己可下步數 − 對手可下步數（正規化） |
| 潛在行動力 | 對手棋子旁的空格多 → 我之後的落點多（前緣子越少越好） |
| 角落佔領 | 角永遠不會被翻，權重最高 |
| X / C 格懲罰 | 相鄰的角還空著時，佔 X 格（角的斜對角）、C 格（角旁的邊）扣分 |
| 穩定子 | 從自己的角沿邊連續延伸的棋子，以及下滿的邊 |
| 邊的形勢 | 位置權重表（邊上的 A、B 格加分，C、X 格扣分） |
| 奇偶性 | 空格數為奇數時輪到的一方通常能下最後一手 |

### 6. 終局完全搜尋（Perfect endgame solver）
空格數 ≤ 門檻（地獄 20）時，不再用評估函數，而是一路搜到終局，分數 = 最終子數差，保證下出最佳解。
使用 **Fastest-first** 排序（讓對手可下步數最少的先搜）＋ PVS ＋ 置換表。實測 16～18 空格約 0.5～1 秒，20 空格約 3 秒。
（15～20 空格時會先跑 0.75 秒中盤搜尋當作保底與排序依據；萬一終局搜尋超時，就採用中盤的結果。）

### 7. 開局庫
收錄虎（Tiger）、水牛（Buffalo）、煙囪、玫瑰、斜角、平行等常見定石，並自動套用 4 種保持開局盤面不變的對稱（所以玩家第一手不論下 F5、E6、D3、C4 都能接上）。只採用目前合法的著手。

### 8. Web Worker
`ai-worker.js` 在背景執行緒中執行引擎，主執行緒只負責畫面。每次請求帶一個編號，悔棋或重新開始後，舊的結果會被丟棄。

## 本機執行與測試

```bash
npm start          # http://localhost:8080/（或直接用瀏覽器開 index.html）
npm test           # 規則與 AI 自動測試
```

## 錄製介紹影片（npm run record）

### 需要安裝

| 工具 | 用途 | 安裝 |
|---|---|---|
| Node.js 18 以上 | 執行腳本 | <https://nodejs.org/> |
| Playwright + Chromium | 自動操作並錄影 | `npm install` 後執行 `npx playwright install chromium` |
| ffmpeg | 混音、輸出 MP4 | Windows：`winget install Gyan.FFmpeg`；macOS：`brew install ffmpeg`；Ubuntu：`sudo apt install ffmpeg` |
| edge-tts（Python 3） | 產生繁中旁白 | `pip install edge-tts` |

### 一鍵執行

```bash
npm install
npx playwright install chromium
npm run record
```

流程：
1. 用 OfflineAudioContext 把遊戲的合成器輸出成 `assets/audio/*.wav`。
2. 用 edge-tts（`zh-TW-HsiaoChenNeural`）把旁白產生成 `build/tts/*.mp3`，並量出每段長度。
3. 啟動本機伺服器，用 Playwright 以 1920×1080 錄影，依照分鏡自動操作，畫面下方加字幕與模擬游標，每段的開始時間與每個音效的時間寫進 `build/timeline.json`。每段至少停留到旁白講完。
4. ffmpeg 依 timeline 疊上背景音樂（只在音樂開著的區間）、音效（adelay 到對應時間）、旁白，並用 sidechain compress 讓背景音樂在旁白時自動變小（ducking），輸出 `docs/demo.mp4`（H.264 + AAC）。

如果 edge-tts 沒安裝或連不上，會自動略過旁白，影片仍有背景音樂與音效。
也可以分段執行：`npm run record:audio`、`record:tts`、`record:video`、`record:mix`。

## 部署到 GitHub Pages

```bash
git init
git add .
git commit -m "1142927-HW07 Othello Web 版"
git branch -M main
git remote add origin https://github.com/XOSaladYuOX/HW07.git
git push -u origin main
```

接著到 GitHub 專案頁面 → **Settings → Pages** → Source 選 **Deploy from a branch**，Branch 選 `main`、資料夾 `/ (root)` → Save。
約一分鐘後就能在 <https://xosaladyuox.github.io/HW07/> 開啟（網址格式：`https://<帳號>.github.io/<專案名稱>/`）。

## 與視窗版（Mid-1142927）的差異

| 視窗版（C# WinForms） | Web 版（本作業） |
|---|---|
| `int[64]` 陣列 + Minimax/Alpha-Beta，三種難度 | 陣列版規則（畫面）+ **Bitboard 引擎**（AI），四種難度，新增**地獄** |
| 殘局 ≤ 10 空格精確搜尋 | 地獄 ≤ 20 空格完全搜尋，加上置換表、PVS、Killer/History、開局庫 |
| `Task.Run` 背景執行緒 | **Web Worker** |
| GDI+ 繪圖、`cos` 縮放模擬翻面 | CSS 3D `rotateY` 真正的翻轉、掉落彈跳、粒子特效 |
| 自己產生 WAV 交給 SoundPlayer | **Web Audio API** 即時合成，另外新增背景音樂 |
| 玩家固定執黑 | 可選先手／後手，或雙人對戰；新增悔棋與步數紀錄 |
