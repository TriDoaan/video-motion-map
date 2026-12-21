#!/usr/bin/env node
// video-motion-map for a video file on disk.   node local-motion-map.js help
// Measures motion the same way the browser script does: each frame is shrunk to 96 x 54, turned to
// brightness, and compared with the frame before (mean change, 0 to 255). That is d.
// "local" is the same change measured only where it is strongest: the frame is cut into 8 x 6 cells
// and the 5 busiest are averaged, so a small thing moving on a still picture is not averaged away.
// It only reads the video. The one thing it writes is the sheet image you ask for.
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SW = 96, SH = 54, PX = SW * SH, FRAME = PX * 3;

const HELP = `video-motion-map for local files (needs ffmpeg and ffprobe on the PATH)

  node local-motion-map.js info    <file>
  node local-motion-map.js map     <file> [--step 0.5] [--from S] [--to S] [--crop x,y,w,h] [--fps N]
  node local-motion-map.js sheet   <file> (--peak S | --t0 S) [--out FILE.jpg] [--step S] [--cols N] [--rows N]
                                          [--crop x,y,w,h] [--fps N] [--mapstep 0.5]
  node local-motion-map.js profile <file> --t0 S [--seconds 2] [--crop x,y,w,h] [--fps N]

All times are in seconds. Every command prints one line of JSON.

  info     duration, size, frame rate, whether the frame rate is variable, whether there is sound
  map      the change every --step seconds across the file (timeline and peaks, as in the browser map),
           plus, measured on every single frame: likely cuts, fast stretches, share of frozen frames
  sheet    a contact sheet of consecutive frames as a JPG, each stamped with its time and d (the change
           from the frame before it on the sheet), and with L (the local change) on a second line
           where a small part of the picture moves much more than the whole. --peak S starts a quarter of a second before the
           biggest change in the --mapstep seconds before S; --t0 S starts exactly at S.
           --step 0.0833 shows every second frame at 24 fps. A --step of 0.25 or more gives an
           overview: one frame at each of those times instead of consecutive frames.
  profile  the per-frame d and local values only, for a glide, a hold or a fade

  d        mean brightness change of the whole frame, 0 to 255
  local    the same, over the busiest tenth of the frame (5 of 8 x 6 cells). Close to d when the whole
           picture moves; several times d when only a small part does.

  --crop   fractions of the frame (x,y,w,h), for a screen filmed inside a larger picture
  --fps    overrides the detected frame rate
`;

const fail = (msg) => { console.error('error: ' + msg); process.exit(1); };

const parse = (argv) => {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) o[a.slice(2)] = true;
    else { o[a.slice(2)] = next; i++; }
  }
  return o;
};
const num = (o, name, fallback) => {
  if (o[name] === undefined) return fallback;
  const n = Number(o[name]);
  if (o[name] === true || !isFinite(n)) fail(`--${name} needs a number`);
  return n;
};

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { maxBuffer: 1 << 30, ...opts });
  if (r.error) fail(r.error.code === 'ENOENT' ? `${cmd} is not installed, or not on the PATH` : `${cmd}: ${r.error.message}`);
  if (r.status !== 0) fail(`${cmd} failed: ${String(r.stderr || '').trim().split('\n').slice(-3).join(' | ')}`);
  return r;
};

const frac = (s) => { const [a, b] = String(s || '').split(/[/:]/).map(Number); return a && b ? a / b : 0; };
const COMMON_RATES = [10, 12, 15, 20, 24, 25, 30, 48, 50, 60];

