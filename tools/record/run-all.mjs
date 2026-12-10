// npm run record：產生音訊素材 → 旁白 TTS → 啟動伺服器並錄影 → ffmpeg 合成 → docs/demo.mp4
import { execFileSync } from 'child_process';
import { renderAudio } from './render-audio.mjs';
import { runTTS } from './tts.mjs';
import { record } from './record.mjs';
import { mix } from './mix.mjs';

function need(cmd, args = ['-version']) {
  try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; }
}
if (!need('ffmpeg')) { console.error('找不到 ffmpeg，請先安裝（見 README「錄製介紹影片」）。'); process.exit(1); }

console.log('1/4 產生音樂與音效 WAV（assets/audio/）');
await renderAudio();
console.log('2/4 產生旁白（edge-tts）');
const { durations } = runTTS();
console.log('3/4 錄影（Playwright，1920×1080）');
await record({ durations });
console.log('4/4 合成聲音（ffmpeg）');
mix();
console.log('完成！影片：docs/demo.mp4');
