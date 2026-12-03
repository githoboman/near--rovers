const path = require('path');
const fs = require('fs');

// Require dependencies directly from StylusSafe where they are already installed
const STYLUS_SAFE_MODULES = 'C:/Users/OWNER/.gemini/antigravity-ide/scratch/StylusSafe/brag-output/work/node_modules';
const puppeteer = require(path.join(STYLUS_SAFE_MODULES, 'puppeteer'));
const ffmpeg = require(path.join(STYLUS_SAFE_MODULES, 'fluent-ffmpeg'));
const ffmpegPath = require(path.join(STYLUS_SAFE_MODULES, 'ffmpeg-static'));

ffmpeg.setFfmpegPath(ffmpegPath);

async function renderVideo(targetFolder, musicRelativePath, duration = 20.5, fps = 30) {
  const rootDir = path.resolve(__dirname, '..');
  const targetDir = path.join(rootDir, targetFolder);
  const compDir = path.join(targetDir, 'composition');
  const framesDir = path.join(targetDir, 'frames');
  const outMp4 = path.join(targetDir, 'brag.mp4');
  const outJpg = path.join(targetDir, 'brag.jpg');
  const audioPath = path.join(compDir, musicRelativePath);

  if (!fs.existsSync(framesDir)) {
    fs.mkdirSync(framesDir, { recursive: true });
  }

  const totalFrames = Math.round(duration * fps);
  console.log(`\n========================================`);
  console.log(`Rendering ${targetFolder}`);
  console.log(`Duration: ${duration}s, FPS: ${fps}, Total Frames: ${totalFrames}`);
  console.log(`========================================`);

  console.log('Launching Chrome via Puppeteer...');
  const browser = await puppeteer.launch({
    channel: 'chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--font-render-hinting=none'],
    defaultViewport: { width: 1920, height: 1080, deviceScaleFactor: 1 }
  });

  const page = await browser.newPage();
  const htmlPath = 'file:///' + path.join(compDir, 'index.html').replace(/\\/g, '/');
  console.log(`Loading composition: ${htmlPath}`);
  await page.goto(htmlPath, { waitUntil: 'networkidle0' });

  // Ensure GSAP timeline is paused
  await page.evaluate(() => {
    if (window.tl) {
      window.tl.pause();
    }
  });

  console.log(`Capturing ${totalFrames} frames...`);
  const startTime = Date.now();
  for (let i = 0; i < totalFrames; i++) {
    const time = i / fps;
    await page.evaluate((t) => {
      if (window.tl) {
        window.tl.seek(t);
      }
    }, time);

    const frameNum = String(i).padStart(4, '0');
    const framePath = path.join(framesDir, `frame_${frameNum}.png`);
    await page.screenshot({ path: framePath, type: 'png' });

    if (i % 60 === 0 || i === totalFrames - 1) {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      const pct = Math.round((i / totalFrames) * 100);
      console.log(`  Frame ${i}/${totalFrames} (${pct}%) — ${elapsed}s elapsed`);
    }
  }

  await browser.close();
  console.log('Browser closed. Saving poster frame brag.jpg...');
  fs.copyFileSync(path.join(framesDir, 'frame_0000.png'), outJpg);

  console.log(`Encoding MP4 with FFmpeg to ${outMp4}...`);
  await new Promise((resolve, reject) => {
    ffmpeg()
      .input(path.join(framesDir, 'frame_%04d.png'))
      .inputFPS(fps)
      .input(audioPath)
      .duration(duration)
      .audioFilters(`afade=t=out:st=${duration - 2}:d=2`)
      .outputOptions([
        '-c:v libx264',
        '-pix_fmt yuv420p',
        '-c:a aac',
        '-b:a 192k',
        '-shortest'
      ])
      .save(outMp4)
      .on('end', () => {
        console.log(`✓ MP4 rendered successfully: ${outMp4}`);
        resolve();
      })
      .on('error', (err) => {
        console.error('FFmpeg error:', err);
        reject(err);
      });
  });

  // Cleanup frames to save disk space
  console.log('Cleaning up temporary frame PNGs...');
  const files = fs.readdirSync(framesDir);
  for (const f of files) {
    if (f.endsWith('.png')) {
      fs.unlinkSync(path.join(framesDir, f));
    }
  }
  fs.rmdirSync(framesDir);
  console.log(`✓ Completed ${targetFolder} successfully!\n`);
}

async function main() {
  const target = process.argv[2];
  if (target === 'pitch' || target === 'brag-output-pitch-overview' || !target) {
    await renderVideo(
      'brag-output-pitch-overview',
      'assets/music/happy-beats-business-moves-vol-1-by-ende-dot-app.mp3',
      20.5,
      30
    );
  }
  if (target === 'demo' || target === 'brag-output-product-demo' || !target) {
    await renderVideo(
      'brag-output-product-demo',
      'assets/music/happy-beats-business-moves-vol-10-by-ende-dot-app.mp3',
      20.5,
      30
    );
  }
}

main().catch((err) => {
  console.error('Fatal error in render script:', err);
  process.exit(1);
});

