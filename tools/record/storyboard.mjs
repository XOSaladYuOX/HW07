// 分鏡與旁白稿（錄影、TTS、合成都讀這個檔案；改這裡就能重錄）
// minSec：這一段至少要停留幾秒（如果旁白比較長，會自動延長到旁白結束 + 0.6 秒）
export const VOICE = 'zh-TW-HsiaoChenNeural';
export const RATE = '+8%';

export const STEPS = [
  { id: 'title', title: '標題畫面', minSec: 7,
    narration: '歡迎觀看 1142927 HW07，網頁版黑白棋。只用 HTML、CSS 和原生 JavaScript 寫成，部署在 GitHub Pages，打開瀏覽器就能玩。' },
  { id: 'hints', title: '開始遊戲・可下位置提示開關', minSec: 9,
    narration: '按下開始遊戲後，背景音樂開始播放。棋盤上的小圓點是可以下的位置，右邊的開關可以隨時隱藏或顯示提示。' },
  { id: 'play', title: '落子預覽・掉落與 3D 翻子動畫', minSec: 15,
    narration: '滑鼠移到合法位置時，會出現半透明的預覽，會被翻的棋子也會發光標示。落子時棋子會掉落彈跳，被夾住的棋子則依照距離，由近到遠依序做 3D 翻轉。' },
  { id: 'undo', title: '悔棋與步數紀錄', minSec: 8,
    narration: '右側會記錄每一手棋。下錯了可以按悔棋，對電腦時會一次退回到你的回合。' },
  { id: 'level', title: '四種難度', minSec: 8,
    narration: '電腦有簡單、普通、困難、地獄四種難度，對局中也可以隨時切換。' },
  { id: 'hell', title: '地獄難度：AI 思考中', minSec: 12,
    narration: '地獄難度使用 Bitboard、Alpha-Beta 剪枝、迭代加深和置換表，並在 Web Worker 中運算，所以思考時畫面不會卡住。剩下二十個空格以內，還會完全搜尋到終局。' },
  { id: 'end', title: '終局判定與勝利特效', minSec: 12,
    narration: '雙方都無子可下時遊戲結束，自動計算勝負。贏了會放出彩帶和煙火，輸了則會下起小雨。' },
  { id: 'audio', title: '音樂與音效開關', minSec: 10,
    narration: '所有的音樂和音效都是用 Web Audio API 即時合成的，可以分別開關並調整音量。' },
  { id: 'outro', title: '1142927-HW07', minSec: 6,
    narration: '以上就是功能介紹，歡迎到 GitHub Pages 試玩，挑戰地獄難度！' },
];
