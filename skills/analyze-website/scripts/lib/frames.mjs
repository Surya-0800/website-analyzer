// Frames and contact sheets from a recorded WebM, decoded by Playwright's own Chromium.
// Replaces ffmpeg: nothing extra to install, and it works the same on every OS.
//
//   frames:  <out>/<name>-001.jpg …   one every 1/fps seconds, 480 px wide (frame N ≈ (N-1)/fps s)
//   sheets:  <out>/<name>-sheet-01.jpg …   4×4 grids at sheetFps, each tile stamped with its time
// `startMs` skips the first part of the video, so frame 1 and the 0.0s label sit at that point.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

// Serve one file with byte ranges: <video> needs them to seek.
async function serve(file) {
  const size = fs.statSync(file).size;
  const srv = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><body style="margin:0"></body>');
    }
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const start = m ? +m[1] : 0;
    const end = m && m[2] ? +m[2] : size - 1;
    res.writeHead(m ? 206 : 200, {
      'content-type': 'video/webm',
      'accept-ranges': 'bytes',
      'content-length': end - start + 1,
      ...(m ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
    });
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => srv.close(r)) };
}

const write = (file, dataUrl) => fs.writeFileSync(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));

export async function extractFrames(browser, video, outDir, name, { fps = 10, sheetFps = 2, frames = true, startMs = 0, maxFrames = 150, maxSheets = 8 } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const server = await serve(video);
  const page = await browser.newPage();
  try {
    await page.goto(server.base + '/');
    const meta = await page.evaluate(async () => {
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'auto';
      v.src = '/video.webm';
      document.body.append(v);
      await new Promise((res, rej) => {
        v.onloadedmetadata = res;
        v.onerror = () => rej(new Error('this Chromium cannot decode the recording (media error ' + (v.error && v.error.code) + ')'));
      });
      // Recordings can lack a duration; seeking far past the end reveals it.
      if (!isFinite(v.duration)) {
        v.currentTime = 1e9;
        await new Promise((r) => (v.onseeked = r));
      }
      window.__v = v;
      window.__seek = (t) =>
        new Promise((r) => {
          if (Math.abs(v.currentTime - t) < 0.001) return r();
          v.onseeked = () => r();
          v.currentTime = t;
        });
      return { duration: v.duration, w: v.videoWidth, h: v.videoHeight };
    });
    if (!meta.duration || !meta.w) throw new Error('the recording is empty');

    const t0 = Math.min(Math.max(0, startMs / 1000), Math.max(0, meta.duration - 0.1));
    const out = { duration: Math.round(meta.duration * 1000) / 1000, startMs: Math.round(t0 * 1000), frames: 0, sheets: [] };

    if (frames && fps > 0) {
      const times = [];
      for (let t = t0; t < meta.duration && times.length < maxFrames; t += 1 / fps) times.push(+t.toFixed(3));
      for (let i = 0; i < times.length; i += 10) {
        const batch = await page.evaluate(async (ts) => {
          const v = window.__v;
          const c = document.createElement('canvas');
          c.width = 480;
          c.height = Math.round((480 * v.videoHeight) / v.videoWidth / 2) * 2;
          const g = c.getContext('2d');
          const urls = [];
          for (const t of ts) {
            await window.__seek(t);
            g.drawImage(v, 0, 0, c.width, c.height);
            urls.push(c.toDataURL('image/jpeg', 0.7));
          }
          return urls;
        }, times.slice(i, i + 10));
        batch.forEach((u, j) => write(path.join(outDir, `${name}-${String(i + j + 1).padStart(3, '0')}.jpg`), u));
      }
      out.frames = times.length;
    }

    if (sheetFps > 0) {
      const times = [];
      for (let t = t0; t < meta.duration && times.length < maxSheets * 16; t += 1 / sheetFps) times.push(+t.toFixed(3));
      for (let s = 0; s * 16 < times.length; s++) {
        const url = await page.evaluate(async ([ts, zero]) => {
          const v = window.__v;
          const tw = 360;
          const th = Math.round((tw * v.videoHeight) / v.videoWidth);
          const pad = 4;
          const rows = Math.ceil(ts.length / 4);
          const c = document.createElement('canvas');
          c.width = 4 * tw + 5 * pad;
          c.height = rows * th + (rows + 1) * pad;
          const g = c.getContext('2d');
          g.fillStyle = '#fff';
          g.fillRect(0, 0, c.width, c.height);
          g.font = '14px sans-serif';
          g.textBaseline = 'top';
          for (const [k, t] of ts.entries()) {
            await window.__seek(t);
            const x = pad + (k % 4) * (tw + pad);
            const y = pad + Math.floor(k / 4) * (th + pad);
            g.drawImage(v, x, y, tw, th);
            const label = (t - zero).toFixed(1) + 's';
            g.fillStyle = 'rgba(0,0,0,.6)';
            g.fillRect(x + 4, y + 4, g.measureText(label).width + 8, 20);
            g.fillStyle = '#fff';
            g.fillText(label, x + 8, y + 7);
          }
          return c.toDataURL('image/jpeg', 0.75);
        }, [times.slice(s * 16, s * 16 + 16), t0]);
        const file = `${name}-sheet-${String(s + 1).padStart(2, '0')}.jpg`;
        write(path.join(outDir, file), url);
        out.sheets.push(file);
      }
    }
    return out;
  } finally {
    await page.close().catch(() => {});
    await server.close();
  }
}
