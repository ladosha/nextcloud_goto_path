# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## 1.2.0 - 2026-12-07

### Added
- **Keyboard shortcut to open the path field**: Ctrl+G (Cmd+G on macOS) by default, overriding the browser's "find next". The user can set a different shortcut in Settings or turn it off.
- **Recent folders**: with an empty field or just "/", the suggestions list the folders opened last, newest first (kept in the browser only; can be cleared in the settings)
- Optional **"most used first"** order for suggestions, by how often and how recently each folder was opened (default stays alphabetical)
- **Accent-insensitive matching**: "resume" finds "Résumé", whether typed composed (NFC) or decomposed (NFD)
- **Path mappings (admin setting)**: rules such as `\\fileserver\projects => /Projects` or `P: => /Projects` replace the start of pasted paths; defaults cover the desktop sync client folders on Windows, macOS and Linux, and the settings page can try a path against the rules
- **Better link handling** - Pasted `/f/<id>` links, `/apps/files/files/<id>` and `?fileid=` URLs, and your own share links (`/s/<token>`, with `?dir=` or `?path=` subfolders)
- **Feedback while typing**: the field turns red as soon as a typed folder does not exist; a pasted link shows the folder it points to and the folders inside it (Tab turns the link into the real path), or turns red when it cannot be opened; a complete folder name, including a pasted sync-folder path such as `C:\Users\you\Nextcloud\Documents`, lists its subfolders; a path to a file says Enter opens its folder; the start of a path mapping still being typed shows a hint instead of an error

### Changed
- Folder listings are cached for the browser session (sessionStorage): typing deep paths again makes no new requests, listings older than a few seconds are shown at once and refreshed in the background, and lookups of the same folder share one request
- Screen reader support follows the ARIA 1.2 combobox pattern: the text field is the combobox, the list holds only options, headings and errors sit outside it, a live region announces the number of suggestions and errors, errors set `aria-invalid`, and the pencil reports whether the field is open

### Fixed
- In views whose address is not a folder path (Deleted files, Recent, Tags, ...) the field starts at "/" instead of a meaningless path

## 1.1.3 - 2026-11-30

First release on the Nextcloud app store.

### Added
- Pencil button next to the Files breadcrumbs that turns them into an editable path field
- Folder suggestions while typing, with keyboard navigation and Tab completion
- Windows paths, drive letters, quoted paths, `./` and `../`, pasted Files URLs and WebDAV paths
- Case-insensitive lookup, and paths to files (the folder opens with the file selected)
- Optional lookup inside each top-level folder, as a personal setting
- Stored user preferences are removed when the app is uninstalled or disabled

## 1.1.4 - 2026-12-01

### Fixed
- Screenshots on the app store page
