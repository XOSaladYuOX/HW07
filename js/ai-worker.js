/* ai-worker.js — 在背景執行緒跑 AI，畫面不會卡住 */
importScripts('rules.js', 'engine.js');

self.onmessage = (e) => {
  const { id, board, color, level, history } = e.data;
  try {
    const res = self.OthelloEngine.think(board, color, level, history);
    self.postMessage(Object.assign({ id }, res));
  } catch (err) {
    // 出錯時退回第一個合法步，確保遊戲不會卡住
    const moves = self.OthelloRules.getValidMoves(board, color);
    self.postMessage({ id, move: moves.length ? moves[0] : -1, error: String(err), type: 'fallback' });
  }
};
