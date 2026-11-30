/**
 * Go to Path - personal settings page.
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
	'use strict'

	const t = (text) => (typeof window.t === 'function' ? window.t('goto_path', text) : text)

	function init() {
		const checkbox = document.getElementById('goto-path-search-root-folders')
		const status = document.getElementById('goto-path-settings-status')
		if (!checkbox || checkbox.dataset.gotoPathBound) {
			return
		}
		checkbox.dataset.gotoPathBound = '1'

		checkbox.addEventListener('change', async () => {
			const enabled = checkbox.checked
			checkbox.disabled = true
			status.textContent = t('Saving…')
			try {
				const url = window.OC.generateUrl('/apps/goto_path/settings/search-root-folders')
				const response = await fetch(url, {
					method: 'PUT',
					credentials: 'same-origin',
					headers: {
						'Content-Type': 'application/json',
						requesttoken: window.OC?.requestToken || document.head?.dataset?.requesttoken || '',
					},
					body: JSON.stringify({ enabled }),
				})
				if (!response.ok) {
					throw new Error('HTTP ' + response.status)
				}
				status.textContent = t('Saved')
			} catch (e) {
				console.error('[goto_path] could not save setting', e)
				checkbox.checked = !enabled
				status.textContent = t('Could not save the setting')
			} finally {
				checkbox.disabled = false
			}
		})
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', init)
	} else {
		init()
	}
})()
