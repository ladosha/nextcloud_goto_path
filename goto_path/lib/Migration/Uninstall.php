<?php

declare(strict_types=1);

namespace OCA\GotoPath\Migration;

use OCA\GotoPath\AppInfo\Application;
use OCP\IConfig;
use OCP\Migration\IOutput;
use OCP\Migration\IRepairStep;

/**
 * Removes the stored user preferences. Nextcloud runs this whenever the app is disabled or removed
 * (not with `occ app:remove --keep-data`).
 */
class Uninstall implements IRepairStep {
	public function __construct(
		private IConfig $config,
	) {
	}

	public function getName(): string {
		return 'Remove Go to Path preferences';
	}

	public function run(IOutput $output): void {
		$this->config->deleteAppFromAllUsers(Application::APP_ID);
		$this->config->deleteAppValue(Application::APP_ID, Application::KEY_MAPPINGS);
	}
}
