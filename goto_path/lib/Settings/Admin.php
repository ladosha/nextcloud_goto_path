<?php

declare(strict_types=1);

namespace OCA\GotoPath\Settings;

use OCA\GotoPath\AppInfo\Application;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IConfig;
use OCP\Settings\ISettings;

/** Administration -> Go to Path: path mappings for all users. */
class Admin implements ISettings {
	public function __construct(
		private IConfig $config,
	) {
	}

	public function getForm(): TemplateResponse {
		return new TemplateResponse(Application::APP_ID, 'admin', [
			'mappings' => Application::getMappingsText($this->config),
			'defaultMappings' => Application::DEFAULT_MAPPINGS,
		], '');
	}

	public function getSection(): string {
		return Application::APP_ID;
	}

	public function getPriority(): int {
		return 50;
	}
}
