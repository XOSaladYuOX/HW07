// 用 edge-tts 產生每一段旁白（build/tts/<id>.mp3），並量出長度寫到 build/tts/durations.json
// 沒有安裝 edge-tts 或無法連線時會略過（影片仍會有音樂與音效，只是沒有旁白）
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { STEPS, VOICE, RATE } from './storyboard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'build/tts');

export function probeDuration(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString();
  return parseFloat(out);
}

export function runTTS() {
  fs.mkdirSync(OUT, { recursive: true });
  const durations = {};
  let ok = true;
  for (const s of STEPS) {
    const file = path.join(OUT, `${s.id}.mp3`);
    try {
      if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
        const args = ['--voice', VOICE, `--rate=${RATE}`, '--text', s.narration, '--write-media', file];
        if (process.env.HTTPS_PROXY) args.push('--proxy', process.env.HTTPS_PROXY);
        execFileSync('edge-tts', args, { stdio: 'pipe', timeout: 60000 });
      }
      durations[s.id] = probeDuration(file);
      console.log(`  🗣  ${s.id}: ${durations[s.id].toFixed(2)} 秒`);
    } catch (e) {
      ok = false;
      if (fs.existsSync(file)) fs.rmSync(file);
      console.warn(`  ⚠  無法產生旁白「${s.id}」：${String(e.stderr || e.message).split('\n').filter(Boolean).pop()}`);
      break;
    }
  }
  if (!ok) { // 估計長度（約每字 0.22 秒），讓錄影的節奏仍然合理
    for (const s of STEPS) durations[s.id] = s.narration.length * 0.22;
    console.warn('  ⚠  略過旁白：影片將只有背景音樂與音效。請確認已安裝 edge-tts 且可以連線到 speech.platform.bing.com。');
  }
  fs.writeFileSync(path.join(OUT, 'durations.json'), JSON.stringify({ ok, durations }, null, 2));
  return { ok, durations };
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) runTTS();
