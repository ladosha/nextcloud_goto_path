/**
 * Go to Path - editable address bar for the Nextcloud Files breadcrumbs.
 *
 * Click the empty part of the breadcrumb bar -> text field. Type/paste a path, Enter jumps there.
 * Suggestions come from WebDAV PROPFIND requests made with the user's own session, so no
 * server-side endpoint exists and the normal Nextcloud permissions apply.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
	'use strict'

	const APP_ID = 'goto_path'
	const MAX_SUGGESTIONS = 10
	const CACHE_TTL_MS = 20000
	const DEBOUNCE_MS = 120
	// Upper bound of top-level folders searched by the "look inside each top-level folder" helper.
	const MAX_ROOT_FOLDERS = 30
	const BREADCRUMB_SELECTOR = '.files-list__breadcrumbs'
	// Things inside the breadcrumb bar that keep their normal click behaviour.
	const INTERACTIVE_SELECTOR = 'a, button, input, select, textarea, label, [role="button"], [role="menuitem"], .action-item, .upload-picker, .breadcrumb__actions'

	const t = (text, vars) => (typeof window.t === 'function'
		? window.t(APP_ID, text, vars)
		: text.replace(/{(\w+)}/g, (m, key) => (vars && key in vars ? String(vars[key]) : m)))

	// ---------------------------------------------------------------- environment

	function currentUid() {
		try {
			return window.OC?.getCurrentUser?.()?.uid || null
		} catch (e) {
			return null
		}
	}

	function requestToken() {
		return window.OC?.requestToken || document.head?.dataset?.requesttoken || ''
	}

	function davFilesRoot() {
		const webroot = window.OC?.webroot ?? ''
		return webroot + '/remote.php/dav/files/' + encodeURIComponent(currentUid())
	}

	function currentDir() {
		const fromRouter = window.OCP?.Files?.Router?.query?.dir
		const dir = typeof fromRouter === 'string' ? fromRouter : new URLSearchParams(window.location.search).get('dir')
		return normalizePath(dir || '/', '/')
	}

	/** Value the server put into the page (Personal settings -> Go to Path). */
	function loadInitialState(key, fallback) {
		try {
			if (typeof window.OCP?.InitialState?.loadState === 'function') {
				return window.OCP.InitialState.loadState(APP_ID, key, fallback)
			}
		} catch (e) {
			// fall through
		}
		try {
			const el = document.getElementById('initial-state-' + APP_ID + '-' + key)
			if (el) {
				return JSON.parse(atob(el.value))
			}
		} catch (e) {
			// fall through
		}
		return fallback
	}

	const searchRootFolders = () => loadInitialState('search_root_folders', true) !== false

	// ---------------------------------------------------------------- path helpers

	/** Backslashes -> slashes, surrounding quotes removed, pasted Files URL -> its ?dir= value. */
	function cleanInput(raw) {
		let s = String(raw ?? '').trim()
		if (s.length >= 2 && /^(["']).*\1$/s.test(s)) {
			s = s.slice(1, -1).trim()
		}
		if (/^https?:\/\//i.test(s) || /[?&]dir=/.test(s)) {
			try {
				const url = new URL(s, window.location.origin)
				const dir = url.searchParams.get('dir')
				if (url.origin === window.location.origin && dir !== null) {
					s = dir
				}
			} catch (e) {
				// not a URL, treat as path
			}
		}
		s = s.replace(/\\/g, '/')
		// Path copied from a WebDAV-mounted drive: \\host@SSL\DavWWWRoot\remote.php\dav\files\<user>\Documents
		const dav = s.match(/remote\.php\/(?:dav\/files\/[^/]+|webdav)(\/.*)?$/i)
		if (dav) {
			return dav[1] || '/'
		}
		// Windows drive letter (network drive mapped to the Nextcloud root): X:\Documents -> /Documents
		return s.replace(/^[a-zA-Z]:(?=\/|$)/, '') || '/'
	}

	const isRelativeInput = (cleaned) => /^\.\.?(\/|$)/.test(cleaned)

	/**
	 * Absolute, normalized path ("/", "/a/b"). Paths are relative to the user's root, except
	 * when they start with "./" or "../" - then they are relative to baseDir.
	 */
	function normalizePath(raw, baseDir) {
		const s = String(raw ?? '').replace(/\\/g, '/')
		const relative = /^\.\.?(\/|$)/.test(s)
		const out = relative ? String(baseDir || '/').split('/').filter(Boolean) : []
		for (const seg of s.split('/')) {
			if (seg === '' || seg === '.') {
				continue
			}
			if (seg === '..') {
				out.pop()
				continue
			}
			out.push(seg)
		}
		return '/' + out.join('/')
	}

	/** Comparison key: case-insensitive and independent of Unicode composition (macOS NFD vs Windows NFC). */
	const fold = (name) => String(name).normalize('NFC').toLocaleLowerCase()

	function joinPath(dir, name) {
		return dir === '/' ? '/' + name : dir + '/' + name
	}

	function parentOf(path) {
		const i = path.lastIndexOf('/')
		return i <= 0 ? '/' : path.slice(0, i)
	}

	function encodePath(path) {
		return path.split('/').map(encodeURIComponent).join('/')
	}

	// ---------------------------------------------------------------- WebDAV

	const PROPFIND_BODY = '<?xml version="1.0"?>'
		+ '<d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">'
		+ '<d:prop><d:resourcetype/><oc:fileid/></d:prop>'
		+ '</d:propfind>'

	/** @return {Promise<null | Array<{path: string, name: string, isDir: boolean, fileid: string|null}>>} null when not found */
	async function propfind(path, depth, signal) {
		const response = await fetch(davFilesRoot() + encodePath(path), {
			method: 'PROPFIND',
			credentials: 'same-origin',
			headers: {
				Depth: String(depth),
				'Content-Type': 'application/xml; charset=utf-8',
				requesttoken: requestToken(),
			},
			body: PROPFIND_BODY,
			signal,
		})
		if (response.status === 404) {
			return null
		}
		if (!response.ok && response.status !== 207) {
			throw new Error('PROPFIND failed with HTTP ' + response.status)
		}
		const xml = new DOMParser().parseFromString(await response.text(), 'application/xml')
		const rootSegments = new URL(davFilesRoot(), window.location.origin).pathname.split('/').filter(Boolean).length
		const entries = []
		for (const node of xml.getElementsByTagNameNS('DAV:', 'response')) {
			const href = node.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent
			if (!href) {
				continue
			}
			let segments
			try {
				segments = new URL(href, window.location.origin).pathname.split('/').filter(Boolean).map(decodeURIComponent)
			} catch (e) {
				continue
			}
			const rel = '/' + segments.slice(rootSegments).join('/')
			entries.push({
				path: rel,
				name: segments.length > rootSegments ? segments[segments.length - 1] : '',
				isDir: node.getElementsByTagNameNS('DAV:', 'collection').length > 0,
				fileid: node.getElementsByTagNameNS('http://owncloud.org/ns', 'fileid')[0]?.textContent || null,
			})
		}
		return entries
	}

	const listingCache = new Map()

	/** Child folders of dir (cached for a short while). null when dir does not exist. */
	async function listFolders(dir, signal) {
		const cached = listingCache.get(dir)
		if (cached && Date.now() - cached.time < CACHE_TTL_MS) {
			return cached.folders
		}
		const entries = await propfind(dir, 1, signal)
		const folders = entries === null
			? null
			: entries.filter((e) => e.isDir && e.path !== dir && e.name !== '')
				.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
		listingCache.set(dir, { time: Date.now(), folders })
		return folders
	}

	async function stat(path) {
		const entries = await propfind(path, 0)
		return entries === null ? null : (entries[0] || null)
	}

	/**
	 * Walk path (relative to base) segment by segment, matching folder names case-insensitively.
	 * With allowFileLast the last segment is returned unchecked when no folder matches (it may be a file).
	 */
	async function resolveCaseInsensitive(path, base = '/', allowFileLast = true, signal = undefined) {
		let dir = base
		const segments = path.split('/').filter(Boolean)
		for (let i = 0; i < segments.length; i++) {
			const isLast = i === segments.length - 1
			const wanted = segments[i]
			const folders = await listFolders(dir, signal)
			if (!folders) {
				return null
			}
			let match = folders.find((f) => f.name === wanted)
				|| folders.find((f) => f.name.normalize('NFC') === wanted.normalize('NFC'))
			if (!match) {
				const ci = folders.filter((f) => fold(f.name) === fold(wanted))
				match = ci.length === 1 ? ci[0] : null
			}
			if (!match) {
				// The last segment may be a file; let the caller stat it with the corrected parent.
				return isLast && allowFileLast ? joinPath(dir, wanted) : null
			}
			dir = match.path
		}
		return dir
	}

	// ---------------------------------------------------------------- navigation

	function goTo(dir, fileid) {
		const router = window.OCP?.Files?.Router
		const params = { view: 'files', fileid: fileid ? String(fileid) : undefined }
		if (router && typeof router.goToRoute === 'function') {
			router.goToRoute(null, params, { dir })
			return
		}
		const base = window.OC?.generateUrl ? window.OC.generateUrl('/apps/files/files' + (fileid ? '/' + fileid : '')) : '/index.php/apps/files/'
		window.location.href = base + '?dir=' + encodeURIComponent(dir)
	}

	/** Existing entry for path, trying the exact spelling first and then case-insensitive. */
	async function resolveFromRoot(path) {
		const entry = await stat(path)
		if (entry) {
			return { path, entry }
		}
		if (path === '/') {
			return null
		}
		const fixed = await resolveCaseInsensitive(path)
		if (fixed && fixed !== path) {
			const fixedEntry = await stat(fixed)
			if (fixedEntry) {
				return { path: fixed, entry: fixedEntry }
			}
		}
		return null
	}

	/** Same, below a top-level folder. Walks listings, so missing paths cause no 404 noise. */
	async function resolveBelow(base, path) {
		const fixed = await resolveCaseInsensitive(path, base)
		if (!fixed) {
			return null
		}
		const entry = await stat(fixed)
		return entry ? { path: fixed, entry } : null
	}

	async function topLevelFolders(signal) {
		return ((await listFolders('/', signal)) || [])
			.filter((f) => !f.name.startsWith('.'))
			.slice(0, MAX_ROOT_FOLDERS)
	}

	function openHit(hit) {
		if (hit.entry.isDir) {
			goTo(hit.path, hit.entry.fileid)
		} else {
			// A file: open its folder and highlight it.
			goTo(parentOf(hit.path), hit.entry.fileid)
		}
	}

	/**
	 * Resolve the typed path and navigate.
	 * @return {Promise<null | {error: string} | {choices: Array<{path: string, entry: object}>}>} null on success
	 */
	async function navigate(rawValue) {
		const cleaned = cleanInput(rawValue)
		const path = normalizePath(cleaned, currentDir())
		const hit = await resolveFromRoot(path)
		if (hit) {
			openHit(hit)
			return null
		}
		// Helper (opt-out in Personal settings): the path may start below a top-level folder,
		// e.g. "Vacation Videos/..." really lives in "Media/Vacation Videos/...".
		if (searchRootFolders() && !isRelativeInput(cleaned) && path !== '/') {
			const roots = await topLevelFolders()
			const hits = (await Promise.all(roots.map((r) => resolveBelow(r.path, path).catch(() => null)))).filter(Boolean)
			if (hits.length === 1) {
				openHit(hits[0])
				return null
			}
			if (hits.length > 1) {
				return { choices: hits }
			}
		}
		return { error: t('Folder not found: {path}', { path }) }
	}

	// ---------------------------------------------------------------- editor UI

	let editor = null

	function openEditor(breadcrumbs) {
		if (editor || !currentUid()) {
			return
		}

		const root = document.createElement('div')
		root.className = 'goto-path'
		root.setAttribute('role', 'combobox')
		root.setAttribute('aria-expanded', 'false')
		root.setAttribute('aria-haspopup', 'listbox')

		const input = document.createElement('input')
		input.type = 'text'
		input.className = 'goto-path__input'
		input.spellcheck = false
		input.autocomplete = 'off'
		input.setAttribute('autocapitalize', 'off')
		input.setAttribute('aria-label', t('Path'))
		input.setAttribute('aria-autocomplete', 'list')
		input.setAttribute('aria-controls', 'goto-path-suggestions')
		input.placeholder = t('Type or paste a path, e.g. Documents/Work/Projects')
		const dir = currentDir()
		input.value = dir === '/' ? '/' : dir.slice(1) + '/'

		const popup = document.createElement('ul')
		popup.className = 'goto-path__popup'
		popup.id = 'goto-path-suggestions'
		popup.setAttribute('role', 'listbox')
		popup.hidden = true

		root.append(input, popup)
		document.body.appendChild(root)

		const state = {
			root,
			input,
			popup,
			breadcrumbs,
			suggestions: [],
			active: -1,
			timer: null,
			abort: null,
			busy: false,
			requestId: 0,
		}
		editor = state

		const place = () => {
			const target = document.contains(state.breadcrumbs) ? state.breadcrumbs : document.querySelector(BREADCRUMB_SELECTOR)
			if (!target) {
				closeEditor()
				return
			}
			state.breadcrumbs = target
			const r = target.getBoundingClientRect()
			root.style.left = r.left + 'px'
			root.style.top = r.top + 'px'
			root.style.width = r.width + 'px'
			root.style.height = r.height + 'px'
		}
		state.place = place
		place()
		window.addEventListener('resize', place)

		input.addEventListener('input', () => onInput(state))
		input.addEventListener('keydown', (e) => onKeyDown(state, e))
		// Close on a real click outside the editor. (Not on blur: the Files app may move focus
		// around right after the opening click, which would close the editor immediately.)
		state.onOutside = (e) => {
			if (editor === state && !state.busy && !root.contains(e.target) && !e.target?.closest?.('.goto-path__edit')) {
				closeEditor()
			}
		}
		document.addEventListener('pointerdown', state.onOutside, true)
		// Keep focus in the input while clicking suggestions.
		popup.addEventListener('mousedown', (e) => e.preventDefault())

		// Focus after the current click has finished being handled by everyone else.
		requestAnimationFrame(() => {
			if (editor === state) {
				input.focus()
				input.select()
			}
		})
		scheduleSuggestions(state)
	}

	function closeEditor() {
		const state = editor
		if (!state) {
			return
		}
		editor = null
		clearTimeout(state.timer)
		state.abort?.abort()
		window.removeEventListener('resize', state.place)
		document.removeEventListener('pointerdown', state.onOutside, true)
		state.root.remove()
	}

	function setMessage(state, text, isError) {
		state.root.classList.toggle('goto-path--error', !!isError)
		state.popup.replaceChildren()
		state.suggestions = []
		state.active = -1
		if (text) {
			const li = document.createElement('li')
			li.className = 'goto-path__message'
			li.textContent = text
			state.popup.appendChild(li)
		}
		showPopup(state, !!text)
	}

	function showPopup(state, visible) {
		state.popup.hidden = !visible
		state.root.setAttribute('aria-expanded', visible ? 'true' : 'false')
	}

	function onInput(state) {
		const input = state.input
		// Auto-convert Windows backslashes while typing/pasting. Same length -> caret stays put.
		if (input.value.includes('\\')) {
			const start = input.selectionStart
			const end = input.selectionEnd
			input.value = input.value.replace(/\\/g, '/')
			input.setSelectionRange(start, end)
		}
		state.root.classList.remove('goto-path--error')
		scheduleSuggestions(state)
	}

	function scheduleSuggestions(state) {
		clearTimeout(state.timer)
		state.timer = setTimeout(() => updateSuggestions(state), DEBOUNCE_MS)
	}

	/** Split the typed text into the folder to list and the name prefix to match. */
	function splitForCompletion(value) {
		const cleaned = cleanInput(value)
		const slash = cleaned.lastIndexOf('/')
		const typedParent = slash >= 0 ? cleaned.slice(0, slash + 1) : ''
		const prefix = slash >= 0 ? cleaned.slice(slash + 1) : cleaned
		return { typedParent, prefix, parentDir: normalizePath(typedParent, currentDir()), relative: isRelativeInput(cleaned) }
	}

	/** Folders whose name starts with prefix, then those containing it. Dot-folders only when typing a dot. */
	function matchFolders(folders, prefix) {
		const needle = fold(prefix)
		const showHidden = needle.startsWith('.')
		const starts = []
		const contains = []
		for (const folder of folders) {
			if (!showHidden && folder.name.startsWith('.')) {
				continue
			}
			const name = fold(folder.name)
			if (name.startsWith(needle)) {
				starts.push(folder)
			} else if (needle && name.includes(needle)) {
				contains.push(folder)
			}
		}
		return starts.concat(contains)
	}

	async function collectSuggestions(typedParent, prefix, parentDir, relative, signal) {
		const helper = searchRootFolders() && !relative
		// 1. From the root (case-insensitive parent, so "documents/w" still lists Documents/Work).
		const dir = parentDir === '/' ? '/' : await resolveCaseInsensitive(parentDir, '/', false, signal)
		const folders = dir ? await listFolders(dir, signal) : null
		if (folders) {
			let matches = matchFolders(folders, prefix)
			// Do not offer exactly what is already typed as the only option.
			if (matches.length === 1 && matches[0].name === prefix) {
				matches = []
			}
			if (matches.length || !helper || prefix === '') {
				return {
					items: matches.slice(0, MAX_SUGGESTIONS).map((f) => ({
						folder: f,
						text: dir === parentDir ? typedParent + f.name + '/' : f.path.slice(1) + '/',
					})),
					missing: false,
				}
			}
		}
		if (!helper) {
			return { items: [], missing: true }
		}
		// 2. Nothing from the root: look below every top-level folder.
		const roots = await topLevelFolders(signal)
		const lists = await Promise.all(roots.map(async (r) => {
			const below = parentDir === '/' ? r.path : await resolveCaseInsensitive(parentDir, r.path, false, signal)
			const sub = below ? await listFolders(below, signal) : null
			return sub ? matchFolders(sub, prefix) : []
		}))
		const items = lists.flat().slice(0, MAX_SUGGESTIONS).map((f) => ({ folder: f, text: f.path.slice(1) + '/' }))
		return { items, missing: items.length === 0 && !folders }
	}

	async function updateSuggestions(state) {
		const { typedParent, prefix, parentDir, relative } = splitForCompletion(state.input.value)
		if (prefix === '..') {
			setMessage(state, '')
			return
		}

		state.abort?.abort()
		const controller = new AbortController()
		state.abort = controller
		const requestId = ++state.requestId

		let result
		try {
			result = await collectSuggestions(typedParent, prefix, parentDir, relative, controller.signal)
		} catch (e) {
			if (e.name !== 'AbortError' && editor === state && requestId === state.requestId) {
				setMessage(state, t('Could not load suggestions'), true)
			}
			return
		}
		if (editor !== state || requestId !== state.requestId) {
			return
		}
		if (result.missing) {
			setMessage(state, t('Folder not found: {path}', { path: parentDir }), true)
			return
		}
		renderSuggestions(state, result.items)
	}

	/** items: [{folder: {name, path}, text}] - text is what Tab puts into the field. */
	function renderSuggestions(state, items, header = '') {
		state.root.classList.remove('goto-path--error')
		state.suggestions = items
		state.active = -1
		state.popup.replaceChildren()
		if (header) {
			const li = document.createElement('li')
			li.className = 'goto-path__message'
			li.textContent = header
			state.popup.appendChild(li)
		}
		state.suggestions.forEach((suggestion, index) => {
			const li = document.createElement('li')
			li.className = 'goto-path__item'
			li.id = 'goto-path-item-' + index
			li.setAttribute('role', 'option')
			li.setAttribute('aria-selected', 'false')
			const name = document.createElement('span')
			name.className = 'goto-path__item-name'
			name.textContent = suggestion.folder.name
			const parent = document.createElement('span')
			parent.className = 'goto-path__item-parent'
			parent.textContent = parentOf(suggestion.folder.path)
			li.append(name, parent)
			li.title = suggestion.folder.path
			li.addEventListener('click', () => submit(state, suggestion.folder.path))
			state.popup.appendChild(li)
		})
		showPopup(state, state.suggestions.length > 0)
	}

	function setActive(state, index) {
		const items = state.popup.querySelectorAll('.goto-path__item')
		state.active = index
		items.forEach((li, i) => {
			const on = i === index
			li.classList.toggle('goto-path__item--active', on)
			li.setAttribute('aria-selected', on ? 'true' : 'false')
			if (on) {
				li.scrollIntoView({ block: 'nearest' })
			}
		})
		if (index >= 0) {
			state.input.setAttribute('aria-activedescendant', 'goto-path-item-' + index)
		} else {
			state.input.removeAttribute('aria-activedescendant')
		}
	}

	function onKeyDown(state, e) {
		const count = state.suggestions.length
		switch (e.key) {
		case 'ArrowDown':
			if (count) {
				e.preventDefault()
				setActive(state, (state.active + 1) % count)
			}
			break
		case 'ArrowUp':
			if (count) {
				e.preventDefault()
				setActive(state, state.active <= 0 ? count - 1 : state.active - 1)
			}
			break
		case 'Tab':
			if (count && !e.shiftKey) {
				e.preventDefault()
				const pick = state.suggestions[Math.max(state.active, 0)]
				state.input.value = pick.text
				state.input.setSelectionRange(pick.text.length, pick.text.length)
				scheduleSuggestions(state)
			}
			break
		case 'Enter':
			e.preventDefault()
			if (state.active >= 0 && state.suggestions[state.active]) {
				submit(state, state.suggestions[state.active].folder.path)
			} else {
				submit(state, state.input.value)
			}
			break
		case 'Escape':
			e.preventDefault()
			e.stopPropagation()
			closeEditor()
			break
		}
		// Keep Files app keyboard shortcuts (e.g. Delete, Ctrl+A) away from the text field.
		e.stopPropagation()
	}

	async function submit(state, value) {
		if (state.busy) {
			return
		}
		state.busy = true
		clearTimeout(state.timer)
		state.abort?.abort()
		state.requestId++
		state.input.setAttribute('aria-busy', 'true')
		let result
		try {
			result = await navigate(value)
		} catch (e) {
			console.error('[goto_path] navigation failed', e)
			result = { error: t('Could not open this path') }
		} finally {
			state.busy = false
			state.input.removeAttribute('aria-busy')
		}
		if (editor !== state) {
			return
		}
		if (result?.choices) {
			renderSuggestions(state, result.choices.map((hit) => ({
				folder: { name: hit.path.split('/').pop(), path: hit.path },
				text: hit.path.slice(1) + (hit.entry.isDir ? '/' : ''),
			})), t('Found in several top-level folders, pick one:'))
			state.input.focus()
		} else if (result?.error) {
			setMessage(state, result.error, true)
			state.input.focus()
		} else {
			closeEditor()
		}
	}

	// ---------------------------------------------------------------- activation

	const PENCIL_PATH = 'M20.71,7.04C21.1,6.65 21.1,6 20.71,5.63L18.37,3.29C18,2.9 17.35,2.9 16.96,3.29L15.12,5.12L18.87,8.87M3,17.25V21H6.75L17.81,9.93L14.06,6.18L3,17.25Z'

	function createEditButton() {
		const button = document.createElement('button')
		button.type = 'button'
		button.className = 'goto-path__edit'
		button.title = t('Edit path')
		button.setAttribute('aria-label', t('Edit path'))
		const svgNs = 'http://www.w3.org/2000/svg'
		const svg = document.createElementNS(svgNs, 'svg')
		svg.setAttribute('viewBox', '0 0 24 24')
		svg.setAttribute('width', '20')
		svg.setAttribute('height', '20')
		svg.setAttribute('aria-hidden', 'true')
		const path = document.createElementNS(svgNs, 'path')
		path.setAttribute('d', PENCIL_PATH)
		path.setAttribute('fill', 'currentColor')
		svg.appendChild(path)
		button.appendChild(svg)
		button.addEventListener('click', (e) => {
			e.preventDefault()
			e.stopPropagation()
			const nav = button.closest(BREADCRUMB_SELECTOR) || document.querySelector(BREADCRUMB_SELECTOR)
			if (editor) {
				closeEditor()
			} else if (nav) {
				openEditor(nav)
			}
		})
		return button
	}

	/** Put the pencil right after the folder crumbs (before the "New" button). Vue may re-render the bar, so re-check on DOM changes. */
	function ensureEditButton() {
		const nav = document.querySelector(BREADCRUMB_SELECTOR)
		if (!nav || !currentUid()) {
			return
		}
		// NC 28-31: div.files-list__breadcrumbs > nav > ul.breadcrumb__crumbs, then div.breadcrumb__actions.
		// Put the pencil right after the element holding the crumbs.
		const crumbs = nav.querySelector('.breadcrumb__crumbs')
		let anchor = crumbs
		while (anchor && anchor.parentElement !== nav) {
			anchor = anchor.parentElement
		}
		const existing = nav.querySelector(':scope > .goto-path__edit')
		if (existing && (!anchor || existing.previousElementSibling === anchor)) {
			return
		}
		const button = existing || createEditButton()
		if (anchor) {
			anchor.after(button)
		} else {
			nav.prepend(button)
		}
	}

	let ensureQueued = false
	const observer = new MutationObserver(() => {
		if (!ensureQueued) {
			ensureQueued = true
			requestAnimationFrame(() => {
				ensureQueued = false
				ensureEditButton()
			})
		}
	})
	const startObserving = () => {
		observer.observe(document.body, { childList: true, subtree: true })
		ensureEditButton()
	}
	if (document.body) {
		startObserving()
	} else {
		document.addEventListener('DOMContentLoaded', startObserving)
	}

	// Clicking the empty part of the bar also opens the editor. Capture phase, so the Files app
	// cannot swallow the event before we see it.
	document.addEventListener('click', (e) => {
		if (editor || e.button !== 0) {
			return
		}
		const target = e.target instanceof Element ? e.target : null
		const breadcrumbs = target?.closest(BREADCRUMB_SELECTOR)
		if (!breadcrumbs || target.closest(INTERACTIVE_SELECTOR)) {
			return
		}
		openEditor(breadcrumbs)
	}, true)

	// Close the editor if the folder changes by other means (back button, sidebar, ...).
	window.addEventListener('popstate', closeEditor)
})()
