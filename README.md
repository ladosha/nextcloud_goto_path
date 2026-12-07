# Go to Path

Turns the breadcrumb bar of the Nextcloud Files app into an address bar.

[Project page](https://vladmas.com/projects/nextcloud-goto-path) · [Support on Ko-fi](https://ko-fi.com/vladmas)

![Clicking the pencil, pasting a long path and jumping to the folder](docs/demo.gif)

## Usage

* Click the **pencil** next to the breadcrumbs (or the empty part of the bar), or press **Ctrl+G** (**⌘G** on macOS), to edit the path.
* Paste or type a path, such as `Documents/Work/Projects`, and press **Enter**. Windows `\` is converted to `/` as you type.
* Up to 10 folder suggestions: **↑/↓** select, **Tab** completes, **Enter** goes, **Esc** cancels, click jumps.
  A complete folder name lists the folders inside it; the field turns red as soon as a typed folder does not exist.
* Also accepted: `"quoted paths"`, `./` and `../` (relative to the current folder), a path to a file (its folder opens with the file selected), wrong case (`documents\work` finds `Documents/Work`) and missing accents (`resume` finds `Résumé`, typed composed or decomposed).
* Pasted links: Files URLs (`...?dir=/x`, `.../apps/files/files/<id>`, `...?fileid=<id>`), `.../f/<id>` links, and your own share links (`.../s/<token>`, also with `?dir=/sub`). While a link is in the field, the folder it points to is suggested first (Tab replaces the link with the real path), or the field turns red if the link cannot be opened.
* **Recent folders**: with an empty field (or just `/`) the suggestions list the folders you opened last, newest first. This history is kept only in your browser; *Personal settings → Go to Path* can clear it.
* **Suggestion order** (*Personal settings → Go to Path*): alphabetical (default), or most used first, ranked by how often and how recently you opened each folder.
* Works in the Files views Favorites, Shared with you, Team folders and the other lists; the path field always opens folders in *All files*.
* Hidden (dot) folders are suggested only when you start typing a `.`.
* Windows drive letters are ignored: `X:\Documents` opens `/Documents` (drive mapped to the Nextcloud root).
* **Path mappings** (admin, *Administration → Go to Path*): rules that replace the start of a pasted path with the Nextcloud folder it stands for, one per line:
  ```
  C:\Users\*\Nextcloud  => /
  \\fileserver\projects => /Projects
  P:                    => /Projects
  ```
  `*` stands for any characters within one folder name, case is ignored, and `\` and `/` are the same; the first matching rule wins, and a drive-letter rule replaces the default "drive = root".
  The defaults cover the desktop sync client folders on Windows, macOS and Linux. The page has a field to try a path against the rules before saving.
  The rules are sent to every user's Files page, so do not put anything secret in them.
* **Top-level folder helper** (on by default, per user, *Personal settings → Go to Path*): if a path is not found from the root, it is also looked up inside each top-level folder, for Enter and for suggestions.
  Example: `Vacation Videos\Summer 2026` finds `Media/Vacation Videos/Summer 2026`; Tab rewrites the field to the real path.
  If it exists under several top-level folders, a pick list is shown.
* **Keyboard shortcut** (*Personal settings → Go to Path*): click the field and press any combination to use instead of Ctrl+G, or turn it off.
  It works with any keyboard layout (it follows the physical key), and is not used while a dialog is open or when keyboard shortcuts are turned off in Nextcloud's accessibility settings.
  Combinations the browser keeps for itself (such as Ctrl+T or Ctrl+W) cannot be chosen.

## Installation

Install **Go to Path** from the app store in your Nextcloud (*Apps → Files*), or manually:
copy `goto_path/` into `custom_apps/` (or `apps/`) and run `occ app:enable goto_path`.

Compatibility: Nextcloud 28 to 35.

## Privacy and security

Nothing is sent to third parties. The script uses WebDAV `PROPFIND` (and `SEARCH` for `/f/<id>` links) and the OCS sharing API (for pasted share links) on your own Nextcloud, with the user's session and request token, so the normal permissions apply. A pasted link from another address is only parsed; nothing is requested from that host. Folder names are rendered as text, never as HTML.
The list of recently opened folders is stored in the browser's local storage only, never on the server. Folder listings are cached in the browser's session storage, which is cleared when the tab is closed.
The server endpoints save the current user's own settings and, for admins only, the path mappings (logged-in, CSRF-checked). Those settings are the only data stored on the server; they are removed when the app is disabled or uninstalled.

Please report bugs on the [issue tracker](https://github.com/ladosha/nextcloud_goto_path/issues). For support or to report a security issue privately, write to [hello@vladmas.com](mailto:hello@vladmas.com).

## Development

There is no build step; `goto_path/` is the app. The pure logic (path parsing, matching, history, cache policy, mappings, shortcuts) lives in `js/core.js`, `js/mappings.js` and `js/shortcut.js` and has unit tests that need only Node 20 or newer:

```bash
node --test tests/unit/*.test.js
```

The end-to-end tests run against a throwaway Nextcloud in Docker and need Python with Playwright and Chrome. `setup_nc.sh` also creates test folders, a second user who shares a folder, a favorite and a team folder (the Team folders app is installed from the app store):

```bash
tests/setup_nc.sh 35 8135 <admin-password>
python tests/test_nc.py http://localhost:8135 nc35 <admin-password>
```

After changing the app, `tests/seed.sh <container>` copies it into a running container again.

See [RELEASING.md](RELEASING.md) for publishing to the app store.

## Support

If you find this app useful, you can [support it on Ko-fi](https://ko-fi.com/vladmas).

## Maintainers

* Vladislav Dashtu ([hello@vladmas.com](mailto:hello@vladmas.com))

## License

[AGPL-3.0-or-later](LICENSE)
