<?php

declare(strict_types=1);

return [
	'routes' => [
		['name' => 'settings#setSearchRootFolders', 'url' => '/settings/search-root-folders', 'verb' => 'PUT'],
		['name' => 'settings#setShortcut', 'url' => '/settings/shortcut', 'verb' => 'PUT'],
		['name' => 'settings#setSort', 'url' => '/settings/sort', 'verb' => 'PUT'],
		['name' => 'settings#setMappings', 'url' => '/settings/admin/mappings', 'verb' => 'PUT'],
	],
];
