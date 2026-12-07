'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { load, plain, eq } = require('./load.js')

const win = load(['shortcut.js'], { platform: 'Win32' }).GotoPathShortcut
const mac = load(['shortcut.js'], { platform: 'MacIntel' }).GotoPathShortcut

const key = (code, mods = {}) => ({ code, key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods })

test('parse / serialize round trip, canonical order only', () => {
	for (const s of ['Mod+KeyG', 'Mod+Shift+KeyE', 'Ctrl+Alt+Digit1', 'Slash', 'F2', 'Mod+Ctrl+Alt+Shift+ArrowUp']) {
		assert.equal(win.serialize(win.parse(s)), s)
	}
	assert.equal(win.parse('none'), null)
	assert.equal(win.parse(''), null)
	assert.equal(win.parse('Shift+Mod+KeyG'), null, 'wrong order')
	assert.equal(win.parse('Mod+Mod+KeyG'), null, 'twice')
	assert.equal(win.parse('Mod+Banana'), null, 'unknown key')
	assert.equal(win.serialize(null), 'none')
})

test('fromEvent: Ctrl is Mod on Windows, Cmd is Mod on macOS', () => {
	assert.equal(win.serialize(win.fromEvent(key('KeyG', { ctrlKey: true }))), 'Mod+KeyG')
	assert.equal(win.fromEvent(key('KeyG', { metaKey: true })), null, 'Windows key')
	assert.equal(win.fromEvent(key('ControlLeft', { ctrlKey: true })), null, 'lone modifier')
	assert.equal(mac.serialize(mac.fromEvent(key('KeyG', { metaKey: true }))), 'Mod+KeyG')
	assert.equal(mac.serialize(mac.fromEvent(key('KeyG', { ctrlKey: true }))), 'Ctrl+KeyG')
})

test('matches: physical key, exact modifiers, not AltGr', () => {
	const sc = win.parse('Mod+KeyG')
	assert.ok(win.matches(sc, { ...key('KeyG', { ctrlKey: true }), key: 'п' }), 'Cyrillic layout')
	assert.ok(!win.matches(sc, key('KeyG', { ctrlKey: true, shiftKey: true })))
	assert.ok(!win.matches(sc, key('KeyH', { ctrlKey: true })))
	const altGr = { ...key('KeyG', { ctrlKey: true, altKey: true }), getModifierState: (m) => m === 'AltGraph' }
	assert.ok(!win.matches(win.parse('Mod+Alt+KeyG'), altGr))
	assert.ok(mac.matches(mac.parse('Mod+KeyG'), key('KeyG', { metaKey: true })))
	assert.ok(!mac.matches(mac.parse('Mod+KeyG'), key('KeyG', { ctrlKey: true })))
})

test('format and aria-keyshortcuts', () => {
	assert.equal(win.format(win.parse('Mod+Shift+KeyE')), 'Ctrl+Shift+E')
	assert.equal(win.format(win.parse('Slash')), '/')
	assert.equal(win.format(win.parse('Mod+Numpad1')), 'Ctrl+Num 1')
	assert.equal(mac.format(mac.parse('Mod+Ctrl+Alt+Shift+KeyG')), '⌃⌥⇧⌘G')
	assert.equal(win.ariaKeyShortcuts(win.parse('Mod+KeyG')), 'Control+G')
	assert.equal(mac.ariaKeyShortcuts(mac.parse('Mod+KeyG')), 'Meta+G')
})

test('check: reserved combinations are refused', () => {
	for (const s of ['Mod+KeyT', 'Mod+KeyN', 'Mod+KeyW', 'Mod+Shift+KeyT', 'Mod+Tab', 'Mod+PageDown', 'Alt+F4', 'Alt+Tab']) {
		assert.ok(win.check(win.parse(s)).error, s)
	}
	assert.ok(mac.check(mac.parse('Mod+Space')).error)
	assert.ok(mac.check(mac.parse('Mod+KeyH')).error)
})

test('check: keys without Ctrl/Alt/Cmd are refused when they are needed for typing', () => {
	for (const s of ['KeyG', 'Shift+KeyG', 'Digit1', 'Enter', 'Escape', 'Tab', 'ArrowUp', 'Space', 'Delete']) {
		assert.ok(win.check(win.parse(s)).error, s)
	}
	eq(plain(win.check(win.parse('Slash'))), {})
	eq(plain(win.check(win.parse('Mod+KeyG'))), {})
})

test('check: warnings for shortcuts that replace a common one', () => {
	for (const s of ['Mod+KeyC', 'Mod+KeyV', 'Mod+KeyF', 'Mod+KeyK', 'Mod+KeyL', 'Mod+KeyR', 'F5', 'F2']) {
		const result = win.check(win.parse(s))
		assert.ok(result.warning && !result.error, s)
	}
	assert.ok(win.check(null).error)
})

test('hasCommandModifier', () => {
	assert.ok(win.hasCommandModifier(win.parse('Alt+KeyG')))
	assert.ok(!win.hasCommandModifier(win.parse('Shift+Slash')))
	assert.ok(!win.hasCommandModifier(null))
})
