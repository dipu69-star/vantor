# Vero — Desktop Browser (Electron + React)

A real desktop browser: the Brave-inspired React shell (tabs, omnibox, Shields,
New Tab Page, settings, history, bookmarks, downloads) running in Electron,
with every tab rendering in a real Chromium `<webview>` guest. No proxy, no
iframe embedding limits.

## Run (development)

```bash
npm install
npm run dev        # Vite dev server + Electron window together
```

Other scripts:

```bash
npm start          # Electron only (uses the last `npm run build:web` output in dist/)
npm run dev:web    # web-shell fallback in a normal browser (iframe pages, simulated shields)
npm run build:web  # build only the React shell into dist/
```

## Build installers (free tools only: Electron + electron-builder)

```bash
npm run build        # Windows NSIS installer -> release/Vero Setup 2.0.0.exe  (run on Windows)
npm run build:dir    # unpacked app for the current OS -> release/<os>-unpacked/
npm run build:linux  # Linux AppImage
```

The Windows installer is configured in `package.json` (`build.win` / `build.nsis`:
per-user install, choose install folder, desktop shortcut "Vero"). Building it
requires Windows (or Wine on Linux); it was **configured and verified as config**
in a Linux sandbox, where the unpacked Linux build was produced and smoke-tested.

## What's real now

- **Tabs are real pages** — each tab is an Electron webview guest that stays
  mounted while switching. Back/forward/reload/stop, URL + title + favicon
  sync, loading spinner, zoom, find-in-page with match counts, print,
  DevTools, view-source, mute/audible, hovered-link status bar, right-click
  menu (open link in new tab, copy, inspect), popups open as tabs.
- **Frameless window** with custom minimize/maximize/close and a drag region
  on the tab strip.
- **Shields = real blocking** — `@ghostery/adblocker-electron` with
  **EasyList + EasyPrivacy** (Standard) and + Fanboy Annoyance/Social
  (Aggressive). Lists are fetched on first run, serialized and cached in the
  app data folder (refreshed weekly); if fetching fails and no cache exists, a
  bundled sample list is used so blocking still works offline. Blocked counts
  feed the Shields panel, blocked-items log, status bar and New Tab stats.
  Per-site on/off + Standard/Aggressive/Allow persist. Also real: HTTPS
  upgrade, cookie blocking (cross-site / all) via `session.webRequest`,
  block-scripts, strict fingerprinting hosts, social-embed blocking,
  Do Not Track + Global Privacy Control headers, site-permission handler.
- **Video download button** — pages with direct media files (MP4/WebM/MOV…)
  get a floating "Download this video" button, with a quality picker
  (HD labelled at 720p+) when several sources exist; downloads go through
  the real download manager, including in private windows (unrecorded).
  Streaming/DRM sites (YouTube, Netflix, …), HLS/DASH manifests and
  blob/MSE players are never offered.
- **VPN / Proxy** — Settings → Privacy and security: bring your own
  HTTP/HTTPS/SOCKS5/SOCKS4 proxy (host/port/username/password, bypass list),
  on/off toggle, and a Test connection button showing your exit IP.
  No free/bundled servers. Applies to normal and private windows.
- **Downloads are real** — Electron `will-download`: progress, pause/resume/
  cancel, save-location setting (or ask each time), filename de-duplication,
  Open file / Show in folder.
- **Private window is real** — separate window, in-memory session partition
  (`vero-private`, no `persist:`), purple theme, no history recording, private
  tabs/downloads never written to disk. "With Tor" remains a visual toggle.
- **Persistence on disk** — settings, bookmarks, history, shields, stats etc.
  are stored as JSON in the OS app-data folder (`vero-state.json`) via a
  preload IPC bridge (renderer has no Node access: `contextIsolation: true`,
  `nodeIntegration: false`, `sandbox: true`). Existing web-shell
  `localStorage` state is migrated on first run.
- **AI assistant is optional and off by default** (Settings → AI assistant).
- **Error page** — failed loads (offline, DNS, cert) show a Brave-style error
  page with Retry / Open in system browser. The old proxy server and
  "site refuses embedding" flow are removed.
- Reader mode extracts real article text from the page.

## Project layout

```
electron/main.cjs      main process: windows, sessions, Shields, downloads, IPC, smoke test
electron/preload.cjs   contextBridge API (window.vero)
electron/sample-filters.txt  offline fallback filter list
src/App.jsx            shell UI (TabStrip, Toolbar, Omnibox, ShieldsPanel, pages…)
src/store.js           Zustand store (same state shape as the web shell)
src/engine.js          engine layer: webview guests in Electron, iframe fallback on web
build/icon.png         app icon
```

## Testing

Headless smoke test (loads example.com in a tab, checks the preload bridge,
disk-persistence round-trip, and that the adblock engine matches a known ad
URL; saves a screenshot to `/tmp/vero-smoke.png`):

```bash
npm run build:web
VERO_SMOKE=1 npx electron .            # add --no-sandbox when running as root
# headless Linux: xvfb-run -a npx electron --no-sandbox .
```

Verified in the build sandbox: `npm install`, Vite build, Electron launch
under Xvfb, webview navigation, persistence file written, adblock engine
init + match, `electron-builder --dir` unpacked build, and the packaged
binary passing the same smoke test. External HTTPS in that sandbox goes
through a custom-CA proxy, so live sites showed cert errors there and filter
lists fell back to the bundled sample — on a normal machine the lists
download from easylist.to on first run.

## Bookmark menus, split view & in-app updates (1.0.2)

- Right-click any bookmark or folder on the bookmarks bar (or in the
  bookmarks manager) for the full Brave-style menu: open in new tab / new
  window / split view / Private window, Edit, Cut/Copy/Paste, Delete,
  Add page/folder, bookmarks manager, and **Show bookmark bar**
  (Always / Only on new tab / Never). Folders support Open all (n) in tabs,
  a new window, a Private window or a new tab group, plus Rename.
- Split view shows two pages side by side; click a pane to focus it, use the
  "Split view" pill to close it.
- **Updates happen inside Vero**: it checks on start and every 6 hours,
  downloads in the background with a progress bar (Settings → About, plus a
  toast), then offers **Restart & install**. The update feed is the
  `vero-v1.0.0` GitHub release (`latest.yml` + `Vero-Setup.exe`), republished
  by CI on every build. Note: installs older than 1.0.2 have no updater, so
  the first move to 1.0.2 is a manual download; after that it is automatic.

## Known limitations

- Windows NSIS installer must be built on Windows (or with Wine); config is
  ready, the binary was not produced in the Linux sandbox. The installer is
  unsigned, so Windows SmartScreen will warn on first run.
- Cosmetic (element-hiding) filter rules are not injected; network blocking
  (the bulk of ads/trackers) is fully real. Per-site control is the reason:
  Ghostery's session helper owns the webRequest listeners, so Vero matches
  requests itself to honour per-site Shields settings.
- Bandwidth/time-saved stats are estimates derived from blocked counts.
- Extensions, autofill vault, Wallet, Rewards and Tor are mock/visual
  placeholders, clearly labelled. AI answers are a local mock.
- Passwords in Autofill are stored in the state JSON — do not store real
  passwords there.
- One profile; no sync.
