# V browser for Windows — Browse Beyond Limits

A premium desktop web browser for Windows, companion to V browser for
Android. Real Chromium rendering (Electron), with V browser's own tab
management, shield ad & tracker blocking, privacy controls and UI.

## Features

- **Tabs**: new/close/switch, pinned tabs, mute/unmute, duplicate,
  reopen closed tab (Ctrl+Shift+T) with a recently-closed list,
  tab search (Ctrl+Shift+A), middle-click to close, session restore
  ("Continue where you left off")
- **Private tabs**: separate in-memory session, deep-violet theme, no
  history saved, data cleared when the last private tab closes.
  Private browsing does not make you anonymous online — the UI says so.
- **V browser Search**: clean branded search page with live suggestions,
  All/Images/Videos/News/Maps categories and clearable recent searches.
  **Results open in V browser's own UI** (result cards, knowledge card,
  related searches) — never another engine's page. Full results come
  from an official Search API with your own key (Settings → Search →
  Results provider): **Tavily** (free, no card, recommended), **Serper**
  (free credits, no card) or Brave (may require a card). Keys are stored
  encrypted on this PC via Windows DPAPI when available. Without a key, a limited
  DuckDuckGo Instant Answer + Wikipedia result is shown and labelled
  as limited, with Add free key / Open in engine buttons. Maps opens
  the chosen engine page (marked ↗). No HTML scraping, no fake
  results. Private windows record no recent searches.
- **Extensions**: load unpacked Chrome extension folders, enable/disable/
  remove them, use toolbar popup/options where Electron supports them.
  Normal windows only.
- **Sync**: account-less sync code with client-side AES-256-GCM encryption
  for bookmarks, optional history, settings and open tabs. Encrypted
  export/import works now; cloud sync uses Firestore `vantorSync/{hash}`
  once the project owner adds the documented rule. See `SYNC-FORMAT.md`.
- **Omnibox**: live suggestions from your chosen engine
  (Google/Bing/DuckDuckGo/Brave), history/bookmark matches, clipboard
  paste-and-go, domain-vs-search detection, refine arrows
- **Homepage**: V browser branding, search pill, editable shortcuts,
  frequently/recently visited from real history, date/time, background
  presets, optional BBC News top stories, Brave-style **Privacy Stats**
  (blocked total + honestly-labelled data/time-saved estimates)
- **Shield ad & tracker blocking**: 766-domain bundled blocklist (same
  list as Android), strict heuristics for unknown third-party trackers,
  cosmetic filtering, per-site shield panel (block/HTTPS/JavaScript/
  cookies/force-dark toggles), allowlist, custom blocked domains,
  blocked counters. A site's own domain is never blocked.
- **Bookmarks** with folders + search and a toggleable bookmarks bar;
  **history** grouped by day with search/delete/clear; **downloads**
  with progress, cancel, open, show-in-folder, duplicate handling
- **Reader mode**, page **screenshot** (saved to Pictures), **QR code**
  for the current page (generated locally), **picture-in-picture**
  helper, **translate page** (opens Google Translate in a new tab —
  honest, not fake in-place translation), **split view** (two pages
  side by side), **sidebar** with bookmarks/history/downloads and a
  locally-persisted **notes** panel
- **Force dark mode** for web pages (global + per-site)
- **Settings** grouped like Chrome/Brave, every row wired and
  persisted: search engine, appearance (Dark Obsidian/soft light/
  system, 8 accents, text size), homepage, browsing, shield, privacy
  (clear data with ranges, cookies/third-party cookies, JavaScript,
  pop-ups, Do Not Track, HTTPS-first), site permissions
  (camera/microphone/location prompts with remembered decisions),
  downloads, About/licences
- **Password vault**: manual entries encrypted with OS-backed safe
  storage (Windows DPAPI via Electron `safeStorage`). No autofill yet,
  and passwords are never stored in plaintext — if OS encryption is
  unavailable, the vault refuses to save.

## Why Electron (and the installer size)

Tauri + system WebView2 would give a ~10–30 MB installer, but Tauri's
high-level API does not expose per-request interception of
subresources, which the strict shield (766-domain list + heuristics)
needs; blocking would degrade to in-page JavaScript tricks that let
requests load first. Electron's `session.webRequest` gives real
network-level interception like Brave/Chrome, so Electron won.

The installer is slimmed (only en-US locale, asar, maximum NSIS
compression; the app itself is ~2 MB — the rest is the Chromium
engine). Expected installer size is roughly **75–90 MB**; the exact
size is whatever the CI build produces. It is unsigned, so Windows
SmartScreen may warn on first run: **More info → Run anyway**.

## Building

```bash
npm install
npm start          # run in development
npm run dist       # build the Windows NSIS installer (on Windows)
```

CI (`.github/workflows/build-windows.yml`) builds on `windows-latest`
and publishes `VANTOR-Setup.exe` to the `v1.0.0-pc` GitHub release.

## Honest limitations

- Shield blocking is request interception + cosmetic filtering; it
  cannot fully equal Brave's native engine (no scriptlet rules), so
  first-party ads served from a site's own domain can still appear.
- No profiles/workspaces and no vertical tabs in this version —
  separable profile data/UI is a larger change, skipped honestly
  rather than faked.
- Password vault is manual (no form capture/autofill yet).
- Translate uses Google Translate in a new tab.
- Force dark mode is a CSS filter; some sites may look imperfect.
- News is a single public RSS source (BBC News).
- Sync is account-less and end-to-end encrypted, but cloud sync is
  currently blocked by the live Firebase rules; encrypted export/import
  is the working transfer path until the owner adds the sync rule.
- Extensions must be unpacked folders. Chrome Web Store install/update
  and some Chrome extension APIs are not supported by Electron.

## Licences

Electron/Chromium: BSD-style licences (texts ship in the app).
Blocklist: curated compilation in the spirit of EasyList/EasyPrivacy
(CC BY-SA 3.0) and Peter Lowe's ad server list. QR generation:
`qrcode` npm package (MIT).
