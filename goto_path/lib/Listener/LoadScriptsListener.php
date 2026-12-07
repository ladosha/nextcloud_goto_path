<?php

declare(strict_types=1);

namespace OCA\GotoPath\Listener;

use OCA\Files\Event\LoadAdditionalScriptsEvent;
use OCA\GotoPath\AppInfo\Application;
use OCP\AppFramework\Services\IInitialState;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IConfig;
use OCP\IUserSession;
use OCP\Util;

/** @template-implements IEventListener<LoadAdditionalScriptsEvent> */
class LoadScriptsListener implements IEventListener {
	public function __construct(
		private IInitialState $initialState,
		private IConfig $config,
		private IUserSession $userSession,
	) {
	}

	public function handle(Event $event): void {
		if (!$event instanceof LoadAdditionalScriptsEvent) {
			return;
		}
		$user = $this->userSession->getUser();
		$this->initialState->provideInitialState(
			Application::KEY_SEARCH_ROOT_FOLDERS,
			$user === null || Application::isSearchRootFoldersEnabled($this->config, $user->getUID()),
		);
		$this->initialState->provideInitialState(
			Application::KEY_SHORTCUT,
			$user === null ? Application::DEFAULT_SHORTCUT : Application::getShortcut($this->config, $user->getUID()),
		);
		$this->initialState->provideInitialState(
			Application::KEY_SORT,
			$user === null ? Application::SORT_ALPHA : Application::getSort($this->config, $user->getUID()),
		);
		$this->initialState->provideInitialState(Application::KEY_MAPPINGS, Application::getMappings($this->config));
		Util::addStyle(Application::APP_ID, 'goto_path');
		Util::addScript(Application::APP_ID, 'core', 'files');
		Util::addScript(Application::APP_ID, 'mappings', 'files');
		Util::addScript(Application::APP_ID, 'shortcut', 'files');
		Util::addScript(Application::APP_ID, 'goto_path', 'files');
	}
}
