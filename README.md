# Go to Path

Turns the breadcrumb bar of the Nextcloud Files app into an address bar.

[Project page](https://vladmas.com/projects/nextcloud-goto-path) · [Support on Ko-fi](https://ko-fi.com/vladmas)

![Clicking the pencil, pasting a long path and jumping to the folder](docs/demo.gif)

## Usage

* Click the **pencil** next to the breadcrumbs (or the empty part of the bar) to edit the path.
* Paste or type a path, such as `Documents/Work/Projects`, and press **Enter**. Windows `\` is converted to `/` as you type.
* Up to 10 folder suggestions: **↑/↓** select, **Tab** completes, **Enter** goes, **Esc** cancels, click jumps.
* Also accepted: `"quoted paths"`, `./` and `../` (relative to the current folder), pasted Files URLs (`...?dir=/x`), a path to a file (its folder opens with the file selected), and wrong case (`documents\work` finds `Documents/Work`).
* Hidden (dot) folders are suggested only when you start typing a `.`.
* Windows drive letters are ignored: `X:\Documents` opens `/Documents` (drive mapped to the Nextcloud root).
* **Top-level folder helper** (on by default, per user, *Personal settings → Go to Path*): if a path is not found from the root, it is also looked up inside each top-level folder, for Enter and for suggestions.
  Example: `Vacation Videos\Summer 2026` finds `Media/Vacation Videos/Summer 2026`; Tab rewrites the field to the real path.
  If it exists under several top-level folders, a pick list is shown.

## Installation

Install **Go to Path** from the app store in your Nextcloud (*Apps → Files*), or manually:
copy `goto_path/` into `custom_apps/` (or `apps/`) and run `occ app:enable goto_path`.

Compatibility: Nextcloud 28 to 35.

## Privacy and security

Nothing is sent to third parties. The script uses WebDAV `PROPFIND` requests to your own Nextcloud with the user's session and request token, so the normal permissions apply. Folder names are rendered as text, never as HTML.
The only server endpoint saves the current user's own setting (logged-in, CSRF-checked). That setting is the only data stored; it is removed when the app is disabled or uninstalled.

Please report bugs on the [issue tracker](https://github.com/ladosha/nextcloud_goto_path/issues). For support or to report a security issue privately, write to [hello@vladmas.com](mailto:hello@vladmas.com).

## Development

There is no build step; `goto_path/` is the app. The end-to-end tests run against a throwaway Nextcloud in Docker and need Python with Playwright and Chrome:

```bash
tests/setup_nc.sh 35 8135 <admin-password>
python tests/test_nc.py http://localhost:8135 nc35 <admin-password>
```

See [RELEASING.md](RELEASING.md) for publishing to the app store.

## Support

If you find this app useful, you can [support it on Ko-fi](https://ko-fi.com/vladmas).

## Maintainers

* Vladislav Dashtu ([hello@vladmas.com](mailto:hello@vladmas.com))

## License

[AGPL-3.0-or-later](LICENSE)
