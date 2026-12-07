// Loads the app's browser scripts (goto_path/js/*.js) into a sandbox with a minimal `window`,
// so their pure parts can be unit-tested with Node's built-in test runner:
//   node --test tests/unit/*.test.js
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const JS_DIR = path.join(__dirname, '..', '..', 'goto_path', 'js')

/**
 * @param {string[]} files script names, e.g. ['core.js']
 * @param {{platform?: string}} options navigator.platform ('MacIntel' for macOS behaviour)
 * @return {object} the sandbox's window (window.GotoPathCore, ...)
 */
function load(files, { platform = 'Win32' } = {}) {
	const window = { location: { origin: 'https://cloud.example.com' } }
	const context = vm.createContext({ window, navigator: { platform }, URL, URLSearchParams, console })
	for (const file of files) {
		vm.runInContext(fs.readFileSync(path.join(JS_DIR, file), 'utf8'), context, { filename: file })
	}
	return window
}

/** Values from the sandbox have its own Array/Object prototypes; compare plain copies. */
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

/** In-memory Storage (localStorage/sessionStorage) with an optional size limit. */
function memoryStorage(limit = Infinity) {
	const data = new Map()
	return {
		getItem: (k) => (data.has(k) ? data.get(k) : null),
		setItem(k, v) {
			if (String(v).length > limit) {
				const error = new Error('QuotaExceededError')
				error.name = 'QuotaExceededError'
				throw error
			}
			data.set(k, String(v))
		},
		removeItem: (k) => data.delete(k),
		get size() {
			return data.size
		},
	}
}

/** deepEqual on plain copies (sandbox values have other prototypes). */
const eq = (actual, expected, message) => require('node:assert/strict').deepEqual(plain(actual), plain(expected), message)

module.exports = { load, plain, eq, memoryStorage }
