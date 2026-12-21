---
name: video-motion-map
description: Watch a video frame by frame, either a web video in the browser (YouTube, TikTok, Vimeo, any page with a video player, nothing downloaded) or a local video file (.mp4, .mov, .webm, .gif, a screen recording). Builds a motion map of the whole video, then contact sheets of consecutive frames, each stamped with how much it changed, so motion can be described in frames and seconds instead of guessed. Use this whenever the user shares a video link or a video file as a reference or inspiration and wants it watched, looked at, studied, analysed or broken down, and for any question about a video's motion, animation technique, transitions, cuts, pacing, easing, camera moves or editing rhythm. Also use it when they say "frame by frame", "smaller steps", "examine the motion", or ask whether you actually watched a video. Reading the title and description, or looking at a few stills, is not watching, so reach for this skill instead.
---

# Video motion map

A way to actually watch a video you cannot play: measure how much the picture changes across the whole video, then look at the moments that move, one frame at a time, with a number under each frame.

## Why this exists

Motion lives in fractions of a second. A whip-pan, a wipe or a flash lasts 0.3 to 0.5 s. Sampled every 20 s a video is a set of stills. Sampled every 0.1 s you can see that something moved. Only at single frames can you say how: "12 frames: 1 smeared, 3 blurred, 8 settling". The person who asked for this skill had to push three times for finer steps, and the frame-level pass overturned things already reported from coarser ones. So go straight to the full method. Do not start coarse and wait to be asked.

## What you need

For a web page: a browser tool that can open a page, run JavaScript in it and take screenshots: the built-in browser pane (`mcp__Claude_Browser__*`) or Claude in Chrome. No download, no ffmpeg.

For a file on disk: Bash with node, ffmpeg and ffprobe. No browser.

## A file on disk

When the video is a file (mp4, mov, webm, mkv, gif, a screen recording), do not open it in the browser. Run `scripts/local-motion-map.js` (next to this file) with node. It measures the same `d`, exact to the frame, and maps a whole video in seconds.

```bash
node scripts/local-motion-map.js info    FILE     # length, size, frame rate, variable or not, sound or not
node scripts/local-motion-map.js map     FILE     # timeline and peaks as in step 4, plus likely cuts from every frame
node scripts/local-motion-map.js sheet   FILE --peak 61.0 --out SHEET.jpg    # or --t0 60.4
node scripts/local-motion-map.js profile FILE --t0 190.4 --seconds 3
node scripts/local-motion-map.js help             # every option
```

Each command prints one line of JSON. Steps 5 to 8 below apply as written, with these swaps: choose the moments from `map`, make a sheet at each with `--out` pointing into your scratch folder, look at the JPG with the Read tool, and take the exact numbers from the sheet's JSON (`diffs`, `locals`, `biggestChangeAt`).

The local map also reports, under `everyFrame`: `likelyCuts` (exact times of lone big jumps), `fastStretches` (several big frames in a row, such as a whip-pan, a flash or a fade, each worth a sheet), `smallMoveStretches` (the 40 strongest runs of frames where a small part of the picture moves and the rest holds, as `start-end:frames peak L<local>@time`; see "Small moves" below) and `frozenPercent`.

- A variable-rate screen recording, or a file converted to a higher frame rate, repeats pictures. Exact zeros between changes are real there, not a wrong frame rate.
- A drift of about a pixel a frame reads as 0 at this measuring size, in the browser too.

## The steps (a web page)

Work on one video at a time. The page keeps `window.__mm` until it reloads.

**1. Open the video's page, and mute it in the same call.** The person at the computer hears the browser pane, and a video (or its advertisement) starts playing with sound the moment the page loads. Batch the navigation with this line so there is no gap, and run it again on every new video:

```js
document.querySelectorAll('video').forEach((v) => { v.muted = true; v.pause(); }); const p = document.querySelector('#movie_player'); if (p && p.mute) p.mute();
```

The script in step 2 mutes again when injected and during advertisements, and saves "muted" as YouTube's volume so later videos should start silent. Nothing in this method needs sound or playback beyond the two muted seconds `prep` uses to find the frame rate.

**2. Inject the script.** Read `scripts/motion-map.js` (next to this file) and pass its entire text as the JavaScript to run. It answers `video-motion-map ready`. Do this again after every navigation.

