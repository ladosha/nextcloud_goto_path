<?php
/** @var array $_ */
/** @var \OCP\IL10N $l */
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
</div>
