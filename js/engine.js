/*
 * engine.js — Othello AI 引擎（Bitboard + Negamax/Alpha-Beta/PVS + 迭代加深 + 置換表 + 終局完全搜尋）
 *
 * Bitboard：每個顏色用兩個 32-bit 整數表示（lo = 第 0~31 格 = 第 1~4 列，hi = 第 32~63 格 = 第 5~8 列），
 *           第 i 個 bit 代表 board[i]（i = row*8+col）。
 * 引擎在 Web Worker 中執行（ai-worker.js），也可以在 Node.js 中執行（測試用）。
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- 基本位元運算
  function popcnt(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    x = (x + (x >>> 4)) & 0x0f0f0f0f;
    return Math.imul(x, 0x01010101) >>> 24;
  }
  function bitIndex(b) { return 31 - Math.clz32(b); } // b 只有一個 bit

  // 位移結果用模組變數回傳，避免建立物件
  let SL = 0, SH = 0;
  function shl(l, h, n) { SH = (h << n) | (l >>> (32 - n)); SL = l << n; }
  function shr(l, h, n) { SL = (l >>> n) | (h << (32 - n)); SH = h >>> n; }
  // 八個方向：位移量、左移或右移、對手棋子的遮罩（水平與斜向要去掉 A、H 兩欄避免繞行）
  const INNER = 0x7e7e7e7e | 0, ALL = 0xffffffff | 0;
  const DIR_N = [1, 1, 8, 8, 9, 9, 7, 7];
  const DIR_LEFT = [true, false, true, false, true, false, true, false];
  const DIR_MASK = [INNER, INNER, ALL, ALL, INNER, INNER, INNER, INNER];

  // 合法步（結果放在 ML/MH）
  let ML = 0, MH = 0;
  function genMoves(pl, ph, ol, oh) {
    const el = ~(pl | ol), eh = ~(ph | oh);
    let rl = 0, rh = 0;
    for (let d = 0; d < 8; d++) {
      const n = DIR_N[d], m = DIR_MASK[d];
      const mL = ol & m, mH = oh & m;
      let tl, th;
      if (DIR_LEFT[d]) {
        shl(pl, ph, n); tl = SL & mL; th = SH & mH;
        for (let k = 0; k < 5; k++) { shl(tl, th, n); tl |= SL & mL; th |= SH & mH; }
        shl(tl, th, n);
      } else {
        shr(pl, ph, n); tl = SL & mL; th = SH & mH;
        for (let k = 0; k < 5; k++) { shr(tl, th, n); tl |= SL & mL; th |= SH & mH; }
        shr(tl, th, n);
      }
      rl |= SL & el; rh |= SH & eh;
    }
    ML = rl; MH = rh;
  }
  function countMoves(pl, ph, ol, oh) { genMoves(pl, ph, ol, oh); return popcnt(ML) + popcnt(MH); }

  // 每一格往八個方向的射線（翻子用）
  const RAYS = [];
  (function () {
    const D = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
    for (let s = 0; s < 64; s++) {
      const list = [];
      for (const [dr, dc] of D) {
        const ray = [];
        let r = (s >> 3) + dr, c = (s & 7) + dc;
        while (r >= 0 && r < 8 && c >= 0 && c < 8) { ray.push(r * 8 + c); r += dr; c += dc; }
        if (ray.length >= 2) list.push(Int8Array.from(ray));
      }
      RAYS.push(list);
    }
  })();

  // 翻子（結果放在 FL/FH）
  let FL = 0, FH = 0;
  function bitAt(l, h, s) { return s < 32 ? (l >>> s) & 1 : (h >>> (s - 32)) & 1; }
  function computeFlips(pl, ph, ol, oh, sq) {
    let fl = 0, fh = 0;
    const rays = RAYS[sq];
    for (let d = 0; d < rays.length; d++) {
      const ray = rays[d];
      let tl = 0, th = 0;
      for (let k = 0; k < ray.length; k++) {
        const s = ray[k];
        if (bitAt(ol, oh, s)) { if (s < 32) tl |= 1 << s; else th |= 1 << (s - 32); }
        else { if (k > 0 && bitAt(pl, ph, s)) { fl |= tl; fh |= th; } break; }
      }
    }
    FL = fl; FH = fh;
  }

  // ---------------------------------------------------------------- Zobrist hashing（兩組 32-bit 雜湊）
  let seed = 0x9e3779b9 | 0;
  function rnd32() { // xorshift32
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0;
  }
  const ZB1 = new Int32Array(64), ZW1 = new Int32Array(64), ZB2 = new Int32Array(64), ZW2 = new Int32Array(64);
  const ZF1 = new Int32Array(64), ZF2 = new Int32Array(64); // 翻子時 = 黑 ^ 白
  for (let i = 0; i < 64; i++) {
    ZB1[i] = rnd32(); ZW1[i] = rnd32(); ZB2[i] = rnd32(); ZW2[i] = rnd32();
    ZF1[i] = ZB1[i] ^ ZW1[i]; ZF2[i] = ZB2[i] ^ ZW2[i];
  }
  const ZSIDE1 = rnd32(), ZSIDE2 = rnd32();

  // ---------------------------------------------------------------- 置換表
  const TT_BITS = 20, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  const ttLock = new Int32Array(TT_SIZE);
  const ttScore = new Int32Array(TT_SIZE);
  const ttInfo = new Int32Array(TT_SIZE); // depth(8) | flag(2) << 8 | (move+1)(7) << 10 | exact-endgame(1) << 17
  const F_EXACT = 1, F_LOWER = 2, F_UPPER = 3;
  function ttClear() { ttLock.fill(0); ttInfo.fill(0); }

  // ---------------------------------------------------------------- 評估函數
  const WEIGHTS = Int16Array.from([
    100, -25, 10, 5, 5, 10, -25, 100,
    -25, -45, -2, -2, -2, -2, -45, -25,
    10, -2, 3, 1, 1, 3, -2, 10,
    5, -2, 1, 0, 0, 1, -2, 5,
    5, -2, 1, 0, 0, 1, -2, 5,
    10, -2, 3, 1, 1, 3, -2, 10,
    -25, -45, -2, -2, -2, -2, -45, -25,
    100, -25, 10, 5, 5, 10, -25, 100]);
  // 走法排序用的靜態優先度（角最先，X 格最後）
  const ORDER = Int16Array.from([
    90, 10, 60, 50, 50, 60, 10, 90,
    10, 0, 30, 30, 30, 30, 0, 10,
    60, 30, 45, 40, 40, 45, 30, 60,
    50, 30, 40, 0, 0, 40, 30, 50,
    50, 30, 40, 0, 0, 40, 30, 50,
    60, 30, 45, 40, 40, 45, 30, 60,
    10, 0, 30, 30, 30, 30, 0, 10,
    90, 10, 60, 50, 50, 60, 10, 90]);
  const CORNERS = [0, 7, 56, 63];
  const X_SQ = [9, 14, 49, 54];
  const C_SQ = [[1, 8], [6, 15], [48, 57], [55, 62]];
  // 邊：四條邊各 8 格，由角往另一個角
  const EDGES = [[0, 1, 2, 3, 4, 5, 6, 7], [56, 57, 58, 59, 60, 61, 62, 63],
    [0, 8, 16, 24, 32, 40, 48, 56], [7, 15, 23, 31, 39, 47, 55, 63]];

  function cellOf(pl, ph, ol, oh, s) {
    if (bitAt(pl, ph, s)) return 1;
    if (bitAt(ol, oh, s)) return -1;
    return 0;
  }

  // 相鄰空格數（潛在行動力 / 前緣）：回傳「和 x 相鄰的空格」的 bit 數
  // 位移後要去掉「繞到另一側」的欄：往 col+1 的方向去掉 A 欄，往 col-1 的方向去掉 H 欄
  const NOT_A = 0xfefefefe | 0, NOT_H = 0x7f7f7f7f;
  const ADJ_MASK = [NOT_A, NOT_H, ALL, ALL, NOT_A, NOT_H, NOT_H, NOT_A]; // 對應 +1,-1,+8,-8,+9,-9,+7,-7
  function adjacentEmpties(xl, xh, el, eh) {
    let al = 0, ah = 0;
    for (let d = 0; d < 8; d++) {
      if (DIR_LEFT[d]) shl(xl, xh, DIR_N[d]); else shr(xl, xh, DIR_N[d]);
      al |= SL & ADJ_MASK[d]; ah |= SH & ADJ_MASK[d];
    }
    return popcnt(al & el) + popcnt(ah & eh);
  }

  // 邊上的穩定子（從己方佔住的角沿邊連續延伸的同色棋子；整條邊下滿時整邊都穩定）
  function edgeStable(pl, ph, ol, oh) {
    let mine = 0, theirs = 0;
    const seenP = new Uint8Array(64), seenO = new Uint8Array(64);
    for (const e of EDGES) {
      let full = true;
      for (let k = 0; k < 8; k++) if (!cellOf(pl, ph, ol, oh, e[k])) { full = false; break; }
      if (full) {
        for (let k = 0; k < 8; k++) {
          const s = e[k];
          if (cellOf(pl, ph, ol, oh, s) > 0) { if (!seenP[s]) { seenP[s] = 1; mine++; } }
          else if (!seenO[s]) { seenO[s] = 1; theirs++; }
        }
        continue;
      }
      for (const dir of [1, -1]) {
        const start = dir === 1 ? 0 : 7;
        const owner = cellOf(pl, ph, ol, oh, e[start]);
        if (!owner) continue;
        for (let k = start; k >= 0 && k < 8; k += dir) {
          const s = e[k];
          if (cellOf(pl, ph, ol, oh, s) !== owner) break;
          if (owner > 0) { if (!seenP[s]) { seenP[s] = 1; mine++; } }
          else if (!seenO[s]) { seenO[s] = 1; theirs++; }
        }
      }
    }
    return mine - theirs;
  }

  /** 從「輪到的一方」的角度評估盤面（約以 1/100 子為單位）。 */
  function evaluate(pl, ph, ol, oh) {
    const el = ~(pl | ol), eh = ~(ph | oh);
    const empties = popcnt(el) + popcnt(eh);

    // 1. 行動力
    const myMob = countMoves(pl, ph, ol, oh), opMob = countMoves(ol, oh, pl, ph);
    const mobility = 100 * (myMob - opMob) / (myMob + opMob + 2);

    // 2. 潛在行動力：對手旁邊的空格多 → 我的潛在落點多
    const myFront = adjacentEmpties(pl, ph, el, eh), opFront = adjacentEmpties(ol, oh, el, eh);
    const potential = 100 * (opFront - myFront) / (myFront + opFront + 2);

    // 3. 角落、4. X/C 格（相鄰角是空的才扣分）、5. 位置權重（含邊的形勢）
    let corners = 0, xc = 0, positional = 0;
    for (let i = 0; i < 4; i++) {
      const cs = CORNERS[i], cv = cellOf(pl, ph, ol, oh, cs);
      corners += cv;
      if (cv === 0) {
        xc -= cellOf(pl, ph, ol, oh, X_SQ[i]) * 2;
        xc -= cellOf(pl, ph, ol, oh, C_SQ[i][0]) + cellOf(pl, ph, ol, oh, C_SQ[i][1]);
      }
    }
    for (let s = 0; s < 64; s++) {
      const w = WEIGHTS[s];
      if (w === 0) continue;
      const v = cellOf(pl, ph, ol, oh, s);
      if (v) positional += v * w;
    }

    // 6. 穩定子
    const stable = edgeStable(pl, ph, ol, oh);

    // 7. 奇偶性：空格是奇數時，輪到的一方通常能下到最後一手
    const parity = (empties & 1) ? 1 : -1;

    // 子數
    const discs = popcnt(pl) + popcnt(ph) - popcnt(ol) - popcnt(oh);

    // 依階段調整比重
    let score;
    if (empties > 40) {        // 開局
      score = 6 * mobility + 4 * potential + 800 * corners + 120 * xc + 4 * positional + 60 * stable - 10 * discs;
    } else if (empties > 18) { // 中盤
      score = 5 * mobility + 3 * potential + 800 * corners + 100 * xc + 3 * positional + 100 * stable + 30 * parity;
    } else {                   // 殘局
      score = 3 * mobility + 1 * potential + 700 * corners + 60 * xc + 2 * positional + 150 * stable + 80 * parity + 40 * discs;
    }
    return Math.max(-29000, Math.min(29000, Math.round(score)));
  }

  // ---------------------------------------------------------------- 搜尋
  const WIN = 60000;
  const MAX_PLY = 64;
  const killers = new Int8Array(MAX_PLY * 2).fill(-1);
  const history = new Int32Array(64);
  const moveBuf = [], scoreBuf = [];
  for (let i = 0; i < MAX_PLY + 4; i++) { moveBuf.push(new Int8Array(32)); scoreBuf.push(new Int32Array(32)); }

  let nodes = 0, deadline = 0, aborted = false;
  const ABORT = { abort: true };
  function checkTime() {
    if ((++nodes & 1023) === 0 && Date.now() > deadline) { aborted = true; throw ABORT; }
  }

  function terminalScore(pl, ph, ol, oh) {
    const d = popcnt(pl) + popcnt(ph) - popcnt(ol) - popcnt(oh);
    return d > 0 ? WIN + d : d < 0 ? -WIN + d : 0;
  }

  // 把合法步取出到 moveBuf[ply]，回傳數量
  function extractMoves(ml, mh, ply) {
    const buf = moveBuf[ply];
    let n = 0;
    while (ml) { const b = ml & -ml; buf[n++] = bitIndex(b); ml ^= b; }
    while (mh) { const b = mh & -mh; buf[n++] = 32 + bitIndex(b); mh ^= b; }
    return n;
  }

  function sortMoves(n, ply) { // 依 scoreBuf 由大到小插入排序
    const mv = moveBuf[ply], sc = scoreBuf[ply];
    for (let i = 1; i < n; i++) {
      const m = mv[i], s = sc[i];
      let j = i - 1;
      while (j >= 0 && sc[j] < s) { mv[j + 1] = mv[j]; sc[j + 1] = sc[j]; j--; }
      mv[j + 1] = m; sc[j + 1] = s;
    }
  }

  /** 中盤搜尋：Negamax + Alpha-Beta + PVS + 置換表 + Killer/History。side: 1 黑、2 白（雜湊用）。 */
  function negamax(pl, ph, ol, oh, depth, alpha, beta, ply, h1, h2, side, passed) {
    checkTime();
    genMoves(pl, ph, ol, oh);
    let ml = ML, mh = MH;
    if (!(ml | mh)) {
      genMoves(ol, oh, pl, ph);
      if (!(ML | MH)) return terminalScore(pl, ph, ol, oh);
      return -negamax(ol, oh, pl, ph, depth, -beta, -alpha, ply + 1, h1 ^ ZSIDE1, h2 ^ ZSIDE2, 3 - side, true);
    }
    if (depth <= 0) return evaluate(pl, ph, ol, oh);

    // 置換表查詢
    const slot = h1 & TT_MASK;
    let ttMove = -1;
    if (ttLock[slot] === h2) {
      const info = ttInfo[slot];
      ttMove = ((info >>> 10) & 127) - 1;
      if ((info & 255) >= depth) {
        const flag = (info >>> 8) & 3, s = ttScore[slot];
        if (flag === F_EXACT) return s;
        if (flag === F_LOWER && s >= beta) return s;
        if (flag === F_UPPER && s <= alpha) return s;
      }
    }

    const n = extractMoves(ml, mh, ply);
    const mv = moveBuf[ply], sc = scoreBuf[ply];
    const k1 = killers[ply * 2], k2 = killers[ply * 2 + 1];
    for (let i = 0; i < n; i++) {
      const m = mv[i];
      let s = ORDER[m] * 1000 + Math.min(history[m], 900000) / 1000;
      if (m === ttMove) s += 1e7;
      else if (m === k1) s += 2e5;
      else if (m === k2) s += 1e5;
      sc[i] = s;
    }
    sortMoves(n, ply);

    const origAlpha = alpha;
    let best = -Infinity, bestMove = mv[0];
    const nextSide = 3 - side;
    const zc1 = side === 1 ? ZB1 : ZW1, zc2 = side === 1 ? ZB2 : ZW2;
    for (let i = 0; i < n; i++) {
      const m = mv[i];
      computeFlips(pl, ph, ol, oh, m);
      let fl = FL, fh = FH;
      let nh1 = h1 ^ zc1[m] ^ ZSIDE1, nh2 = h2 ^ zc2[m] ^ ZSIDE2;
      let tl = fl, th = fh;
      while (tl) { const b = tl & -tl, s = bitIndex(b); nh1 ^= ZF1[s]; nh2 ^= ZF2[s]; tl ^= b; }
      while (th) { const b = th & -th, s = 32 + bitIndex(b); nh1 ^= ZF1[s]; nh2 ^= ZF2[s]; th ^= b; }
      const npl = pl | fl | (m < 32 ? 1 << m : 0), nph = ph | fh | (m >= 32 ? 1 << (m - 32) : 0);
      const nol = ol & ~fl, noh = oh & ~fh;
      let v;
      if (i === 0) {
        v = -negamax(nol, noh, npl, nph, depth - 1, -beta, -alpha, ply + 1, nh1, nh2, nextSide, false);
      } else { // PVS：先用零窗口試探
        v = -negamax(nol, noh, npl, nph, depth - 1, -alpha - 1, -alpha, ply + 1, nh1, nh2, nextSide, false);
        if (v > alpha && v < beta) v = -negamax(nol, noh, npl, nph, depth - 1, -beta, -v, ply + 1, nh1, nh2, nextSide, false);
      }
      if (v > best) { best = v; bestMove = m; }
      if (v > alpha) alpha = v;
      if (alpha >= beta) {
        if (killers[ply * 2] !== m) { killers[ply * 2 + 1] = killers[ply * 2]; killers[ply * 2] = m; }
        history[m] += depth * depth;
        break;
      }
    }

    const flag = best <= origAlpha ? F_UPPER : best >= beta ? F_LOWER : F_EXACT;
    ttLock[slot] = h2; ttScore[slot] = best;
    ttInfo[slot] = Math.min(depth, 255) | (flag << 8) | ((bestMove + 1) << 10);
    return best;
  }

  /** 終局完全搜尋：分數 = 最終子數差（空格歸勝方），Fastest-first 排序 + 置換表。 */
  function solve(pl, ph, ol, oh, alpha, beta, empties, ply, h1, h2, side) {
    checkTime();
    genMoves(pl, ph, ol, oh);
    let ml = ML, mh = MH;
    if (!(ml | mh)) {
      genMoves(ol, oh, pl, ph);
      if (!(ML | MH)) {
        const d = popcnt(pl) + popcnt(ph) - popcnt(ol) - popcnt(oh);
        return d > 0 ? d + empties : d < 0 ? d - empties : 0;
      }
      return -solve(ol, oh, pl, ph, -beta, -alpha, empties, ply + 1, h1 ^ ZSIDE1, h2 ^ ZSIDE2, 3 - side);
    }

    let slot = -1, ttMove = -1;
    const useTT = empties >= 7;
    if (useTT) {
      slot = h1 & TT_MASK;
      if (ttLock[slot] === h2) {
        const info = ttInfo[slot];
        if ((info >>> 17) & 1) { // 只採用終局搜尋存的結果
          ttMove = ((info >>> 10) & 127) - 1;
          const flag = (info >>> 8) & 3, s = ttScore[slot];
          if (flag === F_EXACT) return s;
          if (flag === F_LOWER && s >= beta) return s;
          if (flag === F_UPPER && s <= alpha) return s;
          if (flag === F_LOWER && s > alpha) alpha = s;
          if (flag === F_UPPER && s < beta) beta = s;
          if (alpha >= beta) return s;
        }
      }
    }

    const n = extractMoves(ml, mh, ply);
    const mv = moveBuf[ply], sc = scoreBuf[ply];
    if (empties > 5) { // Fastest-first：讓對手可下步數最少的先搜
      for (let i = 0; i < n; i++) {
        const m = mv[i];
        computeFlips(pl, ph, ol, oh, m);
        const npl = pl | FL | (m < 32 ? 1 << m : 0), nph = ph | FH | (m >= 32 ? 1 << (m - 32) : 0);
        sc[i] = -countMoves(ol & ~FL, oh & ~FH, npl, nph) * 100 + ORDER[m] + (m === ttMove ? 100000 : 0);
      }
      sortMoves(n, ply);
    }

    const origAlpha = alpha;
    let best = -Infinity, bestMove = mv[0];
    const zc1 = side === 1 ? ZB1 : ZW1, zc2 = side === 1 ? ZB2 : ZW2;
    for (let i = 0; i < n; i++) {
      const m = mv[i];
      computeFlips(pl, ph, ol, oh, m);
      const fl = FL, fh = FH;
      let nh1 = h1, nh2 = h2;
      if (empties >= 8) {
        nh1 ^= zc1[m] ^ ZSIDE1; nh2 ^= zc2[m] ^ ZSIDE2;
        let tl = fl, th = fh;
        while (tl) { const b = tl & -tl, s = bitIndex(b); nh1 ^= ZF1[s]; nh2 ^= ZF2[s]; tl ^= b; }
        while (th) { const b = th & -th, s = 32 + bitIndex(b); nh1 ^= ZF1[s]; nh2 ^= ZF2[s]; th ^= b; }
      }
      const npl = pl | fl | (m < 32 ? 1 << m : 0), nph = ph | fh | (m >= 32 ? 1 << (m - 32) : 0);
      let v;
      if (i === 0) v = -solve(ol & ~fl, oh & ~fh, npl, nph, -beta, -alpha, empties - 1, ply + 1, nh1, nh2, 3 - side);
      else {
        v = -solve(ol & ~fl, oh & ~fh, npl, nph, -alpha - 1, -alpha, empties - 1, ply + 1, nh1, nh2, 3 - side);
        if (v > alpha && v < beta) v = -solve(ol & ~fl, oh & ~fh, npl, nph, -beta, -v, empties - 1, ply + 1, nh1, nh2, 3 - side);
      }
      if (v > best) { best = v; bestMove = m; }
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }

    if (useTT) {
      const flag = best <= origAlpha ? F_UPPER : best >= beta ? F_LOWER : F_EXACT;
      ttLock[slot] = h2; ttScore[slot] = best;
      ttInfo[slot] = 64 | (flag << 8) | ((bestMove + 1) << 10) | (1 << 17);
    }
    return best;
  }

  // ---------------------------------------------------------------- 開局庫（標準記譜，黑先；會自動套用 4 種對稱）
  const BOOK_LINES = [
    'f5d6c3d3c4f4f6f3e6e7',      // 虎 Tiger
    'f5d6c3d3c4f4c5b3c2',        // 水牛 Buffalo
    'f5d6c3d3c4f4f6b4',          // 煙囪 Chimney
    'f5d6c3d3c4f4e3',            // Aubrey
    'f5d6c3d3c4b3',              // 
    'f5d6c5f4e3f6d3e6',          // 玫瑰系
    'f5d6c5f4e3c6d3f6e6d7',      // 
    'f5d6c4d3c3',                //
    'f5f6e6f4e3c5c4',            // 斜角（Diagonal）
    'f5f6e6f4c3',                //
    'f5f4e3f6d3',                // 平行（Parallel）
    'f5d6c3f4',                  //
  ];
  // 4 種保持初始局面的對稱：恆等、主對角翻轉、副對角翻轉、旋轉 180°
  const SYMS = [
    (r, c) => [r, c], (r, c) => [c, r], (r, c) => [7 - c, 7 - r], (r, c) => [7 - r, 7 - c]];
  function parseLine(s) {
    const out = [];
    for (let i = 0; i < s.length; i += 2) {
      const c = 'abcdefgh'.indexOf(s[i]), r = +s[i + 1] - 1;
      out.push(r * 8 + c);
    }
    return out;
  }
  const BOOK = [];
  for (const line of BOOK_LINES) {
    const seq = parseLine(line);
    for (const f of SYMS) BOOK.push(seq.map(sq => { const [r, c] = f(sq >> 3, sq & 7); return r * 8 + c; }));
  }
  /** history：雙方依序下過的格子（-1 表示 pass）。回傳開局庫建議的下一步，或 -1。 */
  function bookMove(historyMoves, legal) {
    if (historyMoves.indexOf(-1) >= 0) return -1;
    const cands = [];
    for (const seq of BOOK) {
      if (seq.length <= historyMoves.length) continue;
      let ok = true;
      for (let i = 0; i < historyMoves.length; i++) if (seq[i] !== historyMoves[i]) { ok = false; break; }
      const next = seq[historyMoves.length];
      if (ok && legal.indexOf(next) >= 0 && cands.indexOf(next) < 0) cands.push(next);
    }
    return cands.length ? cands[Math.floor(Math.random() * cands.length)] : -1;
  }

  // ---------------------------------------------------------------- 難度設定
  const LEVELS = {
    easy: { name: '簡單', depth: 1, noise: 900, randomRate: 0.25, exact: 0, time: 400 },
    normal: { name: '普通', depth: 3, noise: 150, randomRate: 0, exact: 8, time: 800 },
    hard: { name: '困難', depth: 6, time: 1000, exact: 12, noise: 0, randomRate: 0 },
    hell: { name: '地獄', depth: 60, time: 2500, exact: 20, noise: 0, randomRate: 0, book: true },
  };

  function toBitboards(board, color) {
    let pl = 0, ph = 0, ol = 0, oh = 0, h1 = 0, h2 = 0;
    for (let i = 0; i < 64; i++) {
      const v = board[i];
      if (!v) continue;
      if (v === color) { if (i < 32) pl |= 1 << i; else ph |= 1 << (i - 32); }
      else { if (i < 32) ol |= 1 << i; else oh |= 1 << (i - 32); }
      if (v === 1) { h1 ^= ZB1[i]; h2 ^= ZB2[i]; } else { h1 ^= ZW1[i]; h2 ^= ZW2[i]; }
    }
    if (color === 2) { h1 ^= ZSIDE1; h2 ^= ZSIDE2; }
    return { pl, ph, ol, oh, h1, h2 };
  }

  function childOf(bb, m, color) {
    computeFlips(bb.pl, bb.ph, bb.ol, bb.oh, m);
    const fl = FL, fh = FH;
    const zc1 = color === 1 ? ZB1 : ZW1, zc2 = color === 1 ? ZB2 : ZW2;
    let h1 = bb.h1 ^ zc1[m] ^ ZSIDE1, h2 = bb.h2 ^ zc2[m] ^ ZSIDE2;
    for (let s = 0; s < 64; s++) if (bitAt(fl, fh, s)) { h1 ^= ZF1[s]; h2 ^= ZF2[s]; }
    return {
      pl: bb.ol & ~fl, ph: bb.oh & ~fh,
      ol: bb.pl | fl | (m < 32 ? 1 << m : 0), oh: bb.ph | fh | (m >= 32 ? 1 << (m - 32) : 0),
      h1, h2, flips: popcnt(fl) + popcnt(fh)
    };
  }

  /**
   * 思考一步。
   * board: 64 格陣列；color: 1 黑 / 2 白；level: 'easy'|'normal'|'hard'|'hell'；
   * historyMoves: 從開局起的著手序列（開局庫用）。
   * 回傳 { move, score, depth, nodes, timeMs, type: 'book'|'exact'|'search'|'random'|'only' }
   */
  function think(board, color, level, historyMoves, opts) {
    const cfg = Object.assign({}, LEVELS[level] || LEVELS.normal, opts || {});
    const t0 = Date.now();
    const bb = toBitboards(board, color);
    genMoves(bb.pl, bb.ph, bb.ol, bb.oh);
    const legal = [];
    for (let s = 0; s < 64; s++) if (bitAt(ML, MH, s)) legal.push(s);
    const result = { move: -1, score: 0, depth: 0, nodes: 0, timeMs: 0, type: 'search' };
    if (!legal.length) return result;
    const done = () => { result.timeMs = Date.now() - t0; result.nodes = nodes; return result; };
    nodes = 0;
    if (legal.length === 1) { result.move = legal[0]; result.type = 'only'; return done(); }

    if (cfg.randomRate && Math.random() < cfg.randomRate) {
      result.move = legal[Math.floor(Math.random() * legal.length)]; result.type = 'random'; return done();
    }
    if (cfg.book && historyMoves) {
      const bm = bookMove(historyMoves, legal);
      if (bm >= 0) { result.move = bm; result.type = 'book'; return done(); }
    }

    const empties = 64 - popcnt(bb.pl) - popcnt(bb.ph) - popcnt(bb.ol) - popcnt(bb.oh);
    killers.fill(-1);
    for (let i = 0; i < 64; i++) history[i] >>= 2;
    const children = legal.map(m => ({ m, c: childOf(bb, m, color), score: 0 }));
    // 初步排序
    children.sort((a, b) => ORDER[b.m] - ORDER[a.m]);

    const totalTime = cfg.time;
    deadline = t0 + totalTime * (empties <= cfg.exact && empties > 14 ? 0.3 : 1);
    aborted = false;

    // ---- 迭代加深的中盤搜尋（終局時也先跑，當作終局搜尋的排序與保底）
    let bestMove = children[0].m, bestScore = 0, completedDepth = 0;
    const maxDepth = Math.min(cfg.depth, empties);
    const skipMid = empties <= Math.min(cfg.exact, 14);
    if (!skipMid) {
      for (let depth = 1; depth <= maxDepth; depth++) {
        try {
          let alpha = -Infinity, beta = Infinity, iterBest = children[0].m, iterScore = -Infinity;
          for (let i = 0; i < children.length; i++) {
            const ch = children[i];
            let v;
            if (i === 0) v = -negamax(ch.c.pl, ch.c.ph, ch.c.ol, ch.c.oh, depth - 1, -beta, -alpha, 1, ch.c.h1, ch.c.h2, 3 - color, false);
            else {
              v = -negamax(ch.c.pl, ch.c.ph, ch.c.ol, ch.c.oh, depth - 1, -alpha - 1, -alpha, 1, ch.c.h1, ch.c.h2, 3 - color, false);
              if (v > alpha) v = -negamax(ch.c.pl, ch.c.ph, ch.c.ol, ch.c.oh, depth - 1, -beta, -v, 1, ch.c.h1, ch.c.h2, 3 - color, false);
            }
            if (cfg.noise) v += Math.round((Math.random() * 2 - 1) * cfg.noise);
            ch.score = v;
            if (v > iterScore) { iterScore = v; iterBest = ch.m; }
            if (v > alpha) alpha = v;
          }
          bestMove = iterBest; bestScore = iterScore; completedDepth = depth;
          // 下一輪：最佳著手放最前面，其餘依分數
          children.sort((a, b) => (b.m === iterBest) - (a.m === iterBest) || b.score - a.score);
          if (Math.abs(iterScore) >= WIN - 64) break; // 已經算到勝負
          if (Date.now() - t0 > (deadline - t0) * 0.55) break; // 下一層大概來不及
        } catch (e) {
          if (e !== ABORT) throw e;
          break;
        }
      }
      result.move = bestMove; result.score = bestScore; result.depth = completedDepth; result.type = 'search';
    }

    // ---- 終局完全搜尋
    if (empties <= cfg.exact) {
      deadline = t0 + (skipMid ? totalTime * 2.5 : totalTime * 1.8);
      aborted = false;
      try {
        let alpha = -65, beta = 65, best = -Infinity, bm = children[0].m;
        // 依「對手行動力少」排序
        if (skipMid) children.sort((a, b) => countMoves(a.c.pl, a.c.ph, a.c.ol, a.c.oh) - countMoves(b.c.pl, b.c.ph, b.c.ol, b.c.oh));
        for (let i = 0; i < children.length; i++) {
          const ch = children[i];
          let v;
          if (i === 0) v = -solve(ch.c.pl, ch.c.ph, ch.c.ol, ch.c.oh, -beta, -alpha, empties - 1, 1, ch.c.h1, ch.c.h2, 3 - color);
          else {
            v = -solve(ch.c.pl, ch.c.ph, ch.c.ol, ch.c.oh, -alpha - 1, -alpha, empties - 1, 1, ch.c.h1, ch.c.h2, 3 - color);
            if (v > alpha) v = -solve(ch.c.pl, ch.c.ph, ch.c.ol, ch.c.oh, -beta, -v, empties - 1, 1, ch.c.h1, ch.c.h2, 3 - color);
          }
          if (v > best) { best = v; bm = ch.m; }
          if (v > alpha) alpha = v;
        }
        result.move = bm; result.score = best; result.depth = empties; result.type = 'exact';
      } catch (e) {
        if (e !== ABORT) throw e;
        if (result.move < 0) result.move = bestMove; // 來不及算完：採用中盤搜尋的結果
      }
    }
    if (result.move < 0) result.move = bestMove;
    return done();
  }

  const api = { think, evaluate, ttClear, LEVELS, popcnt, genMoves: (pl, ph, ol, oh) => { genMoves(pl, ph, ol, oh); return [ML, MH]; },
    toBitboards, bookMove };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.OthelloEngine = api;
})(typeof self !== 'undefined' ? self : globalThis);
