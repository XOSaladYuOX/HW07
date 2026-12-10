// 用瀏覽器的 OfflineAudioContext，把遊戲裡「同一套」合成器輸出成 WAV，存到 assets/audio/
// （遊戲本身不需要這些檔案；它們是給影片合成用，也方便你單獨試聽）
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { startServer } from './server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'assets/audio');

export async function renderAudio(port = 8131) {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer(port);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`http://localhost:${port}/`);
    const names = await page.evaluate(() => window.SoundRender.names);
    for (const name of ['bgm', ...names]) {
      const b64 = await page.evaluate((n) => window.SoundRender.renderWav(n, 8), name);
      const file = path.join(OUT, `${name}.wav`);
      let buf = Buffer.from(b64, 'base64');
      fs.writeFileSync(file, buf);
      console.log(`  🎵 assets/audio/${name}.wav（${(buf.length / 1024).toFixed(0)} KB）`);
    }
  } finally {
    await browser.close(); server.close();
  }
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) renderAudio();
