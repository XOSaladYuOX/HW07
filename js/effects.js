/* effects.js — 全螢幕粒子特效（勝利彩帶與煙火、失敗的雨、平手的星光），用 Canvas 繪製 */
(function (root) {
  'use strict';
  const canvas = document.getElementById('fx');
  const ctx = canvas.getContext('2d');
  let particles = [], running = false, dpr = 1, W = 0, H = 0, until = 0, spawner = null;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize); resize();

  const COLORS = ['#f2c14e', '#ff6b6b', '#4ade80', '#60a5fa', '#c084fc', '#ffffff', '#fb923c'];
  const rand = (a, b) => a + Math.random() * (b - a);

  function confetti(x, y, n, spread) {
    for (let i = 0; i < n; i++) {
      const a = rand(-Math.PI / 2 - spread, -Math.PI / 2 + spread), v = rand(7, 17);
      particles.push({ kind: 'confetti', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 0.32, drag: 0.985,
        w: rand(6, 12), h: rand(4, 8), rot: rand(0, 6.28), vr: rand(-0.3, 0.3), tilt: rand(0, 6.28),
        color: COLORS[(Math.random() * COLORS.length) | 0], life: rand(160, 260) });
    }
  }
  function firework(x, y) {
    const color = COLORS[(Math.random() * COLORS.length) | 0], n = 70;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, v = rand(2.5, 6.5);
      particles.push({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 0.06, drag: 0.97,
        r: rand(1.5, 3), color, life: rand(50, 90), max: 90 });
    }
  }
  function rainDrop() {
    particles.push({ kind: 'rain', x: rand(0, W), y: -20, vx: -1.2, vy: rand(9, 14), g: 0, drag: 1, len: rand(12, 24), life: 200 });
  }
  function star() {
    particles.push({ kind: 'star', x: rand(0, W), y: rand(0, H), vx: 0, vy: -0.3, g: 0, drag: 1, r: rand(2, 5),
      color: COLORS[(Math.random() * 3) | 0], life: 80, max: 80 });
  }

  function loop() {
    ctx.clearRect(0, 0, W, H);
    if (spawner && performance.now() < until) spawner();
    for (const p of particles) {
      p.vx *= p.drag; p.vy = p.vy * p.drag + p.g; p.x += p.vx; p.y += p.vy; p.life--;
      ctx.save();
      if (p.kind === 'confetti') {
        p.rot += p.vr; p.tilt += 0.1;
        ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.cos(p.tilt));
        ctx.fillStyle = p.color; ctx.globalAlpha = Math.min(1, p.life / 40);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      } else if (p.kind === 'spark' || p.kind === 'star') {
        ctx.globalAlpha = Math.max(0, p.life / p.max);
        ctx.fillStyle = p.color; ctx.shadowColor = p.color; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.kind === 'star' ? p.r * Math.sin(p.life / p.max * Math.PI) : p.r, 0, 6.28); ctx.fill();
      } else if (p.kind === 'rain') {
        ctx.strokeStyle = 'rgba(160, 190, 220, 0.45)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + p.vx * 2, p.y + p.len); ctx.stroke();
      }
      ctx.restore();
    }
    particles = particles.filter(p => p.life > 0 && p.y < H + 60);
    if (particles.length || (spawner && performance.now() < until)) requestAnimationFrame(loop);
    else { running = false; spawner = null; ctx.clearRect(0, 0, W, H); }
  }
  function start(durationMs, spawn) {
    until = performance.now() + durationMs; spawner = spawn;
    if (!running) { running = true; requestAnimationFrame(loop); }
  }

  root.Effects = {
    win() {
      confetti(W * 0.15, H, 120, 0.5); confetti(W * 0.85, H, 120, 0.5);
      let tick = 0;
      start(3500, () => {
        tick++;
        if (tick % 22 === 0) firework(rand(W * 0.2, W * 0.8), rand(H * 0.15, H * 0.45));
        if (tick % 6 === 0) confetti(rand(0, W), -10, 4, 3.1);
      });
    },
    lose() { start(4000, () => { for (let i = 0; i < 3; i++) rainDrop(); }); },
    draw() { start(2500, () => { if (Math.random() < 0.5) star(); }); },
    clear() { particles = []; spawner = null; },
  };
})(window);