// What the file is: size as shown on screen, length, and the frame grid to measure on.
const probe = (file, fpsOverride) => {
  if (!file) fail('no file given');
  if (!fs.existsSync(file)) fail('no such file: ' + file);
  const r = run('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,width,height,r_frame_rate,avg_frame_rate,nb_frames,duration,sample_aspect_ratio:stream_side_data=rotation:stream_tags=rotate:format=duration',
    '-of', 'json', file]);
  const j = JSON.parse(r.stdout.toString());
  const v = (j.streams || []).find((s) => s.codec_type === 'video');
  if (!v) fail('no video stream in ' + file);
  const nominal = frac(v.r_frame_rate), average = frac(v.avg_frame_rate);
  let fps, fpsExpr, variable = false;
  if (fpsOverride) { fps = fpsOverride; fpsExpr = String(fpsOverride); }
  else if (nominal >= 1 && nominal <= 62) {
    fps = nominal; fpsExpr = v.r_frame_rate;
    variable = average > 0 && Math.abs(average - nominal) / nominal > 0.02; // frames are not evenly spaced
  } else { // a container time base, not a frame rate: fall back to the average
    const base = average >= 1 ? average : 30;
    fps = COMMON_RATES.reduce((a, b) => (Math.abs(b - base) < Math.abs(a - base) ? b : a));
    fpsExpr = String(fps); variable = true;
  }
  let turn = 0;
  for (const sd of v.side_data_list || []) if (sd.rotation !== undefined) turn = Number(sd.rotation);
  if (v.tags && v.tags.rotate) turn = Number(v.tags.rotate);
  const sar = frac(v.sample_aspect_ratio) || 1;
  let width = Math.round(v.width * sar), height = v.height;
  if (Math.abs(turn) % 180 === 90) [width, height] = [height, width];
  const duration = Number(j.format && j.format.duration) || Number(v.duration) || 0;
  return {
    file, duration: +duration.toFixed(3), width, height, fps: +fps.toFixed(3), fpsExpr,
    variableFrameRate: variable, frames: Number(v.nb_frames) || Math.round(duration * fps),
    hasSound: (j.streams || []).some((s) => s.codec_type === 'audio'),
  };
};
const publicInfo = (i) => ({ file: i.file, duration: i.duration, width: i.width, height: i.height, fps: i.fps, variableFrameRate: i.variableFrameRate, frames: i.frames, hasSound: i.hasSound });

const cropParts = (crop) => {
  if (!crop) return null;
  const c = String(crop).split(',').map(Number);
  if (c.length !== 4 || c.some((x) => !(x >= 0 && x <= 1)) || !c[2] || !c[3]) fail('--crop needs x,y,w,h as fractions of the frame, for example 0.1,0.2,0.8,0.5');
  return c;
};
const cropFilter = (crop) => { const c = cropParts(crop); return c ? `crop=iw*${c[2]}:ih*${c[3]}:iw*${c[0]}:ih*${c[1]},` : ''; };

const lumaOf = (buf, off) => { // same weights as the browser script
  const out = new Uint8Array(PX);
  for (let i = off, j = 0; j < PX; i += 3, j++) out[j] = (3 * buf[i] + 6 * buf[i + 1] + buf[i + 2]) / 10;
  return out;
};
// d and local in one pass. Cells are 12 x 9 pixels of the 96 x 54 copy.
const GC = 8, GR = 6, CW = SW / GC, CH = SH / GR, TOP = 5;
const changeOf = (a, b) => {
  const cells = new Float64Array(GC * GR);
  let s = 0;
  for (let y = 0, j = 0; y < SH; y++) {
    const row = Math.floor(y / CH) * GC;
    for (let x = 0; x < SW; x++, j++) { const v = Math.abs(a[j] - b[j]); s += v; cells[row + Math.floor(x / CW)] += v; }
  }
  const top = Array.from(cells).sort((p, q) => q - p).slice(0, TOP).reduce((p, q) => p + q, 0);
  return { d: s / PX, local: top / (TOP * CW * CH) };
};
// A small move the whole-frame number hides: strong in a few cells, weak over the frame.
const isSmallMove = (d, local) => local >= 6 && local >= 4 * d;
const stamp = (t) => Math.floor(t / 60) + ':' + (t % 60).toFixed(2).padStart(5, '0');
const r1 = (x) => +x.toFixed(1);
const r3 = (x) => +x.toFixed(3);

// A frame number at or before `target` that ffmpeg can seek to exactly.
// The first picture after a seek should sit at the seek point. If it comes later, the seek overshot
// (some containers do) or the file was still holding an earlier picture (variable frame rate), and
// frames counted from there would be the wrong ones. So step further back until it fits, or start
// from the beginning of the file, which is always exact.
const verifiedSeek = (info, target) => {
  const rate = info.fps;
  for (let back = info.variableFrameRate ? Math.round(rate) : 2; ; back = Math.max(back * 4, Math.round(2 * rate))) {
    const seekFrame = Math.max(0, target - back);
    if (seekFrame === 0) return 0;
    const r = run('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'info', '-ss', (seekFrame / rate).toFixed(6), '-i', info.file,
      '-an', '-sn', '-vf', 'showinfo', '-frames:v', '1', '-f', 'null', '-']);
    const m = /pts_time:\s*(-?[\d.]+)/.exec(String(r.stderr));
    if (!m || Number(m[1]) <= 1.5 / rate) return seekFrame;
  }
};

