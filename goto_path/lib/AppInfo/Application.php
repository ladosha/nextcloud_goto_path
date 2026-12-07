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

	/**
	 * User preference: keyboard shortcut that opens the path editor in Files, e.g. "Mod+Shift+KeyG"
	 * (modifiers Mod/Ctrl/Alt/Shift in this order, then a KeyboardEvent.code), or "none" when off.
	 * Not stored = the default.
	 */
	public const KEY_SHORTCUT = 'shortcut';
	public const DEFAULT_SHORTCUT = 'Mod+KeyG';
	public const SHORTCUT_NONE = 'none';

	/** User preference: order of folder suggestions, alphabetical (default) or most used first. */
	public const KEY_SORT = 'sort';
	public const SORT_ALPHA = 'alpha';
	public const SORT_FRECENCY = 'frecency';

	/**
	 * Admin setting: path mappings, one rule per line "pasted prefix => Nextcloud folder", for paths
	 * copied outside Nextcloud (sync client folder, old file server, drive mapped to a subfolder).
	 * "*" stands for any characters within one folder name. Lines starting with # are comments.
	 * Not stored = DEFAULT_MAPPINGS.
	 */
	public const KEY_MAPPINGS = 'path_mappings';
	public const DEFAULT_MAPPINGS = "# Desktop sync client folders (Windows, macOS, Linux)\n"
		. 'C:\\Users\\*\\Nextcloud => /' . "\n"
		. "/Users/*/Nextcloud => /\n"
		. "/Users/*/Library/CloudStorage/Nextcloud-* => /\n"
		. "/home/*/Nextcloud => /\n";
	public const MAX_MAPPINGS = 100;
	private const MAX_MAPPING_LENGTH = 500;
	private const NOT_SET = "\0";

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

	public static function getShortcut(IConfig $config, string $uid): string {
		$value = $config->getUserValue($uid, self::APP_ID, self::KEY_SHORTCUT, self::DEFAULT_SHORTCUT);
		return self::isValidShortcut($value) ? $value : self::DEFAULT_SHORTCUT;
	}

	public static function getSort(IConfig $config, string $uid): string {
		return $config->getUserValue($uid, self::APP_ID, self::KEY_SORT, self::SORT_ALPHA) === self::SORT_FRECENCY
			? self::SORT_FRECENCY
			: self::SORT_ALPHA;
	}

	public static function getMappingsText(IConfig $config): string {
		$value = $config->getAppValue(self::APP_ID, self::KEY_MAPPINGS, self::NOT_SET);
		return $value === self::NOT_SET ? self::DEFAULT_MAPPINGS : $value;
	}

	/** @return list<array{0: string, 1: string}> [pasted prefix, Nextcloud folder] */
	public static function getMappings(IConfig $config): array {
		return self::parseMappings(self::getMappingsText($config))['rules'];
	}

	/**
	 * Same rules as parse() in js/mappings.js.
	 *
	 * @return array{rules: list<array{0: string, 1: string}>, errors: list<array{line: int, message: string}>}
	 */
	public static function parseMappings(string $text): array {
		$rules = [];
		$errors = [];
		foreach (preg_split('/\R/u', $text) ?: [] as $index => $line) {
			$line = trim($line);
			if ($line === '' || str_starts_with($line, '#')) {
				continue;
			}
			$number = $index + 1;
			if (strlen($line) > self::MAX_MAPPING_LENGTH) {
				$errors[] = ['line' => $number, 'message' => 'too long'];
				continue;
			}
			if (preg_match('/^(.*?)\s*(?:=>|->|→)\s*(.*)$/u', $line, $m) !== 1) {
				$errors[] = ['line' => $number, 'message' => 'missing "=>"'];
				continue;
			}
			$from = str_replace('\\', '/', trim($m[1]));
			$to = '/' . trim(str_replace('\\', '/', trim($m[2])), '/');
			// The prefix must name something: not empty, not only slashes and wildcards.
			if (preg_match('#[^/*]#', $from) !== 1) {
				$errors[] = ['line' => $number, 'message' => 'the pasted prefix is empty'];
				continue;
			}
			if (preg_match('#(^|/)\.\.?(/|$)#', $to) === 1) {
				$errors[] = ['line' => $number, 'message' => 'the Nextcloud folder cannot contain . or ..'];
				continue;
			}
			$rules[] = [trim($m[1]), $to];
		}
		if (count($rules) > self::MAX_MAPPINGS) {
			$errors[] = ['line' => 0, 'message' => 'more than ' . self::MAX_MAPPINGS . ' rules'];
		}
		return ['rules' => $rules, 'errors' => $errors];
	}

	/** Shape check only; which keys make sense is checked in the browser (js/shortcut.js). */
	public static function isValidShortcut(string $value): bool {
		return $value === self::SHORTCUT_NONE
			|| preg_match('/^(Mod\+)?(Ctrl\+)?(Alt\+)?(Shift\+)?[A-Z][A-Za-z0-9]{1,19}$/', $value) === 1;
	}
}
