# SakugaBridge for After Effects

SakugaBridge is an open-source CEP panel for browsing Sakugabooru references and
placing a selected clip into the active After Effects composition.

The panel browses the **whole Sakugabooru catalog** via the official JSON API
(`/post.json`, `/tag.json`, `/pool.json`) with HTML scrape as fallback. Pages are
still 40 posts with **Previous**, **Next 40**, and page jump. Tabs cover Latest,
Popular, Tags, Artists, Pools, and Imported. Preview thumbnails are cached
locally; full media downloads only on hover or **+ TIMELINE**.

## Features

- Sakugabooru-inspired dark interface and typography
- **JSON API** whole-site search (not limited to a saved page)
- Tabs: **Latest · Popular · Tags · Artists · Pools · Imported**
- Tag autocomplete while typing + empty-state “did you mean”
- Sort: newest, score, rank, favorites, random
- Quick-tag chips (effects, fighting, impact frames, …)
- Separate sections for anime/copyright tags on the current page
- Paginated live browse (40 posts per page)
- Still thumbnails by default; muted hover previews
- Secure, user-triggered media downloads from Sakugabooru HTTPS hosts
- One-click import into the active composition at the playhead
- Layer and footage attribution comments
- Local media caching and duplicate prevention
- Offline fallback catalog when the site is unreachable

## Install on Windows

1. Close After Effects.
2. Double-click `Install SakugaBridge.bat`, or run the installer from PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-dev.ps1
```

3. Restart After Effects.
4. Open **Window > Extensions > SakugaBridge**.
5. Click **+ TIMELINE** on any cut. It is added to the active composition at the playhead; with no composition open it is imported to the project panel instead.

If PowerShell script execution is restricted, copy the entire `SakugaBridge`
folder to:

```text
%APPDATA%\Adobe\CEP\extensions\com.sakugabridge.ae
```

For this unsigned development build, set the string value `PlayerDebugMode=1`
under:

```text
HKEY_CURRENT_USER\Software\Adobe\CSXS.9
HKEY_CURRENT_USER\Software\Adobe\CSXS.10
HKEY_CURRENT_USER\Software\Adobe\CSXS.11
HKEY_CURRENT_USER\Software\Adobe\CSXS.12
```

Restart After Effects after installation.

## Install on macOS

The panel is plain HTML/JavaScript and Node, so the same folder works on a Mac. In Terminal:

1. Quit After Effects, then copy the panel into your CEP extensions folder:

```bash
git clone https://github.com/ktide1/SakugaBridge.git
```

```bash
mkdir -p ~/Library/Application\ Support/Adobe/CEP/extensions
```

```bash
cp -R SakugaBridge ~/Library/Application\ Support/Adobe/CEP/extensions/com.sakugabridge.ae
```

2. Allow unsigned panels (one line per CEP version; harmless if a version is not installed):

```bash
for v in 9 10 11 12; do defaults write com.adobe.CSXS.$v PlayerDebugMode 1; done
```

3. Start After Effects and open **Window > Extensions > SakugaBridge**.

Downloads are cached in `~/Documents/SakugaBridge Media`.

## How importing works

1. Search or browse an anime section. Use **Previous**, **Next 40**, or enter a
   page number to move through Sakugabooru without downloading the full archive.
2. Hover a thumbnail to preview it. Playback is muted and stops when the pointer
   leaves the card.
3. Click **+ TIMELINE**.
4. SakugaBridge validates the HTTPS host and media format, caches the file in:

```text
%USERPROFILE%\Documents\SakugaBridge Media
```

5. The panel asks After Effects to import the footage and add it to the active
   composition.

The resulting layer contains the canonical Sakugabooru post URL, tags, source and
available animator attribution.

## Refresh the saved catalog

The catalog builder accepts a saved Sakugabooru index page:

```powershell
node tools\build-catalog.js "G:\path\to\index.html"
```

It reads the structured `Post.register(...)` records, copies available thumbnails,
and regenerates `js/catalog.js`.

## Tests

```powershell
node tests\parser.test.js "G:\path\to\index.html"
node tests\live-pages.test.js
node tests\preview-cache.test.js
```

Open `index.html` in a browser to test the interface. Importing and live site
search are intentionally available only when the panel is running with CEP/Node.

## Safety and responsible use

- The panel never runs files downloaded from Sakugabooru.
- Downloads are restricted to HTTPS Sakugabooru hosts.
- Media signatures are checked before After Effects receives a path.
- Executable and script formats are rejected.
- Startup loads one current results page. Other pages load only after the user
  navigates to them; tag searches load after **SEARCH SITE**.
- No telemetry, accounts, credentials, uploads, mirroring, or background crawling.

This repository's MIT license applies to the software only. It does not grant
rights to Sakugabooru media, site branding, or underlying animation. Users remain
responsible for verifying permission, fair-use applicability, attribution, and
other rights for their intended use.

## Structure

```text
CSXS/manifest.xml     CEP extension manifest
host/index.jsx        After Effects import bridge
js/panel.js           UI, previews, downloads, and timeline actions
js/parser.js          Saved/live HTML parser
js/catalog.js         Generated starter catalog
tools/                Catalog builder
tests/                Parser checks
assets/               Logo, thumbnails, and supplied test media
```
