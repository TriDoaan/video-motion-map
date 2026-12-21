# video-motion-map

A Claude Code skill that lets Claude actually *watch* a video frame by frame instead of guessing from a title or a few stills.

It measures how much the picture changes across the whole video (a motion map), then makes contact sheets of consecutive frames, each stamped with how much it changed. Claude can then describe motion in frames and seconds: cuts, whip-pans, easing, holds, flashes, things animated "on twos", and small moves like a mouth or a blink on a held shot.

Works on:

- **Web videos** (YouTube, Vimeo, TikTok, any page with a video player) in a browser Claude can drive. Nothing is downloaded.
- **Local files** (.mp4, .mov, .webm, .mkv, .gif, screen recordings) with node and ffmpeg. No browser needed.

## Install

```bash
git clone https://github.com/TriDoaan/video-motion-map ~/.claude/skills/video-motion-map
```

Claude Code picks it up on the next session. Ask it to study a video link or file, or type `/video-motion-map`.

## Requirements

- Web videos: a browser tool that can run JavaScript in a page and take screenshots (the Claude desktop app's built-in browser, or Claude in Chrome).
- Local files: Node.js, plus `ffmpeg` and `ffprobe` on your PATH.

## What's inside

| File | What it does |
|---|---|
| `SKILL.md` | The method Claude follows, and how to read the numbers |
| `scripts/motion-map.js` | Injected into the video's page; defines `window.__mm` (prep, map, sheet, profile) |
| `scripts/local-motion-map.js` | The same measurements for a file on disk: `node scripts/local-motion-map.js help` |

## Limits

It cannot hear: no music, voice or sound timing. Some sites block reading video pixels, so they get sheets but no numbers.

## License

MIT
