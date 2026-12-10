// 用 Playwright 依照分鏡自動操作遊戲並錄影（1920×1080），同時把每個步驟與音效的時間寫進 build/timeline.json
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { startServer } from './server.mjs';
import { STEPS } from './storyboard.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BUILD = path.join(ROOT, 'build');
const W = 1920, H = 1080;

// 錄影用的局面（64 字元：B 黑、W 白、. 空；由 a1 到 h8）
const MIDGAME = '..B........B.......WBW.B.WWWWWWB..WWWWBB..WWWWB.....WW..........';
const ENDGAME = 'BBBBBBBB' + 'BBBBBBBB' + 'BBBBBBBB' + 'BBBBBBBB' + 'BWWWWWWW' + 'BWWWWWWW' + 'BWWWWWWW' + 'BWWWWWW.';

export async function record({ durations = {}, port = 8132 } = {}) {
  fs.mkdirSync(BUILD, { recursive: true });
  const videoDir = path.join(BUILD, 'video');
  fs.rmSync(videoDir, { recursive: true, force: true });
  const server = await startServer(port);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({
    viewport: { width: W, height: H }, deviceScaleFactor: 1,
    recordVideo: { dir: videoDir, size: { width: W, height: H } },
  });
  const page = await context.newPage();
  const t0 = Date.now();
  const now = () => (Date.now() - t0) / 1000;
  const timeline = { steps: [], sfx: [], music: [], start: 0, end: 0 };

  await page.exposeFunction('__recordSfx', (type, v) => {
    if (type === 'sfx-play') timeline.sfx.push({ t: +(now() + (v.delay || 0)).toFixed(3), name: v.name });
    if (type === 'music') timeline.music.push({ t: +now().toFixed(3), on: v });
  });

  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('#btnStart');
  await injectOverlay(page);
  await page.waitForTimeout(600);
  timeline.start = now(); // 從這裡開始剪（去掉開頭的空白頁）

  const wait = (ms) => page.waitForTimeout(ms);
  const center = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const moveTo = async (sel, steps = 25) => { const [x, y] = await center(sel); await page.mouse.move(x, y, { steps }); return [x, y]; };
  const click = async (sel, pause = 250) => { const [x, y] = await moveTo(sel); await wait(pause); await page.mouse.click(x, y); };
  const cell = (i) => `.cell[data-idx="${i}"]`;
  const waitHumanTurn = () => page.waitForFunction(() => { const s = window.__othello.state; return s.over || (!s.busy && s.turn === s.human); }, null, { timeout: 30000 });

  const ACTIONS = {
    async title() { await page.mouse.move(W / 2, H * 0.75, { steps: 30 }); await wait(2500); },
    async hints() {
      await click('#btnStart');
      timeline.music.push({ t: +now().toFixed(3), on: true });
      await wait(2200);
      await click('#chkHints + span'); await wait(1600);
      await click('#chkHints + span'); await wait(1200);
    },
    async play() {
      await page.evaluate(() => window.__othello.setLevel('normal'));
      await moveTo(cell(29 - 8 + 8)); // 先在非法格停一下
      await moveTo(cell(37)); await wait(1500);       // F5：預覽與會被翻的棋子
      await click(cell(37), 200); await waitHumanTurn(); await wait(600);
      const legal = await page.evaluate(() => [...document.querySelectorAll('.cell.legal')].map(c => +c.dataset.idx));
      // 找一步能翻比較多顆的
      const best = await page.evaluate((ls) => { const R = window.OthelloRules, s = window.__othello.state;
        return ls.sort((a, b) => R.getFlips(s.board, b, s.turn).length - R.getFlips(s.board, a, s.turn).length)[0]; }, legal);
      await moveTo(cell(best)); await wait(1400);
      await click(cell(best), 150); await waitHumanTurn(); await wait(500);
      await click(cell(0), 100); await wait(900); // 非法落點的提示
    },
    async undo() { await click('#btnUndo'); await wait(1600); await moveTo('#moveLog'); await wait(800); },
    async level() {
      for (const lv of ['easy', 'normal', 'hard', 'hell']) { await click(`#segLevel [data-level="${lv}"]`, 120); await wait(900); }
    },
    async hell() {
      await page.evaluate((p) => window.__othello.loadPosition(p, 'B'), MIDGAME);
      await wait(1200);
      await moveTo(cell(18)); await wait(1200);
      await click(cell(18), 150);
      await page.waitForSelector('#thinking:not([hidden])', { timeout: 10000 });
      await page.mouse.move(W * 0.2, H * 0.55, { steps: 30 }); // 移到「思考中」旁邊
      await waitHumanTurn(); await wait(2200);
    },
    async end() {
      await page.evaluate((p) => window.__othello.loadPosition(p, 'B'), ENDGAME);
      await wait(1200);
      await moveTo(cell(63)); await wait(1300);
      await click(cell(63), 150);
      await wait(5200);
    },
    async audio() {
      await click('#btnResultClose'); await wait(700);
      await click('#chkMusic + span'); await wait(1500);
      await click('#chkMusic + span'); await wait(1000);
      const [x, y] = await center('#volMusic');
      const box = await page.locator('#volMusic').boundingBox();
      await page.mouse.move(x, y, { steps: 15 }); await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.85, y, { steps: 20 }); await page.mouse.up(); await wait(600);
      await click('#chkSfx + span'); await wait(900);
      await click('#chkSfx + span'); await wait(600);
    },
    async outro() {
      await click('#btnRestart'); await wait(800);
      await page.mouse.move(W / 2, H / 2, { steps: 20 });
      await wait(1000);
    },
  };

  for (const step of STEPS) {
    const start = now();
    timeline.steps.push({ id: step.id, title: step.title, narration: step.narration, t: +start.toFixed(3) });
    console.log(`  🎬 ${start.toFixed(1).padStart(5)}s  ${step.title}`);
    await page.evaluate(([title, text]) => window.__caption(title, text), [step.title, step.narration]);
    await ACTIONS[step.id]();
    const need = Math.max(step.minSec, (durations[step.id] || 0) + 0.6);
    const left = need - (now() - start);
    if (left > 0) await wait(left * 1000);
  }
  await page.evaluate(() => window.__caption('', ''));
  await wait(800);
  timeline.end = now();

  const video = page.video();
  await context.close();
  const raw = await video.path();
  const dst = path.join(BUILD, 'raw.webm');
  fs.copyFileSync(raw, dst);
  fs.writeFileSync(path.join(BUILD, 'timeline.json'), JSON.stringify(timeline, null, 2));
  await browser.close(); server.close();
  console.log(`  ✔ 錄影完成：build/raw.webm（${(timeline.end - timeline.start).toFixed(1)} 秒），build/timeline.json`);
  return timeline;
}

