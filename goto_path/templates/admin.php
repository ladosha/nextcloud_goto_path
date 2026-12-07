<?php
/** @var array $_ */
/** @var \OCP\IL10N $l */
\OCP\Util::addScript('goto_path', 'mappings');
\OCP\Util::addScript('goto_path', 'admin');
\OCP\Util::addStyle('goto_path', 'personal');
?>
<div id="goto-path-settings" class="section goto-path-admin">
	<h2><?php p($l->t('Go to Path: path mappings')); ?></h2>
	<p class="settings-hint">
		<?php p($l->t('Paths copied outside Nextcloud often start with a part that does not exist in Nextcloud, such as the desktop sync folder, an old file server or a drive mapped to a team folder. Each rule replaces such a start with the Nextcloud folder it stands for. The rules apply to all users.')); ?>
	</p>
	<p class="settings-hint">
		<?php p($l->t('One rule per line: pasted start => Nextcloud folder. "*" stands for any characters within one folder name, case is ignored, and \\ and / are the same. The first matching rule is used. Lines starting with # are comments.')); ?>
	</p>
	<pre class="goto-path-admin__example">\\fileserver\projects => /Projects
P: => /Projects
C:\Users\*\Nextcloud => /</pre>

	<label for="goto-path-mappings" class="hidden-visually"><?php p($l->t('Path mappings')); ?></label>
	<textarea id="goto-path-mappings" class="goto-path-admin__rules" rows="10" spellcheck="false" autocomplete="off"
		data-default="<?php p($_['defaultMappings']); ?>"><?php p($_['mappings']); ?></textarea>
	<div class="goto-path-settings__inline">
		<button type="button" id="goto-path-mappings-save" class="primary"><?php p($l->t('Save')); ?></button>
		<button type="button" id="goto-path-mappings-reset"><?php p($l->t('Restore defaults')); ?></button>
	</div>
	<p class="goto-path-settings__status" id="goto-path-mappings-status" role="status" aria-live="polite"></p>

	<h3><?php p($l->t('Try it')); ?></h3>
	<div class="goto-path-settings__inline">
		<label for="goto-path-mappings-try"><?php p($l->t('Pasted path')); ?></label>
		<input type="text" id="goto-path-mappings-try" class="goto-path-admin__try" spellcheck="false" autocomplete="off"
			placeholder="C:\Users\anna\Nextcloud\Documents">
	</div>
	<p class="goto-path-settings__status" id="goto-path-mappings-result" aria-live="polite"></p>
</div>
