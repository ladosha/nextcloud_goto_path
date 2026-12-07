/**
 * Go to Path - path mappings set by the admin (Administration -> Go to Path), shared by the
 * Files page and the admin settings page.
 *
 * A rule "C:\Users\*\Nextcloud => /" turns the pasted "C:\Users\anna\Nextcloud\Documents" into
 * "/Documents". "*" stands for any characters within one folder name; case is ignored; \ and / are
 * the same; the start must end at a folder boundary. The first matching rule wins.
 * parse() follows Application::parseMappings() on the server.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
	'use strict'

	if (window.GotoPathMappings) {
		return
	}

	const MAX_RULES = 100
	const MAX_LENGTH = 500

	/** @return {{rules: Array<[string, string]>, errors: Array<{line: number, message: string}>}} */
	function parse(text) {
		const rules = []
		const errors = []
		String(text ?? '').split(/\r\n|\r|\n/).forEach((raw, index) => {
			const line = raw.trim()
			if (line === '' || line.startsWith('#')) {
				return
			}
			const number = index + 1
			if (line.length > MAX_LENGTH) {
				errors.push({ line: number, message: 'too long' })
				return
			}
			const m = line.match(/^(.*?)\s*(?:=>|->|→)\s*(.*)$/u)
			if (!m) {
				errors.push({ line: number, message: 'missing "=>"' })
				return
			}
			const from = m[1].trim().replace(/\\/g, '/')
			const to = '/' + m[2].trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
			if (!/[^/*]/.test(from)) {
				errors.push({ line: number, message: 'the pasted prefix is empty' })
				return
			}
			if (/(^|\/)\.\.?(\/|$)/.test(to)) {
				errors.push({ line: number, message: 'the Nextcloud folder cannot contain . or ..' })
				return
			}
			rules.push([m[1].trim(), to])
		})
		if (rules.length > MAX_RULES) {
			errors.push({ line: 0, message: 'more than ' + MAX_RULES + ' rules' })
		}
		return { rules, errors }
	}

	const escapeRegExp = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')

	/** Rules as [pasted start, Nextcloud folder] pairs -> matchers. Invalid ones are dropped. */
	function compile(rules) {
		const out = []
		for (const rule of Array.isArray(rules) ? rules : []) {
			if (!Array.isArray(rule) || typeof rule[0] !== 'string' || typeof rule[1] !== 'string') {
				continue
			}
			// "\\server\share\" -> "//server/share"; keep the leading slashes, drop trailing ones.
			const from = rule[0].trim().replace(/\\/g, '/').normalize('NFC').replace(/(.)\/+$/, '$1')
			if (!/[^/*]/.test(from)) {
				continue
			}
			const pattern = from.split('*').map(escapeRegExp).join('[^/]*')
			try {
				out.push({
					re: new RegExp('^' + pattern + '(?=/|$)', 'iu'),
					to: rule[1],
					source: rule[0].trim(),
					// Per folder name, for startsRule(): [whole-name pattern, literal text before any "*"]
					segments: from.split('/').map((seg) => [
						new RegExp('^' + seg.split('*').map(escapeRegExp).join('[^/]*') + '$', 'iu'),
						seg.split('*')[0].toLocaleLowerCase(),
						seg.includes('*'),
					]),
				})
			} catch (e) {
				// skip a rule the browser cannot turn into a pattern
			}
		}
		return out
	}

	/**
	 * Apply the first matching rule to a path that already uses "/" (backslashes converted).
	 * @return {string|null} the Nextcloud path, or null when no rule matches
	 */
	function apply(path, compiled) {
		const s = String(path ?? '').normalize('NFC')
		for (const rule of compiled) {
			const m = s.match(rule.re)
			if (m) {
				const rest = s.slice(m[0].length)
				return (rule.to.replace(/\/+$/, '') + rest) || '/'
			}
		}
		return null
	}

	/**
	 * The rule whose start the path is still being typed towards (e.g. "C:/Users/anna/Nextc" for
	 * "C:\Users\*\Nextcloud"), so the field can say "keep typing" instead of "not found".
	 * Only for paths that do not match a rule yet (see apply()).
	 * @return {string|null} the rule's pasted start as the admin wrote it
	 */
	function startsRule(path, compiled) {
		const typed = String(path ?? '').normalize('NFC').split('/')
		for (const rule of compiled) {
			const segs = rule.segments
			if (!segs || typed.length > segs.length) {
				continue
			}
			const last = typed.length - 1
			let ok = true
			for (let i = 0; ok && i < last; i++) {
				ok = segs[i][0].test(typed[i])
			}
			if (ok) {
				// The name being typed: a prefix of the rule's name (up to any "*", which accepts anything after it).
				const t = typed[last].toLocaleLowerCase()
				const [, literal, wildcard] = segs[last]
				ok = literal.startsWith(t) || (wildcard && t.startsWith(literal))
			}
			if (ok && !(typed.length === segs.length && segs[last][0].test(typed[last]))) {
				return rule.source
			}
		}
		return null
	}

	window.GotoPathMappings = Object.freeze({ parse, compile, apply, startsRule })
})()
