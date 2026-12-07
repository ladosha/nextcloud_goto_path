<?php

declare(strict_types=1);

namespace OCA\GotoPath\Settings;

use OCA\GotoPath\AppInfo\Application;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IConfig;
use OCP\IUserSession;
use OCP\Settings\ISettings;

class Personal implements ISettings {
	public function __construct(
		private IConfig $config,
		private IUserSession $userSession,
	) {
	}

	public function getForm(): TemplateResponse {
		$user = $this->userSession->getUser();
		return new TemplateResponse(Application::APP_ID, 'personal', [
			'searchRootFolders' => $user === null || Application::isSearchRootFoldersEnabled($this->config, $user->getUID()),
			'shortcut' => $user === null ? Application::DEFAULT_SHORTCUT : Application::getShortcut($this->config, $user->getUID()),
			'defaultShortcut' => Application::DEFAULT_SHORTCUT,
			'sort' => $user === null ? Application::SORT_ALPHA : Application::getSort($this->config, $user->getUID()),
		], '');
	}

	public function getSection(): string {
		return Application::APP_ID;
	}

	public function getPriority(): int {
		return 50;
	}
}
