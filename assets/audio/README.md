# assets/audio

遊戲裡的背景音樂與音效**全部由 `js/audio.js` 用 Web Audio API 即時合成**，網頁執行時不會讀取這個資料夾。

這裡的 WAV 檔是用 `npm run record:audio`，透過瀏覽器的 `OfflineAudioContext` 把**同一套合成器**輸出的結果，
用途是錄製介紹影片時用 ffmpeg 疊音軌，也方便單獨試聽。

| 檔案 | 內容 |
|---|---|
| bgm.wav | 背景音樂（Lo-fi 風格，Fmaj7–Em7–Dm7–Cmaj7，84 BPM，8 小節可無縫循環） |
| place.wav | 落子（木頭敲擊） |
| flip.wav | 翻子 |
| illegal.wav | 非法落點 |
| pass.wav | Pass |
| win.wav | 勝利 |
| lose.wav | 失敗（悲傷長號） |
| draw.wav | 平手 |
| click.wav | 按鈕 |
| undo.wav | 悔棋 |

授權：全部為本作業原創的程式合成聲音，沒有使用任何外部素材，與專案一起以 MIT 授權釋出。
