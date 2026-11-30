"""
End-to-end test of the goto_path app against a real Nextcloud instance (see setup_nc.sh).

Usage: python tests/test_nc.py <base-url> <label> <admin-password> [--headed]
Writes a screenshot and a JSON result to tests/results/.
"""
import json
import sys
import time
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

from playwright.sync_api import sync_playwright

BASE, LABEL, PW = sys.argv[1].rstrip('/'), sys.argv[2], sys.argv[3]
HEADED = '--headed' in sys.argv
OUT = Path(__file__).parent / 'results'
OUT.mkdir(exist_ok=True)

results = []
diag = {}


def check(name, cond, extra=''):
    results.append({'name': name, 'ok': bool(cond), 'extra': str(extra)[:300]})
    print(('PASS ' if cond else 'FAIL ') + name + (f'  -> {extra}' if extra else ''), flush=True)


def current_dir(page):
    return parse_qs(urlparse(page.url).query).get('dir', [None])[0]


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=not HEADED)
        ctx = browser.new_context(viewport={'width': 1400, 'height': 900}, locale='en-US')
        page = ctx.new_page()
        errors = []
        # Only errors thrown from our own scripts count (NC 28 ships a Circles script that always throws).
        page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)) if 'goto_path' in (e.stack or '') else None)
        page.on('console', lambda m: errors.append('console: ' + m.text) if m.type == 'error' and 'goto_path' in m.text else None)

        # ---- login
        page.goto(BASE + '/login')
        page.fill('#user', 'admin')
        page.fill('#password', PW)
        page.keyboard.press('Enter')
        page.wait_for_url(lambda u: '/login' not in u, timeout=60000)

        def open_files(d):
            page.goto(BASE + '/apps/files/files?dir=' + d)
            page.wait_for_selector('.files-list__breadcrumbs', timeout=60000)
            page.wait_for_timeout(1500)

        def editor_open():
            return page.locator('.goto-path__input').count() > 0

        def open_editor():
            if not editor_open():
                page.click('.goto-path__edit')
            page.wait_for_selector('.goto-path__input')
            page.wait_for_timeout(300)

        def close_editor():
            if editor_open():
                page.keyboard.press('Escape')
                page.wait_for_timeout(200)

        def suggestions():
            page.wait_for_timeout(900)
            return page.eval_on_selector_all('.goto-path__item', 'els => els.map(e => e.title)')

        def type_path(v):
            page.fill('.goto-path__input', '')
            page.type('.goto-path__input', v, delay=10)

        def go(v, expect_dir, name):
            open_editor()
            page.fill('.goto-path__input', v)
            page.keyboard.press('Enter')
            try:
                page.wait_for_function('d => new URLSearchParams(location.search).get("dir") === d', arg=expect_dir, timeout=10000)
                page.wait_for_timeout(1200)
                last = page.locator('.files-list__breadcrumbs .breadcrumb__crumbs li').last.inner_text().strip()
                check(name, True, f'dir={current_dir(page)} crumb={last!r}')
                return last
            except Exception:
                msg = page.locator('.goto-path__message').all_inner_texts() if editor_open() else []
                check(name, False, f'dir={current_dir(page)} msg={msg}')
                close_editor()
                return None

        # ---- server version + DOM shape
        status = page.evaluate('fetch("/status.php").then(r => r.json())')
        diag['version'] = status.get('versionstring')
        open_files('/Documents')
        diag['breadcrumb_dom'] = page.evaluate('''() => {
            const r = document.querySelector('.files-list__breadcrumbs')
            if (!r) return null
            return r.tagName.toLowerCase() + '.' + [...r.classList].join('.') + ' > [' +
                [...r.children].map(c => c.tagName.toLowerCase() + (c.className && typeof c.className === 'string' ? '.' + c.className.trim().split(/\\s+/).join('.') : '')).join(', ') + ']'
        }''')
        print('version', diag['version'], '| DOM', diag['breadcrumb_dom'])

        # ---- pencil + opening
        check('script loaded, pencil present', page.locator('.goto-path__edit').count() == 1)
        open_editor()
        check('pencil opens editor', editor_open())
        page.wait_for_timeout(1000)
        check('editor survives 1s (no instant close)', editor_open())
        check('prefilled with current folder', page.input_value('.goto-path__input') == 'Documents/', page.input_value('.goto-path__input'))
        close_editor()
        check('Escape closes', not editor_open())

        box = page.locator('.files-list__breadcrumbs').bounding_box()
        page.mouse.click(box['x'] + box['width'] - 15, box['y'] + box['height'] / 2)
        page.wait_for_timeout(400)
        check('click on empty area of bar opens editor', editor_open())
        page.mouse.click(box['x'] + box['width'] / 2, box['y'] + 400)
        page.wait_for_timeout(300)
        check('click outside closes', not editor_open())

        # ---- typing / autocomplete
        open_editor()
        type_path('Documents\\Wo')
        check('backslash converted live', page.input_value('.goto-path__input') == 'Documents/Wo', page.input_value('.goto-path__input'))
        s = suggestions()
        check('prefix suggestions', s[:2] == ['/Documents/Work', '/Documents/Workshop'], s)
        page.screenshot(path=str(OUT / f'{LABEL}_suggestions.png'))
        page.keyboard.press('Tab')
        check('Tab completes', page.input_value('.goto-path__input') == 'Documents/Work/', page.input_value('.goto-path__input'))
        s = suggestions()
        check('subfolder suggestions after Tab', s == ['/Documents/Work/Projects'], s)
        type_path('Music/')
        check('max 10 suggestions', len(suggestions()) == 10)
        type_path('.')
        check('hidden folder only with dot', suggestions() == ['/.hidden'])
        type_path('documents/w')
        s = suggestions()
        check('case-insensitive parent in suggestions', s[:2] == ['/Documents/Work', '/Documents/Workshop'], s)
        close_editor()

        # ---- navigation
        go('Documents\\Work\\Projects', '/Documents/Work/Projects', 'Enter jumps to pasted Windows path')
        go('"documents\\work\\projects\\alpha\\"', '/Documents/Work/Projects/Alpha', 'quoted + wrong case resolves')
        go('../Beta', '/Documents/Work/Projects/Beta', '../ relative path')
        go('X:\\Folder With Spaces & Ümlauts\\Sub', '/Folder With Spaces & Ümlauts/Sub', 'drive letter + special chars')
        go('Documents/Work/report.txt', '/Documents/Work', 'file path opens parent folder')
        check('file path selects file (fileid in URL)', '/apps/files/files/' in page.url, page.url)
        go(BASE + '/apps/files/files?dir=/Music', '/Music', 'pasted Files URL')
        go('X:\\_SHARED_MEDIA\\MEDIA_VIDEO\\VIDEO\\VIDEO_FINISHED', '/Archive/_SHARED_MEDIA/MEDIA_VIDEO/VIDEO/VIDEO_FINISHED', 'top-level folder helper (Enter)')

        open_editor()
        type_path('_SHARED_MEDIA\\MED')
        s = suggestions()
        check('top-level folder helper (suggestions)', s == ['/Archive/_SHARED_MEDIA/MEDIA_VIDEO'], s)
        page.keyboard.press('Tab')
        check('Tab rewrites to real path', page.input_value('.goto-path__input') == 'Archive/_SHARED_MEDIA/MEDIA_VIDEO/', page.input_value('.goto-path__input'))

        before = page.url
        page.fill('.goto-path__input', 'Dup')
        page.keyboard.press('Enter')
        page.wait_for_timeout(1500)
        s = page.eval_on_selector_all('.goto-path__item', 'els => els.map(e => e.title)')
        check('ambiguous path shows pick list', s == ['/Archive/Dup', '/Documents/Dup'] and page.url == before, s)
        page.locator('.goto-path__item').nth(1).click()
        page.wait_for_timeout(1500)
        check('clicking pick-list entry navigates', current_dir(page) == '/Documents/Dup', current_dir(page))

        open_editor()
        page.fill('.goto-path__input', 'Nope/Missing')
        page.keyboard.press('Enter')
        page.wait_for_timeout(1500)
        msg = page.locator('.goto-path__message').all_inner_texts()
        check('missing path -> error, stays open', editor_open() and any('not found' in m for m in msg), msg)
        close_editor()

        # crumb links still work
        page.locator('.files-list__breadcrumbs .breadcrumb__crumbs li a, .files-list__breadcrumbs .breadcrumb__crumbs li button').first.click()
        page.wait_for_timeout(1500)
        check('breadcrumb links still navigate (not hijacked)', current_dir(page) in (None, '/') and not editor_open(), current_dir(page))

        # ---- special characters (folders from seed_folders.sh, under /Special)
        dialogs = []
        page.on('dialog', lambda d: (dialogs.append(d.message), d.dismiss()))
        special = ['Q&A #1 (50% off)+', "It's [draft]", 'a%20b', 'semi;colon=eq,comma', '🎵 Songs', '<img src=x onerror=alert(1)>']
        for name in special:
            last = go('X:\\Special\\' + name, '/Special/' + name, f'special: Enter -> {name}')
            check(f'special: breadcrumb shows {name}', last == name, repr(last))
        go('Special\\Q&A #1 (50% off)+\\Sub', '/Special/Q&A #1 (50% off)+/Sub', 'special: subfolder below #, %, +')
        go("'Special/It's [draft]'", "/Special/It's [draft]", 'special: single-quoted path containing an apostrophe')
        go('special/café/MENÜ', '/Special/Café/Menü', 'special: case-insensitive accented letters')
        go('Special/Cafe\u0301/Menu\u0308', '/Special/Café/Menü', 'special: decomposed (macOS) accents resolve')
        go(BASE + '/apps/files/files?dir=' + quote('/Special/Q&A #1 (50% off)+'), '/Special/Q&A #1 (50% off)+', 'special: pasted Files URL with encoded chars')

        open_editor()
        type_path('Special/Q&')
        s = suggestions()
        check('special: suggestion for Q&A folder', s == ['/Special/Q&A #1 (50% off)+'], s)
        page.keyboard.press('Tab')
        check('special: Tab completes Q&A folder', page.input_value('.goto-path__input') == 'Special/Q&A #1 (50% off)+/', page.input_value('.goto-path__input'))
        s = suggestions()
        check('special: suggestions inside Q&A folder', s == ['/Special/Q&A #1 (50% off)+/Sub'], s)
        type_path('Special/a%2')
        s = suggestions()
        check('special: literal %20 not decoded', s == ['/Special/a%20b'], s)
        type_path('Special/🎵')
        s = suggestions()
        check('special: emoji prefix', s == ['/Special/🎵 Songs'], s)
        type_path('Special/cafe\u0301')
        s = suggestions()
        check('special: decomposed accent in suggestions', s == ['/Special/Café'], s)
        type_path('Special/<')
        s = suggestions()
        check('special: HTML-like name suggested as text', s == ['/Special/<img src=x onerror=alert(1)>'], s)
        check('special: HTML-like name not rendered as HTML', page.locator('.goto-path img').count() == 0)
        page.screenshot(path=str(OUT / f'{LABEL}_special.png'))
        type_path('Special/Q&')
        suggestions()
        page.locator('.goto-path__item').first.click()
        try:
            page.wait_for_function('d => new URLSearchParams(location.search).get("dir") === d', arg='/Special/Q&A #1 (50% off)+', timeout=10000)
            check('special: clicking suggestion navigates', True)
        except Exception:
            check('special: clicking suggestion navigates', False, current_dir(page))
        page.wait_for_timeout(1000)
        check('special: no alert/dialog fired', not dialogs, dialogs)

        # ---- settings page
        page.goto(BASE + '/settings/user/goto_path')
        page.wait_for_selector('#goto-path-search-root-folders', state='attached', timeout=30000)
        check('settings page renders, default on', page.is_checked('#goto-path-search-root-folders'))
        page.screenshot(path=str(OUT / f'{LABEL}_settings.png'))
        page.click('label[for="goto-path-search-root-folders"]')
        page.wait_for_function('() => document.getElementById("goto-path-settings-status").textContent.trim() !== "" && !document.getElementById("goto-path-settings-status").textContent.includes("…")', timeout=10000)
        check('setting saves', page.inner_text('#goto-path-settings-status').strip() == 'Saved', page.inner_text('#goto-path-settings-status'))
        page.reload()
        page.wait_for_selector('#goto-path-search-root-folders', state='attached')
        check('setting persists after reload', not page.is_checked('#goto-path-search-root-folders'))

        open_files('/')
        open_editor()
        page.fill('.goto-path__input', '_SHARED_MEDIA')
        page.keyboard.press('Enter')
        page.wait_for_timeout(1500)
        check('setting off: helper disabled', editor_open() and current_dir(page) in (None, '/'), current_dir(page))
        close_editor()

        page.goto(BASE + '/settings/user/goto_path')
        page.wait_for_selector('#goto-path-search-root-folders', state='attached')
        page.click('label[for="goto-path-search-root-folders"]')
        page.wait_for_timeout(1500)

        diag['errors'] = errors
        check('no JS errors from goto_path', not errors, errors[:3])
        browser.close()


try:
    main()
except Exception as e:  # report a crash as a failed check rather than losing the results
    check('test run crashed', False, repr(e))
summary = {'label': LABEL, **diag, 'passed': sum(r['ok'] for r in results), 'failed': sum(not r['ok'] for r in results), 'results': results}
(OUT / f'{LABEL}.json').write_text(json.dumps(summary, indent=1, ensure_ascii=False), encoding='utf8')
print(f"\n{LABEL}: {summary['passed']} passed, {summary['failed']} failed")
sys.exit(1 if summary['failed'] else 0)