**3. Prepare.** Start jobs without awaiting them, then poll, because long awaits can time out:

```js
__mm.prep(); 'started'
```
```js
await __mm.wait()        // repeat until it says "…-done" or "error …"
```

- If the status starts with `ad`, a YouTube ad is playing in the same player. Take a screenshot and click Skip with a real click (a scripted click does not work), or wait it out.
- Then read `__mm.info`: duration, size, `fps`, `fpsGuessed`, `canReadPixels`.

**4. Map the whole video.**

```js
__mm.map({ step: 0.5 }); 'started'
```

About 0.12 s per sample, so a 5-minute video takes about 70 s. Poll with `await __mm.wait()` between waits. Then:

```js
JSON.stringify(__mm.report())
```

You get a timeline (one character per half second, 30 s per row, from blank for still to `@` for a cut), the median change, the share of the video that is still, and a list of peaks as `time:size`. A peak at `61.0` means the change happened between 60.5 and 61.0.

You also get `smallMoves` as `time:local`: half seconds where the whole frame barely changed but a small part of it changed a lot (see "Small moves" below). They are not in `peaks` and show as near-blank on the timeline, so this list is the only place they appear. Pass one to `sheet` as `peak`, the same way.

Prep finds the frame rate by playing two seconds; if the player reports nothing (it happens when the browser pane is hidden) it measures by seeking instead, which adds 15 to 60 s. `fpsGuessed` stays true only when both fail, on a video that barely moves at the places it tried. In that case run `__mm.measureFps(<a peak time minus 0.5>)` now and poll. It needs moving picture, which is why it waits for the map.

**5. Choose the moments.** Not every peak. Cover each kind of thing the video does:

- the biggest peaks, and a few middling ones (they are often different kinds of move)
- at least one quiet stretch, to see whether "still" is frozen or alive
- two or three of the `smallMoves` (or `smallMoveStretches`), strongest first: a mouth, a blink, sparks, a hand, text appearing during a hold
- the opening and the ending
- anything the user pointed at

Expect 8 to 16 sheets for a 3 to 6 minute video.

**6. Take a frame sheet at each moment.**

```js
__mm.sheet({ peak: 61.0 }); 'started'      // or { t0: 60.4 } for an exact start
```

With `peak`, the sheet first finds the single frame that changes most in the half second before that time, then starts a quarter of a second ahead of it, so the cut or move lands inside the sheet. Poll until `sheet-done`, wait one more second, then take a screenshot. Then read the exact numbers as text, since the labels are small:

```js
JSON.stringify(__mm.last)
```

`diffs` holds each frame's `d` and `locals` its local change. A frame also gets a second label, `L` and a number, when a small part of it moved much more than the whole.

A sheet holds about 25 to 30 consecutive frames: close to one second at 24 or 30 fps, only half a second at 60. If a move runs off the end, take the next sheet starting at `__mm.last.t1`, or pass `step: 2 / fps` to show every second frame. Several sheets can go in one batched browser call: start, wait 7 s, poll, wait 1 s, screenshot, repeat.

For a long glide, hold or fade, numbers alone are cheaper than pictures:

```js
__mm.profile({ t0: 190.4, seconds: 3 }); 'started'     // then JSON.stringify(__mm.lastProfile)
```

A profile gives `diffs` and `locals` for every frame.

**7. Write down what each sheet shows as you go**, in frames: how many frames each phase lasts, what the numbers do, what moves against what. After a dozen sheets the early ones blur together.

**8. Report** (format below), then `__mm.clear()`.

## Reading the numbers

`d` is how much a frame differs from the one before: the mean brightness change, 0 to 255, measured on a 96 × 54 copy.

| d | What it usually is |
|---|---|
| 0.0 – 0.1 | Frozen. The same picture. |
| 0.2 – 1 | Barely alive: a creeping camera, falling particles, a slow fade |
| 2 – 6 | Drift, film grain, flicker, a slow push |
| 7 – 20 | A clear move, or a fade in progress |
| 20 – 60 | Fast travel, a whip-pan, heavy blur |
| 100+ | A cut, or a flash to white or black |

Dense line art and halftone patterns read high for small moves, so compare numbers within a video, not across videos.

### Small moves: `local` next to `d`

