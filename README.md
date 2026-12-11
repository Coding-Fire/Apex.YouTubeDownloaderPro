# Apex.YouTubeDownloaderPro

A self-hosted YouTube downloader with a polished single-page UI. Paste a public YouTube video, Short, playlist, channel, or Mix link; inspect real metadata and formats; then queue real downloads with live progress, pause/resume, retry, cancellation, and streaming ZIP export.

Built with **HTML5, CSS3, vanilla JavaScript, Node.js, yt-dlp, and FFmpeg**. No React, Next, Vue, Angular, or build step.

> **Public content only.** Apex does not bypass DRM, age gates, private-video permissions, memberships, or regional restrictions. You may optionally connect cookies from your own signed-in YouTube browser session to reduce server bot checks; Apex never asks for your Google password and never writes those cookies to the queue file.

---

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [ZIP splitting](#zip-splitting)
- [YouTube Mixes](#youtube-mixes)
- [Production deployment](#production-deployment)
- [Windows notes](#windows-notes)
- [Security model](#security-model)
- [HTTP API](#http-api)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Honest tested-feature list](#honest-tested-feature-list)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Features

### Pages and UI

- Home, Video Downloader, Shorts Downloader, Playlist Downloader, Channel Downloader, Download Manager, and Settings.
- Admin-inspired dark/light theme with serif headlines and the Apex pink/orange/purple gradient.
- Responsive desktop, tablet, and mobile layouts; horizontally scrollable mobile navigation.
- Skeleton loaders, empty states, inline errors, toasts, confirmations, clipboard paste, and drag-and-drop URL entry.
- Shared SPA shell with client-side navigation and no page reloads.

### Video and Shorts

- Accepts `watch?v=`, `youtu.be`, `/shorts/`, `/embed/`, `/live/`, `music.youtube.com`, and `youtube-nocookie.com` links.
- Real title, channel name/logo, duration, upload date, description, views, likes, and comments when YouTube exposes them.
- Real video thumbnails, plus the true 9:16 `oar2.jpg` cover for Shorts.
- Formats are derived from the actual yt-dlp manifest: real heights, frame rates, codecs, estimated sizes, M4A audio, and MP3 conversion. No fake “HD” labels.
- Video jobs always merge the chosen video stream with the best audio stream into MP4 through FFmpeg.
- A lightbox lets you inspect and download video thumbnails and channel artwork at the source resolution.

### Playlists and Mixes

- Standard public playlists via `/playlist?list=…` and `watch?v=…&list=…` links.
- Auto-generated YouTube Mix links (`list=RD…`), including the watch URLs YouTube actually produces.
- Playlist owner, logo, entry count, description, thumbnails, durations, and per-entry availability.
- Select all, per-item selection, batch queueing, quality presets, progress, retry, and ordering.
- Playlist reads are safely capped at 100 entries.
- YouTube Mixes are read as a real snapshot of the public watch-page panel; see [YouTube Mixes](#youtube-mixes).

### Channels

- `/@handle`, `/channel/UC…`, `/c/…`, `/user/…`, bare `@handle`, and bare channel IDs.
- Channel avatar, banner, description, subscribers, video count, and recent uploads.
- Tabs for videos, Shorts, live streams, playlists, podcasts, and public community posts.
- Channel-level pagination with “Load more from YouTube”, followed by “Load all from YouTube”.
- Search and honest client-side sorting of loaded results.
- Original avatar and banner download buttons, plus a zoomable artwork viewer.

### Public posts

- Reads public `/posts` pages and follows YouTube continuation tokens.
- Post text, publish time, like count, multi-image galleries, attached videos, polls, and attached playlists when YouTube exposes them.
- Per-image lightbox and download buttons, post artwork download, and copy-link actions.
- Attached videos can be queued individually, by selection, or in a batch.
- Honest empty states when a channel has no Posts tab or no public posts.

### Download Manager

- Server-side queue with configurable concurrency and queue limits.
- Active, queued, paused, completed, failed, and canceled views with search and filters.
- Real progress, speed, ETA, final size, chosen quality, group name, and error messages.
- Pause by aborting the current yt-dlp process while keeping partial data, then resume from the partial file when yt-dlp supports it.
- Cancel, retry, remove, download file, download completed selection as ZIP, and clear finished jobs.
- Selectable active/queued jobs with cancel, retry, remove, and bulk “Cancel all queue” / “Retry all queue” controls.
- Optional auto-download after extraction; when a batch reaches the configured threshold, completed files are bundled into ZIP parts automatically.
- Files stream through Node with HTTP Range support; they are never buffered fully in memory.
- Jobs and files are retained for a configurable window (180 minutes by default).

### YouTube account access (optional)

- Connect a Netscape `cookies.txt` export, a browser Cookie header, or a single named session cookie from Settings.
- Cookies are filtered to `youtube.com` and `google.com`, stored only in server memory under an opaque per-browser token, and never returned by the API or written to `jobs.json`. Profiles expire after inactivity and the store is capped so public traffic cannot grow it without bound.
- A short-lived `0600` cookie file is created for each yt-dlp invocation and removed immediately afterward.
- Optional “Test request” checks a real public video with the active profile.
- Cookies can reduce server verification prompts but do not guarantee access and do not bypass DRM, permissions, age gates, or memberships.

### Settings

- Default mode, quality, audio format, auto-open manager, and auto-fetch-on-paste.
- Theme choice (system/light/dark).
- ZIP splitting toggle, 1/2/3 GB presets, and custom KB/MB/GB part sizes.
- YouTube account access status, import, test, and disconnect controls.
- Engine status: yt-dlp, FFmpeg, Node, access mode, and retention window.
- Settings are stored in `localStorage` under `apex_yt_settings_v1`; the account access token is stored under `apex_yt_access_v1`.

---

## Requirements

- **Node.js 20.11 or newer** (tested on Node 26).
- **npm 10 or newer.**
- Network access to YouTube.
- Enough disk space for temporary and finished downloads. The default free-space guard is 1 GB.
- Modern browser with JavaScript enabled.

`yt-dlp` and `FFmpeg` are installed as npm dependencies:

- `youtube-dl-exec` provides the bundled yt-dlp binary.
- `ffmpeg-static` provides the bundled FFmpeg binary.
- The Docker image includes Deno for yt-dlp's YouTube JavaScript challenge support.

No system-wide FFmpeg installation is required. You can override either binary with environment variables.

---

## Quick start

```powershell
# From the project directory
npm install
Copy-Item .env.example .env   # optional
npm start
```

Open <http://127.0.0.1:3000>.

Development mode reloads the server when files change:

```bash
npm run dev
```

The server prints the resolved yt-dlp and FFmpeg paths at startup.

### First download

1. Open **Video Downloader**.
2. Paste a public YouTube link.
3. Click **Fetch media**.
4. Choose a real format, then **Download**.
5. Watch progress in **Download Manager**.
6. Download the finished file or bundle completed files into a ZIP.

---

## Configuration

Copy `.env.example` to `.env`. Existing environment variables always take precedence over `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. |
| `HOST` | `0.0.0.0` | Listen address. Use `127.0.0.1` behind a local reverse proxy. |
| `DATA_DIR` | `./data` | Writable directory for `jobs.json`, temp files, and finished downloads. |
| `FRONTEND_ORIGIN` / `ALLOWED_ORIGINS` | deployed defaults | Exact frontend origin(s) allowed to call the API, comma-separated. The bundled Vercel and Netlify origins are always included. |
| `YTDLP_PATH` | bundled | Override the yt-dlp executable path or command name. |
| `FFMPEG_PATH` | bundled | Override the FFmpeg executable path or command name. |
| `MAX_CONCURRENT_DOWNLOADS` | `2` | Simultaneously running download/merge jobs (1–8). |
| `MAX_QUEUE_SIZE` | `200` | Maximum active + queued jobs (1–2000). |
| `MAX_BATCH_ITEMS` | `50` | Maximum videos accepted by one batch request (1–200). |
| `METADATA_TIMEOUT_MS` | `60000` | yt-dlp metadata timeout. |
| `DOWNLOAD_TIMEOUT_MS` | `3600000` | Per-download timeout (1 hour by default). |
| `RETENTION_MINUTES` | `180` | How long finished jobs/files are kept. |
| `MIN_FREE_DISK_MB` | `1024` | Refuse new jobs below this free disk space. |
| `MAX_ZIP_BYTES` | `4278190080` | Server ceiling for one ZIP archive (~3.98 GB, ZIP32-safe). |
| `MAX_ZIP_ITEMS` | `100` | Maximum files in one ZIP request. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Rate-limit window. |
| `RATE_LIMIT_REQUESTS` | `180` | General API requests per window. |
| `EXTRACT_RATE_LIMIT` | `30` | Metadata extractions per window. |
| `DOWNLOAD_RATE_LIMIT` | `20` | Download job creations per window. |
| `TRUST_PROXY` | `0` | Trust `X-Forwarded-For` only behind a proxy that overwrites it. |
| `ALLOW_COOKIE_ACCESS` | `1` | Enable optional visitor-supplied YouTube cookies. Set to `0` to disable the account-access card. |
| `COOKIE_MAX_BYTES` | `262144` | Maximum accepted cookie payload (1 KB–1 MB). |
| `ACCESS_SESSION_HOURS` | `24` | Sliding lifetime for an in-memory cookie profile (1–168 hours). |
| `ACCESS_MAX_PROFILES` | `200` | Hard cap on stored cookie profiles; the oldest profile is evicted. |

`DATA_DIR` must be persistent if finished files and job history should survive restarts. The queue itself is in memory; `jobs.json` restores completed/failed job metadata, while unfinished jobs are not magically resumed after a crash. Cookie profiles are deliberately memory-only and restart with the process.

### Updating yt-dlp

YouTube changes frequently. If extraction starts failing while the rest of the app works, update the bundled engine:

```bash
npm install youtube-dl-exec@latest
```

Or point `YTDLP_PATH` at a current yt-dlp binary that you maintain yourself. Keep FFmpeg reasonably current for new codecs.

---

## ZIP splitting

The Download Manager can bundle **completed jobs** into a ZIP. Files are streamed as-is (stored, not re-compressed), because video/audio is already compressed.

Enable **Settings → ZIP archives → Split large ZIP downloads** to group a large selection into multiple archives:

- Presets: **1 GB**, **2 GB**, **3 GB**.
- **Custom size**: a positive number plus **KB**, **MB**, or **GB**. The UI accepts small test values such as `10 MB`.
- Parts are split at **whole-file boundaries**. Every part is a normal, independently openable ZIP.
- A single file larger than the target gets its own part.
- Part names are friendly: `My Playlist - part 1 of 3.zip`, `My Playlist - part 2 of 3.zip`, and so on.
- The browser may ask permission for multiple automatic downloads. Allow it for the site if prompted.
- The server ceiling (`MAX_ZIP_BYTES`, ~3.98 GB) still applies to each part because the archive writer uses ZIP32. The client caps its target at ~3.94 GB to leave overhead room. ZIP64 is not implemented.
- If splitting is off and the selection exceeds the server ceiling, Apex refuses with a clear message and an **Open settings** shortcut rather than producing a broken archive.
- A single file larger than the server ceiling must be downloaded directly from its job card.

This design avoids nonstandard `.zip.001` chunk files: each part opens on its own.

---

## YouTube Mixes

YouTube Mix playlists use IDs beginning with `RD` (for example `RDuWoYIOcOpwU`). yt-dlp’s playlist extractor cannot enumerate them and reports:

```text
[youtube:tab] RDuWoYIOcOpwU: YouTube said: This playlist type is unviewable.
```

Apex handles Mixes differently:

1. It keeps the `v=` seed from the watch URL and fetches that public watch page with strict host checks.
2. It parses `ytInitialData` and reads the real `playlistPanelVideoRenderer` entries YouTube returned.
3. It normalizes the panel into the same playlist structure used by the UI, marks it `isMix`, and adds the currently playing video when the watch page exposes it.
4. It labels the result as a **YOUTUBE MIX** and states that the panel is a session snapshot.

Example working URL:

```text
https://www.youtube.com/watch?v=-ZwgCqyp6reY&list=RDuWoYIOcOpwU&index=10
```

Notes:

- Mixes are generated dynamically. The track list can change between sessions.
- Only the entries YouTube exposes on the watch page are loaded (usually about 24–25). Apex does not pretend to paginate an infinite Mix.
- A bare `/playlist?list=RD…` link has no watch page to read, so the Playlist section asks for the full watch URL instead of guessing.
- Mix entries are queued and downloaded as normal public videos.
- Some seeds are unusual (including unavailable/longer `v=` tokens). Apex keeps URL-safe seeds because YouTube can still return a valid Mix panel for them.

---

## Production deployment

### Host requirements

Deploy to a host that can run a long-lived Node process and persist files:

- A VPS (Linux or Windows).
- Render/Railway/Fly.io or similar with a persistent volume mounted at `DATA_DIR`.
- A container platform where `DATA_DIR` is a mounted volume.
- Behind Nginx, Caddy, Apache, or a load balancer with HTTPS.

### Netlify or Vercel frontend with Railway backend

The complete downloader cannot run on Netlify or Vercel alone. Static hosts can serve the interface, but they cannot spawn yt-dlp/FFmpeg or keep a download queue and files on disk. Railway (or another long-lived Node host) runs the API and storage.

1. Deploy the repository on Railway with the included `Dockerfile` and mount a persistent volume at `/app/data`.
2. Set `FRONTEND_ORIGIN` (or `ALLOWED_ORIGINS`) on Railway to the exact HTTPS frontend origin(s), comma-separated. The deployed Vercel and Netlify origins are also allow-listed in `src/config.js`.
3. `public/api-config.js` keeps the same origin for local and self-hosted Node deployments and uses the Railway service URL only on `vercel.app`/`netlify.app` static hosts. Change that URL if your API lives elsewhere, then redeploy the static frontend.
4. Deploy `public/` on Netlify or the project root on Vercel. The included `netlify.toml` and `vercel.json` support the client-side routes.

The API should be deployed before the static frontend. The downloader, queue, cookies, and files still live on the Node host. If the deployed frontend reports a missing API route, confirm Railway is running the current commit rather than an older deployment.

### Vercel frontend with Railway backend

Vercel can host the static UI using the included `vercel.json`. The downloader API still runs on Railway because it needs a persistent Node process, disk, yt-dlp, and FFmpeg. Add the final Vercel production origin to Railway's `ALLOWED_ORIGINS` (comma-separated if retaining the Netlify origin too), set `window.APEX_API_BASE` in `public/api-config.js` to the Railway service URL, and deploy the project from its root on Vercel. The account-access feature requires this current API; an older API deployment will reject `/api/access`.

### Install and run

```bash
npm ci
NODE_ENV=production npm start
```

On PowerShell:

```powershell
npm ci
$env:NODE_ENV = "production"
npm start
```

Use a process manager so the server restarts after crashes or reboots:

- **Linux:** systemd, Docker restart policy, or PM2.
- **Windows:** NSSM, WinSW, or Task Scheduler with “run whether user is logged on or not”.

Example systemd unit:

```ini
[Unit]
Description=Apex.YouTubeDownloaderPro
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/apex-youtube
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=DATA_DIR=/var/lib/apex-youtube
ExecStart=/usr/bin/node src/server.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

### Reverse proxy

- Terminate TLS at the proxy.
- Forward WebSocket upgrades only if you add them later; the current app uses normal HTTP polling.
- Set generous read timeouts for `/api/downloads/*/file` and `/api/downloads/zip` because they stream large bodies.
- Keep request body limits small; the API only accepts JSON metadata commands.
- Set `TRUST_PROXY=1` **only** if the proxy overwrites `X-Forwarded-For`.
- Consider adding HTTP Basic Auth or an SSO proxy because the app itself has no user accounts.

### Capacity and scaling

- Run **one instance** per `DATA_DIR`. Queue state and cleanup are process-local.
- Increase `MAX_CONCURRENT_DOWNLOADS` carefully. Each video merge can use significant CPU and disk I/O.
- Finished files count against `RETENTION_MINUTES`; tune cleanup and volume size for your traffic.
- If you need horizontal scaling, externalize the queue and shared storage first. That is outside this project.

### Platform caveats

- Serverless hosts that freeze or kill idle processes will break downloads.
- Ephemeral filesystems lose files on redeploy.
- Hosts that block child processes cannot run yt-dlp/FFmpeg.
- Some providers block YouTube traffic or receive bot checks. Use a host with a stable outbound IP and keep yt-dlp current.

---

## Windows notes

1. Install Node.js 20.11+ (the MSI or `winget install OpenJS.NodeJS.LTS`).
2. Open PowerShell in the project folder.
3. Run `npm install`, then `npm start`.
4. Allow Node through Windows Firewall for LAN access if needed. For local-only use, set `HOST=127.0.0.1` in `.env`.

Paths with spaces work because the server spawns binaries with argument arrays, never through a shell. The bundled `ffmpeg.exe` and `yt-dlp.exe` live under `node_modules`:

```text
node_modules\ffmpeg-static\ffmpeg.exe
node_modules\youtube-dl-exec\bin\yt-dlp.exe
```

To use a newer system yt-dlp (recommended if YouTube changes break extraction):

```powershell
$env:YTDLP_PATH = "C:\tools\yt-dlp.exe"
npm start
```

The default data directory is `.\data`. Exclude it from backups only if you do not need finished files.

---

## Security model

- **Strict URL allow-list.** Only YouTube hosts and ID shapes are accepted. Canonical URLs are constructed by the server; arbitrary hosts are never passed to yt-dlp.
- **No shell.** Child processes are spawned with argument arrays. User text never becomes a shell command.
- **SSRF protection.** The image proxy only allows HTTPS YouTube image CDN hosts, rejects credentials, nonstandard ports, IP literals, and disallowed redirects. Channel-page fetches use a YouTube host allow-list.
- **Optional cookie isolation.** Browser-supplied cookies are filtered to `youtube.com`/`google.com`, kept in memory under a hashed per-browser token (`X-Apex-Access`), never returned by the API, and never persisted to `jobs.json`. yt-dlp receives a short-lived `0600` file that is deleted immediately after each process exits. No Google password or fake OAuth flow is accepted.
- **No application secrets.** The app has no API keys, DRM keys, or built-in user accounts. Optional account cookies are supplied by the visitor and expire from memory after the configured session window.
- **Filename safety.** Cross-platform sanitization blocks path separators, control characters, reserved Windows names, and dot-only path fragments. Downloads use safe `Content-Disposition` headers.
- **Resource limits.** Concurrency, queue size, batch size, playlist size, channel page size, ZIP item count, ZIP bytes, timeouts, free-disk guard, and stdout caps are enforced server-side.
- **Rate limiting.** Per-IP fixed windows, with tighter limits on extraction and download creation.
- **Response hardening.** CSP without inline scripts, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, and restrictive permissions policy.
- **Streaming.** Video, audio, image, and ZIP responses stream; Range requests are supported for job files.

Administrative endpoints such as cache maintenance should be protected at the proxy if the app is public. The app intentionally ships without user accounts; add access control appropriate to your deployment. Never ask users to paste their Google password, and treat a connected cookie profile as equivalent to a signed-in session.

---

## HTTP API

All responses are JSON unless noted. Errors use `{ "error": "...", "code": "..." }`.

Account cookies are scoped by an opaque browser token sent as `X-Apex-Access`. The UI generates it once per browser and sends it on every API request. CORS preflight explicitly allows that header.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Engine versions, uptime, queue/cache stats, and limits. Add `?refresh=1` to re-check binaries. |
| `GET` | `/api/access` | Status for this browser’s cookie profile. Never includes cookie values. |
| `POST` | `/api/access` | Connect cookies. Body: `{ "cookies": "Netscape export or Cookie header" }`. |
| `DELETE` | `/api/access` | Remove this browser’s cookie profile from server memory. |
| `POST` | `/api/access/verify` | Run a real public-video yt-dlp request through the active profile (`X-Apex-Access` required). |
| `POST` | `/api/extract` | Extract metadata. Body: `{ url, limit?, tab?, query?, offset?, all? }`. |
| `GET` | `/api/image?url=…` | Stream an allow-listed YouTube image. Add `download=1&filename=…` for an attachment. |
| `GET` | `/api/downloads` | List jobs, stats, and server time. |
| `POST` | `/api/downloads` | Create one job. Body: `{ url, selection, group? }`. |
| `POST` | `/api/downloads/batch` | Create up to 50 jobs. Body: `{ items: [...], group: { name } }`. |
| `GET` | `/api/downloads/:id` | Read one job. |
| `POST` | `/api/downloads/:id/pause` | Pause a job when supported. |
| `POST` | `/api/downloads/:id/resume` | Resume a paused job. |
| `POST` | `/api/downloads/:id/cancel` | Cancel a job. |
| `POST` | `/api/downloads/:id/retry` | Retry a failed/canceled job. |
| `DELETE` | `/api/downloads/:id` | Remove a job and its files. |
| `GET` | `/api/downloads/:id/file` | Stream the finished file. Supports `Range`/`HEAD`. |
| `GET` | `/api/downloads/zip?ids=…&name=…` | Stream completed jobs as one stored ZIP. |
| `POST` | `/api/maintenance/cache` | Clear metadata caches. |

`tab` accepts `videos`, `shorts`, `streams`, `playlists`, `podcasts`, or `posts`. Posts pagination uses `offset` and `limit`; `all: true` performs the bounded “Load all” read.

### Selection object

```json
{
  "mode": "video",
  "quality": "1080p",
  "width": 1920,
  "height": 1080,
  "formatId": "137",
  "audioFormatId": "140"
}
```

For audio:

```json
{ "mode": "audio", "audioFormat": "mp3" }
```

`audioFormat` accepts `m4a` (original AAC/M4A stream) or `mp3` (FFmpeg V0 VBR conversion).

### Batch item object

```json
{
  "url": "https://www.youtube.com/watch?v=Lbnb_HZP9io",
  "title": "Optional display title",
  "mode": "video",
  "height": 1080,
  "audioFormat": "mp3"
}
```

The server re-parses every URL, rejects non-video links, skips duplicates, and reports skipped items.

---

## Project structure

```text
Apex.YouTubeDownloaderPro/
├─ public/
│  ├─ index.html          SPA shell and all page templates
│  ├─ app.js              routing, rendering, extraction, queue polling, settings, access UI
│  ├─ styles.css          design system, layouts, responsive states, light theme, post cards
│  ├─ api-config.js       local same-origin vs. deployed Railway API selection
│  ├─ theme-init.js       applies the saved theme before first paint
│  ├─ Apex.YouTubeDownloaderPro Logo.jpeg
│  ├─ favicon_io/         favicons and web manifest
│  └─ favicon.svg
├─ src/
│  ├─ server.js           raw Node HTTP server, SPA routing, API, streaming
│  ├─ config.js           .env loader, paths, limits
│  └─ lib/
│     ├─ access.js        cookie parsing, per-browser profiles, scoped headers, temp files
│     ├─ urlParser.js     strict YouTube URL parsing and image/page allow-lists
│     ├─ ytdlp.js         safe spawn wrapper, metadata, engine status, page fetches, Innertube
│     ├─ youtube.js       video/playlist/channel/mix/post normalization and caches
│     ├─ downloads.js     persistent metadata, queue, progress, pause/resume, ZIP inputs
│     ├─ zip.js           streaming stored ZIP32 writer
│     ├─ proxy.js         allow-listed YouTube image streaming
│     ├─ cache.js         LRU + TTL + in-flight coalescing
│     └─ utils.js         filenames, sizes, MIME, friendly yt-dlp errors
├─ tests/                 hermetic unit/integration tests
├─ scripts/live-test.js   real YouTube checks
├─ data/                  runtime downloads and jobs.json (gitignored)
├─ .env.example
└─ package.json
```

---

## Testing

### Unit and integration tests

```bash
npm test
```

58 tests cover:

- URL parsing for videos, Shorts, playlists, Mixes (including long seeds), channels, handles, embeds, and hostile input.
- Image/page allow-lists and upload-date parsing.
- Cookie parsing (Netscape and Cookie header), domain filtering, expiry filtering, scoped Cookie headers, per-browser profile isolation, and the access API.
- Post renderer collection, Posts continuation selection, and normalization of video, multi-image, poll, and playlist attachments.
- Filename sanitization, MIME types, byte parsing, friendly errors, and Unicode headers.
- LRU/TTL caching and concurrent request coalescing.
- CRC32 and streaming ZIP structure, duplicate names, empty archives, and missing files.
- Server health, CSP, static assets and ETags, invalid JSON/URLs, bare-Mix rejection, image SSRF rejection, ZIP errors, access CORS, 404/405 behavior, and cache maintenance.

### Live tests

Requires network access and a working public YouTube connection:

```bash
npm run test:live
npm run test:live -- --download
```

The first command checks real video, Shorts, playlist, channel, and Mix extraction. The second also queues two Shorts audio jobs (M4A and MP3), verifies completion, checks a `Range` response, validates a streamed ZIP, and removes the test jobs.

Live checks are intentionally not part of `npm test` because YouTube availability, fixtures, and bot checks can change.

---

## Honest tested-feature list

Tested on **2026-12-11** on Windows with **Node v26.13.1**, **yt-dlp 2026.12.06**, and **FFmpeg 6.1.1**, using the fixtures below.

### Verified

- `npm test`: **58/58 passing**.
- `npm run test:live -- --download`: real extraction plus two audio downloads, HTTP Range, and a real ZIP (run separately because it depends on live YouTube).
- Video extraction: “The Europa Concept (Full Documentary)” by NASA, real formats up to 2160p.
- Shorts extraction: “Become a NASA Astronaut!”, true 1080×1920 `oar2.jpg` cover.
- Playlist extraction: “Artemis III” playlist, 9 entries, real owner (NASA).
- Channel extraction: `@NASA`, 24 recent videos, avatar present.
- YouTube Mix: the exact reported URL `watch?v=-ZwgCqyp6reY&list=RDuWoYIOcOpwU&index=10` returns a 24-entry Mix titled “Mix - Ellie Goulding - Love Me Like You Do (Lyrics)”.
- Public posts: `@MrBeast/posts` returns 24 posts on the first page, 48 after one “Load more”, and 89 after “Load all”, with 7 attached videos, polls, and 125 images across the full set. Continuation tokens are followed without duplicates.
- Podcasts tab: `@NASA`, `@TED`, `@TheDiaryOfACEO`, and `@Google` return real public podcast playlists.
- Account access: connecting a fake cookie header, showing the connected status, and disconnecting through the UI works; profiles are isolated per browser token, and the API rejects missing tokens, malformed cookies, and verification without a profile. No fake credentials were sent to YouTube.
- Real post-video queueing: an attached video from a public post queued, downloaded, and completed in the Manager, then was removed through the UI.
- Real Shorts video download plus MP3 conversion, job progress, pause/resume, cancellation, retry, remove, Range requests, and ZIP export in browser smoke testing.
- Playlist batch queue and completed-file ZIP bundle in browser smoke testing.
- Channel tabs, search, sort, pagination, avatar/banner downloads, and artwork lightbox in browser smoke testing.
- ZIP split planner: a 1 MB custom target produced two valid, independently openable archives named “part 1 of 2” and “part 2 of 2”, with correct whole-file contents and `Content-Disposition` filenames.
- Settings persistence, custom KB/MB/GB ZIP units, engine status, light/dark themes, responsive mobile navigation, toasts, and empty states.

### Deliberately not supported or not claimed

- Private, members-only, age-restricted, region-blocked, DRM-protected, or purchased content. Optional cookies do not change this policy.
- Downloading a live stream while it is live, or upcoming premieres.
- Authenticated features such as liked videos or subscriber-only playlists.
- Bypassing YouTube bot checks; cookies reduce some checks but do not guarantee access. If verification still fails, the job reports it honestly.
- ZIP64 archives larger than 4 GB, or byte-level splitting into `.zip.001` chunks.
- Infinite Mix scrolling. Only the panel YouTube ships on the watch page is read.
- Unlimited Posts pagination. Posts are capped at 120 entries per read and follow YouTube’s continuations with a bounded number of calls.
- More than 100 playlist entries in one extraction.
- Resuming an interrupted queue after a server crash. Finished jobs persist; active work does not.
- Persisting account cookie profiles across server restarts. They are memory-only by design.
- Hardware-accelerated transcoding or format conversion beyond MP3 audio.

---

## Known limitations

- **YouTube changes often.** yt-dlp updates are the usual fix for extraction failures.
- **Mix panels vary.** The same RD URL can show different tracks or fewer entries on another request/session/region.
- **Playlist cap.** A single extraction loads at most 100 entries by design.
- **Channel counts.** Subscriber/video counts come from best-effort public page parsing and can be missing or rounded.
- **Pause support.** Pausing aborts yt-dlp and retains partial data. Resume uses yt-dlp’s partial-file support; some streams restart rather than continuing.
- **ZIP storage.** Archives are streamed without re-compression. The first byte arrives quickly, but the browser’s save dialog may not show final size until the stream finishes.
- **Multiple parts.** Browsers may block or prompt for several automatic downloads.
- **Single-process queue.** Do not run multiple Node instances against the same job store.
- **Cleanup.** Files are removed after the retention window or when you remove/clear jobs. Back up anything you need.
- **No app accounts.** Anyone who can reach the app can create downloads and read the queue. Optional YouTube cookie profiles are separate from app authentication; protect the deployment at the network/proxy layer.
- **Cookie risk.** A connected cookie profile can act as that signed-in YouTube session. Only connect your own cookies, use a dedicated account if possible, and disconnect when finished.
- **Posts cap.** One Posts read is capped at 120 public entries and a bounded number of continuation calls. “Load more” can continue from that page.

---

## Troubleshooting

### “YouTube asked for verification”

YouTube is rate-limiting or challenging the server’s IP. Update yt-dlp, retry later, or move to a host with a cleaner outbound IP. If you control a YouTube account, open **Settings → YouTube account access**, connect cookies from your own signed-in browser session, and retry. Cookies reduce verification prompts but do not guarantee access, and they do not bypass DRM, permissions, age gates, or memberships. A lone `SID` is usually not enough; a full `cookies.txt` export is more reliable.

### Account cookies do not seem to help

- Export cookies for `youtube.com` (and `google.com` if prompted) from a browser where you are actually signed in.
- Include companion cookies such as `HSID`, `SSID`, `APISID`/`SAPISID`, or `LOGIN_INFO`, not just one session value.
- Check the status text: Apex warns when no session or no companion cookies were found.
- YouTube may still challenge the server IP. Use **Test request** to see the current result.
- Disconnect and reconnect if the profile expired or the server restarted.

### “Requested format is not available”

The video’s manifest changed between extraction and download. Fetch the video again or choose a different quality.

### Downloads fail immediately with disk-space errors

Free space or raise the volume size. Check `MIN_FREE_DISK_MB` and the `DATA_DIR` mount.

### FFmpeg or yt-dlp is unavailable

Run `npm install` again and check the startup log. If you overrode `YTDLP_PATH` or `FFMPEG_PATH`, verify the path and execute permissions.

### ZIP selection is refused

Enable ZIP splitting in Settings, reduce the selection, or download a single oversized file directly. One archive is limited to the ZIP32-safe server ceiling.

### The server runs but LAN devices cannot connect

Set `HOST=0.0.0.0` and allow the port through the firewall. Keep the server behind a trusted network or reverse proxy.

### A download completes but the manager is empty after restart

Only job metadata for completed/failed jobs is persisted, and expired files are cleaned. Check `RETENTION_MINUTES` and whether `DATA_DIR` is on persistent storage.

### Live tests fail but the UI works

Live tests depend on specific public fixtures and YouTube’s current behavior. Unit tests remain authoritative for local logic.

---

## License

Project code: **MIT**.

Bundled dependencies keep their own licenses:

- `yt-dlp` — Unlicense/public-domain-style project; see its repository.
- `ffmpeg-static` / FFmpeg — check the exact build’s GPL/LGPL terms before redistribution.
- `youtube-dl-exec` — MIT.

You are responsible for complying with YouTube’s Terms of Service and copyright law when downloading content. Only download content you own or are permitted to download.
