// video-motion-map: run this whole file once in the video's page (once per page load).
// It defines window.__mm. Nothing is downloaded or saved: frames are only drawn onto an
// overlay canvas inside the page so they can be screenshotted.
(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const M = (window.__mm = { status: 'idle', fps: 30, pos: 0 });

  // Silence first: the person at the computer hears the browser pane. Mute every video and
  // YouTube's own player now, and save "muted" as YouTube's volume so the next video starts silent.
  const hush = () => {
    document.querySelectorAll('video').forEach((v) => {
      v.muted = true;
    });
    try {
      const p = document.querySelector('#movie_player');
      if (p && p.mute) p.mute();
    } catch (e) {}
  };
  hush();
  try {
    if (/(^|\.)youtube\.com$/.test(location.hostname)) {
      const now = Date.now();
      localStorage.setItem('yt-player-volume', JSON.stringify({ data: JSON.stringify({ volume: 0, muted: true }), expiration: now + 2592000000, creation: now }));
    }
  } catch (e) {}
  M.hush = hush;

  // The page's main video: the largest one that has a duration.
  const vid = () =>
    [...document.querySelectorAll('video')]
      .filter((x) => isFinite(x.duration) && x.duration > 0)
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];

  const small = document.createElement('canvas');
  small.width = 96;
  small.height = 54;
  const sg = small.getContext('2d', { willReadFrequently: true });

  const once = (arm, ms) =>
    new Promise((res) => {
      let done = false;
      const fin = () => {
        if (!done) {
          done = true;
          res();
        }
      };
      arm(fin);
      setTimeout(fin, ms);
    });

  // Seek, then give the new frame a moment to land before anything draws it.
  const seek = async (v, t) => {
    await once((fin) => {
      v.addEventListener('seeked', fin, { once: true });
      v.currentTime = t;
    }, 3000);
    await once((fin) => {
      try {
        v.requestVideoFrameCallback(fin);
      } catch (e) {}
    }, 90);
  };

  // The current frame as 96 x 54 brightness values, or null when the page forbids reading pixels.
  const luma = (v, crop) => {
    try {
      const [cx, cy, cw, ch] = crop || [0, 0, 1, 1];
      sg.drawImage(v, cx * v.videoWidth, cy * v.videoHeight, cw * v.videoWidth, ch * v.videoHeight, 0, 0, 96, 54);
      const d = sg.getImageData(0, 0, 96, 54).data;
      const out = new Uint8Array(5184);
      for (let i = 0, j = 0; j < 5184; i += 4, j++) out[j] = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
      return out;
    } catch (e) {
      M.tainted = e.message;
      return null;
    }
  };

  // Mean brightness change between two frames, 0 to 255.
  const diff = (a, b) => {
    if (!a || !b) return null;
    let s = 0;
    for (let j = 0; j < 5184; j++) s += Math.abs(a[j] - b[j]);
    return s / 5184;
  };

  // The same change, and "local": the frame is cut into 8 x 6 cells (12 x 9 pixels each) and the
  // 5 busiest are averaged, so a small thing moving on a still picture is not averaged away.
  const change = (a, b) => {
    if (!a || !b) return null;
    const cells = new Float64Array(48);
    let s = 0;
    for (let y = 0, j = 0; y < 54; y++) {
      const row = Math.floor(y / 9) * 8;
      for (let x = 0; x < 96; x++, j++) {
        const v = Math.abs(a[j] - b[j]);
        s += v;
        cells[row + Math.floor(x / 12)] += v;
      }
    }
    const top = Array.from(cells).sort((p, q) => q - p).slice(0, 5).reduce((p, q) => p + q, 0);
    return { d: s / 5184, local: top / 540 };
  };

  const stamp = (t) => Math.floor(t / 60) + ':' + (t % 60).toFixed(2).padStart(5, '0');
  const snapFps = (est) => [12, 15, 24, 25, 30, 48, 50, 60].reduce((a, b) => (Math.abs(b - est) < Math.abs(a - est) ? b : a));
  const NO_PIXELS = "error this page does not allow reading the video's pixels (sheets still work, without numbers)";

  // Frame rate by seeking: step 1/240 s through half a second and time the frame changes.
  // Needs moving picture; returns null where too little moves or pixels cannot be read.
  const fpsBySeeking = async (v, t0) => {
    let prev = null;
    const changes = [];
    for (let i = 0; i < 120; i++) {
      const t = t0 + i / 240;
      await seek(v, t);
      const cur = luma(v);
      if (!cur) return null;
      if (prev && diff(prev, cur) > 0.05) changes.push(t);
      prev = cur;
    }
    if (changes.length < 4) return null;
    const gaps = [];
    for (let i = 1; i < changes.length; i++) gaps.push(changes[i] - changes[i - 1]);
    gaps.sort((a, b) => a - b);
    return snapFps(1 / gaps[Math.floor(gaps.length / 2)]);
  };

  // 1. Wait for the video (and any YouTube pre-roll ad), then find the frame rate.
  M.prep = async () => {
    M.status = 'prep';
    try {
      let v;
      for (let i = 0; i < 40; i++) {
        v = vid();
        if (v && v.readyState >= 1) break;
        await sleep(500);
      }
      if (!v) {
        M.status = 'error no video with a duration on this page';
        return;
      }
      await sleep(1200);
      const player = document.querySelector('.html5-video-player'); // YouTube only
      let n = 0;
      while (player && player.classList.contains('ad-showing') && n < 360) {
        M.status = 'ad ' + n; // an ad is playing in the same <video>; it has to finish or be skipped by a real click
        hush();
        await sleep(500);
        n++;
      }
      if (player && player.classList.contains('ad-showing')) {
        M.status = 'error an ad is still playing';
        return;
      }
      await sleep(500);
      v = vid();
      v.muted = true;
      v.playbackRate = 1;

      // Play about two seconds and time the gaps between presented frames.
      const times = [];
      let probing = true;
      const tick = (now, meta) => {
        times.push(meta.mediaTime);
        if (probing) v.requestVideoFrameCallback(tick);
      };
      v.currentTime = Math.min(5, v.duration / 4);
      try {
        v.requestVideoFrameCallback(tick);
      } catch (e) {}
      try {
        await v.play();
      } catch (e) {
        M.playError = e.message;
      }
      await sleep(2200);
      probing = false;
      v.pause();

      const gaps = [];
      for (let i = 1; i < times.length; i++) {
        const d = times[i] - times[i - 1];
        if (d > 0.005) gaps.push(d);
      }
      gaps.sort((a, b) => a - b);
      let guessed = false;
      if (gaps.length >= 10) {
        M.fps = snapFps(1 / gaps[Math.floor(gaps.length / 4)]);
      } else {
        // The player reported no frames while playing (it happens when the browser pane is
        // hidden). Measure by seeking instead, at a few places, until one has enough movement.
        guessed = true;
        M.fps = 30;
        for (const part of [0.15, 0.4, 0.65, 0.85]) {
          M.status = 'prep measuring the frame rate';
          const found = await fpsBySeeking(v, v.duration * part);
          if (found) {
            M.fps = found;
            guessed = false;
            break;
          }
        }
      }
      luma(v); // finds out whether pixels can be read
      M.info = {
        title: document.title,
        duration: +v.duration.toFixed(1),
        width: v.videoWidth,
        height: v.videoHeight,
        fps: M.fps,
        fpsGuessed: guessed,
        canReadPixels: !M.tainted,
      };
      M.status = 'prep-done';
    } catch (e) {
      M.status = 'error ' + e.message;
    }
  };

  // Measure the frame rate at a moment you choose (it must be MOVING picture). Only needed when
  // prep still says fpsGuessed: pick one of the map's peaks.
  M.measureFps = async (t0) => {
    M.status = 'fps';
    try {
      const v = vid();
      v.pause();
      const found = await fpsBySeeking(v, t0);
      if (!found) {
        M.status = M.tainted ? NO_PIXELS : 'error too little movement at ' + stamp(t0) + ' to measure the frame rate; try a busier moment';
        return;
      }
      M.fps = found;
      if (M.info) {
        M.info.fps = found;
        M.info.fpsGuessed = false;
      }
      M.status = 'fps-done ' + found;
    } catch (e) {
      M.status = 'error ' + e.message;
    }
  };

  // 2. Motion map: how much the picture changes every `step` seconds, across the video.
  M.map = async ({ step = 0.5, from = 0, to = null, crop = null } = {}) => {
    M.status = 'map';
    const started = performance.now();
    try {
      const v = vid();
      v.pause();
      v.muted = true;
      const end = Math.min(to === null ? v.duration : to, v.duration) - 0.3;
      const out = (M.series = []);
      let prev = null;
      for (let t = from; t < end; t += step) {
        await seek(v, t + 0.004);
        const cur = luma(v, crop);
        if (!cur) {
          M.status = NO_PIXELS;
          return;
        }
        if (prev) {
          const c = change(prev, cur); // the change between t - step and t
          out.push([+t.toFixed(3), c.d, c.local]);
        }
        prev = cur;
        M.pos = t;
      }
      M.seriesStep = step;
      M.status = 'map-done ' + out.length + ' samples in ' + Math.round((performance.now() - started) / 1000) + ' s';
    } catch (e) {
      M.status = 'error ' + e.message;
    }
  };

  // The map as text: a timeline (one character per sample, 30 s per row) and the peaks.
  M.report = () => {
    const o = M.series || [];
    if (!o.length) return { status: M.status, info: M.info };
    const step = M.seriesStep;
    const shades = ' .:-=+*#%@';
    const perRow = Math.round(30 / step);
    const rows = [];
    let row = '';
    o.forEach(([t, d], i) => {
      row += shades[Math.min(9, Math.floor(Math.sqrt(d) * 1.3))];
      if ((i + 1) % perRow === 0) {
        rows.push(row);
        row = '';
      }
    });
    if (row) rows.push(row);
    const peaks = [];
    for (let i = 0; i < o.length; i++) {
      const d = o[i][1];
      if (d < 7) continue;
      const near = o
        .slice(Math.max(0, i - 8), i + 9)
        .map((x) => x[1])
        .sort((a, b) => a - b);
      const med = near[Math.floor(near.length / 2)];
      const isTop = (i === 0 || d >= o[i - 1][1]) && (i === o.length - 1 || d >= o[i + 1][1]);
      if (d > 2.5 * med + 3 && isTop) peaks.push(o[i][0].toFixed(1) + ':' + Math.round(d));
    }
    // small moves: strong in a few cells, weak over the whole frame
    const small = [];
    for (let i = 0; i < o.length; i++) {
      const [t, d, l] = o[i];
      const isTop = (i === 0 || l >= o[i - 1][2]) && (i === o.length - 1 || l >= o[i + 1][2]);
      if (d < 7 && l >= 7 && l >= 4 * d && isTop) small.push(t.toFixed(1) + ':' + Math.round(l));
    }
    const all = o.map((x) => x[1]).sort((a, b) => a - b);
    const q = (p) => +all[Math.floor(all.length * p)].toFixed(1);
    return {
      info: M.info,
      step,
      samples: o.length,
      q10: q(0.1),
      median: q(0.5),
      q90: q(0.9),
      stillPercent: Math.round((100 * o.filter((x) => x[1] < 0.4).length) / o.length),
      peakCount: peaks.length,
      peaks: peaks.join(' '),
      smallMoveCount: small.length,
      smallMoves: small.length > 60 ? small.slice(0, 60).join(' ') + ' ... and ' + (small.length - 60) + ' more' : small.join(' '),
      timeline: rows.map((r, i) => stamp(i * 30).slice(0, -3).padStart(5) + ' |' + r + '|'),
    };
  };

  // 3. Frame sheet: consecutive frames in a grid over the page, each stamped with its time and
  //    how much it differs from the frame before. Pass t0 (seconds), or peak (a time from the map).
  M.sheet = async ({ t0 = null, peak = null, fps = null, step = null, cols = 5, rows = null, crop = null } = {}) => {
    M.status = 'sheet';
    try {
      const v = vid();
      v.pause();
      v.muted = true;
      const rate = fps || M.fps || 30;
      if (!step) step = 1 / rate;
      let biggest = null;
      if (t0 === null && peak !== null) {
        // A map peak says "something changed in the stretch before this time". Find the frame
        // that changes most in that stretch and start a quarter of a second ahead of it.
        const span = M.seriesStep || 0.5;
        const from = Math.max(0, peak - span);
        let top = -1;
        let topLocal = -1;
        let atLocal = from;
        let before = null;
        biggest = from;
        for (let i = 0; i <= Math.round(span * rate); i++) {
          const t = from + i / rate + 0.004;
          await seek(v, t);
          const cur = luma(v, crop);
          const c = change(before, cur);
          if (c && c.d > top) {
            top = c.d;
            biggest = t;
          }
          if (c && c.local > topLocal) {
            topLocal = c.local;
            atLocal = t;
          }
          before = cur;
        }
        if (top < 7 && topLocal >= 6) biggest = atLocal; // nothing big over the whole frame: aim at the small move
        t0 = biggest - Math.max(6, Math.round(rate / 4)) / rate;
      }
      t0 = Math.max(0, t0 || 0);
      const [cx, cy, cw, ch] = crop || [0, 0, 1, 1];
      const sw = cw * v.videoWidth;
      const sh = ch * v.videoHeight;
      const ar = sw / sh;

      let c = document.getElementById('__mm_sheet');
      if (!c) {
        c = document.createElement('canvas');
        c.id = '__mm_sheet';
        c.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;background:#222';
        document.documentElement.appendChild(c);
      }
      const W = 1600;
      const H = Math.round((1600 * innerHeight) / innerWidth);
      c.width = W;
      c.height = H;
      const g = c.getContext('2d');
      g.fillStyle = '#222';
      g.fillRect(0, 0, W, H);
      const tw = W / cols;
      if (!rows) rows = Math.max(1, Math.floor(H / (tw / ar + 6)));
      const th = H / rows;
      const n = cols * rows;

      let prev = null;
      const times = [];
      const diffs = [];
      const locals = [];
      for (let i = 0; i < n; i++) {
        const t = Math.min(v.duration - 0.05, t0 + step * i + 0.004);
        await seek(v, t);
        await sleep(50);
        const cur = luma(v, crop);
        const c = change(prev, cur);
        const d = c ? c.d : null;
        prev = cur;
        times.push(+t.toFixed(3));
        diffs.push(c ? +c.d.toFixed(1) : null);
        locals.push(c ? +c.local.toFixed(1) : null);
        let w = tw - 4;
        let h = w / ar;
        if (h > th - 4) {
          h = th - 4;
          w = h * ar;
        }
        const x = (i % cols) * tw + (tw - w) / 2;
        const y = Math.floor(i / cols) * th + (th - h) / 2;
        g.drawImage(v, cx * v.videoWidth, cy * v.videoHeight, sw, sh, x, y, w, h);
        const label = stamp(t) + (d === null ? '' : '  d' + d.toFixed(1));
        g.font = '20px sans-serif';
        g.fillStyle = 'rgba(0,0,0,.85)';
        g.fillRect(x, y, g.measureText(label).width + 10, 26);
        g.fillStyle = '#ff0';
        g.fillText(label, x + 4, y + 20);
        if (c && c.local >= 5 && c.local >= 3 * c.d) {
          // a small part of the picture moves much more than the whole: say so on a second line
          const second = 'L' + c.local.toFixed(1);
          g.fillStyle = 'rgba(0,0,0,.85)';
          g.fillRect(x, y + 26, g.measureText(second).width + 10, 26);
          g.fillStyle = '#ff0';
          g.fillText(second, x + 4, y + 46);
        }
        M.pos = t;
      }
      M.last = {
        t0: times[0],
        t1: times[n - 1],
        fps: rate,
        step: +step.toFixed(4),
        frames: n,
        cols,
        rows,
        biggestChangeAt: biggest === null ? null : +biggest.toFixed(3),
        times,
        diffs,
        locals,
      };
      M.status = 'sheet-done';
    } catch (e) {
      M.status = 'error ' + e.message;
    }
  };

  // Numbers only, no picture: the per-frame change over a longer stretch (a glide, a hold, a fade).
  M.profile = async ({ t0, seconds = 2, fps = null, crop = null }) => {
    M.status = 'profile';
    try {
      const v = vid();
      v.pause();
      const rate = fps || M.fps || 30;
      const n = Math.round(seconds * rate);
      let prev = null;
      const diffs = [];
      const locals = [];
      for (let i = 0; i <= n; i++) {
        await seek(v, t0 + i / rate + 0.004);
        const cur = luma(v, crop);
        if (!cur) {
          M.status = NO_PIXELS;
          return;
        }
        if (prev) {
          const c = change(prev, cur);
          diffs.push(+c.d.toFixed(1));
          locals.push(+c.local.toFixed(1));
        }
        prev = cur;
        M.pos = t0 + i / rate;
      }
      M.lastProfile = { t0, fps: rate, diffs, locals };
      M.status = 'profile-done';
    } catch (e) {
      M.status = 'error ' + e.message;
    }
  };

  // Poll a running job: resolves when it is done or failed, or after max half-seconds.
  M.wait = async (max = 16) => {
    for (let i = 0; i < max; i++) {
      if (/done|error/.test(M.status)) break;
      await sleep(500);
    }
    return M.status + ' (at ' + stamp(M.pos || 0) + ')';
  };

  // Take the sheet off the page.
  M.clear = () => {
    const c = document.getElementById('__mm_sheet');
    if (c) c.remove();
  };

  return 'video-motion-map ready';
})();