// Frames on the video's own frame grid, starting at the grid frame nearest t0.
// It seeks a little early and lets ffmpeg rebuild the grid from there, so a picture that a
// variable-rate file holds for several frames repeats as it would on screen.
// With tw and th it also returns picture tiles of that size; "small" is always the 96 x 54 copy.
const grab = (info, crop, t0, n, tw, th) => {
  const rate = info.fps;
  const first = Math.max(0, Math.round(t0 * rate));
  const seekFrame = verifiedSeek(info, first);
  const chain = `${cropFilter(crop)}fps=${info.fpsExpr}:start_time=0,trim=start_frame=${first - seekFrame},setpts=PTS-STARTPTS`;
  const args = ['-v', 'error'];
  if (seekFrame > 0) args.push('-ss', (seekFrame / rate).toFixed(6));
  args.push('-i', info.file);
  const raw = ['-frames:v', String(n), '-pix_fmt', 'rgb24', '-f', 'rawvideo'];
  if (tw) {
    args.push('-filter_complex', `[0:v]${chain},split[a][b];[a]scale=${tw}:${th}:flags=bicubic[t];[b]scale=${SW}:${SH}:flags=area[s]`,
      '-map', '[t]', ...raw, 'pipe:1', '-map', '[s]', ...raw, 'pipe:3');
    const r = run('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
    return { tiles: r.stdout, small: r.output[3], first };
  }
  args.push('-an', '-sn', '-vf', `${chain},scale=${SW}:${SH}:flags=area`, ...raw, 'pipe:1');
  return { small: run('ffmpeg', args).stdout, first };
};

// ---------- map: the whole file, every frame ----------
const map = (info, o) => new Promise((resolve) => {
  const rate = info.fps;
  const step = num(o, 'step', 0.5);
  const fromFrame = Math.max(0, Math.round(num(o, 'from', 0) * rate));
  const from = fromFrame / rate;
  const to = o.to === undefined ? null : num(o, 'to');
  const seekFrame = verifiedSeek(info, fromFrame);
  const args = ['-v', 'error'];
  if (seekFrame > 0) args.push('-ss', (seekFrame / rate).toFixed(6));
  args.push('-i', info.file);
  if (to !== null) args.push('-t', String(Math.max(0, to - seekFrame / rate)));
  args.push('-an', '-sn', '-vf', `${cropFilter(o.crop)}fps=${info.fpsExpr}:start_time=0,scale=${SW}:${SH}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1');
  const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let carry = Buffer.alloc(0), errText = '';
  let n = 0, prev = null, stepPrev = null, k = 0;
  let skip = fromFrame - seekFrame; // frames decoded only to reach the starting point
  const fd = [0];      // fd[n] = change from frame n-1 to frame n
  const fl = [0];      // fl[n] = the same, local
  const series = [];   // [time, change over the last `step` seconds, the same, local]
  const onFrame = (buf, off) => {
    if (skip > 0) { skip--; return; }
    const cur = lumaOf(buf, off);
    if (prev) { const c = changeOf(prev, cur); fd[n] = c.d; fl[n] = c.local; }
    if (n === Math.round(k * step * rate)) {
      if (stepPrev) { const c = changeOf(stepPrev, cur); series.push([r3(from + k * step), c.d, c.local]); }
      stepPrev = cur; k++;
    }
    prev = cur; n++;
  };
  ff.stdout.on('data', (chunk) => {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    let off = 0;
    for (; buf.length - off >= FRAME; off += FRAME) onFrame(buf, off);
    carry = buf.subarray(off);
  });
  ff.stderr.on('data', (d) => { errText += d; });
  ff.on('error', (e) => fail(e.code === 'ENOENT' ? 'ffmpeg is not installed, or not on the PATH' : 'ffmpeg: ' + e.message));
  ff.on('close', (code) => {
    if (code !== 0) fail('ffmpeg failed: ' + errText.trim().split('\n').slice(-3).join(' | '));
    if (!series.length) fail('the stretch is shorter than one step; use a smaller --step');
    // the browser map's report: timeline, peaks, spread
    const shades = ' .:-=+*#%@';
    const perRow = Math.max(1, Math.round(30 / step));
    const rows = [];
    for (let i = 0; i < series.length; i += perRow)
      rows.push(stamp(from + (i / perRow) * 30).slice(0, -3).padStart(5) + ' |' + series.slice(i, i + perRow).map(([, d]) => shades[Math.min(9, Math.floor(Math.sqrt(d) * 1.3))]).join('') + '|');
    const peaks = [];
    for (let i = 0; i < series.length; i++) {
      const d = series[i][1];
      if (d < 7) continue;
      const near = series.slice(Math.max(0, i - 8), i + 9).map((x) => x[1]).sort((a, b) => a - b);
      const med = near[Math.floor(near.length / 2)];
      const top = (i === 0 || d >= series[i - 1][1]) && (i === series.length - 1 || d >= series[i + 1][1]);
      if (d > 2.5 * med + 3 && top) peaks.push(series[i][0].toFixed(1) + ':' + Math.round(d));
    }
    const sorted = series.map((x) => x[1]).sort((a, b) => a - b);
    const q = (p) => r1(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
    // every frame: a lone big jump is a likely cut; several big frames in a row are a fast stretch
    const BIG = 25, cuts = [], fast = [];
    for (let i = 1; i < n; ) {
      if (fd[i] < BIG) { i++; continue; }
      let j = i, peak = i;
      while (j + 1 < n && fd[j + 1] >= BIG) { j++; if (fd[j] > fd[peak]) peak = j; }
      const t = (f) => (from + f / rate).toFixed(3);
      if (j === i && fd[i] >= 2 * Math.max(fd[i - 1] || 0, fd[i + 1] || 0)) cuts.push(t(i) + ':' + Math.round(fd[i]));
      else fast.push(`${t(i)}-${t(j)}:${j - i + 1}f peak ${Math.round(fd[peak])}@${t(peak)}`);
      i = j + 1;
    }
    const list = (a, max = 150) => (a.length > max ? a.slice(0, max).join(' ') + ` ... and ${a.length - max} more` : a.join(' '));
    // small moves: frames where a few cells change a lot and the whole frame barely does.
    // Animation drawn on twos or threes moves every 2nd or 3rd frame, so short gaps stay in one stretch.
    const small = [];
    for (let i = 1; i < n; ) {
      if (!isSmallMove(fd[i], fl[i])) { i++; continue; }
      let j = i, peak = i, count = 1;
      for (let m = i + 1; m < n && m - j <= 4; m++) {
        if (fd[m] >= BIG) break;
        if (isSmallMove(fd[m], fl[m])) { j = m; count++; if (fl[m] > fl[peak]) peak = m; }
      }
      const t = (f) => (from + f / rate).toFixed(3);
      small.push([i, fl[peak], `${t(i)}-${t(j)}:${count}f peak L${Math.round(fl[peak])}@${t(peak)}`]);
      i = j + 1;
    }
    // the 40 strongest, in time order
    const smallShown = small.slice().sort((p, q) => q[1] - p[1]).slice(0, 40).sort((p, q) => p[0] - q[0]).map((x) => x[2]);
    const smallSteps = [];
    for (let i = 0; i < series.length; i++) {
      const [t, d, l] = series[i];
      const top = (i === 0 || l >= series[i - 1][2]) && (i === series.length - 1 || l >= series[i + 1][2]);
      if (d < 7 && l >= 7 && l >= 4 * d && top) smallSteps.push(t.toFixed(1) + ':' + Math.round(l));
    }
    let frozen = 0;
    for (let i = 1; i < n; i++) if (fd[i] < 0.1) frozen++;
    const seconds = n / rate;
    resolve({
      info: publicInfo(info), step, samples: series.length, q10: q(0.1), median: q(0.5), q90: q(0.9),
      stillPercent: Math.round((100 * series.filter((x) => x[1] < 0.4).length) / series.length),
      peakCount: peaks.length, peaks: peaks.join(' '),
      smallMoveCount: smallSteps.length, smallMoves: list(smallSteps, 60), timeline: rows,
      everyFrame: {
        framesMeasured: n, frozenPercent: n > 1 ? Math.round((100 * frozen) / (n - 1)) : 0,
        likelyCutCount: cuts.length, likelyCuts: list(cuts),
        secondsPerShot: r1(seconds / (cuts.length + 1)),
        fastStretchCount: fast.length, fastStretches: list(fast),
        smallMoveStretchCount: small.length, smallMoveStretches: smallShown.join(' '),
      },
    });
  });
});

// ---------- sheet: consecutive frames as one picture ----------
const FONT = {
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  ':': '00000 00100 00100 00000 00100 00100 00000', '.': '00000 00000 00000 00000 00000 00110 00110',
  d: '00001 00001 01101 10011 10001 10011 01101', L: '10000 10000 10000 10000 10000 10000 11111', ' ': '00000 00000 00000 00000 00000 00000 00000',
};
const drawLabel = (img, W, x0, y0, text) => { // black box, yellow 5 x 7 digits at double size
  const boxW = text.length * 12 + 8, boxH = 22;
  for (let y = y0; y < y0 + boxH; y++) for (let x = x0; x < x0 + boxW; x++) { const p = (y * W + x) * 3; img[p] = img[p + 1] = img[p + 2] = 0; }
  [...text].forEach((ch, c) => {
    const rowsOf = (FONT[ch] || FONT[' ']).split(' ');
    for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++) {
      if (rowsOf[gy][gx] !== '1') continue;
      for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) {
        const p = ((y0 + 4 + gy * 2 + sy) * W + x0 + 4 + c * 12 + gx * 2 + sx) * 3;
        img[p] = 255; img[p + 1] = 255; img[p + 2] = 0;
      }
    }
  });
};

const sheet = (info, o) => {
  const rate = info.fps;
  const c = cropParts(o.crop);
  const ar = c ? (info.width * c[2]) / (info.height * c[3]) : info.width / info.height;
  const layout = ar >= 1.2 ? [5, 6] : ar >= 0.8 ? [6, 4] : [8, 3]; // wide, square, tall
  const cols = num(o, 'cols', layout[0]), rows = num(o, 'rows', layout[1]);
  const want = cols * rows;
  const W = 1600, gap = 4;
  const tw = Math.floor(W / cols) - gap, th = Math.max(2, Math.round(tw / ar));
  const H = rows * (th + gap);

  let t0 = o.t0 === undefined ? null : num(o, 't0');
  let biggest = null;
  if (t0 === null) {
    if (o.peak === undefined) fail('sheet needs --peak S or --t0 S');
    // a map peak says "something changed in the stretch before this time": find the frame that changes most
    const span = num(o, 'mapstep', 0.5);
    const startAt = Math.max(0, num(o, 'peak') - span);
    const g = grab(info, o.crop, startAt, Math.round(span * rate) + 1);
    let top = -1, topLocal = -1, atLocal = g.first / rate, before = null;
    biggest = g.first / rate;
    for (let i = 0; i * FRAME < g.small.length; i++) {
      const cur = lumaOf(g.small, i * FRAME);
      if (before) {
        const c = changeOf(before, cur);
        if (c.d > top) { top = c.d; biggest = (g.first + i) / rate; }
        if (c.local > topLocal) { topLocal = c.local; atLocal = (g.first + i) / rate; }
      }
      before = cur;
    }
    if (top < 7 && topLocal >= 6) biggest = atLocal; // nothing big over the whole frame: aim at the small move
    t0 = Math.max(0, biggest - Math.max(6, Math.round(rate / 4)) / rate);
  }

  const stepIn = num(o, 'step', 1 / rate);
  const every = Math.max(1, Math.round(stepIn * rate));
  const tiles = [], lumas = [], times = [];
  if (stepIn >= 0.25) { // overview: one frame at each time
    for (let i = 0; i < want; i++) {
      const g = grab(info, o.crop, t0 + i * stepIn, 1, tw, th);
      if (g.small.length < FRAME) break;
      tiles.push(g.tiles.subarray(0, tw * th * 3)); lumas.push(lumaOf(g.small, 0)); times.push(g.first / rate);
    }
  } else { // consecutive frames (or every 2nd, 3rd ...), taken in one pass
    const g = grab(info, o.crop, t0, (want - 1) * every + 1, tw, th);
    const got = Math.floor(g.small.length / FRAME);
    for (let i = 0; i * every < got && tiles.length < want; i++) {
      const f = i * every;
      tiles.push(g.tiles.subarray(f * tw * th * 3, (f + 1) * tw * th * 3)); lumas.push(lumaOf(g.small, f * FRAME)); times.push((g.first + f) / rate);
    }
  }
  if (!tiles.length) fail(`no frames at ${t0.toFixed(2)} s (the file is ${info.duration} s long)`);

  const img = Buffer.alloc(W * H * 3, 34);
  const diffs = [], locals = [];
  tiles.forEach((tile, i) => {
    const x0 = (i % cols) * (tw + gap) + gap / 2, y0 = Math.floor(i / cols) * (th + gap) + gap / 2;
    for (let y = 0; y < th; y++) tile.copy(img, ((y0 + y) * W + x0) * 3, y * tw * 3, (y + 1) * tw * 3);
    const c = i ? changeOf(lumas[i - 1], lumas[i]) : null;
    const d = c ? c.d : null;
    diffs.push(c ? r1(c.d) : null); locals.push(c ? r1(c.local) : null);
    drawLabel(img, W, x0, y0, stamp(times[i]) + (d === null ? '' : ' d' + d.toFixed(1)));
    if (c && c.local >= 5 && c.local >= 3 * c.d && th >= 48) drawLabel(img, W, x0, y0 + 22, 'L' + c.local.toFixed(1));
  });

  let out = o.out === undefined || o.out === true ? null : String(o.out);
  if (!out) {
    const dir = path.join(os.tmpdir(), 'video-motion-map');
    fs.mkdirSync(dir, { recursive: true });
    out = path.join(dir, `${path.basename(info.file).replace(/\.[^.]+$/, '')}-${times[0].toFixed(2)}s.jpg`);
  } else if (!fs.existsSync(path.dirname(path.resolve(out)))) fail('the folder for --out does not exist: ' + path.dirname(path.resolve(out)));
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', 'pipe:0', '-frames:v', '1', '-q:v', '3', out], { input: img });
  return {
    image: path.resolve(out), t0: r3(times[0]), t1: r3(times[times.length - 1]), fps: rate,
    step: +(stepIn >= 0.25 ? stepIn : every / rate).toFixed(4), frames: tiles.length, cols, rows,
    biggestChangeAt: biggest === null ? null : r3(biggest), times: times.map(r3), diffs, locals,
  };
};

// ---------- profile: numbers only ----------
const profile = (info, o) => {
  if (o.t0 === undefined) fail('profile needs --t0 S');
  const n = Math.round(num(o, 'seconds', 2) * info.fps);
  const g = grab(info, o.crop, num(o, 't0'), n + 1);
  if (g.small.length < 2 * FRAME) fail(`no frames at ${num(o, 't0').toFixed(2)} s (the file is ${info.duration} s long)`);
  const diffs = [], locals = [];
  let before = null;
  for (let i = 0; (i + 1) * FRAME <= g.small.length; i++) {
    const cur = lumaOf(g.small, i * FRAME);
    if (before) { const c = changeOf(before, cur); diffs.push(r1(c.d)); locals.push(r1(c.local)); }
    before = cur;
  }
  return { t0: r3(g.first / info.fps), fps: info.fps, diffs, locals };
};

// ---------- command line ----------
const o = parse(process.argv.slice(2));
const [command, file] = o._;
if (!command || command === 'help' || o.help) { console.log(HELP); process.exit(command || o.help ? 0 : 1); }
if (!['info', 'map', 'sheet', 'profile'].includes(command)) fail(`unknown command "${command}". Run: node local-motion-map.js help`);
const info = probe(file, num(o, 'fps'));
if (command === 'info') console.log(JSON.stringify(publicInfo(info)));
else if (command === 'map') map(info, o).then((res) => console.log(JSON.stringify(res)));
else if (command === 'sheet') console.log(JSON.stringify(sheet(info, o)));
else console.log(JSON.stringify(profile(info, o)));
