// 12초 루프를 프레임 단위로 정확히 캡처해 MP4 로 만든다.
// 실시간 화면 녹화가 아니라 "시각 t 의 장면을 그린다 → 캡처" 를 360번 반복하므로
// 컴퓨터가 느려도 끊김 없는 30fps 영상이 나온다.
//
// 사용: node scripts/record.mjs [프레임 임시폴더]
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FPS = 30;
const LOOP = 12;
const W = 1920;
const H = 1080;
const framesDir = resolve(process.argv[2] ?? resolve(root, '.frames'));
const outDir = resolve(root, 'video');
const outLoop = resolve(outDir, 'world-disc-12s-loop.mp4');
const outLong = resolve(outDir, 'world-disc-36s-3loops.mp4');

rmSync(framesDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

// 새 브라우저를 내려받지 않고 PC 에 설치된 Edge 를 사용 (GPU 가속 허용)
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const url = pathToFileURL(resolve(root, 'dist/index.html')).href + '?record';
await page.goto(url);
await page.waitForFunction(() => typeof window.__renderAt === 'function');
const gpu = await page.evaluate(() => {
  const gl = window.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
});
console.log('GPU:', gpu);

// 셰이더 준비(첫 프레임은 느리므로 미리 몇 번 그려 둔다)
for (const t of [0, 3, 6, 9]) await page.evaluate((s) => window.__renderAt(s), t);

const total = FPS * LOOP; // 360장. 12초(=0초) 장면은 빼야 반복 재생 시 같은 장면이 두 번 나오지 않는다
const t0 = Date.now();
for (let i = 0; i < total; i++) {
  await page.evaluate((s) => window.__renderAt(s), i / FPS);
  await page.screenshot({ path: resolve(framesDir, `f_${String(i).padStart(4, '0')}.png`) });
  if (i % 30 === 0) console.log(`frame ${i}/${total}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
await browser.close();
if (errors.length) {
  console.error('페이지 오류:', errors);
  process.exit(1);
}

const ff = (args) => {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
// H.264 + yuv420p: 윈도우 기본 플레이어, 휴대폰, SNS 어디서나 재생되는 조합
ff(['-framerate', String(FPS), '-i', resolve(framesDir, 'f_%04d.png'), '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outLoop]);
// 3번 반복한 36초 버전 (재인코딩 없이 이어 붙임)
ff(['-stream_loop', '2', '-i', outLoop, '-c', 'copy', '-movflags', '+faststart', outLong]);

console.log('완료:', outLoop);
console.log('완료:', outLong);