`d` averages the whole frame, so one small thing moving on a still picture is averaged away. A mouth opening on a held close-up reads d 1.5, "barely alive", though the lips clearly move. So every measurement also gives `local`: the frame is cut into 8 × 6 cells and only the 5 busiest are averaged.

| local compared with d | What it means |
|---|---|
| within about 2× (d 21, local 36) | The whole picture moves. Read `d` against the table above. |
| 4× or more (d 1.5, local 13) | A small part moves and the rest holds. Read `local` against the table above, and say which part. |
| both under 1 | Truly still. |

- `local` always runs higher than `d`, even for a cut, so never compare a `local` with another frame's `d`.
- The easing shapes below work on `locals` the same way. For a small move, read the shape from `locals`: on a held shot with sparks, d went 3.2, 0.1, 2.1, 0.1 while local went 21.5, 0.7, 16.0, 1.1, which shows the sparks are drawn on twos.
- A dark or letterboxed frame hides small moves most, because black cells add nothing to the average.
- `local` cannot say what moved or where. Look at the sheet.

The shape of the numbers over a run of frames is the easing:

- **Flat** (22, 21, 22, 21): constant speed, no easing.
- **Rising** (12, 25, 36, 46, 57): accelerating, an ease-in.
- **Falling** (22, 20, 14, 12, 10, 7, 5): decelerating, an ease-out. A long tail is a soft landing; a drop from 20 to 1 in a frame is a hard stop.
- **Bell** (28, 35, 41, 46, 43, 36, 27, 17): ease-in-out.
- **One huge frame between quiet ones**: a hard cut. Several white or black frames in a row with d 0: a held flash or a black beat, so count them.
- **A spike every 2, 3, 4 or 5 frames** over a low floor: something is drawn at a lower rate than the camera (animated "on twos", "on fours"). Say what moves at which rate.
- **Exact zeros every 4th or 5th frame during movement**: the sheet's frame rate is wrong (a 24 fps video stepped at 30). Pass `fps` by hand.

## What to look for

- Cuts: how many, and so the average shot length (`duration / peaks above 100`). Hard or eased? Does the shot speed up into the cut?
- Transitions: count the frames in each phase (blur, overshoot, settle). Does a move land oversized and shrink, or overshoot and return?
- Flashes and black beats: how many frames, and what comes out of them.
- Holds: truly frozen, or kept alive by grain, flicker, drift or a twitch? Check `local` before calling a hold still: one moving part (a mouth, an eye, a light) keeps a shot alive.
- Layers: does a foreground move against a background? Are speech bubbles or captions separate layers?
- Mixed rates: a figure redrawn every few frames under a camera that moves every frame.
- Text: letter by letter, line by line, how many per second.
- Fades: frames down, frames held, frames up, and whether the next shot is already moving as it fades in.

## Things that go wrong

- **Do not scan by playing fast.** At 5× the player showed almost only keyframes (a fake spike every 5.1 s), and reaching the end let autoplay load a different video.
- **The screenshot can catch a half-drawn sheet** if taken the instant the job finishes. Wait a second.
- **`canReadPixels: false`**: the site serves its video in a way that forbids reading pixels. Sheets still draw and can be screenshotted, but there are no numbers and no map. Fall back to sheets at times you choose from an overview (`__mm.sheet({ t0, step: duration / 30 })`), then single-frame sheets where things move. YouTube allows reading.
- **A recording of a screen** (someone filming a laptop): pass `crop: [x, y, w, h]` as fractions of the frame to `map`, `sheet` and `profile`, so the tiles and numbers cover the screen and not the desk.
- **A new viewport size changes the grid.** `sheet` fits rows to the window; pass `cols` and `rows` to force a layout.
- **No sound.** This method cannot hear. Never comment on music, voice or sound timing from it.

## Reporting

Lead with what was covered and what was not, because the reader cannot tell otherwise. Then findings in frames and seconds. Describe technique and timing; do not transcribe the video's dialogue or on-screen text.

```
<Title> (<length>, <fps> fps): <n> sheets, about <n> frames, plus a map of the whole video. No sound.

What it does
- <move or habit>: <frame counts per phase> (<seconds>)
- …
Rhythm: <cuts> cuts, a shot every <x> s. <share> of the video is still.
Not covered: <stretches seen only through the map, anything skipped>
```

If this pass contradicts something said earlier in the conversation, say so plainly and first. When several videos are studied, finish with what they share and where they differ, tied to what the user is making.
