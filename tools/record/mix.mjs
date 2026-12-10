// 依照 build/timeline.json，用 ffmpeg 把背景音樂、音效、旁白疊進錄好的畫面，輸出 docs/demo.mp4（H.264 + AAC）
// 旁白出現時背景音樂自動變小（sidechain ducking）
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BUILD = path.join(ROOT, 'build');
const AUDIO = path.join(ROOT, 'assets/audio');

export function mix({ out = path.join(ROOT, 'docs/demo.mp4') } = {}) {
  const tl = JSON.parse(fs.readFileSync(path.join(BUILD, 'timeline.json'), 'utf8'));
  const start = tl.start, dur = tl.end - tl.start;
  const inputs = ['-ss', start.toFixed(3), '-t', dur.toFixed(3), '-i', path.join(BUILD, 'raw.webm')];
  const filters = [];
  let idx = 1;

  // 1. 背景音樂：循環播放，只在「音樂開啟」的區間有聲音
  inputs.push('-stream_loop', '-1', '-i', path.join(AUDIO, 'bgm.wav'));
  const bgmIn = idx++;
  const intervals = [];
  let onAt = null;
  for (const m of [...tl.music].sort((a, b) => a.t - b.t)) {
    if (m.on && onAt === null) onAt = m.t;
    if (!m.on && onAt !== null) { intervals.push([onAt, m.t]); onAt = null; }
  }
  if (onAt !== null) intervals.push([onAt, tl.end]);
  const gate = intervals.map(([a, b]) => `between(t,${(a - start).toFixed(2)},${(b - start).toFixed(2)})`).join('+') || '0';
  filters.push(`[${bgmIn}:a]atrim=0:${dur.toFixed(3)},asetpts=N/SR/TB,volume='0.55*min(1,${gate})':eval=frame,afade=t=out:st=${(dur - 2).toFixed(2)}:d=2[bgm]`);

  // 2. 音效：每個都用 adelay 放到對應時間
  const sfxLabels = [];
  const sfxInputs = {};
  for (const s of tl.sfx) {
    const t = s.t - start;
    if (t < 0 || t > dur) continue;
    const file = path.join(AUDIO, `${s.name}.wav`);
    if (!fs.existsSync(file)) continue;
    if (!(s.name in sfxInputs)) { inputs.push('-i', file); sfxInputs[s.name] = idx++; }
    const label = `s${sfxLabels.length}`;
    const ms = Math.round(t * 1000);
    filters.push(`[${sfxInputs[s.name]}:a]adelay=${ms}|${ms},volume=0.9[${label}]`);
    sfxLabels.push(`[${label}]`);
  }
  // 同一個檔案在 filter graph 中被用很多次 → 先 asplit
  // （ffmpeg 不允許一個輸入 pad 被多次使用，所以把上面的參照改成 asplit 的輸出）
  const uses = {};
  for (const f of filters) { const m = f.match(/^\[(\d+):a\]adelay/); if (m) uses[m[1]] = (uses[m[1]] || 0) + 1; }
  const counters = {};
  for (let i = 0; i < filters.length; i++) {
    const m = filters[i].match(/^\[(\d+):a\]adelay/);
    if (m && uses[m[1]] > 1) {
      const n = counters[m[1]] = (counters[m[1]] || 0) + 1;
      filters[i] = filters[i].replace(`[${m[1]}:a]`, `[in${m[1]}_${n}]`);
    }
  }
  for (const [k, n] of Object.entries(uses)) if (n > 1)
    filters.push(`[${k}:a]asplit=${n}${Array.from({ length: n }, (_, i) => `[in${k}_${i + 1}]`).join('')}`);

  // 3. 旁白
  const ttsOk = fs.existsSync(path.join(BUILD, 'tts/durations.json')) &&
    JSON.parse(fs.readFileSync(path.join(BUILD, 'tts/durations.json'), 'utf8')).ok;
  const voiceLabels = [];
  if (ttsOk) {
    for (const st of tl.steps) {
      const file = path.join(BUILD, 'tts', `${st.id}.mp3`);
      if (!fs.existsSync(file)) continue;
      inputs.push('-i', file);
      const ms = Math.max(0, Math.round((st.t - start + 0.35) * 1000));
      filters.push(`[${idx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[v${voiceLabels.length}]`);
      voiceLabels.push(`[v${voiceLabels.length}]`);
      idx++;
    }
  }

  // 4. 混音：旁白 sidechain 壓低背景音樂
  const sfxMix = sfxLabels.length
    ? (filters.push(`${sfxLabels.join('')}amix=inputs=${sfxLabels.length}:normalize=0:dropout_transition=0[sfx]`), '[sfx]') : null;
  let musicOut = '[bgm]';
  if (voiceLabels.length) {
    filters.push(`${voiceLabels.join('')}amix=inputs=${voiceLabels.length}:normalize=0:dropout_transition=0,volume=1.6,asplit=2[voice][vkey]`);
    filters.push(`[bgm][vkey]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[bgmd]`);
    musicOut = '[bgmd]';
  }
  const parts = [musicOut, sfxMix, voiceLabels.length ? '[voice]' : null].filter(Boolean);
  filters.push(`${parts.join('')}amix=inputs=${parts.length}:normalize=0:duration=first,alimiter=limit=0.95[aout]`);

  const filterFile = path.join(BUILD, 'filter.txt');
  fs.writeFileSync(filterFile, filters.join(';\n'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const args = ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex_script', filterFile,
    '-map', '0:v', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-t', dur.toFixed(3), out];
  execFileSync('ffmpeg', args, { stdio: 'inherit' });
  console.log(`  ✔ 輸出 ${path.relative(ROOT, out)}（${dur.toFixed(1)} 秒，${tl.sfx.length} 個音效，旁白：${ttsOk ? '有' : '無'}）`);
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) mix();
