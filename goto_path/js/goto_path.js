/**
 * Go to Path - editable address bar for the Nextcloud Files breadcrumbs.
 *
 * Click the pencil or the empty part of the breadcrumb bar (or press the keyboard shortcut,
 * Ctrl+G by default) -> text field. Type/paste a path, Enter jumps there.
 * Suggestions come from WebDAV PROPFIND requests made with the user's own session, so the normal
 * Nextcloud permissions apply; folder listings are cached for the browser session
 * (sessionStorage). Pasted share links are looked up with the OCS sharing API, /f/<id> links
 * with a WebDAV SEARCH. Recently opened folders are kept in this browser's localStorage only.
 *
 * Pure logic (parsing, matching, history, cache policy) lives in core.js, path mappings in
 * mappings.js and keyboard shortcuts in shortcut.js.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
	'use strict'

	const APP_ID = 'goto_path'
	const MAX_SUGGESTIONS = 10
	const DEBOUNCE_MS = 120
	// Folder listings: served without a new request for FRESH_MS, then served at once but refreshed
	// in the background; dropped after MAX_AGE_MS. At most CACHE_ENTRIES folders are kept.
	const CACHE_FRESH_MS = 5000
	const CACHE_MAX_AGE_MS = 12 * 3600 * 1000
	const CACHE_ENTRIES = 300
	// Upper bound of top-level folders searched by the "look inside each top-level folder" helper.
	const MAX_ROOT_FOLDERS = 30
	// Folders kept in the visit history (localStorage), and how many of them "recent" shows.
	const MAX_HISTORY = 300
	const MAX_RECENT = 10
	// Files views whose ?dir= is a real path in the user's files (elsewhere, e.g. trash, it is not).
	const REAL_PATH_VIEWS = new Set(['files', 'personal', 'favorites', 'folders'])
	const BREADCRUMB_SELECTOR = '.files-list__breadcrumbs'
	// Things inside the breadcrumb bar that keep their normal click behaviour.
	const INTERACTIVE_SELECTOR = 'a, button, input, select, textarea, label, [role="button"], [role="menuitem"], .action-item, .upload-picker, .breadcrumb__actions'
	const LISTBOX_ID = 'goto-path-suggestions'
	const STATUS_ID = 'goto-path-status'

	const t = (text, vars) => (typeof window.t === 'function'
		? window.t(APP_ID, text, vars)
		: text.replace(/{(\w+)}/g, (m, key) => (vars && key in vars ? String(vars[key]) : m)))
	const tn = (singular, plural, count, vars) => (typeof window.n === 'function'
		? window.n(APP_ID, singular, plural, count, vars)
		: t(count === 1 ? singular : plural, { count, ...vars }))

	/** Pure helpers (core.js). Looked up lazily: script order on the page is not guaranteed. */
	const core = () => window.GotoPathCore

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

	/** Current Files view ("files", "favorites", "trashbin", ...). */
	function currentView() {
		const fromRouter = window.OCP?.Files?.Router?.params?.view
		if (typeof fromRouter === 'string' && fromRouter) {
			return fromRouter
		}
		const m = window.location.pathname.match(/\/apps\/files\/([^/?#]+)/)
		return m ? decodeURIComponent(m[1]) : 'files'
	}

	/** True when the open folder has a real path (not in trash, recent, tags, ...). */
	const inRealPathView = () => REAL_PATH_VIEWS.has(currentView())

	function currentDir() {
		if (!inRealPathView()) {
			return '/'
		}
		const fromRouter = window.OCP?.Files?.Router?.query?.dir
		const dir = typeof fromRouter === 'string' ? fromRouter : new URLSearchParams(window.location.search).get('dir')
		return core().normalizePath(dir || '/', '/')
	}

	/** Value the server put into the page (settings). */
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
	/** Suggestion order: 'alpha' (default) or 'frecency' (most used first). */
	const sortByFrecency = () => loadInitialState('sort', 'alpha') === 'frecency'

	/** Admin's path mappings (mappings.js), compiled once. null result = no rule matched. */
	let compiledMappings = null
	function applyMappings(path) {
		const lib = window.GotoPathMappings
		if (!lib) {
			return null
		}
		if (!compiledMappings) {
			compiledMappings = lib.compile(loadInitialState('path_mappings', []))
		}
		return lib.apply(path, compiledMappings)
	}

	/** The mapping rule whose start is being typed (see mappings.js startsRule), or null. */
	function mappingInProgress(value) {
		const lib = window.GotoPathMappings
		applyMappings('') // compiles the rules once
		if (!lib?.startsRule || !compiledMappings) {
			return null
		}
		return lib.startsRule(core().stripQuotes(value).replace(/\\/g, '/'), compiledMappings)
	}

	/** Options for core.cleanInput on this page. */
	const inputOptions = () => ({ origin: window.location.origin, mapPath: applyMappings })
	const cleanInput = (raw) => core().cleanInput(raw, inputOptions())
	const linkTarget = (raw) => core().linkTarget(raw, window.location.origin)

	/** Shared helpers from shortcut.js. */
	const shortcutLib = () => window.GotoPathShortcut || null

	/** The user's shortcut to open the editor, or null when switched off. */
	function userShortcut() {
		const lib = shortcutLib()
		return lib ? lib.parse(loadInitialState('shortcut', lib.DEFAULT)) : null
	}

	// ---------------------------------------------------------------- WebDAV

	const PROPFIND_BODY = '<?xml version="1.0"?>'
		+ '<d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">'
		+ '<d:prop><d:resourcetype/><oc:fileid/></d:prop>'
		+ '</d:propfind>'

	/** @return {Promise<null | Array<{path: string, name: string, isDir: boolean, fileid: string|null}>>} null when not found */
	async function propfind(path, depth, signal) {
		const response = await fetch(davFilesRoot() + core().encodePath(path), {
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
		return parseMultistatus(await response.text())
	}

	function parseMultistatus(text) {
		const xml = new DOMParser().parseFromString(text, 'application/xml')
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

	/** Entry of the user's files with this file id (WebDAV SEARCH), or null. */
	async function entryForFileId(fileid) {
		const uid = currentUid()
		const body = '<?xml version="1.0" encoding="UTF-8"?>'
			+ '<d:searchrequest xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">'
			+ '<d:basicsearch>'
			+ '<d:select><d:prop><d:resourcetype/><oc:fileid/></d:prop></d:select>'
			+ '<d:from><d:scope><d:href>/files/' + encodeURIComponent(uid) + '</d:href><d:depth>infinity</d:depth></d:scope></d:from>'
			+ '<d:where><d:eq><d:prop><oc:fileid/></d:prop><d:literal>' + encodeURIComponent(String(fileid)) + '</d:literal></d:eq></d:where>'
			+ '<d:orderby/><d:limit><d:nresults>1</d:nresults></d:limit>'
			+ '</d:basicsearch></d:searchrequest>'
		const response = await fetch((window.OC?.webroot ?? '') + '/remote.php/dav/', {
			method: 'SEARCH',
			credentials: 'same-origin',
			headers: { 'Content-Type': 'text/xml; charset=utf-8', requesttoken: requestToken() },
			body,
		})
		if (!response.ok && response.status !== 207) {
			throw new Error('SEARCH failed with HTTP ' + response.status)
		}
		return parseMultistatus(await response.text()).find((e) => e.fileid === String(fileid) && e.name !== '') || null
	}

	/** Recent results kept in memory for a short while (pasted links are looked up while typing and on Enter). */
	const LINK_CACHE_MS = 60 * 1000
	function remembered(map, key, load) {
		const hit = map.get(key)
		if (hit && Date.now() - hit.at < LINK_CACHE_MS) {
			return hit.promise
		}
		const promise = load()
		map.set(key, { at: Date.now(), promise })
		promise.catch(() => map.delete(key))
		return promise
	}

	/** The user's shares (OCS sharing API), remembered briefly. */
	const sharesCache = new Map()
	function myShares() {
		return remembered(sharesCache, 'shares', async () => {
			const url = (window.OC?.linkToOCS ? window.OC.linkToOCS('apps/files_sharing/api/v1', 2) + 'shares' : (window.OC?.webroot ?? '') + '/ocs/v2.php/apps/files_sharing/api/v1/shares')
				+ '?format=json&reshares=true'
			const response = await fetch(url, {
				credentials: 'same-origin',
				headers: { 'OCS-APIRequest': 'true', Accept: 'application/json', requesttoken: requestToken() },
			})
			if (!response.ok) {
				throw new Error('Shares request failed with HTTP ' + response.status)
			}
			const shares = (await response.json())?.ocs?.data
			return Array.isArray(shares) ? shares : []
		})
	}

	/** The user's own share with this link token, or null. */
	async function ownShare(token) {
		return (await myShares()).find((share) => share.token === token) || null
	}

	// ---------------------------------------------------------------- folder listings (cached)

	let listingCache = null
	/** Session cache of folder listings, per user and per browser tab. */
	function cache() {
		if (!listingCache) {
			let storage = null
			try {
				storage = window.sessionStorage
			} catch (e) {
				// storage disabled: memory only
			}
			listingCache = core().createListingCache({
				storage,
				key: APP_ID + '.listings.' + currentUid(),
				freshMs: CACHE_FRESH_MS,
				maxAgeMs: CACHE_MAX_AGE_MS,
				maxEntries: CACHE_ENTRIES,
			})
		}
		return listingCache
	}

	/** Requests in flight per folder, so concurrent lookups of the same folder share one PROPFIND. */
	const inflight = new Map()

	/** Fetch the child folders of dir into the cache. A background refresh re-renders open suggestions when they changed. */
	function fetchListing(dir, background) {
		if (inflight.has(dir)) {
			return inflight.get(dir)
		}
		const request = propfind(dir, 1)
			.then((entries) => {
				const folders = entries === null
					? null
					: entries.filter((e) => e.isDir && e.path !== dir && e.name !== '').sort(core().compareNames)
				const changed = cache().set(dir, folders)
				if (background && changed && editor) {
					scheduleSuggestions(editor)
				}
				return folders
			})
			.finally(() => inflight.delete(dir))
		inflight.set(dir, request)
		return request
	}

	/** Wait for a shared request, but give up (AbortError) when this caller's signal aborts. */
	function withSignal(promise, signal) {
		if (!signal) {
			return promise
		}
		if (signal.aborted) {
			return Promise.reject(new DOMException('Aborted', 'AbortError'))
		}
		return new Promise((resolve, reject) => {
			const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
			signal.addEventListener('abort', onAbort, { once: true })
			promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
		})
	}

	/** Child folders of dir, sorted by name. null when dir does not exist. */
	async function listFolders(dir, signal) {
		const hit = cache().get(dir)
		if (hit) {
			if (hit.stale) {
				fetchListing(dir, true).catch(() => {})
			}
			return hit.folders
		}
		return withSignal(fetchListing(dir, false), signal)
	}

	async function stat(path, signal) {
		const entries = await propfind(path, 0, signal)
		return entries === null ? null : (entries[0] || null)
	}

	/**
	 * Walk path (relative to base) segment by segment, matching folder names loosely (case, accents).
	 * With allowFileLast the last segment is returned unchecked when no folder matches (it may be a file).
	 */
	async function resolveCaseInsensitive(path, base = '/', allowFileLast = true, signal = undefined) {
		let dir = base
		const segments = path.split('/').filter(Boolean)
		for (let i = 0; i < segments.length; i++) {
			const folders = await listFolders(dir, signal)
			if (!folders) {
				return null
			}
			const match = core().pickFolder(folders, segments[i])
			if (!match) {
				// The last segment may be a file; let the caller stat it with the corrected parent.
				return i === segments.length - 1 && allowFileLast ? core().joinPath(dir, segments[i]) : null
			}
			dir = match.path
		}
		return dir
	}

	// ---------------------------------------------------------------- visit history

	/**
	 * Folders the user opened in Files, kept in this browser only (localStorage, per user):
	 * [{p: path, n: visits, t: last visit (ms)}]. Feeds "recent folders" and the frecency order.
	 */
	const historyKey = () => APP_ID + '.history.' + currentUid()

	function loadHistory() {
		try {
			return core().cleanHistory(JSON.parse(window.localStorage.getItem(historyKey()) || '[]'))
		} catch (e) {
			return []
		}
	}

	function saveHistory(list) {
		try {
			window.localStorage.setItem(historyKey(), JSON.stringify(list))
		} catch (e) {
			// storage full or disabled: history is optional
		}
	}

	function recordVisit(path) {
		if (currentUid() && path !== '/') {
			saveHistory(core().addVisit(loadHistory(), path, Date.now(), MAX_HISTORY))
		}
	}

	/** Forget a folder (and what is below it), e.g. after it turned out to be gone. */
	function forgetVisit(path) {
		const list = loadHistory()
		const kept = core().forgetVisit(list, path)
		if (kept.length !== list.length) {
			saveHistory(kept)
		}
	}

	/** Stable sort by frecency (when the user chose it); otherwise the order is kept. */
	function rankFolders(folders) {
		if (!sortByFrecency() || folders.length < 2) {
			return folders
		}
		return core().rankByScores(folders, core().frecencyScores(loadHistory(), Date.now()))
	}

	/** Record each folder the user ends up in, however they got there. */
	let lastRecorded = null
	function noteCurrentFolder() {
		if (!currentUid() || !document.querySelector(BREADCRUMB_SELECTOR)) {
			return
		}
		const key = inRealPathView() ? currentDir() : null
		if (key !== lastRecorded) {
			lastRecorded = key
			if (key) {
				recordVisit(key)
			}
		}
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

	/** Existing entry for path, trying the exact spelling first and then the loose match. */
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
			goTo(core().parentOf(hit.path), hit.entry.fileid)
		}
	}

	/**
	 * Resolve the typed path and navigate.
	 * @return {Promise<null | {error: string} | {choices: Array<{path: string, entry: object}>}>} null on success
	 */
	async function navigate(rawValue) {
		const link = linkTarget(rawValue)
		if (link) {
			return navigateLink(link)
		}
		const cleaned = cleanInput(rawValue)
		const path = core().normalizePath(cleaned, currentDir())
		const hit = await resolveFromRoot(path)
		if (hit) {
			openHit(hit)
			return null
		}
		// Helper (opt-out in Personal settings): the path may start below a top-level folder,
		// e.g. "Vacation Videos/..." really lives in "Media/Vacation Videos/...".
		if (searchRootFolders() && !core().isRelativeInput(cleaned) && path !== '/') {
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
		forgetVisit(path)
		return { error: t('Folder not found: {path}', { path }) }
	}

	/**
	 * What a pasted share link or file-id link points to, remembered briefly.
	 * @return {Promise<{path: string, entry: object} | {error: string}>}
	 */
	const linkCache = new Map()
	function resolveLink(link) {
		const key = link.fileid ? 'f:' + link.fileid : 's:' + link.share + ':' + (link.sub || '')
		return remembered(linkCache, key, async () => {
			if (link.fileid) {
				const entry = await entryForFileId(link.fileid)
				return entry
					? { path: entry.path, entry }
					: { error: t('This link points to a file or folder you cannot access') }
			}
			const share = await ownShare(link.share)
			if (!share) {
				return { error: t('This share link is not one of your shares, so it cannot be opened here') }
			}
			const base = core().normalizePath(share.path || '/', '/')
			const target = share.item_type === 'folder' ? core().normalizePath('.' + (link.sub || ''), base) : base
			return (await resolveFromRoot(target)) || { error: t('Folder not found: {path}', { path: target }) }
		})
	}

	/** Open a pasted share link or file-id link. */
	async function navigateLink(link) {
		const hit = await resolveLink(link)
		if (hit.error) {
			return hit
		}
		openHit(hit)
		return null
	}

	// ---------------------------------------------------------------- editor UI
	//
	// ARIA 1.2 combobox: the input has role=combobox and controls a listbox that holds only
	// options; the active option is announced through aria-activedescendant. Headings and
	// messages sit outside the listbox, and a polite live region announces counts and errors.

	let editor = null

	function setEditButtonsExpanded(expanded) {
		for (const button of document.querySelectorAll('.goto-path__edit')) {
			button.setAttribute('aria-expanded', expanded ? 'true' : 'false')
		}
	}

	function openEditor(breadcrumbs, returnFocus = null) {
		if (editor || !currentUid() || !core()) {
			return
		}

		const root = document.createElement('div')
		root.className = 'goto-path'

		const input = document.createElement('input')
		input.type = 'text'
		input.className = 'goto-path__input'
		input.spellcheck = false
		input.autocomplete = 'off'
		input.setAttribute('autocapitalize', 'off')
		input.setAttribute('role', 'combobox')
		input.setAttribute('aria-label', t('Path'))
		input.setAttribute('aria-autocomplete', 'list')
		input.setAttribute('aria-haspopup', 'listbox')
		input.setAttribute('aria-expanded', 'false')
		input.setAttribute('aria-controls', LISTBOX_ID)
		input.setAttribute('aria-describedby', STATUS_ID)
		input.placeholder = t('Type or paste a path, e.g. Documents/Work/Projects')
		const dir = currentDir()
		input.value = dir === '/' ? '/' : dir.slice(1) + '/'

		// Visual popup: an optional heading or message, then the listbox.
		const popup = document.createElement('div')
		popup.className = 'goto-path__popup'
		popup.hidden = true

		const heading = document.createElement('div')
		heading.className = 'goto-path__message'
		heading.id = 'goto-path-heading'

		const listbox = document.createElement('ul')
		listbox.className = 'goto-path__list'
		listbox.id = LISTBOX_ID
		listbox.setAttribute('role', 'listbox')
		listbox.setAttribute('aria-label', t('Folder suggestions'))

		const status = document.createElement('div')
		status.className = 'goto-path__status'
		status.id = STATUS_ID
		status.setAttribute('role', 'status')
		status.setAttribute('aria-live', 'polite')
		status.setAttribute('aria-atomic', 'true')

		popup.append(listbox)
		root.append(input, popup, status)
		document.body.appendChild(root)

		const state = {
			root,
			input,
			popup,
			heading,
			listbox,
			status,
			breadcrumbs,
			suggestions: [],
			active: -1,
			timer: null,
			abort: null,
			busy: false,
			requestId: 0,
			// Element focused before the editor was opened by keyboard; gets focus back on Escape.
			returnFocus,
		}
		editor = state
		setEditButtonsExpanded(true)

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

	function closeEditor(restoreFocus = false) {
		const state = editor
		if (!state) {
			return
		}
		editor = null
		setEditButtonsExpanded(false)
		clearTimeout(state.timer)
		state.abort?.abort()
		window.removeEventListener('resize', state.place)
		document.removeEventListener('pointerdown', state.onOutside, true)
		const hadFocus = state.root.contains(document.activeElement)
		state.root.remove()
		const back = state.returnFocus
		if (restoreFocus && hadFocus && back && back !== document.body && document.contains(back) && typeof back.focus === 'function') {
			back.focus({ preventScroll: true })
		}
	}

	/** Text for screen readers (live region). Only changed text is announced. */
	function announce(state, text) {
		if (state.status.textContent !== text) {
			state.status.textContent = text
		}
	}

	function setHeading(state, text) {
		if (text) {
			state.heading.textContent = text
			if (!state.heading.isConnected) {
				state.popup.prepend(state.heading)
			}
			state.listbox.setAttribute('aria-labelledby', state.heading.id)
		} else {
			state.heading.remove()
			state.listbox.removeAttribute('aria-labelledby')
		}
	}

	/** A message instead of suggestions (an error when isError). */
	function setMessage(state, text, isError) {
		state.root.classList.toggle('goto-path--error', !!isError)
		if (isError) {
			state.input.setAttribute('aria-invalid', 'true')
		} else {
			state.input.removeAttribute('aria-invalid')
		}
		state.suggestions = []
		state.renderedValue = null
		state.listbox.replaceChildren()
		setActive(state, -1)
		setHeading(state, text)
		showPopup(state, !!text, false)
		announce(state, text || '')
	}

	function showPopup(state, visible, listVisible) {
		state.popup.hidden = !visible
		// aria-expanded tells whether the listbox shows options.
		state.input.setAttribute('aria-expanded', visible && listVisible ? 'true' : 'false')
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
		state.input.removeAttribute('aria-invalid')
		scheduleSuggestions(state)
	}

	function scheduleSuggestions(state) {
		clearTimeout(state.timer)
		state.timer = setTimeout(() => updateSuggestions(state), DEBOUNCE_MS)
	}

	/**
	 * Suggestions for the typed value.
	 * @return {Promise<{items: Array, header?: string, message?: string, error?: string}>}
	 *   message: neutral text instead of an empty list; error: the path does not exist (red)
	 */
	async function collectSuggestions(typedParent, prefix, parentDir, relative, signal) {
		const helper = searchRootFolders() && !relative
		const toItems = (list, textOf) => list.slice(0, MAX_SUGGESTIONS).map((f) => ({ folder: f, text: textOf(f) }))
		// 1. From the root (loose parent match, so "documents/w" still lists Documents/Work).
		const dir = parentDir === '/' ? '/' : await resolveCaseInsensitive(parentDir, '/', false, signal)
		const folders = dir ? await listFolders(dir, signal) : null
		const typedText = (f) => (dir === parentDir ? typedParent + f.name : f.path.slice(1)) + '/'
		if (folders) {
			const matches = core().matchFolders(folders, prefix, rankFolders)
			// Exactly the name of a folder: show what is inside it, as if "/" had been typed.
			if (prefix !== '' && matches.length === 1 && matches[0].name === prefix) {
				return insideFolder(matches[0], typedText(matches[0]), signal)
			}
			if (matches.length) {
				return { items: toItems(matches, typedText) }
			}
			if (prefix === '') {
				return { items: [], message: t('{path} has no subfolders', { path: dir }) }
			}
		}
		// 2. Nothing from the root: look below every top-level folder.
		if (helper) {
			const roots = await topLevelFolders(signal)
			const lists = await Promise.all(roots.map(async (r) => {
				const below = parentDir === '/' ? r.path : await resolveCaseInsensitive(parentDir, r.path, false, signal)
				const sub = below ? await listFolders(below, signal) : null
				return sub ? core().matchFolders(sub, prefix, rankFolders) : []
			}))
			const items = toItems(rankFolders(lists.flat()), (f) => f.path.slice(1) + '/')
			if (items.length) {
				return { items }
			}
		}
		if (!folders) {
			return { items: [], error: t('Folder not found: {path}', { path: parentDir }) }
		}
		// 3. No folder name starts with or contains the prefix: a file, a folder not listed (yet), or nothing.
		const entry = await stat(core().joinPath(dir, prefix), signal)
		if (entry?.isDir) {
			return insideFolder({ name: prefix, path: entry.path }, typedText({ name: prefix, path: entry.path }), signal)
		}
		if (entry) {
			return { items: [], message: t('{name} is a file. Press Enter to open its folder', { name: prefix }) }
		}
		return { items: [], error: t('Folder not found: {path}', { path: core().joinPath(parentDir, prefix) }) }
	}

	/** The subfolders of a folder the user typed in full (or a link points to). text: what Tab puts in for the folder itself. */
	async function insideFolder(folder, text, signal) {
		const subs = core().matchFolders((await listFolders(folder.path, signal)) || [], '', rankFolders)
		if (!subs.length) {
			return { items: [], message: t('{path} has no subfolders', { path: folder.path }) }
		}
		return {
			items: subs.slice(0, MAX_SUGGESTIONS).map((f) => ({ folder: f, text: text + f.name + '/' })),
			header: t('Folders in {path}', { path: folder.path }),
		}
	}

	/** Suggestions for a pasted link: the folder it points to, then the folders inside it. */
	async function linkSuggestions(link, signal) {
		const target = await withSignal(resolveLink(link), signal)
		if (target.error) {
			return { items: [], error: target.error }
		}
		const path = target.entry.isDir ? target.path : core().parentOf(target.path)
		const folder = { name: core().baseName(path) || '/', path }
		const subs = core().matchFolders((await listFolders(path, signal)) || [], '', rankFolders)
		const base = path === '/' ? '' : path.slice(1) + '/'
		return {
			items: [{ folder, text: base || '/' }]
				.concat(subs.slice(0, MAX_SUGGESTIONS - 1).map((f) => ({ folder: f, text: base + f.name + '/' }))),
			header: t('Link to {path}', { path: target.path }),
		}
	}

	async function updateSuggestions(state) {
		const value = state.input.value.trim()
		const link = linkTarget(value)
		if (value === '' || value === '/') {
			const here = inRealPathView() ? currentDir() : null
			const recent = core().recentEntries(loadHistory(), here, MAX_RECENT)
			if (recent.length) {
				state.requestId++
				state.abort?.abort()
				renderSuggestions(state, recent.map((e) => ({
					folder: { name: core().baseName(e.p), path: e.p },
					text: e.p.slice(1) + '/',
				})), t('Recent folders'))
				return
			}
		}
		const split = link ? null : core().splitForCompletion(state.input.value, currentDir(), inputOptions())
		if (split?.prefix === '..') {
			setMessage(state, '')
			return
		}

		state.abort?.abort()
		const controller = new AbortController()
		state.abort = controller
		const requestId = ++state.requestId

		let result
		try {
			result = link
				? await linkSuggestions(link, controller.signal)
				: await collectSuggestions(split.typedParent, split.prefix, split.parentDir, split.relative, controller.signal)
		} catch (e) {
			if (e.name !== 'AbortError' && editor === state && requestId === state.requestId) {
				setMessage(state, link ? t('Could not open this link') : t('Could not load suggestions'), true)
			}
			return
		}
		if (editor !== state || requestId !== state.requestId) {
			return
		}
		if (result.error) {
			// Still typing the start of a path mapping (e.g. "C:\Users\anna\Nextc"): not an error yet.
			const rule = link ? null : mappingInProgress(value)
			if (rule) {
				setMessage(state, t('Keep typing: path mapping {rule}', { rule }))
			} else {
				setMessage(state, result.error, true)
			}
			return
		}
		if (!result.items.length) {
			setMessage(state, result.message || '')
			return
		}
		renderSuggestions(state, result.items, result.header)
	}

	/** items: [{folder: {name, path}, text}] - text is what Tab puts into the field. */
	function renderSuggestions(state, items, header = '') {
		// Keep the highlighted folder only when the list is refreshed without new typing
		// (a background update of the cache); typing starts over, like any combobox.
		const sameInput = state.renderedValue === state.input.value
		state.renderedValue = state.input.value
		const previous = sameInput ? state.suggestions[state.active]?.folder.path : null
		state.root.classList.remove('goto-path--error')
		state.input.removeAttribute('aria-invalid')
		state.suggestions = items
		state.listbox.replaceChildren()
		setHeading(state, items.length ? header : '')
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
			parent.textContent = core().parentOf(suggestion.folder.path)
			li.append(name, parent)
			li.title = suggestion.folder.path
			li.addEventListener('click', () => submit(state, suggestion.folder.path))
			state.listbox.appendChild(li)
		})
		const keep = previous ? items.findIndex((s) => s.folder.path === previous) : -1
		setActive(state, keep)
		showPopup(state, items.length > 0, items.length > 0)
		const count = items.length
		announce(state, count === 0
			? t('No suggestions')
			: (header ? header + ': ' : '') + tn('{count} folder, use the arrow keys to choose', '{count} folders, use the arrow keys to choose', count, { count }))
	}

	function setActive(state, index) {
		state.active = index
		state.listbox.querySelectorAll('.goto-path__item').forEach((li, i) => {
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
				setActive(state, -1)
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
			closeEditor(true)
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
				folder: { name: core().baseName(hit.path), path: hit.path },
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
		button.setAttribute('aria-label', t('Edit path'))
		button.setAttribute('aria-expanded', editor ? 'true' : 'false')
		labelEditButton(button)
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

	/** Tooltip names the keyboard shortcut, if there is one. */
	function labelEditButton(button) {
		const lib = shortcutLib()
		const shortcut = userShortcut()
		let title = t('Edit path')
		let keys = ''
		if (lib && shortcut && !lib.shortcutsDisabledByUser()) {
			title = t('Edit path ({shortcut})', { shortcut: lib.format(shortcut) })
			keys = lib.ariaKeyShortcuts(shortcut)
		}
		if (button.title !== title) {
			button.title = title
		}
		if (keys && button.getAttribute('aria-keyshortcuts') !== keys) {
			button.setAttribute('aria-keyshortcuts', keys)
		} else if (!keys && button.hasAttribute('aria-keyshortcuts')) {
			button.removeAttribute('aria-keyshortcuts')
		}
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
		if (existing) {
			// shortcut.js may have loaded after the button was made.
			labelEditButton(existing)
		}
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
				noteCurrentFolder()
			})
		}
	})
	let started = false
	const startObserving = () => {
		// core.js is needed from here on; it may be loaded after this script.
		if (started || !document.body || !core()) {
			return
		}
		started = true
		observer.observe(document.body, { childList: true, subtree: true })
		ensureEditButton()
		noteCurrentFolder()
	}
	startObserving()
	document.addEventListener('DOMContentLoaded', startObserving)
	window.addEventListener('load', startObserving)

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
	window.addEventListener('popstate', () => closeEditor())

	// ---------------------------------------------------------------- keyboard shortcut

	function isEditable(el) {
		return el instanceof Element && !!el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
	}

	/** A dialog, the viewer or another modal covers the file list. */
	function modalOpen() {
		return [...document.querySelectorAll('.modal-mask, [role="dialog"][aria-modal="true"]')]
			.some((el) => !el.closest('.goto-path') && el.getClientRects().length > 0)
	}

	/**
	 * Open the editor with the user's shortcut (Personal settings -> Go to Path). Capture phase on
	 * window, so it runs before the Files app and before the browser acts on the key (Ctrl+G is
	 * "find next" by default).
	 */
	window.addEventListener('keydown', (e) => {
		if (e.defaultPrevented || e.isComposing) {
			return
		}
		const lib = shortcutLib()
		const shortcut = userShortcut()
		if (!lib || !lib.matches(shortcut, e) || lib.shortcutsDisabledByUser()) {
			return
		}
		// Keys without Ctrl/Alt/Cmd (such as "/") are left alone in text fields, including our own.
		if (isEditable(e.target) && !lib.hasCommandModifier(shortcut)) {
			return
		}
		if (editor) {
			e.preventDefault()
			e.stopImmediatePropagation()
			if (!e.repeat) {
				editor.input.focus()
				editor.input.select()
			}
			return
		}
		const nav = document.querySelector(BREADCRUMB_SELECTOR)
		if (!nav || !currentUid() || modalOpen()) {
			return
		}
		e.preventDefault()
		e.stopImmediatePropagation()
		if (!e.repeat) {
			openEditor(nav, document.activeElement)
		}
	}, true)
})()
