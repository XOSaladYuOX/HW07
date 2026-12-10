/*
 * audio.js — 背景音樂與音效，全部用 Web Audio API 即時合成（不需要任何音訊檔，沒有版權問題）。
 * 瀏覽器規定要使用者互動後才能播放聲音，所以 unlock() 要在第一次點擊時呼叫。
 * renderWav() 用 OfflineAudioContext 把同一套合成器輸出成 WAV（錄製介紹影片時使用）。
 */
(function (root) {
  'use strict';

  // ------------------------------------------------------------ 共用小工具
  const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function makeImpulse(ctx, seconds, decay) { // 簡易殘響的脈衝響應
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    let s = 12345;
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        d[i] = ((s / 0x7fffffff) * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  function noiseBuffer(ctx) {
    const len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 987654;
    for (let i = 0; i < len; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = (s / 0x7fffffff) * 2 - 1; }
    return buf;
  }

  /** 一個有 ADSR 包絡的音 */
  function tone(ctx, dest, t, { freq, type = 'sine', dur = 0.2, vol = 0.3, attack = 0.005, release = 0.08,
    slideTo = null, detune = 0, vibrato = 0 }) {
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t); osc.detune.value = detune;
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    if (vibrato) {
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 5.5; lg.gain.value = vibrato;
      lfo.connect(lg).connect(osc.frequency); lfo.start(t); lfo.stop(t + dur + release + 0.05);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.setValueAtTime(vol, t + Math.max(attack, dur - release));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + release);
    osc.connect(g).connect(dest);
    osc.start(t); osc.stop(t + dur + release + 0.05);
  }

  function noiseHit(ctx, dest, t, { dur = 0.05, vol = 0.3, freq = 2000, q = 1, type = 'bandpass', noise }) {
    const src = ctx.createBufferSource(); src.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
  }

  // ------------------------------------------------------------ 音效（可在即時或離線的 context 上合成）
  const SFX = {
    // 落子：木頭敲擊（低頻 + 短噪音）
    place(ctx, dest, t, nz) {
      tone(ctx, dest, t, { freq: 190, slideTo: 90, type: 'sine', dur: 0.09, vol: 0.55, release: 0.06 });
      tone(ctx, dest, t, { freq: 620, slideTo: 300, type: 'triangle', dur: 0.04, vol: 0.18, release: 0.03 });
      noiseHit(ctx, dest, t, { dur: 0.05, vol: 0.35, freq: 1800, q: 0.8, noise: nz });
    },
    // 翻子：清脆的「啪」+ 上滑
    flip(ctx, dest, t, nz) {
      tone(ctx, dest, t, { freq: 900, slideTo: 1500, type: 'triangle', dur: 0.05, vol: 0.13, release: 0.04 });
      noiseHit(ctx, dest, t, { dur: 0.03, vol: 0.12, freq: 4200, q: 2, noise: nz });
    },
    // 非法落點：低沉的嗡嗡聲
    illegal(ctx, dest, t) {
      tone(ctx, dest, t, { freq: 140, type: 'square', dur: 0.12, vol: 0.12, release: 0.04 });
      tone(ctx, dest, t + 0.14, { freq: 110, type: 'square', dur: 0.16, vol: 0.12, release: 0.06 });
    },
    // Pass：兩個下降的音
    pass(ctx, dest, t) {
      tone(ctx, dest, t, { freq: midiHz(76), type: 'sine', dur: 0.16, vol: 0.25 });
      tone(ctx, dest, t + 0.18, { freq: midiHz(69), type: 'sine', dur: 0.3, vol: 0.25 });
    },
    // 勝利：上行琶音 + 和弦
    win(ctx, dest, t) {
      const seq = [60, 64, 67, 72, 76, 79];
      seq.forEach((m, i) => tone(ctx, dest, t + i * 0.09, { freq: midiHz(m), type: 'triangle', dur: 0.14, vol: 0.22 }));
      [72, 76, 79, 84].forEach(m => tone(ctx, dest, t + 0.6, { freq: midiHz(m), type: 'sawtooth', dur: 0.9, vol: 0.06, release: 0.5, vibrato: 3 }));
      [72, 76, 79, 84].forEach(m => tone(ctx, dest, t + 0.6, { freq: midiHz(m), type: 'triangle', dur: 0.9, vol: 0.12, release: 0.5 }));
    },
    // 失敗：悲傷長號（下行，最後一音帶顫音）
    lose(ctx, dest, t) {
      [[67, 0], [66, 0.38], [65, 0.76]].forEach(([m, dt]) =>
        tone(ctx, dest, t + dt, { freq: midiHz(m), type: 'sawtooth', dur: 0.32, vol: 0.12, release: 0.06 }));
      tone(ctx, dest, t + 1.14, { freq: midiHz(64), slideTo: midiHz(62), type: 'sawtooth', dur: 1.1, vol: 0.12, release: 0.3, vibrato: 6 });
    },
    // 平手
    draw(ctx, dest, t) {
      [67, 72, 67].forEach((m, i) => tone(ctx, dest, t + i * 0.15, { freq: midiHz(m), type: 'triangle', dur: 0.14, vol: 0.2 }));
    },
    // 介面按鈕
    click(ctx, dest, t) { tone(ctx, dest, t, { freq: 1200, type: 'sine', dur: 0.03, vol: 0.12, release: 0.03 }); },
    // 悔棋：倒帶般的下滑
    undo(ctx, dest, t) { tone(ctx, dest, t, { freq: 900, slideTo: 300, type: 'triangle', dur: 0.18, vol: 0.18 }); },
  };

  // ------------------------------------------------------------ 背景音樂（輕鬆的 Lo-fi 循環，84 BPM，每 4 小節一輪）
  const BPM = 84, BEAT = 60 / BPM, BAR = BEAT * 4;
  const PROG = [ // 和弦（MIDI）：Fmaj7 – Em7 – Dm7 – Cmaj7（再接 G 的經過音）
    { bass: 41, chord: [53, 57, 60, 64] },
    { bass: 40, chord: [52, 55, 59, 62] },
    { bass: 38, chord: [50, 53, 57, 60] },
    { bass: 36, chord: [48, 52, 55, 59] },
  ];
  const MELODY = [ // [小節, 拍, MIDI, 拍長]
    [0, 0, 72, 1.5], [0, 1.5, 69, 0.5], [0, 2, 67, 1], [0, 3, 64, 1],
    [1, 0, 67, 1], [1, 1, 71, 1], [1, 2, 74, 2],
    [2, 0, 72, 1], [2, 1, 69, 0.5], [2, 1.5, 65, 0.5], [2, 2, 69, 2],
    [3, 0, 67, 1.5], [3, 1.5, 64, 0.5], [3, 2, 62, 1], [3, 3, 64, 1],
  ];

  function scheduleBar(ctx, bus, barIndex, t, nz) {
    const p = PROG[barIndex % 4];
    // 柔和的 pad：兩個微失諧的鋸齒波經過低通
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.5;
    lp.connect(bus.pad);
    for (const m of p.chord) {
      tone(ctx, lp, t, { freq: midiHz(m), type: 'sawtooth', dur: BAR - 0.1, vol: 0.022, attack: 0.6, release: 0.5, detune: -7 });
      tone(ctx, lp, t, { freq: midiHz(m), type: 'sawtooth', dur: BAR - 0.1, vol: 0.022, attack: 0.6, release: 0.5, detune: 7 });
    }
    // 貝斯
    tone(ctx, bus.dry, t, { freq: midiHz(p.bass), type: 'sine', dur: BEAT * 1.6, vol: 0.22, attack: 0.02, release: 0.2 });
    tone(ctx, bus.dry, t + BEAT * 2.5, { freq: midiHz(p.bass + 7), type: 'sine', dur: BEAT * 1.2, vol: 0.16, attack: 0.02, release: 0.2 });
    // 琶音（八分音符）
    const arp = [0, 1, 2, 3, 2, 1, 2, 3];
    arp.forEach((k, i) => tone(ctx, bus.wet, t + i * BEAT / 2,
      { freq: midiHz(p.chord[k] + 12), type: 'triangle', dur: 0.12, vol: 0.045, attack: 0.004, release: 0.18 }));
    // 主旋律（每 8 小節出現一次，另外 4 小節只有伴奏）
    if (Math.floor(barIndex / 4) % 2 === 1) {
      for (const [b, beat, m, len] of MELODY) if (b === barIndex % 4)
        tone(ctx, bus.wet, t + beat * BEAT, { freq: midiHz(m), type: 'sine', dur: len * BEAT * 0.9, vol: 0.07, attack: 0.02, release: 0.25, vibrato: 2 });
    }
    // 輕柔的鼓：kick + hat
    for (let i = 0; i < 4; i++) {
      const bt = t + i * BEAT;
      if (i === 0 || i === 2) tone(ctx, bus.dry, bt, { freq: 120, slideTo: 45, type: 'sine', dur: 0.14, vol: 0.28, release: 0.08 });
      if (i === 1 || i === 3) noiseHit(ctx, bus.dry, bt, { dur: 0.12, vol: 0.06, freq: 1600, q: 0.7, noise: nz });
      noiseHit(ctx, bus.dry, bt + BEAT / 2, { dur: 0.04, vol: 0.03, freq: 8000, q: 1, type: 'highpass', noise: nz });
    }
  }

  function buildMusicBus(ctx, out) {
    const reverb = ctx.createConvolver(); reverb.buffer = makeImpulse(ctx, 2.2, 2.5);
    const wetGain = ctx.createGain(); wetGain.gain.value = 0.35;
    reverb.connect(wetGain).connect(out);
    const dry = ctx.createGain(); dry.connect(out);
    const wet = ctx.createGain(); wet.connect(out); wet.connect(reverb);
    const pad = ctx.createGain(); pad.connect(out); pad.connect(reverb);
    return { dry, wet, pad };
  }

  // ------------------------------------------------------------ 即時播放器
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.musicOn = true; this.sfxOn = true;
      this.musicVolume = 0.5; this.sfxVolume = 0.8;
      this.timer = null; this.nextBarTime = 0; this.bar = 0;
      this.listeners = [];
    }
    get unlocked() { return !!this.ctx && this.ctx.state === 'running'; }
    /** 第一次使用者互動時呼叫（瀏覽器的自動播放限制） */
    unlock() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
        const comp = this.ctx.createDynamicsCompressor(); comp.connect(this.master);
        this.musicGain = this.ctx.createGain(); this.musicGain.connect(comp);
        this.sfxGain = this.ctx.createGain(); this.sfxGain.connect(comp);
        this.noise = noiseBuffer(this.ctx);
        this.bus = buildMusicBus(this.ctx, this.musicGain);
        this.applyVolumes();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      if (this.musicOn) this.startMusic();
    }
    applyVolumes() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.musicGain.gain.setTargetAtTime(this.musicOn ? this.musicVolume * 0.9 : 0, t, 0.08);
      this.sfxGain.gain.setTargetAtTime(this.sfxOn ? this.sfxVolume : 0, t, 0.02);
    }
    setMusic(on) { this.musicOn = on; this.applyVolumes(); if (on) this.startMusic(); else this.stopMusicSoon(); this.emit('music', on); }
    setSfx(on) { this.sfxOn = on; this.applyVolumes(); this.emit('sfx', on); }
    setMusicVolume(v) { this.musicVolume = v; this.applyVolumes(); }
    setSfxVolume(v) { this.sfxVolume = v; this.applyVolumes(); }
    startMusic() {
      if (!this.ctx || this.timer) return;
      this.nextBarTime = this.ctx.currentTime + 0.1;
      this.timer = setInterval(() => this.scheduler(), 100);
      this.scheduler();
    }
    stopMusicSoon() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
    scheduler() {
      while (this.nextBarTime < this.ctx.currentTime + 0.6) {
        scheduleBar(this.ctx, this.bus, this.bar++, this.nextBarTime, this.noise);
        this.nextBarTime += BAR;
      }
    }
    /** 播放音效；delay 秒後開始 */
    play(name, delay = 0) {
      if (!this.sfxOn || !SFX[name]) return;
      this.emit('sfx-play', { name, delay });
      if (!this.ctx) return;
      SFX[name](this.ctx, this.sfxGain, this.ctx.currentTime + delay + 0.005, this.noise);
    }
    on(fn) { this.listeners.push(fn); }
    emit(type, value) { for (const fn of this.listeners) fn(type, value); }
  }

  // ------------------------------------------------------------ 離線輸出 WAV（錄影用）
  function encodeWav(audioBuffer) {
    const ch = audioBuffer.numberOfChannels, len = audioBuffer.length, sr = audioBuffer.sampleRate;
    const data = new DataView(new ArrayBuffer(44 + len * ch * 2));
    const w = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); data.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
    data.setUint32(24, sr, true); data.setUint32(28, sr * ch * 2, true); data.setUint16(32, ch * 2, true);
    data.setUint16(34, 16, true); w(36, 'data'); data.setUint32(40, len * ch * 2, true);
    const chans = []; for (let c = 0; c < ch; c++) chans.push(audioBuffer.getChannelData(c));
    let o = 44;
    for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i])); data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2;
    }
    return new Uint8Array(data.buffer);
  }

  /** 'bgm' 會輸出 bars 小節的音樂（預設 8 小節 ≈ 22.9 秒，可無縫循環），其他名稱輸出對應音效。回傳 base64。 */
  async function renderWav(name, bars = 8) {
    const sr = 44100;
    const LEN = { win: 2.2, lose: 2.8, draw: 0.9, pass: 0.7 };
    const seconds = name === 'bgm' ? BAR * bars : (LEN[name] || 0.5);
    const ctx = new OfflineAudioContext(2, Math.ceil(sr * seconds), sr);
    const out = ctx.createGain(); out.connect(ctx.destination);
    const nz = noiseBuffer(ctx);
    if (name === 'bgm') {
      out.gain.value = 0.9;
      const bus = buildMusicBus(ctx, out);
      for (let b = 0; b < bars; b++) scheduleBar(ctx, bus, b, b * BAR, nz);
    } else {
      SFX[name](ctx, out, 0.01, nz);
    }
    const buf = await ctx.startRendering();
    const bytes = encodeWav(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  root.SoundEngine = SoundEngine;
  root.SoundRender = { renderWav, names: Object.keys(SFX), BAR };
})(window);
