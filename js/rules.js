/*
 * rules.js — Othello 規則（純邏輯，不含畫面）
 * 棋盤：長度 64 的陣列，索引 = row * 8 + col；0 = 空、1 = 黑、2 = 白。
 * 同時可在瀏覽器（全域 OthelloRules）與 Node.js（module.exports）使用。
 */
(function (root) {
  'use strict';

  const EMPTY = 0, BLACK = 1, WHITE = 2;
  const DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

  function opponent(color) { return 3 - color; }

  /** 標準開局：D4、E5 白；D5、E4 黑；黑先。 */
  function createBoard() {
    const b = new Array(64).fill(EMPTY);
    b[27] = WHITE; b[36] = WHITE; // d4 e5
    b[28] = BLACK; b[35] = BLACK; // e4 d5
    return b;
  }

  /**
   * 在 idx 落 color 子會翻掉的棋子，依「方向、由近到遠」排列。
   * 每個元素：{ idx, dist }（dist = 與落子點的距離，用來排動畫順序）。
   */
  function getFlips(board, idx, color) {
    if (idx < 0 || idx > 63 || board[idx] !== EMPTY) return [];
    const r0 = idx >> 3, c0 = idx & 7, opp = opponent(color);
    const flips = [];
    for (const [dr, dc] of DIRS) {
      let r = r0 + dr, c = c0 + dc;
      const line = [];
      while (r >= 0 && r < 8 && c >= 0 && c < 8 && board[r * 8 + c] === opp) {
        line.push({ idx: r * 8 + c, dist: line.length + 1 });
        r += dr; c += dc;
      }
      if (line.length && r >= 0 && r < 8 && c >= 0 && c < 8 && board[r * 8 + c] === color) {
        flips.push(...line);
      }
    }
    return flips;
  }

  function isValidMove(board, idx, color) { return getFlips(board, idx, color).length > 0; }

  function getValidMoves(board, color) {
    const moves = [];
    for (let i = 0; i < 64; i++) if (board[i] === EMPTY && isValidMove(board, i, color)) moves.push(i);
    return moves;
  }

  function hasValidMove(board, color) {
    for (let i = 0; i < 64; i++) if (board[i] === EMPTY && isValidMove(board, i, color)) return true;
    return false;
  }

  /** 落子並翻子（直接修改 board），回傳被翻的棋子列表；不合法回傳 null。 */
  function applyMove(board, idx, color) {
    const flips = getFlips(board, idx, color);
    if (!flips.length) return null;
    board[idx] = color;
    for (const f of flips) board[f.idx] = color;
    return flips;
  }

  function countDiscs(board) {
    let black = 0, white = 0;
    for (const v of board) { if (v === BLACK) black++; else if (v === WHITE) white++; }
    return { black, white, empty: 64 - black - white };
  }

  function isGameOver(board) { return !hasValidMove(board, BLACK) && !hasValidMove(board, WHITE); }

  /** 0..63 → "a1".."h8"（欄 a–h、列 1–8 由上往下） */
  function toCoord(idx) { return 'abcdefgh'[idx & 7] + ((idx >> 3) + 1); }
  function fromCoord(s) {
    const c = 'abcdefgh'.indexOf(s[0].toLowerCase()), r = parseInt(s.slice(1), 10) - 1;
    return (c < 0 || r < 0 || r > 7) ? -1 : r * 8 + c;
  }

  const api = { EMPTY, BLACK, WHITE, opponent, createBoard, getFlips, isValidMove, getValidMoves,
    hasValidMove, applyMove, countDiscs, isGameOver, toCoord, fromCoord };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.OthelloRules = api;
})(typeof self !== 'undefined' ? self : globalThis);
