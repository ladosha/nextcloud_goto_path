<?php

declare(strict_types=1);

namespace OCA\GotoPath\AppInfo;

use OCA\Files\Event\LoadAdditionalScriptsEvent;
use OCA\GotoPath\Listener\LoadScriptsListener;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
use OCP\IConfig;

class Application extends App implements IBootstrap {
	public const APP_ID = 'goto_path';

	/** User preference: also look for unresolved paths inside each top-level folder ('1' = on, default). */
	public const KEY_SEARCH_ROOT_FOLDERS = 'search_root_folders';

	public function __construct() {
		parent::__construct(self::APP_ID);
	}

	public function register(IRegistrationContext $context): void {
		$context->registerEventListener(LoadAdditionalScriptsEvent::class, LoadScriptsListener::class);
	}

	public function boot(IBootContext $context): void {
	}

	public static function isSearchRootFoldersEnabled(IConfig $config, string $uid): bool {
		return $config->getUserValue($uid, self::APP_ID, self::KEY_SEARCH_ROOT_FOLDERS, '1') !== '0';
	}
}