// 字幕 overlay 與「滑鼠游標」（Playwright 錄影看不到真的游標，所以畫一個）
async function injectOverlay(page) {
  await page.evaluate(() => {
    const css = document.createElement('style');
    css.textContent = `
      #__cap { position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%); z-index: 9999; pointer-events: none;
        max-width: 1500px; width: max-content; padding: 16px 30px; border-radius: 16px; text-align: center;
        background: rgba(0,0,0,.72); color: #fff; font-size: 27px; line-height: 1.45; box-shadow: 0 10px 30px rgba(0,0,0,.4);
        transition: opacity .35s, transform .35s; font-family: "Noto Sans TC", "Noto Sans CJK TC", sans-serif; }
      #__cap.hide { opacity: 0; transform: translateX(-50%) translateY(20px); }
      #__cap b { display: inline-block; color: #1d1a10; background: #f2c14e; border-radius: 8px; padding: 2px 12px; margin-bottom: 6px; font-size: 24px; }
      #__cap .t { display: block; max-width: 1400px; }
      #__cursor { position: fixed; z-index: 10000; width: 28px; height: 28px; pointer-events: none; left: 0; top: 0;
        transform: translate(-4px, -2px); transition: transform .08s; filter: drop-shadow(0 2px 3px rgba(0,0,0,.6)); }
      #__cursor.down { transform: translate(-4px, -2px) scale(.8); }
      .__click { position: fixed; z-index: 9998; width: 50px; height: 50px; margin: -25px 0 0 -25px; border-radius: 50%;
        border: 3px solid #f2c14e; pointer-events: none; animation: __ck .5s ease-out forwards; }
      @keyframes __ck { from { transform: scale(.3); opacity: 1; } to { transform: scale(1.4); opacity: 0; } }`;
    document.head.appendChild(css);
    const cap = document.createElement('div'); cap.id = '__cap'; cap.className = 'hide'; document.body.appendChild(cap);
    const cur = document.createElement('div'); cur.id = '__cursor';
    cur.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28"><path d="M3 2l7 19 2.6-7.4L20 11z" fill="#fff" stroke="#000" stroke-width="1.5"/></svg>';
    document.body.appendChild(cur);
    addEventListener('mousemove', (e) => { cur.style.left = e.clientX + 'px'; cur.style.top = e.clientY + 'px'; }, true);
    addEventListener('mousedown', (e) => {
      cur.classList.add('down');
      const r = document.createElement('div'); r.className = '__click'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px';
      document.body.appendChild(r); setTimeout(() => r.remove(), 600);
    }, true);
    addEventListener('mouseup', () => cur.classList.remove('down'), true);
    window.__caption = (title, text) => {
      if (!title) { cap.classList.add('hide'); return; }
      cap.classList.add('hide');
      setTimeout(() => { cap.innerHTML = `<b>${title}</b><span class="t">${text}</span>`; cap.classList.remove('hide'); }, 250);
    };
  });
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const f = path.join(BUILD, 'tts/durations.json');
  const durations = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).durations : {};
  record({ durations });
}
