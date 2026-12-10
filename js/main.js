/*
 * main.js — 介面與回合流程
 * 規則在 rules.js、AI 在 ai-worker.js（Web Worker）、聲音在 audio.js、粒子特效在 effects.js。
 */
(function () {
  'use strict';
  const R = window.OthelloRules;
  const { BLACK, WHITE } = R;
  const $ = (id) => document.getElementById(id);

  // ------------------------------------------------------------ 時間設定（毫秒）
  const DROP_MS = 260;        // 落子後多久開始翻
  const FLIP_MS = 520;        // 每顆翻轉時間（與 CSS --flip-ms 相同）
  const FLIP_STAGGER = 80;    // 每遠一格晚多久翻（由近到遠）
  const MIN_THINK_MS = 650;   // 電腦至少「思考」這麼久，讓玩家看得到
  const PASS_PAUSE_MS = 1400; // Pass 提示停留時間

  const LEVEL_NAMES = { easy: '簡單', normal: '普通', hard: '困難', hell: '地獄' };
  const TAUNTS = ['嘿嘿，翻掉你 {n} 顆！', '你的 {n} 顆是我的了～', '謝謝招待，{n} 顆收下！', '就這樣？再加油喔～', '{n} 顆，輕輕鬆鬆～'];
  const CORNER_TAUNTS = ['角落是我的了！', '哈哈哈，搶到角！', '這個角我就笑納了～'];

  // ------------------------------------------------------------ 狀態
  const state = {
    board: R.createBoard(), turn: BLACK, lastMove: -1,
    mode: 'pvc', human: BLACK, level: 'hard',
    history: [],            // { board, turn, lastMove, move(-1 = pass), player, flips }
    over: false, busy: false, started: false,
    gameId: 0, aiReq: 0, customStart: false,
    hints: true, preview: true, taunt: true,
  };

  const sound = new window.SoundEngine();
  const boardEl = $('board');
  const cells = [];

  // ------------------------------------------------------------ 設定保存
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem('hw07-othello') || '{}');
      if (s.mode) $('selMode').value = s.mode;
      if (s.level) state.level = s.level;
      if (typeof s.hints === 'boolean') $('chkHints').checked = s.hints;
      if (typeof s.preview === 'boolean') $('chkPreview').checked = s.preview;
      if (typeof s.taunt === 'boolean') $('chkTaunt').checked = s.taunt;
      if (typeof s.music === 'boolean') $('chkMusic').checked = s.music;
      if (typeof s.sfx === 'boolean') $('chkSfx').checked = s.sfx;
      if (typeof s.volMusic === 'number') $('volMusic').value = s.volMusic;
      if (typeof s.volSfx === 'number') $('volSfx').value = s.volSfx;
    } catch (e) { /* 忽略 */ }
  }
  function saveSettings() {
    try {
      localStorage.setItem('hw07-othello', JSON.stringify({
        mode: $('selMode').value, level: state.level, hints: $('chkHints').checked, preview: $('chkPreview').checked,
        taunt: $('chkTaunt').checked, music: $('chkMusic').checked, sfx: $('chkSfx').checked,
        volMusic: +$('volMusic').value, volSfx: +$('volSfx').value,
      }));
    } catch (e) { /* 忽略 */ }
  }

  // ------------------------------------------------------------ AI（Web Worker；無法建立時退回主執行緒）
  let worker = null, fallbackReady = null;
  const pending = new Map();
  function initWorker() {
    try {
      worker = new Worker('js/ai-worker.js');
      worker.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); p(e.data); } };
      worker.onerror = (e) => { e.preventDefault(); console.warn('Worker 失敗，改在主執行緒計算', e.message); worker = null; flushToFallback(); };
    } catch (e) { worker = null; }
  }
  const queued = [];
  function flushToFallback() { while (queued.length) { const q = queued.shift(); if (pending.has(q.id)) runFallback(q); } }
  function loadFallback() {
    if (!fallbackReady) fallbackReady = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'js/engine.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s);
    });
    return fallbackReady;
  }
  function runFallback(msg) {
    loadFallback().then(() => setTimeout(() => {
      const res = window.OthelloEngine.think(msg.board, msg.color, msg.level, msg.history);
      const p = pending.get(msg.id); if (p) { pending.delete(msg.id); p(Object.assign({ id: msg.id }, res)); }
    }, 30));
  }
  function aiThink(msg) {
    return new Promise((resolve) => {
      pending.set(msg.id, resolve);
      if (worker) { queued.push(msg); worker.postMessage(msg); setTimeout(() => { const i = queued.indexOf(msg); if (i >= 0) queued.splice(i, 1); }, 30000); }
      else runFallback(msg);
    });
  }

  // ------------------------------------------------------------ 棋盤 DOM
  function buildBoard() {
    for (let i = 0; i < 64; i++) {
      const c = document.createElement('div');
      c.className = 'cell'; c.dataset.idx = i; c.setAttribute('role', 'gridcell');
      c.setAttribute('aria-label', R.toCoord(i).toUpperCase());
      c.addEventListener('click', () => onCellClick(i));
      c.addEventListener('pointerenter', () => showPreview(i));
      c.addEventListener('pointerleave', clearPreview);
      boardEl.appendChild(c); cells.push(c);
    }
    for (const [r, c] of [[2, 2], [2, 6], [6, 2], [6, 6]]) {
      const s = document.createElement('div'); s.className = 'star';
      s.style.left = (c * 12.5) + '%'; s.style.top = (r * 12.5) + '%'; boardEl.appendChild(s);
    }
  }

  function makeDisc(color) {
    const d = document.createElement('div');
    d.className = 'disc ' + (color === BLACK ? 'black' : 'white');
    d.innerHTML = '<div class="coin"><div class="face black"></div><div class="face white"></div></div>';
    return d;
  }

  /** 不播動畫，直接依 state.board 重畫（開新局、悔棋、載入局面時使用） */
  function renderInstant() {
    boardEl.classList.add('instant');
    for (let i = 0; i < 64; i++) {
      const v = state.board[i], cell = cells[i];
      let d = cell.querySelector('.disc');
      if (!v) { if (d) d.remove(); continue; }
      if (!d) { d = makeDisc(v); cell.appendChild(d); }
      d.className = 'disc ' + (v === BLACK ? 'black' : 'white');
    }
    void boardEl.offsetWidth; // 強制套用後再恢復過場
    boardEl.classList.remove('instant');
    updateLastMark();
  }

  function updateLastMark() {
    cells.forEach((c, i) => c.classList.toggle('last', i === state.lastMove));
  }

  // ------------------------------------------------------------ 介面更新
  function playerName(color) {
    const cname = color === BLACK ? '黑' : '白';
    if (state.mode === 'pvp') return `玩家${color === BLACK ? '1' : '2'}（${cname}）`;
    return color === state.human ? `你（${cname}）` : `電腦（${cname}）`;
  }
  function isAI(color) { return state.mode === 'pvc' && color !== state.human; }

  let lastCounts = { black: 2, white: 2 };
  function updateUI() {
    const c = R.countDiscs(state.board);
    const cb = $('countBlack'), cw = $('countWhite');
    cb.textContent = c.black; cw.textContent = c.white;
    if (c.black !== lastCounts.black) { cb.classList.remove('bump'); void cb.offsetWidth; cb.classList.add('bump'); }
    if (c.white !== lastCounts.white) { cw.classList.remove('bump'); void cw.offsetWidth; cw.classList.add('bump'); }
    lastCounts = c;
    $('ratioBlack').style.width = (c.black / Math.max(1, c.black + c.white) * 100) + '%';
    $('nameBlack').textContent = playerName(BLACK);
    $('nameWhite').textContent = playerName(WHITE);
    $('cardBlack').classList.toggle('active', !state.over && state.turn === BLACK);
    $('cardWhite').classList.toggle('active', !state.over && state.turn === WHITE);

    const humanTurn = !state.over && !state.busy && state.started && !isAI(state.turn);
    const legal = humanTurn ? R.getValidMoves(state.board, state.turn) : [];
    cells.forEach((cell, i) => cell.classList.toggle('legal', legal.includes(i)));
    boardEl.classList.toggle('show-hints', state.hints);
    boardEl.classList.toggle('turn-black', state.turn === BLACK);
    boardEl.classList.toggle('locked', state.busy);
    boardEl.classList.toggle('game-over', state.over);
    $('btnUndo').disabled = !canUndo();
    $('segLevel').classList.toggle('disabled', state.mode === 'pvp');
    $('moveCount').textContent = state.history.filter(h => h.move >= 0).length + ' 手';
  }

  function setStatus(text, alert) {
    const s = $('status'); s.textContent = text; s.classList.toggle('alert', !!alert);
  }
  let toastTimer = null;
  function toast(text, ms = 1300) {
    const t = $('toast'); t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  function addLog(entry) {
    const li = document.createElement('li');
    if (entry.move < 0) { li.className = 'pass new'; li.innerHTML = `<span class="who ${entry.player === BLACK ? 'b' : 'w'}"></span>Pass`; }
    else li.innerHTML = `<span class="who ${entry.player === BLACK ? 'b' : 'w'}"></span>${R.toCoord(entry.move).toUpperCase()} <small>+${entry.flips}</small>`;
    li.classList.add('new');
    $('moveLog').appendChild(li);
    $('moveLog').scrollTop = $('moveLog').scrollHeight;
  }
  function rebuildLog() {
    $('moveLog').innerHTML = '';
    for (const h of state.history) { addLog(h); }
    $('moveLog').querySelectorAll('.new').forEach(li => li.classList.remove('new'));
  }

  // ------------------------------------------------------------ 預覽
  let previewIdx = -1;
  function showPreview(idx) {
    clearPreview();
    if (!state.preview || state.busy || state.over || !state.started || isAI(state.turn)) return;
    const flips = R.getFlips(state.board, idx, state.turn);
    if (!flips.length) return;
    previewIdx = idx;
    const g = document.createElement('div');
    g.className = 'ghost ' + (state.turn === BLACK ? 'black' : 'white');
    cells[idx].appendChild(g); cells[idx].classList.add('previewing');
    for (const f of flips) cells[f.idx].classList.add('will-flip');
  }
  function clearPreview() {
    if (previewIdx >= 0) cells[previewIdx].classList.remove('previewing');
    previewIdx = -1;
    boardEl.querySelectorAll('.ghost').forEach(g => g.remove());
    boardEl.querySelectorAll('.will-flip').forEach(c => c.classList.remove('will-flip'));
  }

  // ------------------------------------------------------------ 落子與動畫
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  function animateMove(idx, color, flips) {
    const cell = cells[idx];
    const d = makeDisc(color); d.classList.add('drop');
    cell.appendChild(d);
    const rip = document.createElement('div'); rip.className = 'ripple'; cell.appendChild(rip);
    setTimeout(() => rip.remove(), 800);
    setTimeout(() => d.classList.remove('drop'), 600);
    sound.play('place', 0.12);
    let maxDelay = 0;
    for (const f of flips) {
      const delay = DROP_MS + (f.dist - 1) * FLIP_STAGGER;
      maxDelay = Math.max(maxDelay, delay);
      const fd = cells[f.idx].querySelector('.disc');
      if (!fd) continue;
      setTimeout(() => {
        fd.classList.remove('hop'); void fd.offsetWidth;
        fd.classList.add('hop');
        fd.classList.toggle('white', color === WHITE); fd.classList.toggle('black', color === BLACK);
        setTimeout(() => fd.classList.remove('hop'), FLIP_MS + 40);
      }, delay);
      sound.play('flip', delay / 1000 + 0.05);
    }
    return flips.length ? maxDelay + FLIP_MS : 450;
  }

  async function doMove(idx) {
    const myGame = state.gameId;
    const color = state.turn;
    const before = { board: state.board.slice(), turn: state.turn, lastMove: state.lastMove };
    const flips = R.applyMove(state.board, idx, color);
    if (!flips) return;
    clearPreview();
    const entry = Object.assign(before, { move: idx, player: color, flips: flips.length });
    state.history.push(entry);
    addLog(entry);
    state.lastMove = idx;
    state.busy = true;
    updateLastMark();
    updateUI();
    const dur = animateMove(idx, color, flips);

    if (isAI(color) && state.taunt) {
      const corner = [0, 7, 56, 63].includes(idx);
      if (corner) setStatus(CORNER_TAUNTS[Math.floor(Math.random() * CORNER_TAUNTS.length)], true);
      else if (flips.length >= 4) setStatus(TAUNTS[Math.floor(Math.random() * TAUNTS.length)].replace('{n}', flips.length), true);
    }
    await sleep(dur);
    if (myGame !== state.gameId) return;
    state.turn = R.opponent(color);
    state.busy = false;
    advance();
  }

  /** 決定下一步：終局 → 結算；無步 → 自動 Pass；電腦 → 思考；玩家 → 等待點擊 */
  async function advance() {
    const myGame = state.gameId;
    updateUI();
    if (!state.started) return;
    if (R.isGameOver(state.board)) { endGame(); return; }
    if (!R.hasValidMove(state.board, state.turn)) {
      const entry = { board: state.board.slice(), turn: state.turn, lastMove: state.lastMove, move: -1, player: state.turn, flips: 0 };
      state.history.push(entry); addLog(entry);
      sound.play('pass');
      toast(`${playerName(state.turn)} 無子可下，Pass！`, PASS_PAUSE_MS);
      setStatus(`${playerName(state.turn)} 沒有合法步，自動 Pass。\n換 ${playerName(R.opponent(state.turn))}。`, true);
      state.turn = R.opponent(state.turn);
      state.busy = true; updateUI();
      await sleep(PASS_PAUSE_MS);
      if (myGame !== state.gameId) return;
      state.busy = false;
      advance();
      return;
    }
    if (isAI(state.turn)) { requestAI(); return; }
    const st = $('status');
    if (!st.classList.contains('alert') || state.mode === 'pvp' || state.history.length === 0)
      setStatus(`輪到 ${playerName(state.turn)} 下。`, false);
    else setTimeout(() => { if (myGame === state.gameId && !state.busy) setStatus(`輪到 ${playerName(state.turn)} 下。`, false); }, 1600);
  }

  async function requestAI() {
    const myGame = state.gameId, id = ++state.aiReq;
    state.busy = true; updateUI();
    $('thinking').hidden = false;
    $('thinkInfo').textContent = `難度：${LEVEL_NAMES[state.level]}`;
    if (!$('status').classList.contains('alert')) setStatus(`${playerName(state.turn)} 思考中…`, false);
    const t0 = performance.now();
    const res = await aiThink({
      id, board: state.board.slice(), color: state.turn, level: state.level,
      history: state.customStart ? null : state.history.map(h => h.move),
    });
    const wait = MIN_THINK_MS - (performance.now() - t0);
    if (wait > 0) await sleep(wait);
    if (myGame !== state.gameId || id !== state.aiReq) return; // 已重新開始或悔棋：丟棄結果
    $('thinking').hidden = true;
    $('aiInfo').textContent = describeAI(res);
    state.busy = false;
    if (res.move < 0 || !R.isValidMove(state.board, res.move, state.turn)) { // 理論上不會發生
      const legal = R.getValidMoves(state.board, state.turn); res.move = legal[0];
    }
    doMove(res.move);
  }

  function describeAI(r) {
    const where = R.toCoord(r.move).toUpperCase();
    const t = (r.timeMs / 1000).toFixed(2) + 's';
    switch (r.type) {
      case 'book': return `電腦下 ${where}（開局庫）`;
      case 'exact': return `電腦下 ${where}｜終局完全搜尋 ${r.depth} 空格，預測 ${r.score > 0 ? '+' : ''}${r.score}｜${t}`;
      case 'only': return `電腦下 ${where}（唯一的合法步）`;
      case 'random': return `電腦下 ${where}（隨手下）`;
      default: return `電腦下 ${where}｜深度 ${r.depth}｜${(r.nodes / 1000).toFixed(0)}k 節點｜${t}`;
    }
  }

  // ------------------------------------------------------------ 玩家操作
  function onCellClick(idx) {
    sound.unlock();
    if (!state.started || state.over || state.busy || isAI(state.turn)) return;
    if (!R.isValidMove(state.board, idx, state.turn)) {
      sound.play('illegal');
      const c = cells[idx]; c.classList.remove('illegal'); void c.offsetWidth; c.classList.add('illegal');
      setTimeout(() => c.classList.remove('illegal'), 650);
      setStatus(state.board[idx] ? '這裡已經有棋子了！' : '不能下這裡：必須夾住至少一顆對方的棋子。', true);
      return;
    }
    doMove(idx);
  }

  function canUndo() {
    if (state.over && state.mode === 'pvc') return state.history.some(h => h.player === state.human && h.move >= 0);
    if (state.busy && !(isAI(state.turn) && !$('thinking').hidden)) return false;
    if (state.mode === 'pvp') return state.history.some(h => h.move >= 0);
    return state.history.some(h => h.player === state.human && h.move >= 0);
  }

  function undo() {
    if (!canUndo()) return;
    // 電腦思考中也可以悔棋：讓那次思考作廢
    state.aiReq++; $('thinking').hidden = true;
    let target = null;
    if (state.mode === 'pvp') {
      while (state.history.length) { const h = state.history.pop(); if (h.move >= 0) { target = h; break; } }
    } else {
      while (state.history.length) { const h = state.history.pop(); if (h.move >= 0 && h.player === state.human) { target = h; break; } }
    }
    if (!target) return;
    state.gameId++; // 讓進行中的動畫/流程作廢
    state.board = target.board.slice(); state.turn = target.turn; state.lastMove = target.lastMove;
    state.over = false; state.busy = false;
    hideResult(); window.Effects.clear();
    clearPreview(); renderInstant(); rebuildLog();
    sound.play('undo');
    setStatus(`已悔棋，回到 ${playerName(state.turn)} 的回合。`, false);
    $('aiInfo').textContent = '';
    advance();
  }

  function newGame() {
    state.gameId++; state.aiReq++;
    const mode = $('selMode').value;
    state.mode = mode === 'pvp' ? 'pvp' : 'pvc';
    state.human = mode === 'pvc-white' ? WHITE : BLACK;
    state.board = R.createBoard(); state.turn = BLACK; state.lastMove = -1;
    state.history = []; state.over = false; state.busy = false; state.customStart = false;
    $('thinking').hidden = true; $('aiInfo').textContent = '';
    hideResult(); window.Effects.clear(); clearPreview();
    renderInstant(); rebuildLog();
    lastCounts = { black: 2, white: 2 };
    setStatus(state.mode === 'pvp' ? '雙人對戰開始！黑子先下。' :
      state.human === BLACK ? '新的一局！你執黑先下。' : '新的一局！電腦執黑先下，你執白。', false);
    advance();
  }

  // ------------------------------------------------------------ 結算
  function endGame() {
    state.over = true; state.busy = false; $('thinking').hidden = true;
    updateUI();
    const c = R.countDiscs(state.board);
    let title, kind, sub;
    if (c.black === c.white) { title = '平手！'; kind = 'draw'; }
    else {
      const winner = c.black > c.white ? BLACK : WHITE;
      if (state.mode === 'pvp') { title = `${winner === BLACK ? '黑子' : '白子'}獲勝！`; kind = 'win'; }
      else if (winner === state.human) { title = '你贏了！'; kind = 'win'; }
      else { title = '你輸了…'; kind = 'lose'; }
    }
    sub = (c.empty ? `棋盤還有 ${c.empty} 個空格，但雙方都無子可下。` : '棋盤已下滿。') +
      (state.mode === 'pvc' ? `（難度：${LEVEL_NAMES[state.level]}）` : '');
    setStatus(`遊戲結束：黑 ${c.black} ： 白 ${c.white}\n${title}`, true);
    sound.play(kind === 'win' ? 'win' : kind === 'lose' ? 'lose' : 'draw');
    window.Effects[kind]();
    const myGame = state.gameId;
    setTimeout(() => {
      if (myGame !== state.gameId || !state.over) return;
      $('resultTitle').textContent = title;
      $('resultBlack').textContent = c.black; $('resultWhite').textContent = c.white;
      $('resultSub').textContent = sub;
      const rs = $('resultScreen'); rs.className = 'overlay result ' + kind; rs.hidden = false;
    }, 1100);
  }
  function hideResult() { $('resultScreen').hidden = true; }

  // ------------------------------------------------------------ 音訊控制
  function syncAudioUI() {
    $('btnMusic').setAttribute('aria-pressed', String(sound.musicOn));
    $('btnSfx').setAttribute('aria-pressed', String(sound.sfxOn));
    $('chkMusic').checked = sound.musicOn; $('chkSfx').checked = sound.sfxOn;
  }

  // ------------------------------------------------------------ 綁定事件
  function bind() {
    $('btnStart').addEventListener('click', () => {
      sound.unlock(); sound.play('click');
      $('titleScreen').hidden = true;
      state.started = true;
      newGame();
    });
    document.addEventListener('pointerdown', () => sound.unlock(), { once: true });
    $('btnRestart').addEventListener('click', () => { sound.play('click'); newGame(); });
    $('btnUndo').addEventListener('click', undo);
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    });
    $('selMode').addEventListener('change', () => { saveSettings(); sound.play('click'); newGame(); });
    $('segLevel').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      setLevel(b.dataset.level); sound.play('click');
    }));
    $('chkHints').addEventListener('change', (e) => { state.hints = e.target.checked; saveSettings(); updateUI(); });
    $('chkPreview').addEventListener('change', (e) => { state.preview = e.target.checked; if (!state.preview) clearPreview(); saveSettings(); });
    $('chkTaunt').addEventListener('change', (e) => { state.taunt = e.target.checked; saveSettings(); });
    $('chkMusic').addEventListener('change', (e) => { sound.unlock(); sound.setMusic(e.target.checked); syncAudioUI(); saveSettings(); });
    $('chkSfx').addEventListener('change', (e) => { sound.setSfx(e.target.checked); syncAudioUI(); saveSettings(); });
    $('btnMusic').addEventListener('click', () => { sound.unlock(); sound.setMusic(!sound.musicOn); syncAudioUI(); saveSettings(); });
    $('btnSfx').addEventListener('click', () => { sound.setSfx(!sound.sfxOn); syncAudioUI(); sound.play('click'); saveSettings(); });
    $('volMusic').addEventListener('input', (e) => { sound.setMusicVolume(e.target.value / 100); saveSettings(); });
    $('volSfx').addEventListener('input', (e) => { sound.setSfxVolume(e.target.value / 100); saveSettings(); });
    $('btnResultClose').addEventListener('click', hideResult);
    $('btnResultAgain').addEventListener('click', () => { sound.play('click'); newGame(); });
    sound.on((type, v) => { if (window.__recordSfx) window.__recordSfx(type, v); });
  }

  function setLevel(level) {
    state.level = level;
    $('segLevel').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.level === level)));
    if (state.started && state.mode === 'pvc') toast(`難度：${LEVEL_NAMES[level]}${level === 'hell' ? ' 😈' : ''}`, 1000);
    saveSettings();
  }

  // ------------------------------------------------------------ 啟動
  buildBoard();
  loadSettings();
  state.hints = $('chkHints').checked; state.preview = $('chkPreview').checked; state.taunt = $('chkTaunt').checked;
  sound.musicOn = $('chkMusic').checked; sound.sfxOn = $('chkSfx').checked;
  sound.musicVolume = $('volMusic').value / 100; sound.sfxVolume = $('volSfx').value / 100;
  setLevel(state.level);
  syncAudioUI();
  bind();
  initWorker();
  renderInstant();
  updateUI();

  // 測試／錄影用的介面（不影響一般遊戲）
  window.__othello = {
    state, sound,
    /** 載入任意局面：64 個字元，B=黑、W=白、.=空 */
    loadPosition(str, turn) {
      state.gameId++; state.aiReq++;
      state.board = [...str.replace(/\s/g, '')].map(ch => ch === 'B' ? BLACK : ch === 'W' ? WHITE : 0);
      state.turn = turn === 'W' ? WHITE : BLACK; state.lastMove = -1; state.history = [];
      state.over = false; state.busy = false; state.customStart = true;
      hideResult(); window.Effects.clear(); renderInstant(); rebuildLog(); advance();
    },
    newGame, undo, setLevel,
  };
})();
