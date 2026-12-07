/**
 * Go to Path - pure helpers (no DOM, no network): path parsing and normalization, folder name
 * matching, visit history and frecency, and the folder listing cache policy.
 * Used by goto_path.js; unit-tested in tests/unit/ with Node.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
	'use strict'

	if (window.GotoPathCore) {
		return
	}

	// ---------------------------------------------------------------- paths

	function stripQuotes(raw) {
		const s = String(raw ?? '').trim()
		return s.length >= 2 && /^(["']).*\1$/s.test(s) ? s.slice(1, -1).trim() : s
	}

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

	const isRelativeInput = (cleaned) => /^\.\.?(\/|$)/.test(cleaned)

	function joinPath(dir, name) {
		return dir === '/' ? '/' + name : dir + '/' + name
	}

	function parentOf(path) {
		const i = path.lastIndexOf('/')
		return i <= 0 ? '/' : path.slice(0, i)
	}

	const baseName = (path) => path.split('/').pop()

	function encodePath(path) {
		return path.split('/').map(encodeURIComponent).join('/')
	}

	/**
	 * Pasted Nextcloud link that needs a server lookup:
	 * - share link .../s/<token> (optionally ?path=/sub or ?dir=/sub) -> {share, sub}
	 * - .../f/<fileid>, .../apps/files/<view>/<fileid> and ...?fileid=<id> without ?dir= -> {fileid}
	 * Links with ?dir= are plain paths (see cleanInput). Only full http(s) URLs count: a typed
	 * "/f/123" may be a real folder named "f".
	 * @return {null | {share: string, sub: string} | {fileid: string}}
	 */
	function linkTarget(raw, origin) {
		const s = stripQuotes(raw)
		if (!/^https?:\/\//i.test(s)) {
			return null
		}
		let url
		try {
			url = new URL(s, origin)
		} catch (e) {
			return null
		}
		const path = url.pathname
		const share = path.match(/\/s\/([A-Za-z0-9_-]+)(?:\/download)?\/?$/)
		if (share) {
			const sub = url.searchParams.get('dir') ?? url.searchParams.get('path') ?? '/'
			return { share: share[1], sub: normalizePath(sub, '/') }
		}
		if (url.searchParams.get('dir') !== null) {
			return null
		}
		const fileid = path.match(/\/f\/([0-9]+)\/?$/) || path.match(/\/apps\/files\/[^/]+\/([0-9]+)\/?$/)
		if (fileid) {
			return { fileid: fileid[1] }
		}
		if (/\/apps\/files(\/|$)/.test(path) && /^[0-9]+$/.test(url.searchParams.get('fileid') || '')) {
			return { fileid: url.searchParams.get('fileid') }
		}
		return null
	}

	/**
	 * What the user typed or pasted -> a path in "/" form (not yet normalized):
	 * quotes removed, Files URL -> its ?dir=, backslashes -> slashes, WebDAV drive path -> the part
	 * below the user's files, then the admin's mappings (mapPath, null when no rule matches), and
	 * finally a Windows drive letter is dropped (drive mapped to the Nextcloud root).
	 * @param {{origin?: string, mapPath?: (path: string) => string|null}} options
	 */
	function cleanInput(raw, { origin = 'http://localhost', mapPath = null } = {}) {
		let s = stripQuotes(raw)
		if (/^https?:\/\//i.test(s) || /[?&]dir=/.test(s)) {
			try {
				const url = new URL(s, origin)
				const dir = url.searchParams.get('dir')
				// Same server, or any Files URL (another address of the same server).
				if (dir !== null && (url.origin === new URL(origin).origin || /\/apps\/files(\/|$)/.test(url.pathname))) {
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
		// A mapping rule for a drive letter wins over the plain drive-letter rule below.
		const mapped = typeof mapPath === 'function' ? mapPath(s) : null
		if (mapped !== null && mapped !== undefined) {
			return mapped
		}
		return s.replace(/^[a-zA-Z]:(?=\/|$)/, '') || '/'
	}

	/**
	 * Split the typed text into the folder to list and the name prefix to match.
	 * @return {{typedParent: string, prefix: string, parentDir: string, relative: boolean}}
	 */
	function splitForCompletion(value, baseDir, options) {
		const cleaned = cleanInput(value, options)
		const slash = cleaned.lastIndexOf('/')
		const typedParent = slash >= 0 ? cleaned.slice(0, slash + 1) : ''
		const prefix = slash >= 0 ? cleaned.slice(slash + 1) : cleaned
		return { typedParent, prefix, parentDir: normalizePath(typedParent, baseDir), relative: isRelativeInput(cleaned) }
	}

	// ---------------------------------------------------------------- folder names

	/** Case-insensitive key, independent of Unicode composition (macOS NFD vs Windows NFC). */
	const foldCase = (name) => String(name).normalize('NFC').toLocaleLowerCase()

	/** Also accent-insensitive: "resume" matches "Résumé" whether typed composed (NFC) or decomposed (NFD). */
	const fold = (name) => String(name).normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC').toLocaleLowerCase()

	/**
	 * The folder called `wanted`, most exact first: same spelling, same after Unicode
	 * normalization, then a single match ignoring case, then a single match ignoring accents.
	 * null when there is none or the loose match is ambiguous.
	 */
	function pickFolder(folders, wanted) {
		let match = folders.find((f) => f.name === wanted)
			|| folders.find((f) => f.name.normalize('NFC') === wanted.normalize('NFC'))
		for (const key of [foldCase, fold]) {
			if (!match) {
				const hits = folders.filter((f) => key(f.name) === key(wanted))
				match = hits.length === 1 ? hits[0] : null
			}
		}
		return match || null
	}

	const compareNames = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

	/**
	 * Folders whose name starts with prefix, then those containing it (accent- and case-insensitive).
	 * Dot-folders only when the prefix starts with a dot. rank() orders each group.
	 */
	function matchFolders(folders, prefix, rank = (list) => list) {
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
		return rank(starts).concat(rank(contains))
	}

	// ---------------------------------------------------------------- visit history

	/** History entries: {p: path, n: visits, t: last visit (ms)}. */
	function cleanHistory(list) {
		return Array.isArray(list)
			? list.filter((e) => e && typeof e.p === 'string' && e.p.startsWith('/') && e.p !== '/')
			: []
	}

	/** Weight of one visit by its age, highest for recent visits. */
	function ageWeight(time, now) {
		const days = (now - time) / 86400000
		return days < 4 ? 100 : days < 14 ? 70 : days < 31 ? 50 : days < 90 ? 30 : 10
	}

	const entryScore = (e, now) => (e.n || 1) * ageWeight(e.t || 0, now)

	/** New history with one more visit of path; the least valuable entries go beyond max. */
	function addVisit(list, path, now, max) {
		const out = cleanHistory(list).map((e) => ({ ...e }))
		if (path === '/' || !String(path).startsWith('/')) {
			return out
		}
		const entry = out.find((e) => e.p === path)
		if (entry) {
			entry.n = (entry.n || 0) + 1
			entry.t = now
		} else {
			out.push({ p: path, n: 1, t: now })
		}
		if (out.length > max) {
			out.sort((a, b) => entryScore(b, now) - entryScore(a, now) || b.t - a.t)
			out.length = max
		}
		return out
	}

	/** New history without path and what is below it. */
	function forgetVisit(list, path) {
		return cleanHistory(list).filter((e) => e.p !== path && !e.p.startsWith(path + '/'))
	}

	/** Most recently opened first, without `here`. */
	function recentEntries(list, here, max) {
		return cleanHistory(list)
			.filter((e) => e.p !== here)
			.sort((a, b) => b.t - a.t)
			.slice(0, max)
	}

	/** Frecency score per folder path: its own visits plus half of the visits below it. */
	function frecencyScores(list, now) {
		const scores = new Map()
		for (const e of cleanHistory(list)) {
			const own = entryScore(e, now)
			scores.set(e.p, (scores.get(e.p) || 0) + own)
			for (let parent = parentOf(e.p); parent !== '/'; parent = parentOf(parent)) {
				scores.set(parent, (scores.get(parent) || 0) + own / 2)
			}
		}
		return scores
	}

	/** Stable sort by score, highest first; items without a score keep their order at the end. */
	function rankByScores(items, scores) {
		if (items.length < 2) {
			return items
		}
		return items
			.map((f, i) => ({ f, i, score: scores.get(f.path) || 0 }))
			.sort((a, b) => b.score - a.score || a.i - b.i)
			.map((x) => x.f)
	}

	// ---------------------------------------------------------------- listing cache

	/**
	 * Folder listings for the browser session (sessionStorage): dir -> child folders, or null when
	 * dir does not exist. get() returns {folders, stale}: a stale listing is still served at once,
	 * and the caller refreshes it in the background. Least recently used listings go first.
	 * @param {{storage?: Storage|null, key: string, freshMs: number, maxAgeMs: number, maxEntries: number, now?: () => number}} options
	 */
	function createListingCache({ storage = null, key, freshMs, maxAgeMs, maxEntries, now = () => Date.now() }) {
		/** dir -> {t: fetched (ms), f: [[name, fileid]] | null} in least recently used order */
		const entries = new Map()

		try {
			const saved = JSON.parse(storage?.getItem(key) || 'null')
			if (saved && saved.v === 1 && Array.isArray(saved.e)) {
				for (const [dir, t, f] of saved.e) {
					if (typeof dir === 'string' && typeof t === 'number' && (f === null || Array.isArray(f))) {
						entries.set(dir, { t, f })
					}
				}
			}
		} catch (e) {
			// unreadable: start empty
		}

		function persist() {
			if (!storage) {
				return
			}
			const write = () => storage.setItem(key, JSON.stringify({ v: 1, e: [...entries].map(([dir, x]) => [dir, x.t, x.f]) }))
			try {
				write()
			} catch (e) {
				// Storage full: keep the newer half and try once more; the cache is optional.
				for (const dir of [...entries.keys()].slice(0, Math.ceil(entries.size / 2))) {
					entries.delete(dir)
				}
				try {
					write()
				} catch (e2) {
					// give up quietly
				}
			}
		}

		const expand = (dir, f) => (f === null ? null : f.map(([name, fileid]) => ({ path: joinPath(dir, name), name, isDir: true, fileid })))

		return {
			/** @return {null | {folders: null | Array<{path, name, isDir, fileid}>, stale: boolean}} */
			get(dir) {
				const x = entries.get(dir)
				if (!x) {
					return null
				}
				const age = now() - x.t
				if (age > maxAgeMs || age < 0) {
					entries.delete(dir)
					return null
				}
				entries.delete(dir)
				entries.set(dir, x)
				return { folders: expand(dir, x.f), stale: age >= freshMs }
			},
			/** Store a listing; returns true when it differs from what was cached. */
			set(dir, folders) {
				const f = folders === null ? null : folders.map((folder) => [folder.name, folder.fileid ?? null])
				const previous = entries.get(dir)
				const changed = !previous || JSON.stringify(previous.f) !== JSON.stringify(f)
				entries.delete(dir)
				entries.set(dir, { t: now(), f })
				while (entries.size > maxEntries) {
					entries.delete(entries.keys().next().value)
				}
				persist()
				return changed
			},
			delete(dir) {
				if (entries.delete(dir)) {
					persist()
				}
			},
			clear() {
				entries.clear()
				try {
					storage?.removeItem(key)
				} catch (e) {
					// ignore
				}
			},
			get size() {
				return entries.size
			},
		}
	}

	window.GotoPathCore = Object.freeze({
		stripQuotes,
		normalizePath,
		isRelativeInput,
		joinPath,
		parentOf,
		baseName,
		encodePath,
		linkTarget,
		cleanInput,
		splitForCompletion,
		foldCase,
		fold,
		pickFolder,
		compareNames,
		matchFolders,
		cleanHistory,
		ageWeight,
		addVisit,
		forgetVisit,
		recentEntries,
		frecencyScores,
		rankByScores,
		createListingCache,
	})
})()
