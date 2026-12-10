// 規則與 AI 引擎測試：node tests/rules.test.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const R = require('../js/rules.js');
const E = require('../js/engine.js');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log('  ✔', msg); else { failed++; console.log('  ✘', msg); } };

// 1. perft：從開局起深度 1~7 的著手序列數（含 pass 規則）
function perft(board, color, depth, passed) {
  if (depth === 0) return 1;
  const moves = R.getValidMoves(board, color);
  if (!moves.length) {
    if (passed) return 1; // 終局
    return perft(board, R.opponent(color), depth - 1, true);
  }
  let n = 0;
  for (const m of moves) { const b = board.slice(); R.applyMove(b, m, color); n += perft(b, R.opponent(color), depth - 1, false); }
  return n;
}
console.log('perft');
const expect = [1, 4, 12, 56, 244, 1396, 8200, 55092];
for (let d = 1; d <= 7; d++) ok(perft(R.createBoard(), R.BLACK, d, false) === expect[d], `depth ${d} = ${expect[d]}`);

// 2. Bitboard 合法步與陣列版一致（隨機對局 300 局）
console.log('bitboard 合法步 = 陣列版');
let mismatch = 0, positions = 0;
for (let g = 0; g < 300; g++) {
  const b = R.createBoard(); let color = R.BLACK, passes = 0;
  while (passes < 2) {
    const a = R.getValidMoves(b, color);
    const bb = E.toBitboards(b, color);
    const [ml, mh] = E.genMoves(bb.pl, bb.ph, bb.ol, bb.oh);
    const bits = []; for (let s = 0; s < 64; s++) if (s < 32 ? (ml >>> s) & 1 : (mh >>> (s - 32)) & 1) bits.push(s);
    positions++;
    if (a.join() !== bits.join()) mismatch++;
    if (!a.length) { passes++; color = R.opponent(color); continue; }
    passes = 0;
    R.applyMove(b, a[Math.floor(Math.random() * a.length)], color);
    color = R.opponent(color);
  }
}
ok(mismatch === 0, `${positions} 個局面全部一致`);

// 3. 邊界情況
console.log('邊界情況');
{ // 單方無步 → 必須 pass，另一方仍可下
  const b = new Array(64).fill(0);
  b[0] = 1; b[1] = 2; // 黑 a1、白 b1；c1 空
  ok(!R.hasValidMove(b, 2) && R.isValidMove(b, 2, 1), '白無步要 pass、黑可下 c1');
  ok(!R.isGameOver(b), '只有一方無步時遊戲未結束');
}
{ // 提早結束：盤面未滿但雙方都無步（只剩黑子）
  const b = new Array(64).fill(0); b[27] = 1; b[28] = 1;
  ok(R.isGameOver(b), '只剩一種顏色 → 提早結束');
}
{ // 棋盤下滿
  const b = new Array(64).fill(1); b[5] = 2;
  ok(R.isGameOver(b) && R.countDiscs(b).empty === 0, '下滿 → 結束');
}
{ // 翻子方向與由近到遠
  const b = new Array(64).fill(0);
  b[0] = 1; b[1] = 2; b[2] = 2; // 黑 a1、白 b1 c1 → 黑下 d1
  const f = R.getFlips(b, 3, 1);
  ok(f.length === 2 && f[0].idx === 2 && f[0].dist === 1 && f[1].idx === 1 && f[1].dist === 2, '翻子正確且由近到遠');
  ok(!R.isValidMove(b, 4, 1), '不夾子不能下');
}

// 4. AI 只會下合法步；地獄必須贏過普通
console.log('AI');
function playGame(blackLevel, whiteLevel) {
  const b = R.createBoard(); let color = R.BLACK, passes = 0; const hist = [];
  while (passes < 2) {
    const legal = R.getValidMoves(b, color);
    if (!legal.length) { passes++; hist.push(-1); color = R.opponent(color); continue; }
    passes = 0;
    const lv = color === R.BLACK ? blackLevel : whiteLevel;
    const m = lv === 'random' ? legal[Math.floor(Math.random() * legal.length)] : E.think(b, color, lv, hist, lv === 'hell' ? { time: 300, exact: 14 } : {}).move;
    if (!legal.includes(m)) return { illegal: true };
    R.applyMove(b, m, color); hist.push(m); color = R.opponent(color);
  }
  return R.countDiscs(b);
}
let illegal = 0, wins = 0;
for (let i = 0; i < 6; i++) { const r = playGame('normal', 'random'); if (r.illegal) illegal++; else if (r.black > r.white) wins++; }
ok(illegal === 0 && wins >= 5, `普通 vs 隨機：${wins}/6 勝，無非法步`);
wins = 0;
for (let i = 0; i < 4; i++) {
  const r = i % 2 ? playGame('normal', 'hell') : playGame('hell', 'normal');
  if (r.illegal) illegal++; else if ((i % 2 ? r.white > r.black : r.black > r.white)) wins++;
}
ok(illegal === 0 && wins === 4, `地獄(短時限) vs 普通：${wins}/4 勝`);

// 5. 終局完全搜尋結果正確（與暴力 minimax 比對，10 個空格）
console.log('終局完全搜尋');
function brute(b, color, passed) {
  const moves = R.getValidMoves(b, color);
  if (!moves.length) {
    if (passed) { const c = R.countDiscs(b); const d = color === 1 ? c.black - c.white : c.white - c.black; return d > 0 ? d + c.empty : d < 0 ? d - c.empty : 0; }
    return -brute(b, R.opponent(color), true);
  }
  let best = -99;
  for (const m of moves) { const nb = b.slice(); R.applyMove(nb, m, color); best = Math.max(best, -brute(nb, R.opponent(color), false)); }
  return best;
}
let exactOk = 0, tests = 0;
for (let g = 0; tests < 8 && g < 50; g++) {
  const b = R.createBoard(); let color = 1, passes = 0;
  while (R.countDiscs(b).empty > 9 && passes < 2) {
    const a = R.getValidMoves(b, color);
    if (!a.length) { passes++; color = 3 - color; continue; }
    passes = 0; R.applyMove(b, a[Math.floor(Math.random() * a.length)], color); color = 3 - color;
  }
  if (R.isGameOver(b) || !R.hasValidMove(b, color)) continue;
  tests++;
  E.ttClear();
  const res = E.think(b, color, 'hell', null, { book: false, time: 5000 });
  if (res.type === 'exact' && res.score === brute(b, color, false)) exactOk++;
}
ok(exactOk === tests, `${exactOk}/${tests} 個 9 空格局面與暴力搜尋相同`);

// 6. 地獄難度的速度
console.log('速度');
{
  const b = R.createBoard(); let color = 1; const hist = [];
  for (let i = 0; i < 20; i++) { const a = R.getValidMoves(b, color); const m = a[(i * 7) % a.length]; R.applyMove(b, m, color); hist.push(m); color = 3 - color; }
  const t = Date.now(); const r = E.think(b, color, 'hell', hist);
  console.log(`  中盤（${R.countDiscs(b).empty} 空格）：深度 ${r.depth}、${r.nodes} 節點、${r.timeMs} ms`);
  ok(Date.now() - t < 4000, '中盤思考在時限內');
}
console.log(failed ? `\n${failed} 項失敗` : '\n全部通過');
process.exit(failed ? 1 : 0);
