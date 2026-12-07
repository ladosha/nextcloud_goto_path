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


def skip(name, why):
    results.append({'name': name, 'ok': True, 'skipped': True, 'extra': why})
    print('SKIP ' + name + '  -> ' + why, flush=True)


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

        def popup_state():
            page.wait_for_timeout(1200)
            return page.evaluate('''() => ({
                error: document.querySelector('.goto-path').classList.contains('goto-path--error'),
                invalid: document.querySelector('.goto-path__input').getAttribute('aria-invalid'),
                msg: [...document.querySelectorAll('.goto-path__popup:not([hidden]) .goto-path__message')].map(e => e.textContent),
                items: [...document.querySelectorAll('.goto-path__item')].map(e => e.title) })''')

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

        # ---- accent-insensitive matching (NFC and NFD input)
        go('documents/resume', '/Documents/Résumé', 'accent: "resume" opens Résumé')
        go('Documents/RE\u0301SUME\u0301/2026', '/Documents/Résumé/2026', 'accent: decomposed (NFD) + uppercase input')
        go('DOCUMENTS\\RÉSUMÉ', '/Documents/Résumé', 'accent: composed (NFC) + uppercase input')
        open_editor()
        type_path('Documents/resu')
        s = suggestions()
        check('accent: suggestion without accents', s == ['/Documents/Résumé'], s)
        type_path('Documents/re\u0301su')
        s = suggestions()
        check('accent: suggestion from NFD input', s == ['/Documents/Résumé'], s)
        type_path('special/cafe/me')
        s = suggestions()
        check('accent: parent folder without accents', s == ['/Special/Café/Menü'], s)
        close_editor()

        # ---- accessibility: ARIA 1.2 combobox
        open_files('/Documents')
        open_editor()
        type_path('Documents/Wo')
        suggestions()
        aria = page.evaluate('''() => {
            const i = document.querySelector('.goto-path__input')
            const lb = document.getElementById(i.getAttribute('aria-controls'))
            return { role: i.getAttribute('role'), expanded: i.getAttribute('aria-expanded'), autocomplete: i.getAttribute('aria-autocomplete'),
                listRole: lb && lb.getAttribute('role'), childRoles: lb ? [...lb.children].map((c) => c.getAttribute('role')) : [],
                rootRole: document.querySelector('.goto-path').getAttribute('role'),
                status: (document.getElementById(i.getAttribute('aria-describedby')) || {}).textContent,
                statusRole: (document.getElementById(i.getAttribute('aria-describedby')) || { getAttribute: () => null }).getAttribute('role'),
                pencil: document.querySelector('.goto-path__edit').getAttribute('aria-expanded') } }''')
        check('a11y: input is the combobox (not its wrapper)', aria['role'] == 'combobox' and aria['rootRole'] is None, aria)
        check('a11y: aria-expanded and aria-autocomplete on the input', aria['expanded'] == 'true' and aria['autocomplete'] == 'list', aria)
        check('a11y: aria-controls points to a listbox holding only options', aria['listRole'] == 'listbox' and len(aria['childRoles']) >= 2 and set(aria['childRoles']) == {'option'}, aria)
        check('a11y: live region announces the count', aria['statusRole'] == 'status' and '2 folders' in (aria['status'] or ''), aria)
        check('a11y: pencil reports the open editor', aria['pencil'] == 'true', aria)
        page.keyboard.press('ArrowDown')
        active = page.evaluate('''() => { const i = document.querySelector('.goto-path__input'); const el = document.getElementById(i.getAttribute('aria-activedescendant') || '-')
            return el ? [el.getAttribute('role'), el.getAttribute('aria-selected'), el.title] : null }''')
        check('a11y: ArrowDown sets aria-activedescendant to the selected option', active == ['option', 'true', '/Documents/Work'], active)
        page.keyboard.press('ArrowUp')
        active = page.evaluate('document.querySelector(".goto-path__input").getAttribute("aria-activedescendant")')
        check('a11y: ArrowUp from the first option wraps to the last', active == 'goto-path-item-' + str(len(aria['childRoles']) - 1), active)
        type_path('Nope/x')
        suggestions()
        err = page.evaluate('''() => { const i = document.querySelector('.goto-path__input')
            return { invalid: i.getAttribute('aria-invalid'), expanded: i.getAttribute('aria-expanded'), active: i.getAttribute('aria-activedescendant'),
                status: document.getElementById('goto-path-status').textContent, options: document.querySelectorAll('[role=option]').length,
                messageInList: !!document.querySelector('.goto-path__list .goto-path__message') } }''')
        check('a11y: error -> aria-invalid, collapsed, announced, outside the listbox',
              err['invalid'] == 'true' and err['expanded'] == 'false' and err['active'] is None and 'not found' in err['status'] and err['options'] == 0 and not err['messageInList'], err)
        type_path('Documents/W')
        suggestions()
        check('a11y: typing clears aria-invalid', page.get_attribute('.goto-path__input', 'aria-invalid') is None)
        close_editor()
        check('a11y: pencil reports the closed editor', page.get_attribute('.goto-path__edit', 'aria-expanded') == 'false')

        # ---- folder listing cache (sessionStorage, per browser session)
        listing_requests = []
        page.on('request', lambda r: listing_requests.append(r.url) if r.method == 'PROPFIND' and r.headers.get('depth') == '1' else None)
        page.evaluate('() => Object.keys(sessionStorage).filter((k) => k.startsWith("goto_path.listings.")).forEach((k) => sessionStorage.removeItem(k))')
        open_files('/')
        open_editor()
        listing_requests.clear()
        type_path('Documents/Work/Projects/')
        s = suggestions()
        first = len(listing_requests)
        check('cache: deep path listed', s == ['/Documents/Work/Projects/Alpha', '/Documents/Work/Projects/Beta'] and first >= 1, (s, first))
        listing_requests.clear()
        type_path('Documents/Work/Projects/')
        s = suggestions()
        check('cache: typing the same path again makes no new listing requests', s == ['/Documents/Work/Projects/Alpha', '/Documents/Work/Projects/Beta'] and not listing_requests, listing_requests)
        close_editor()
        open_files('/')
        stored = page.evaluate('() => { const v = JSON.parse(sessionStorage.getItem("goto_path.listings.admin") || "null"); return v ? v.e.map((e) => e[0]) : [] }')
        check('cache: listings kept in sessionStorage across a reload', {'/', '/Documents', '/Documents/Work', '/Documents/Work/Projects'} <= set(stored), stored)
        dav_admin = '''(args) => fetch(OC.linkToRemote('dav') + '/files/admin' + args[1].split('/').map(encodeURIComponent).join('/'), { method: args[0], headers: { requesttoken: OC.requestToken } }).then((r) => r.status)'''
        page.evaluate(dav_admin, ['MKCOL', '/Documents/Work/Projects/Gamma'])
        page.wait_for_timeout(5500)
        open_editor()
        type_path('Documents/Work/Projects/')
        page.wait_for_timeout(1500)
        s = suggestions()
        check('cache: stale listing refreshed in the background (new folder appears)', '/Documents/Work/Projects/Gamma' in s, s)
        close_editor()
        page.evaluate(dav_admin, ['DELETE', '/Documents/Work/Projects/Gamma'])

        # ---- pasted links
        def fileid(path):
            return page.evaluate('''async (path) => {
                const r = await fetch(OC.linkToRemote('dav') + '/files/admin' + path.split('/').map(encodeURIComponent).join('/'), {
                    method: 'PROPFIND', headers: { Depth: '0', requesttoken: OC.requestToken },
                    body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><oc:fileid/></d:prop></d:propfind>' })
                const xml = new DOMParser().parseFromString(await r.text(), 'application/xml')
                return xml.getElementsByTagNameNS('http://owncloud.org/ns', 'fileid')[0]?.textContent }''', path)

        ids = {p_: fileid(p_) for p_ in ['/Documents/Work', '/Documents/Work/report.txt', '/Documents/Work/Projects', '/Documents/Work/Projects/Alpha']}
        go(BASE + '/index.php/f/' + ids['/Documents/Work'], '/Documents/Work', 'link: /f/<fileid> of a folder')
        go(BASE + '/f/' + ids['/Documents/Work/report.txt'], '/Documents/Work', 'link: /f/<fileid> of a file opens its folder')
        check('link: file from /f/ link is selected', ('/' + ids['/Documents/Work/report.txt']) in page.url, page.url)
        go(BASE + '/apps/files/files/' + ids['/Documents/Work/Projects'], '/Documents/Work/Projects', 'link: /apps/files/files/<id> without dir')
        go(BASE + '/index.php/apps/files/?fileid=' + ids['/Documents/Work/Projects/Alpha'], '/Documents/Work/Projects/Alpha', 'link: old ?fileid= form')
        go(BASE + '/apps/files/files/99999?dir=/Music', '/Music', 'link: newer Files URL with id and dir')
        go('https://cloud.example.org/index.php/apps/files/files/1?dir=/Documents/Workshop', '/Documents/Workshop', 'link: Files URL copied from another address')

        token = page.evaluate('''async () => {
            const r = await fetch(OC.linkToOCS('apps/files_sharing/api/v1', 2) + 'shares?format=json', { method: 'POST',
                headers: { 'OCS-APIRequest': 'true', requesttoken: OC.requestToken, 'Content-Type': 'application/x-www-form-urlencoded' },
                body: 'path=' + encodeURIComponent('/Documents/Work/Projects') + '&shareType=3' })
            return (await r.json())?.ocs?.data?.token || null }''')
        check('link: public share link created for the test', bool(token), token)
        if token:
            go(BASE + '/s/' + token, '/Documents/Work/Projects', 'link: own share link /s/<token>')
            go(BASE + '/index.php/s/' + token + '?dir=/Alpha', '/Documents/Work/Projects/Alpha', 'link: share link with ?dir= subfolder')
            go(BASE + '/s/' + token + '?path=%2Fbeta', '/Documents/Work/Projects/Beta', 'link: share link with ?path= subfolder (wrong case)')
        open_editor()
        page.fill('.goto-path__input', BASE + '/s/NoSuchToken123')
        st = popup_state()
        check('link: unknown share token turns the field red while typing', st['error'] and st['invalid'] == 'true' and any('not one of your shares' in m for m in st['msg']), st)
        page.keyboard.press('Enter')
        page.wait_for_timeout(1500)
        msg = page.locator('.goto-path__message').all_inner_texts()
        check('link: unknown share token -> error', editor_open() and any('not one of your shares' in m for m in msg), msg)
        page.fill('.goto-path__input', BASE + '/f/987654321')
        page.keyboard.press('Enter')
        page.wait_for_timeout(1500)
        msg = page.locator('.goto-path__message').all_inner_texts()
        check('link: unknown file id -> error', editor_open() and any('cannot access' in m for m in msg), msg)
        page.fill('.goto-path__input', BASE + '/f/' + ids['/Documents/Work/report.txt'])
        st = popup_state()
        check('link: /f/ link of a file suggests its folder first', st['items'][:1] == ['/Documents/Work'] and not st['error']
              and any('Link to /Documents/Work/report.txt' in m for m in st['msg']), st)
        if token:
            page.fill('.goto-path__input', BASE + '/s/' + token)
            st = popup_state()
            check('link: share link suggests its folder, then the folders inside', st['items'][:3] == ['/Documents/Work/Projects', '/Documents/Work/Projects/Alpha', '/Documents/Work/Projects/Beta']
                  and any('Link to /Documents/Work/Projects' in m for m in st['msg']), st)
            page.keyboard.press('Tab')
            check('link: Tab turns the link into the real path', page.input_value('.goto-path__input') == 'Documents/Work/Projects/', page.input_value('.goto-path__input'))
        close_editor()

        # ---- feedback while typing: red for missing folders, contents of a complete folder name
        open_files('/')
        open_editor()
        type_path('Documents/Nope')
        st = popup_state()
        check('typing: missing folder turns the field red', st['error'] and st['invalid'] == 'true' and st['items'] == []
              and any('Folder not found: /Documents/Nope' in m for m in st['msg']), st)
        type_path('Documents/Work/report.txt')
        st = popup_state()
        check('typing: a file is not an error', not st['error'] and any('is a file' in m for m in st['msg']), st)
        type_path('Documents/Work/Projects')
        st = popup_state()
        check('typing: complete folder name lists its subfolders', not st['error'] and st['items'][:2] == ['/Documents/Work/Projects/Alpha', '/Documents/Work/Projects/Beta']
              and any('Folders in /Documents/Work/Projects' in m for m in st['msg']), st)
        page.keyboard.press('Tab')
        check('typing: Tab after a complete name goes one level down', page.input_value('.goto-path__input') == 'Documents/Work/Projects/Alpha/', page.input_value('.goto-path__input'))
        st = popup_state()
        check('typing: folder without subfolders says so (not red)', not st['error'] and st['items'] == []
              and any('has no subfolders' in m for m in st['msg']), st)
        type_path('documents/nope/deeper')
        st = popup_state()
        check('typing: missing parent turns the field red', st['error'] and any('not found' in m for m in st['msg']), st)
        type_path('Documents/Wo')
        st = popup_state()
        check('typing: red clears when the path exists again', not st['error'] and st['invalid'] is None and len(st['items']) >= 2, st)
        close_editor()

        # ---- recent folders (history in localStorage)
        history_key = 'goto_path.history.admin'
        page.evaluate('k => localStorage.removeItem(k)', history_key)
        for d in ['/Music', '/Documents/Work', '/Special']:
            open_files(d)
        open_files('/')
        open_editor()
        s = suggestions()
        head = page.locator('.goto-path__message').all_inner_texts()
        check('recent: "/" lists recent folders, newest first', s == ['/Special', '/Documents/Work', '/Music'] and head == ['Recent folders'], (s, head))
        page.fill('.goto-path__input', '')
        s = suggestions()
        check('recent: empty field lists them too', s == ['/Special', '/Documents/Work', '/Music'], s)
        type_path('D')
        s = suggestions()
        check('recent: typing switches to normal suggestions', s[:1] == ['/Documents'] and not page.locator('.goto-path__message').count(), s)
        page.fill('.goto-path__input', '/')
        suggestions()
        page.keyboard.press('Tab')
        check('recent: Tab completes a recent folder', page.input_value('.goto-path__input') == 'Special/', page.input_value('.goto-path__input'))
        close_editor()
        go('Archive', '/Archive', 'recent: navigate in-app')
        open_editor()
        page.fill('.goto-path__input', '/')
        s = suggestions()
        check('recent: in-app navigation recorded, current folder left out', s[:3] == ['/Special', '/Documents/Work', '/Music'] and '/Archive' not in s, s)
        close_editor()
        open_files('/')
        open_editor()
        page.fill('.goto-path__input', '/')
        s = suggestions()
        check('recent: newest is the folder just left', s[:1] == ['/Archive'], s)
        close_editor()
        page.evaluate('''k => { const h = JSON.parse(localStorage.getItem(k) || '[]'); h.push({ p: '/Gone/Away', n: 1, t: Date.now() + 1000 }); localStorage.setItem(k, JSON.stringify(h)) }''', history_key)
        open_editor()
        page.fill('.goto-path__input', '/')
        s = suggestions()
        check('recent: stale entry listed first', s[:1] == ['/Gone/Away'], s)
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Enter')
        page.wait_for_timeout(1500)
        msg = page.locator('.goto-path__message').all_inner_texts()
        check('recent: missing folder -> error', any('not found' in m for m in msg), msg)
        page.fill('.goto-path__input', '/')
        s = suggestions()
        check('recent: missing folder forgotten', '/Gone/Away' not in s and len(s) > 0, s)
        close_editor()

        # ---- other places in Files
        def view(name):
            page.goto(BASE + '/apps/files/' + name)
            page.wait_for_selector('.files-list__breadcrumbs', timeout=60000)
            page.wait_for_timeout(1500)

        view('favorites')
        check('views: pencil in Favorites', page.locator('.goto-path__edit').count() == 1)
        open_editor()
        check('views: Favorites root prefilled with "/"', page.input_value('.goto-path__input') == '/', page.input_value('.goto-path__input'))
        close_editor()
        page.locator('[data-cy-files-list-row-name="Work"] .files-list__row-name').first.click()
        page.wait_for_timeout(2000)
        open_editor()
        check('views: folder opened from Favorites prefilled with its real path', page.input_value('.goto-path__input') == 'Documents/Work/', (page.url, page.input_value('.goto-path__input')))
        close_editor()
        go('../Workshop', '/Documents/Workshop', 'views: relative path from a Favorites folder')
        view('favorites')
        go('documents/work/projects', '/Documents/Work/Projects', 'views: go from Favorites')

        view('sharingin')
        check('views: pencil in Shared with you', page.locator('.goto-path__edit').count() == 1)
        go('bob projects/plans 2026', '/Bob Projects/Plans 2026', 'views: go into a folder shared with me (wrong case)')
        open_editor()
        type_path('Bob Projects/pl')
        s = suggestions()
        check('views: suggestions inside a folder shared with me', s == ['/Bob Projects/Plans 2026'], s)
        close_editor()

        has_team = fileid('/Team Space') is not None
        if has_team:
            view('groupfolders')
            check('views: pencil in Team folders', page.locator('.goto-path__edit').count() == 1)
            go('team space/plans', '/Team Space/Plans', 'views: go into a team folder (wrong case)')
            go('X:\\Plans', '/Team Space/Plans', 'views: top-level helper finds a folder inside a team folder')
        else:
            skip('views: team folders', 'groupfolders app not available on this server')

        page.goto(BASE + '/apps/files/trashbin?dir=/Old.d1234567890')
        page.wait_for_selector('.files-list__breadcrumbs', timeout=60000)
        page.wait_for_timeout(1500)
        open_editor()
        check('views: trash path not used as a folder path', page.input_value('.goto-path__input') == '/', page.input_value('.goto-path__input'))
        close_editor()

        # ---- path mappings (admin setting), default rules first
        open_files('/')
        go('C:\\Users\\anna\\Nextcloud\\Documents\\Work', '/Documents/Work', 'mappings: default rule, Windows sync folder')
        go('/Users/anna/Library/CloudStorage/Nextcloud-admin@cloud.example.org/Music', '/Music', 'mappings: default rule, macOS sync folder')
        go('/home/anna/Nextcloud/Special', '/Special', 'mappings: default rule, Linux sync folder')
        go('X:\\Documents', '/Documents', 'mappings: drive letters without a rule still map to the root')
        open_editor()
        type_path('C:\\Users\\anna\\Nextcl')
        st = popup_state()
        check('mappings: typing the start of a rule is not an error', not st['error'] and any('path mapping C:\\Users\\*\\Nextcloud' in m for m in st['msg']), st)
        type_path('C:\\Users\\anna\\Nextcloud\\Documents')
        st = popup_state()
        check('mappings: a pasted sync-folder path lists the folders inside', not st['error'] and '/Documents/Work' in st['items'], st)
        type_path('C:\\Users\\anna\\Nextcloud\\Nope')
        st = popup_state()
        check('mappings: a missing folder behind a mapping is red', st['error'] and any('Folder not found: /Nope' in m for m in st['msg']), st)
        close_editor()

        admin_url = BASE + '/settings/admin/goto_path'
        page.goto(admin_url)
        page.wait_for_selector('#goto-path-mappings')
        default_rules = page.input_value('#goto-path-mappings')
        check('mappings: admin page shows the default rules', 'C:\\Users\\*\\Nextcloud => /' in default_rules, default_rules)
        page.screenshot(path=str(OUT / f'{LABEL}_admin.png'))

        def try_path(v):
            page.fill('#goto-path-mappings-try', v)
            page.wait_for_timeout(200)
            return page.inner_text('#goto-path-mappings-result').strip()

        r = try_path('C:\\Users\\bob\\Nextcloud\\Documents')
        check('mappings: preview of a sync folder path', r == 'Opens /Documents', r)
        page.fill('#goto-path-mappings', 'no separator here')
        page.click('#goto-path-mappings-save')
        page.wait_for_timeout(300)
        st = page.inner_text('#goto-path-mappings-status')
        check('mappings: invalid rule refused in the page', 'Line 1' in st, st)
        bad = page.evaluate('''() => fetch(OC.generateUrl('/apps/goto_path/settings/admin/mappings'), { method: 'PUT', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', requesttoken: OC.requestToken }, body: JSON.stringify({ mappings: '* => /' }) }).then(r => r.status)''')
        check('mappings: server refuses a rule without a real prefix', bad == 400, bad)

        custom_rules = default_rules + '\\\\fileserver\\projects => /Archive/_SHARED_MEDIA\nP: => /Documents/Work\n'
        page.fill('#goto-path-mappings', custom_rules)
        r = try_path('P:\\Projects')
        check('mappings: preview uses the rules as typed', r == 'Opens /Documents/Work/Projects', r)
        page.click('#goto-path-mappings-save')
        page.wait_for_function('() => document.getElementById("goto-path-mappings-status").textContent.startsWith("Saved")', timeout=10000)
        page.reload()
        page.wait_for_selector('#goto-path-mappings')
        check('mappings: rules saved', 'P: => /Documents/Work' in page.input_value('#goto-path-mappings'), page.input_value('#goto-path-mappings'))

        # A non-admin cannot change them.
        bob_ctx = browser.new_context(locale='en-US')
        bob = bob_ctx.new_page()
        bob.goto(BASE + '/login')
        bob.fill('#user', 'bob')
        bob.fill('#password', 'Bob-pass-1234567')
        bob.keyboard.press('Enter')
        bob.wait_for_url(lambda u: '/login' not in u, timeout=60000)
        status = bob.evaluate('''() => fetch(OC.generateUrl('/apps/goto_path/settings/admin/mappings'), { method: 'PUT', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', requesttoken: OC.requestToken }, body: JSON.stringify({ reset: true }) }).then(r => r.status)''')
        bob_ctx.close()
        page.reload()
        page.wait_for_selector('#goto-path-mappings')
        check('mappings: non-admin cannot change the rules', status in (401, 403) and 'P: => /Documents/Work' in page.input_value('#goto-path-mappings'), status)

        open_files('/')
        go('\\\\FILESERVER\\Projects\\MEDIA_VIDEO\\VIDEO', '/Archive/_SHARED_MEDIA/MEDIA_VIDEO/VIDEO', 'mappings: UNC path of a file server (wrong case)')
        go('P:\\Projects\\Alpha', '/Documents/Work/Projects/Alpha', 'mappings: drive mapped to a subfolder')
        go('"P:\\"', '/Documents/Work', 'mappings: quoted drive root')
        open_editor()
        type_path('\\\\fileserver\\projects\\MED')
        s = suggestions()
        check('mappings: suggestions below a mapped prefix', s == ['/Archive/_SHARED_MEDIA/MEDIA_VIDEO'], s)
        close_editor()

        page.goto(admin_url)
        page.wait_for_selector('#goto-path-mappings')
        page.click('#goto-path-mappings-reset')
        page.wait_for_function('() => document.getElementById("goto-path-mappings-status").textContent.startsWith("Saved")', timeout=10000)
        check('mappings: restore defaults', page.input_value('#goto-path-mappings') == default_rules, page.input_value('#goto-path-mappings'))
        open_files('/')
        open_editor()
        page.fill('.goto-path__input', 'P:\\Projects')
        page.keyboard.press('Enter')
        page.wait_for_timeout(1500)
        msg = page.locator('.goto-path__message').all_inner_texts()
        check('mappings: removed rule no longer applies', editor_open() and any('/Projects' in m for m in msg), msg)
        close_editor()

        # ---- keyboard shortcut (default Ctrl+G)
        def press_shortcut_state(keys):
            '''Press keys on the Files page; returns (editor opened, default prevented).'''
            # Our listener stops propagation, so record preventDefault itself rather than listening after it.
            page.evaluate('''() => { window.__gtpPrevented = false
                if (!window.__gtpPatched) { window.__gtpPatched = true; const orig = KeyboardEvent.prototype.preventDefault
                    KeyboardEvent.prototype.preventDefault = function () { if (this.type === 'keydown') window.__gtpPrevented = true; return orig.call(this) } } }''')
            page.keyboard.press(keys)
            page.wait_for_timeout(400)
            return editor_open(), page.evaluate('window.__gtpPrevented')

        open_files('/Documents')
        pencil = page.locator('.goto-path__edit')
        check('shortcut: pencil tooltip names it', pencil.get_attribute('title') == 'Edit path (Ctrl+G)', pencil.get_attribute('title'))
        check('shortcut: aria-keyshortcuts', pencil.get_attribute('aria-keyshortcuts') == 'Control+G', pencil.get_attribute('aria-keyshortcuts'))
        page.focus('.goto-path__edit')
        opened, prevented = press_shortcut_state('Control+g')
        check('shortcut: Ctrl+G opens editor', opened)
        check('shortcut: browser default (find next) prevented', prevented is True, prevented)
        check('shortcut: editor focused and prefilled', page.evaluate('document.activeElement?.className') == 'goto-path__input'
              and page.input_value('.goto-path__input') == 'Documents/', page.input_value('.goto-path__input') if editor_open() else None)
        page.keyboard.press('End')
        page.keyboard.type('Wo')
        page.keyboard.press('Control+g')
        page.wait_for_timeout(200)
        sel = page.evaluate('(() => { const i = document.querySelector(".goto-path__input"); return [i.selectionStart, i.selectionEnd, i.value.length] })()')
        check('shortcut: pressing it again selects the path', sel[0] == 0 and sel[1] == sel[2] and editor_open(), sel)
        page.keyboard.press('Escape')
        page.wait_for_timeout(200)
        check('shortcut: Escape returns focus to where it was', not editor_open() and page.evaluate('document.activeElement?.classList.contains("goto-path__edit")'))

        opened, _ = press_shortcut_state('Control+Shift+g')
        check('shortcut: Ctrl+Shift+G does not open', not opened)
        close_editor()

        page.goto(BASE + '/apps/files/favorites')
        page.wait_for_selector('.goto-path__edit', timeout=60000)
        page.wait_for_timeout(1000)
        opened, _ = press_shortcut_state('Control+g')
        check('shortcut: works in the Favorites view', opened)
        close_editor()
        open_files('/Documents')

        page.evaluate('''() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'п', code: 'KeyG', ctrlKey: true, bubbles: true, cancelable: true }))''')
        page.wait_for_timeout(400)
        check('shortcut: works on a Cyrillic layout (matches the physical key)', editor_open())
        close_editor()

        page.evaluate('''() => { const m = document.createElement('div'); m.className = 'modal-mask'; m.id = 'gtp-fake-modal'
            m.style.cssText = 'position:fixed;inset:0;z-index:1'; document.body.appendChild(m) }''')
        opened, prevented = press_shortcut_state('Control+g')
        check('shortcut: ignored while a modal is open', not opened and not prevented, (opened, prevented))
        page.evaluate('document.getElementById("gtp-fake-modal").remove()')
        close_editor()

        stubbed = page.evaluate('''() => { try {
                const a = window.OCP.Accessibility; window.__gtpOrig = a.disableKeyboardShortcuts
                a.disableKeyboardShortcuts = () => true; return a.disableKeyboardShortcuts() === true } catch (e) { return String(e) } }''')
        opened, prevented = press_shortcut_state('Control+g')
        check('shortcut: respects "disable keyboard shortcuts"', stubbed is True and not opened and not prevented, (stubbed, opened, prevented))
        page.evaluate('() => { try { window.OCP.Accessibility.disableKeyboardShortcuts = window.__gtpOrig } catch (e) {} }')
        close_editor()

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

        # ---- shortcut setting
        def shortcut_status():
            page.wait_for_timeout(300)
            page.wait_for_function('() => !document.getElementById("goto-path-shortcut-status").textContent.includes("Saving")', timeout=10000)
            return page.inner_text('#goto-path-shortcut-status').strip()

        def record(keys):
            page.click('#goto-path-shortcut')
            page.keyboard.press(keys)
            return shortcut_status()

        recorder = '#goto-path-shortcut'
        check('settings: shortcut shows default', page.input_value(recorder) == 'Ctrl+G', page.input_value(recorder))
        st = record('Control+t')
        check('settings: browser-reserved Ctrl+T rejected', 'keeps' in st and 'Ctrl+T' in st, st)
        st = record('g')
        check('settings: plain letter rejected', 'Add Ctrl' in st, st)
        st = record('Control+Shift+e')
        check('settings: Ctrl+Shift+E saved', st.startswith('Saved') and page.input_value(recorder) == 'Ctrl+Shift+E', (st, page.input_value(recorder)))
        st = record('Control+f')
        check('settings: Ctrl+F saved with a warning', 'search' in st and page.input_value(recorder) == 'Ctrl+F', st)
        st = record('Control+Shift+e')
        page.reload()
        page.wait_for_selector(recorder)
        check('settings: shortcut persists after reload', page.input_value(recorder) == 'Ctrl+Shift+E', page.input_value(recorder))
        bad = page.evaluate('''() => fetch(OC.generateUrl('/apps/goto_path/settings/shortcut'), { method: 'PUT', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', requesttoken: OC.requestToken }, body: JSON.stringify({ shortcut: 'Shift+Mod+<b>' }) }).then(r => r.status)''')
        check('settings: server rejects malformed shortcut', bad == 400, bad)

        open_files('/Documents')
        opened, _ = press_shortcut_state('Control+g')
        check('custom shortcut: old Ctrl+G no longer opens', not opened)
        close_editor()
        opened, prevented = press_shortcut_state('Control+Shift+e')
        check('custom shortcut: Ctrl+Shift+E opens', opened and prevented, (opened, prevented))
        close_editor()
        check('custom shortcut: tooltip updated', page.get_attribute('.goto-path__edit', 'title') == 'Edit path (Ctrl+Shift+E)', page.get_attribute('.goto-path__edit', 'title'))

        page.goto(BASE + '/settings/user/goto_path')
        page.wait_for_selector(recorder)
        st = record('/')
        check('settings: single "/" key saved', st.startswith('Saved') and page.input_value(recorder) == '/', (st, page.input_value(recorder)))
        open_files('/Documents')
        page.focus('.goto-path__edit')
        opened, _ = press_shortcut_state('/')
        check('"/" shortcut opens editor', opened)
        page.keyboard.press('End')
        page.keyboard.type('Work/')
        check('"/" shortcut still types "/" inside the path field', page.input_value('.goto-path__input') == 'Documents/Work/', page.input_value('.goto-path__input') if editor_open() else None)
        close_editor()

        page.goto(BASE + '/settings/user/goto_path')
        page.wait_for_selector(recorder)
        page.click('#goto-path-shortcut-disable')
        st = shortcut_status()
        check('settings: turn off', 'off' in st and page.input_value(recorder) == 'Off', (st, page.input_value(recorder)))
        open_files('/Documents')
        opened, prevented = press_shortcut_state('Control+g')
        check('shortcut off: Ctrl+G left to the browser', not opened and not prevented, (opened, prevented))
        check('shortcut off: plain tooltip', page.get_attribute('.goto-path__edit', 'title') == 'Edit path' and page.get_attribute('.goto-path__edit', 'aria-keyshortcuts') is None)
        close_editor()

        page.goto(BASE + '/settings/user/goto_path')
        page.wait_for_selector(recorder)
        page.click('#goto-path-shortcut-reset')
        st = shortcut_status()
        check('settings: reset to default', st.startswith('Saved') and page.input_value(recorder) == 'Ctrl+G', (st, page.input_value(recorder)))
        page.screenshot(path=str(OUT / f'{LABEL}_settings_shortcut.png'))

        # ---- suggestion order: alphabetical (default) or frecency
        page.evaluate('''k => { const now = Date.now()
            localStorage.setItem(k, JSON.stringify([{ p: '/Music/Album 07', n: 5, t: now }, { p: '/Music/Album 03', n: 2, t: now - 1000 }])) }''', history_key)
        open_files('/')
        open_editor()
        type_path('Music/Album 0')
        s = suggestions()
        check('sort: alphabetical by default', s[:3] == ['/Music/Album 00', '/Music/Album 01', '/Music/Album 02'], s)
        close_editor()
        page.goto(BASE + '/settings/user/goto_path')
        page.wait_for_selector('#goto-path-sort')
        check('settings: sort defaults to alphabetical', page.input_value('#goto-path-sort') == 'alpha')
        page.select_option('#goto-path-sort', 'frecency')
        page.wait_for_function('() => document.getElementById("goto-path-sort-status").textContent.trim() === "Saved"', timeout=10000)
        page.reload()
        page.wait_for_selector('#goto-path-sort')
        check('settings: frecency order persists', page.input_value('#goto-path-sort') == 'frecency')
        bad = page.evaluate('''() => fetch(OC.generateUrl('/apps/goto_path/settings/sort'), { method: 'PUT', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', requesttoken: OC.requestToken }, body: JSON.stringify({ sort: 'random' }) }).then(r => r.status)''')
        check('settings: server rejects unknown sort order', bad == 400, bad)
        open_files('/')
        page.evaluate('''k => { const now = Date.now()
            localStorage.setItem(k, JSON.stringify([{ p: '/Music/Album 07', n: 5, t: now }, { p: '/Music/Album 03', n: 2, t: now - 1000 }, { p: '/Special/Café/Menü', n: 9, t: now }])) }''', history_key)
        open_editor()
        type_path('Music/Album 0')
        s = suggestions()
        check('sort: frecency puts most used first', s[:3] == ['/Music/Album 07', '/Music/Album 03', '/Music/Album 00'], s)
        type_path('Special/')
        s = suggestions()
        check('sort: frecency counts visits below a folder', s[:1] == ['/Special/Café'], s)
        page.fill('.goto-path__input', '/')
        s = suggestions()
        check('sort: recent list stays newest first', s[:2] in (['/Music/Album 07', '/Special/Café/Menü'], ['/Special/Café/Menü', '/Music/Album 07']), s)
        close_editor()

        page.goto(BASE + '/settings/user/goto_path')
        page.wait_for_selector('#goto-path-sort')
        page.select_option('#goto-path-sort', 'alpha')
        page.wait_for_function('() => document.getElementById("goto-path-sort-status").textContent.trim() === "Saved"', timeout=10000)
        page.click('#goto-path-clear-history')
        page.wait_for_timeout(300)
        check('settings: clear history', page.evaluate('k => localStorage.getItem(k)', history_key) is None and 'cleared' in page.inner_text('#goto-path-sort-status'))
        open_files('/')
        open_editor()
        s = suggestions()
        check('recent: none after clearing -> top-level folders', not page.locator('.goto-path__message').count() and '/Documents' in s, s)
        close_editor()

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
