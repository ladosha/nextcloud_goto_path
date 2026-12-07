/**
 * Go to Path - personal settings page.
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
	'use strict'

	const t = (text, vars) => (typeof window.t === 'function'
		? window.t('goto_path', text, vars)
		: text.replace(/{(\w+)}/g, (m, key) => (vars && key in vars ? String(vars[key]) : m)))

	async function save(path, body) {
		const url = window.OC.generateUrl('/apps/goto_path/settings/' + path)
		const response = await fetch(url, {
			method: 'PUT',
			credentials: 'same-origin',
			headers: {
				'Content-Type': 'application/json',
				requesttoken: window.OC?.requestToken || document.head?.dataset?.requesttoken || '',
			},
			body: JSON.stringify(body),
		})
		if (!response.ok) {
			throw new Error('HTTP ' + response.status)
		}
		return response.json()
	}

	function setStatus(el, text, kind = '') {
		el.textContent = text
		el.classList.toggle('goto-path-settings__status--warning', kind === 'warning')
		el.classList.toggle('goto-path-settings__status--error', kind === 'error')
	}

	function initSearchRootFolders() {
		const checkbox = document.getElementById('goto-path-search-root-folders')
		const status = document.getElementById('goto-path-settings-status')
		if (!checkbox || checkbox.dataset.gotoPathBound) {
			return
		}
		checkbox.dataset.gotoPathBound = '1'

		checkbox.addEventListener('change', async () => {
			const enabled = checkbox.checked
			checkbox.disabled = true
			setStatus(status, t('Saving…'))
			try {
				await save('search-root-folders', { enabled })
				setStatus(status, t('Saved'))
			} catch (e) {
				console.error('[goto_path] could not save setting', e)
				checkbox.checked = !enabled
				setStatus(status, t('Could not save the setting'), 'error')
			} finally {
				checkbox.disabled = false
			}
		})
	}

	function initShortcut() {
		const lib = window.GotoPathShortcut
		const input = document.getElementById('goto-path-shortcut')
		const reset = document.getElementById('goto-path-shortcut-reset')
		const disable = document.getElementById('goto-path-shortcut-disable')
		const status = document.getElementById('goto-path-shortcut-status')
		const note = document.getElementById('goto-path-shortcut-disabled-note')
		if (!lib || !input || input.dataset.gotoPathBound) {
			return
		}
		input.dataset.gotoPathBound = '1'
		if (note) {
			note.hidden = !lib.shortcutsDisabledByUser()
		}

		let recording = false
		let saving = false

		const current = () => lib.parse(input.dataset.shortcut)
		const show = () => {
			input.classList.toggle('goto-path-settings__recorder--recording', recording)
			if (recording) {
				input.value = t('Press keys…')
			} else {
				const sc = current()
				input.value = sc ? lib.format(sc) : t('Off')
			}
		}
		show()

		async function store(value, warning = '') {
			if (saving) {
				return
			}
			saving = true
			reset.disabled = true
			disable.disabled = true
			setStatus(status, t('Saving…'))
			try {
				const result = await save('shortcut', { shortcut: value })
				input.dataset.shortcut = result.shortcut
				recording = false
				show()
				if (warning) {
					setStatus(status, t('Saved. {warning}', { warning }), 'warning')
				} else if (result.shortcut === lib.NONE) {
					setStatus(status, t('Saved. The shortcut is off.'))
				} else {
					setStatus(status, t('Saved. Reload the Files app to use {shortcut}.', { shortcut: lib.format(lib.parse(result.shortcut)) }))
				}
			} catch (e) {
				console.error('[goto_path] could not save shortcut', e)
				setStatus(status, t('Could not save the setting'), 'error')
			} finally {
				saving = false
				reset.disabled = false
				disable.disabled = false
			}
		}

		input.addEventListener('focus', () => {
			recording = true
			show()
			setStatus(status, t('Press the new shortcut, or Esc to cancel.'))
		})
		input.addEventListener('blur', () => {
			recording = false
			show()
			if (!saving && !status.classList.contains('goto-path-settings__status--warning')
				&& status.textContent === t('Press the new shortcut, or Esc to cancel.')) {
				setStatus(status, '')
			}
		})
		input.addEventListener('click', () => {
			if (!recording) {
				recording = true
				show()
			}
		})

		input.addEventListener('keydown', (e) => {
			const plain = !e.ctrlKey && !e.metaKey && !e.altKey
			// Tab and Shift+Tab keep moving focus, so keyboard users can leave the field.
			if (e.key === 'Tab' && plain) {
				return
			}
			e.preventDefault()
			e.stopPropagation()
			if (e.repeat || saving) {
				return
			}
			if (e.key === 'Escape' && plain && !e.shiftKey) {
				input.blur()
				return
			}
			recording = true
			const sc = lib.fromEvent(e)
			if (!sc) {
				if (/^(Control|Shift|Alt|Meta|OS)$/.test(e.key)) {
					// Only modifiers so far: show them while the user looks for the key.
					const mods = []
					if (lib.isMac) {
						mods.push(e.ctrlKey ? '⌃' : '', e.altKey ? '⌥' : '', e.shiftKey ? '⇧' : '', e.metaKey ? '⌘' : '')
						input.value = mods.join('') + '…'
					} else {
						input.value = [e.ctrlKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : ''].filter(Boolean).concat('…').join('+')
					}
				} else if (e.metaKey && !lib.isMac) {
					setStatus(status, t('The Windows key belongs to the operating system; use Ctrl or Alt instead.'), 'error')
				} else {
					setStatus(status, t('This key cannot be used as a shortcut.'), 'error')
				}
				return
			}
			const result = lib.check(sc)
			if (result.error) {
				input.value = lib.format(sc)
				setStatus(status, result.error, 'error')
				return
			}
			store(lib.serialize(sc), result.warning || '')
		})

		input.addEventListener('keyup', () => {
			if (recording && input.value.endsWith('…')) {
				input.value = t('Press keys…')
			}
		})

		reset.addEventListener('click', () => store(''))
		disable.addEventListener('click', () => store(lib.NONE))
	}

	function initSort() {
		const select = document.getElementById('goto-path-sort')
		const clear = document.getElementById('goto-path-clear-history')
		const status = document.getElementById('goto-path-sort-status')
		if (!select || select.dataset.gotoPathBound) {
			return
		}
		select.dataset.gotoPathBound = '1'
		let saved = select.value

		select.addEventListener('change', async () => {
			const sort = select.value
			select.disabled = true
			setStatus(status, t('Saving…'))
			try {
				await save('sort', { sort })
				saved = sort
				setStatus(status, t('Saved'))
			} catch (e) {
				console.error('[goto_path] could not save setting', e)
				select.value = saved
				setStatus(status, t('Could not save the setting'), 'error')
			} finally {
				select.disabled = false
			}
		})

		// The history lives in this browser only (see goto_path.js), so clearing it needs no request.
		clear?.addEventListener('click', () => {
			const uid = window.OC?.getCurrentUser?.()?.uid
			try {
				window.localStorage.removeItem('goto_path.history.' + uid)
				setStatus(status, t('History cleared'))
			} catch (e) {
				setStatus(status, t('Could not clear the history'), 'error')
			}
		})
	}

	function init() {
		initSearchRootFolders()
		initSort()
		initShortcut()
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', init)
	} else {
		init()
	}
	// shortcut.js may run after this script.
	window.addEventListener('load', init)
})()
