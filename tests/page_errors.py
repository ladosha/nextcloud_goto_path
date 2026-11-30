"""Print page errors (with stack) on the Files page. Usage: python tests/page_errors.py <base-url> <admin-password>"""
import sys

from playwright.sync_api import sync_playwright

BASE, PW = sys.argv[1].rstrip('/'), sys.argv[2]
with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome')
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(f'{e.message}\n{e.stack}'))
    page.goto(BASE + '/login')
    page.fill('#user', 'admin')
    page.fill('#password', PW)
    page.keyboard.press('Enter')
    page.wait_for_url(lambda u: '/login' not in u, timeout=60000)
    page.goto(BASE + '/apps/files/files?dir=/Documents')
    page.wait_for_selector('.files-list__breadcrumbs', timeout=60000)
    page.wait_for_timeout(3000)
    print(f'{len(errors)} page error(s)')
    for e in errors:
        print('---\n' + e[:1200])
    browser.close()
