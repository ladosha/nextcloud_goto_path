<?php

declare(strict_types=1);

namespace OCA\GotoPath\Controller;

use OCA\GotoPath\AppInfo\Application;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IConfig;
use OCP\IRequest;
use OCP\IUserSession;

/**
 * Saves the current user's own Go to Path preferences. Logged-in users only (CSRF-checked by the
 * framework); a user can only change their own value.
 */
class SettingsController extends Controller {
	public function __construct(
		IRequest $request,
		private IConfig $config,
		private IUserSession $userSession,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	/**
	 * @NoAdminRequired
	 */
	#[NoAdminRequired]
	public function setSearchRootFolders(bool $enabled): JSONResponse {
		$user = $this->userSession->getUser();
		if ($user === null) {
			return new JSONResponse([], Http::STATUS_UNAUTHORIZED);
		}
		$this->config->setUserValue($user->getUID(), Application::APP_ID, Application::KEY_SEARCH_ROOT_FOLDERS, $enabled ? '1' : '0');
		return new JSONResponse(['enabled' => $enabled]);
	}
}
