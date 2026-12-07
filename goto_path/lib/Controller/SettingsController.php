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

	/**
	 * Admins only (no NoAdminRequired). Saves the path mappings; reset=true restores the defaults.
	 */
	public function setMappings(string $mappings = '', bool $reset = false): JSONResponse {
		if ($reset) {
			$this->config->deleteAppValue(Application::APP_ID, Application::KEY_MAPPINGS);
			return new JSONResponse(['mappings' => Application::getMappingsText($this->config)]);
		}
		$parsed = Application::parseMappings($mappings);
		if ($parsed['errors'] !== []) {
			return new JSONResponse(['errors' => $parsed['errors']], Http::STATUS_BAD_REQUEST);
		}
		$text = trim(str_replace(["\r\n", "\r"], "\n", $mappings));
		$this->config->setAppValue(Application::APP_ID, Application::KEY_MAPPINGS, $text === '' ? '' : $text . "\n");
		return new JSONResponse(['mappings' => Application::getMappingsText($this->config)]);
	}

	/**
	 * @NoAdminRequired
	 *
	 * @param string $sort "alpha" or "frecency"
	 */
	#[NoAdminRequired]
	public function setSort(string $sort): JSONResponse {
		$user = $this->userSession->getUser();
		if ($user === null) {
			return new JSONResponse([], Http::STATUS_UNAUTHORIZED);
		}
		if ($sort !== Application::SORT_ALPHA && $sort !== Application::SORT_FRECENCY) {
			return new JSONResponse(['message' => 'Invalid sort order'], Http::STATUS_BAD_REQUEST);
		}
		$this->config->setUserValue($user->getUID(), Application::APP_ID, Application::KEY_SORT, $sort);
		return new JSONResponse(['sort' => $sort]);
	}

	/**
	 * @NoAdminRequired
	 *
	 * @param string $shortcut e.g. "Mod+KeyG", "none" to switch it off, "" to go back to the default
	 */
	#[NoAdminRequired]
	public function setShortcut(string $shortcut): JSONResponse {
		$user = $this->userSession->getUser();
		if ($user === null) {
			return new JSONResponse([], Http::STATUS_UNAUTHORIZED);
		}
		$uid = $user->getUID();
		if ($shortcut === '') {
			$this->config->deleteUserValue($uid, Application::APP_ID, Application::KEY_SHORTCUT);
		} elseif (Application::isValidShortcut($shortcut)) {
			$this->config->setUserValue($uid, Application::APP_ID, Application::KEY_SHORTCUT, $shortcut);
		} else {
			return new JSONResponse(['message' => 'Invalid shortcut'], Http::STATUS_BAD_REQUEST);
		}
		return new JSONResponse(['shortcut' => Application::getShortcut($this->config, $uid)]);
	}
}
