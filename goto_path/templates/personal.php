<?php
/** @var array $_ */
/** @var \OCP\IL10N $l */
\OCP\Util::addScript('goto_path', 'shortcut');
\OCP\Util::addScript('goto_path', 'personal');
\OCP\Util::addStyle('goto_path', 'personal');
?>
<div id="goto-path-settings" class="section">
	<h2><?php p($l->t('Go to Path')); ?></h2>
	<p class="settings-hint">
		<?php p($l->t('Click the pencil next to the breadcrumbs in Files, paste or type a path and press Enter to jump there.')); ?>
	</p>

	<p class="goto-path-settings__row">
		<input type="checkbox" class="checkbox" id="goto-path-search-root-folders"
			<?php if ($_['searchRootFolders']) { print_unescaped('checked="checked"'); } ?>>
		<label for="goto-path-search-root-folders">
			<?php p($l->t('If a path is not found, also look for it inside each top-level folder')); ?>
		</label>
	</p>
	<p class="settings-hint goto-path-settings__hint">
		<?php p($l->t('Example: "Vacation Videos\\Summer 2026" also finds "Media/Vacation Videos/Summer 2026". Useful for paths copied from a mapped network drive that does not start at your Nextcloud root.')); ?>
	</p>
	<p class="goto-path-settings__status" id="goto-path-settings-status" role="status" aria-live="polite"></p>

	<h3><?php p($l->t('Suggestions')); ?></h3>
	<div class="goto-path-settings__row goto-path-settings__inline">
		<label for="goto-path-sort"><?php p($l->t('Order')); ?></label>
		<select id="goto-path-sort">
			<option value="alpha"<?php if ($_['sort'] !== 'frecency') { print_unescaped(' selected'); } ?>><?php p($l->t('Alphabetical')); ?></option>
			<option value="frecency"<?php if ($_['sort'] === 'frecency') { print_unescaped(' selected'); } ?>><?php p($l->t('Most used first (often and recently opened folders)')); ?></option>
		</select>
	</div>
	<p class="settings-hint">
		<?php p($l->t('With an empty path (or just "/"), the field lists your recently opened folders. This history is kept only in this browser, never on the server.')); ?>
	</p>
	<div class="goto-path-settings__inline">
		<button type="button" id="goto-path-clear-history"><?php p($l->t('Clear history')); ?></button>
	</div>
	<p class="goto-path-settings__status" id="goto-path-sort-status" role="status" aria-live="polite"></p>

	<h3><?php p($l->t('Keyboard shortcut')); ?></h3>
	<p class="settings-hint">
		<?php p($l->t('Opens the path field in Files. Click the field below and press the keys you want to use.')); ?>
	</p>
	<div class="goto-path-settings__shortcut">
		<label for="goto-path-shortcut"><?php p($l->t('Edit path')); ?></label>
		<input type="text" id="goto-path-shortcut" class="goto-path-settings__recorder" readonly
			autocomplete="off" spellcheck="false"
			data-shortcut="<?php p($_['shortcut']); ?>"
			data-default="<?php p($_['defaultShortcut']); ?>"
			aria-describedby="goto-path-shortcut-status">
		<button type="button" id="goto-path-shortcut-reset"><?php p($l->t('Reset to default')); ?></button>
		<button type="button" id="goto-path-shortcut-disable"><?php p($l->t('Turn off')); ?></button>
	</div>
	<p class="goto-path-settings__status" id="goto-path-shortcut-status" role="status" aria-live="polite"></p>
	<p class="settings-hint goto-path-settings__note" id="goto-path-shortcut-disabled-note" hidden>
		<?php p($l->t('Keyboard shortcuts are turned off in your Accessibility settings, so this shortcut is not used.')); ?>
	</p>
</div>
