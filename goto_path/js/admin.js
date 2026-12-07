/**
 * Go to Path - admin settings page (path mappings).
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
	'use strict'

	const t = (text, vars) => (typeof window.t === 'function'
		? window.t('goto_path', text, vars)
		: text.replace(/{(\w+)}/g, (m, key) => (vars && key in vars ? String(vars[key]) : m)))

	function setStatus(el, text, kind = '') {
		el.textContent = text
		el.classList.toggle('goto-path-settings__status--warning', kind === 'warning')
		el.classList.toggle('goto-path-settings__status--error', kind === 'error')
	}

	const describeErrors = (errors) => errors
		.map((e) => (e.line ? t('Line {line}: {message}', { line: e.line, message: e.message }) : e.message))
		.join('; ')

	function init() {
		const lib = window.GotoPathMappings
		const textarea = document.getElementById('goto-path-mappings')
		const saveButton = document.getElementById('goto-path-mappings-save')
		const resetButton = document.getElementById('goto-path-mappings-reset')
		const status = document.getElementById('goto-path-mappings-status')
		const tryInput = document.getElementById('goto-path-mappings-try')
		const result = document.getElementById('goto-path-mappings-result')
		if (!lib || !textarea || textarea.dataset.gotoPathBound) {
			return
		}
		textarea.dataset.gotoPathBound = '1'

		/** Preview what the Files page would make of the pasted path, with the rules as typed now. */
		function preview() {
			const value = tryInput.value.trim().replace(/^(["'])(.*)\1$/s, '$2').trim()
			if (!value) {
				setStatus(result, '')
				return
			}
			const parsed = lib.parse(textarea.value)
			const path = value.replace(/\\/g, '/')
			const mapped = lib.apply(path, lib.compile(parsed.rules))
			if (mapped !== null) {
				setStatus(result, t('Opens {path}', { path: mapped }))
			} else if (/^[a-zA-Z]:(\/|$)/.test(path)) {
				setStatus(result, t('No rule matches; the drive letter is dropped: {path}', { path: path.slice(2) || '/' }))
			} else {
				setStatus(result, t('No rule matches; used as it is: {path}', { path }), 'warning')
			}
		}

		async function send(body) {
			saveButton.disabled = true
			resetButton.disabled = true
			setStatus(status, t('Saving…'))
			try {
				const response = await fetch(window.OC.generateUrl('/apps/goto_path/settings/admin/mappings'), {
					method: 'PUT',
					credentials: 'same-origin',
					headers: {
						'Content-Type': 'application/json',
						requesttoken: window.OC?.requestToken || document.head?.dataset?.requesttoken || '',
					},
					body: JSON.stringify(body),
				})
				const data = await response.json().catch(() => ({}))
				if (response.status === 400 && Array.isArray(data.errors)) {
					setStatus(status, t('Not saved. {errors}', { errors: describeErrors(data.errors) }), 'error')
					return
				}
				if (!response.ok) {
					throw new Error('HTTP ' + response.status)
				}
				textarea.value = data.mappings ?? textarea.value
				setStatus(status, t('Saved. Users get the new rules when they reload the Files app.'))
				preview()
			} catch (e) {
				console.error('[goto_path] could not save path mappings', e)
				setStatus(status, t('Could not save the setting'), 'error')
			} finally {
				saveButton.disabled = false
				resetButton.disabled = false
			}
		}

		saveButton.addEventListener('click', () => {
			const parsed = lib.parse(textarea.value)
			if (parsed.errors.length) {
				setStatus(status, t('Not saved. {errors}', { errors: describeErrors(parsed.errors) }), 'error')
				return
			}
			send({ mappings: textarea.value })
		})
		resetButton.addEventListener('click', () => send({ reset: true }))
		textarea.addEventListener('input', preview)
		tryInput.addEventListener('input', preview)
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', init)
	} else {
		init()
	}
	// mappings.js may run after this script.
	window.addEventListener('load', init)
})()
