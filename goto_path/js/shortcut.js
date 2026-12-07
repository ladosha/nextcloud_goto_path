/**
 * Go to Path - keyboard shortcut helpers, shared by the Files page and the personal settings page.
 *
 * A shortcut is stored as a string like "Mod+Shift+KeyG":
 * - modifiers in this order: Mod (Ctrl, or Cmd on macOS), Ctrl (the Control key on macOS), Alt, Shift
 * - then the physical key as KeyboardEvent.code, so it works with any keyboard layout
 *   (on a Cyrillic layout Ctrl+G gives e.key === 'п' but still e.code === 'KeyG').
 * "none" means switched off.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
	'use strict'

	if (window.GotoPathShortcut) {
		return
	}

	const APP_ID = 'goto_path'
	const DEFAULT = 'Mod+KeyG'
	const NONE = 'none'
	const MODIFIERS = ['Mod', 'Ctrl', 'Alt', 'Shift']

	const t = (text, vars) => (typeof window.t === 'function'
		? window.t(APP_ID, text, vars)
		: text.replace(/{(\w+)}/g, (m, key) => (vars && key in vars ? String(vars[key]) : m)))

	const isMac = (() => {
		const platform = navigator.userAgentData?.platform || navigator.platform || ''
		return /mac|iphone|ipad|ipod/i.test(platform)
	})()

	const CODE_RE = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-9]|2[0-4])|Numpad[A-Za-z0-9]+|Arrow(Up|Down|Left|Right)|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|IntlBackslash|Semicolon|Quote|Comma|Period|Slash|Space|Home|End|PageUp|PageDown|Insert|Delete|Backspace|Enter|Escape|Tab)$/
	const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$|^(CapsLock|NumLock|ScrollLock|Fn|FnLock|AltGraph)$/

	const KEY_LABELS = {
		Backquote: '`',
		Minus: '-',
		Equal: '=',
		BracketLeft: '[',
		BracketRight: ']',
		Backslash: '\\',
		IntlBackslash: '\\',
		Semicolon: ';',
		Quote: '\'',
		Comma: ',',
		Period: '.',
		Slash: '/',
		ArrowUp: '↑',
		ArrowDown: '↓',
		ArrowLeft: '←',
		ArrowRight: '→',
		Escape: 'Esc',
		PageUp: 'Page Up',
		PageDown: 'Page Down',
	}

	/** @return {null | {mod: boolean, ctrl: boolean, alt: boolean, shift: boolean, code: string}} null when off or malformed */
	function parse(value) {
		const s = String(value ?? '')
		if (s === '' || s === NONE) {
			return null
		}
		const parts = s.split('+')
		const code = parts.pop()
		if (!CODE_RE.test(code)) {
			return null
		}
		const sc = { mod: false, ctrl: false, alt: false, shift: false, code }
		let last = -1
		for (const part of parts) {
			const i = MODIFIERS.indexOf(part)
			if (i <= last) {
				return null
			}
			last = i
			sc[part.toLowerCase()] = true
		}
		return sc
	}

	function serialize(sc) {
		if (!sc) {
			return NONE
		}
		return MODIFIERS.filter((m) => sc[m.toLowerCase()]).concat(sc.code).join('+')
	}

	/** Ctrl, Cmd or Alt held: the shortcut cannot be typed as text. */
	const hasCommandModifier = (sc) => !!(sc && (sc.mod || sc.ctrl || sc.alt))

	/** Shortcut for this key event, or null for a lone modifier / unsupported key / Windows key. */
	function fromEvent(e) {
		if (!e.code || MODIFIER_CODES.test(e.code) || !CODE_RE.test(e.code)) {
			return null
		}
		if (!isMac && e.metaKey) {
			// The Windows / Super key belongs to the operating system.
			return null
		}
		return {
			mod: isMac ? e.metaKey : e.ctrlKey,
			ctrl: isMac ? e.ctrlKey : false,
			alt: e.altKey,
			shift: e.shiftKey,
			code: e.code,
		}
	}

	function matches(sc, e) {
		if (!sc || e.code !== sc.code) {
			return false
		}
		// AltGr arrives as Ctrl+Alt on Windows; it is for typing characters, not shortcuts.
		if (typeof e.getModifierState === 'function' && e.getModifierState('AltGraph')) {
			return false
		}
		if (isMac) {
			return e.metaKey === sc.mod && e.ctrlKey === sc.ctrl && e.altKey === sc.alt && e.shiftKey === sc.shift
		}
		return !e.metaKey && e.ctrlKey === (sc.mod || sc.ctrl) && e.altKey === sc.alt && e.shiftKey === sc.shift
	}

	/** Optional keyboard layout map (Chromium), used only to label punctuation keys as printed on the user's keyboard. */
	let layoutMap = null
	try {
		navigator.keyboard?.getLayoutMap?.().then((map) => { layoutMap = map }).catch(() => {})
	} catch (e) {
		// not available
	}

	function keyLabel(code) {
		let m = code.match(/^Key([A-Z])$/)
		if (m) {
			return m[1]
		}
		m = code.match(/^Digit([0-9])$/)
		if (m) {
			return m[1]
		}
		if (/^F[0-9]+$/.test(code)) {
			return code
		}
		m = code.match(/^Numpad(.+)$/)
		if (m) {
			return 'Num ' + ({ Add: '+', Subtract: '-', Multiply: '*', Divide: '/', Decimal: '.' }[m[1]] || m[1])
		}
		const fromLayout = layoutMap?.get?.(code)
		if (fromLayout && fromLayout.length === 1 && !/\p{L}/u.test(fromLayout) && !/\s/.test(fromLayout)) {
			return fromLayout
		}
		return KEY_LABELS[code] || code
	}

	/** Human-readable: "Ctrl+Shift+G", or "⌃⌥⇧⌘G" on macOS. */
	function format(sc) {
		if (!sc) {
			return ''
		}
		const key = keyLabel(sc.code)
		if (isMac) {
			return (sc.ctrl ? '⌃' : '') + (sc.alt ? '⌥' : '') + (sc.shift ? '⇧' : '') + (sc.mod ? '⌘' : '') + key
		}
		return [sc.mod || sc.ctrl ? 'Ctrl' : null, sc.alt ? 'Alt' : null, sc.shift ? 'Shift' : null, key].filter(Boolean).join('+')
	}

	/** Value for the aria-keyshortcuts attribute ("Control+G", "Meta+G"). */
	function ariaKeyShortcuts(sc) {
		if (!sc) {
			return ''
		}
		const key = /^Key[A-Z]$|^Digit[0-9]$/.test(sc.code) ? sc.code.slice(-1) : (KEY_LABELS[sc.code] && KEY_LABELS[sc.code].length === 1 ? KEY_LABELS[sc.code] : sc.code)
		const mods = []
		if (isMac ? sc.ctrl : (sc.mod || sc.ctrl)) {
			mods.push('Control')
		}
		if (sc.alt) {
			mods.push('Alt')
		}
		if (sc.shift) {
			mods.push('Shift')
		}
		if (isMac && sc.mod) {
			mods.push('Meta')
		}
		return mods.concat(key).join('+')
	}

	const PLAIN_REJECTED = /^(Escape|Tab|Enter|Space|Backspace|Delete|Arrow\w+|Home|End|PageUp|PageDown|Key[A-Z]|Digit[0-9]|Numpad\w+)$/

	/**
	 * Check a shortcut before saving it.
	 * @return {{error?: string, warning?: string}}
	 */
	function check(sc) {
		if (!sc) {
			return { error: t('This key cannot be used as a shortcut.') }
		}
		const { mod, ctrl, alt, shift, code } = sc
		const command = mod || ctrl || alt
		const only = (m) => ['mod', 'ctrl', 'alt', 'shift'].every((k) => !!sc[k] === m.includes(k))
		if (!command) {
			if (PLAIN_REJECTED.test(code)) {
				return { error: t('Add Ctrl, Alt or Cmd to this key: on its own it is needed for typing and moving around.') }
			}
		}
		// Combinations the browser or the operating system keeps for itself.
		const reserved = (mod && !ctrl && !alt && /^(KeyT|KeyN|KeyW|Tab|PageUp|PageDown|KeyQ)$/.test(code))
			|| (!isMac && only('mod') && code === 'F4')
			|| (alt && !mod && !ctrl && (code === 'Tab' || code === 'F4'))
			|| (mod && shift && code === 'Escape')
			|| (isMac && mod && /^(Space|Tab|KeyH|KeyM)$/.test(code))
		if (reserved) {
			return { error: t('The browser or the operating system keeps {shortcut} for itself, so a web page cannot use it.', { shortcut: format(sc) }) }
		}
		const editing = only('mod') && /^(KeyA|KeyC|KeyV|KeyX|KeyZ|KeyY)$/.test(code)
		if (editing) {
			return { warning: t('{shortcut} will no longer select, copy, paste or undo in the Files app.', { shortcut: format(sc) }) }
		}
		if (only('mod') && (code === 'KeyF' || code === 'KeyK')) {
			return { warning: t('{shortcut} is also used to search (in the browser or in Nextcloud); in the Files app it will open Go to Path instead.', { shortcut: format(sc) }) }
		}
		if (only('mod') && code === 'KeyL') {
			return { warning: t('{shortcut} normally moves to the browser address bar; that will not work in the Files app.', { shortcut: format(sc) }) }
		}
		if ((only('mod') && code === 'KeyR') || (!command && code === 'F5')) {
			return { warning: t('{shortcut} normally reloads the page; that will not work in the Files app.', { shortcut: format(sc) }) }
		}
		if (!command && code === 'F2') {
			return { warning: t('F2 renames the selected file in the Files app; it will open Go to Path instead.') }
		}
		return {}
	}

	/** Nextcloud's "Disable all keyboard shortcuts" accessibility setting. */
	function shortcutsDisabledByUser() {
		try {
			if (typeof window.OCP?.Accessibility?.disableKeyboardShortcuts === 'function') {
				return window.OCP.Accessibility.disableKeyboardShortcuts() === true
			}
		} catch (e) {
			// fall through
		}
		try {
			return window.OCP?.InitialState?.loadState?.('theming', 'shortcutsDisabled', false) === true
		} catch (e) {
			return false
		}
	}

	window.GotoPathShortcut = Object.freeze({
		DEFAULT,
		NONE,
		isMac,
		parse,
		serialize,
		fromEvent,
		matches,
		format,
		ariaKeyShortcuts,
		check,
		hasCommandModifier,
		shortcutsDisabledByUser,
	})
})()
