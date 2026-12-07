'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { load, plain, eq, memoryStorage } = require('./load.js')

const C = load(['core.js']).GotoPathCore
const ORIGIN = 'https://cloud.example.com'
const clean = (raw, mapPath = null) => C.cleanInput(raw, { origin: ORIGIN, mapPath })
const folders = (dir, ...names) => names.map((name) => ({ path: C.joinPath(dir, name), name, isDir: true, fileid: null }))

test('normalizePath: absolute, relative, dots and slashes', () => {
	assert.equal(C.normalizePath('Documents/Work', '/x'), '/Documents/Work')
	assert.equal(C.normalizePath('/Documents//Work/', '/x'), '/Documents/Work')
	assert.equal(C.normalizePath('a/./b/../c', '/'), '/a/c')
	assert.equal(C.normalizePath('./Sub', '/Documents'), '/Documents/Sub')
	assert.equal(C.normalizePath('../Beta', '/Projects/Alpha'), '/Projects/Beta')
	assert.equal(C.normalizePath('../../../..', '/a/b'), '/')
	assert.equal(C.normalizePath('', '/a'), '/')
	assert.equal(C.normalizePath('..\\Up', '/a/b'), '/a/Up')
	assert.equal(C.normalizePath(null, '/'), '/')
})

test('joinPath, parentOf, baseName, encodePath', () => {
	assert.equal(C.joinPath('/', 'a'), '/a')
	assert.equal(C.joinPath('/a', 'b'), '/a/b')
	assert.equal(C.parentOf('/a/b'), '/a')
	assert.equal(C.parentOf('/a'), '/')
	assert.equal(C.parentOf('/'), '/')
	assert.equal(C.baseName('/a/b c'), 'b c')
	assert.equal(C.encodePath('/Q&A #1 (50% off)+/a%20b'), '/Q%26A%20%231%20(50%25%20off)%2B/a%2520b')
})

test('stripQuotes: matching quotes only', () => {
	assert.equal(C.stripQuotes('  "C:\\Data"  '), 'C:\\Data')
	assert.equal(C.stripQuotes("'It's [draft]'"), "It's [draft]")
	assert.equal(C.stripQuotes('"unbalanced\''), '"unbalanced\'')
	assert.equal(C.stripQuotes('"'), '"')
})

test('cleanInput: Windows paths, drive letters, WebDAV drive paths', () => {
	assert.equal(clean('Documents\\Work\\Projects'), 'Documents/Work/Projects')
	assert.equal(clean('X:\\Documents'), '/Documents')
	assert.equal(clean('x:'), '/')
	assert.equal(clean('"X:\\Folder With Spaces & Ümlauts\\Sub"'), '/Folder With Spaces & Ümlauts/Sub')
	assert.equal(clean('\\\\cloud.example.com@SSL\\DavWWWRoot\\remote.php\\dav\\files\\anna\\Documents'), '/Documents')
	assert.equal(clean('https://cloud.example.com/remote.php/webdav'), '/')
	assert.equal(clean('XY:\\Documents'), 'XY:/Documents')
	assert.equal(clean(''), '/')
})

test('cleanInput: Files URLs', () => {
	assert.equal(clean(ORIGIN + '/apps/files/files?dir=/Music'), '/Music')
	assert.equal(clean(ORIGIN + '/index.php/apps/files/files/12?dir=/Q%26A%20%231'), '/Q&A #1')
	assert.equal(clean('https://other.example.org/apps/files/files/1?dir=/Documents'), '/Documents', 'another address of the same server')
	assert.equal(clean('https://other.example.org/blog?dir=/etc'), 'https://other.example.org/blog?dir=/etc', 'not a Files URL')
	assert.equal(clean('?dir=/Music'), '/Music')
})

test('cleanInput: mappings apply before the drive-letter rule', () => {
	const map = (s) => (/^p:(?=\/|$)/i.test(s) ? '/Projects' + s.slice(2) : null)
	assert.equal(clean('P:\\2026\\Bids', map), '/Projects/2026/Bids')
	assert.equal(clean('X:\\2026', map), '/2026')
	assert.equal(clean('\\\\host@SSL\\DavWWWRoot\\remote.php\\dav\\files\\a\\P:', map), '/P:', 'WebDAV paths are not mapped')
})

test('linkTarget: share links, file ids, and plain URLs', () => {
	eq(plain(C.linkTarget(ORIGIN + '/s/AbC123xyz', ORIGIN)), { share: 'AbC123xyz', sub: '/' })
	eq(plain(C.linkTarget(ORIGIN + '/index.php/s/tok-en_1?dir=/Alpha', ORIGIN)), { share: 'tok-en_1', sub: '/Alpha' })
	eq(plain(C.linkTarget(ORIGIN + '/s/tok?path=%2Fa%2F..%2Fb', ORIGIN)), { share: 'tok', sub: '/b' })
	eq(plain(C.linkTarget(ORIGIN + '/s/tok/download', ORIGIN)), { share: 'tok', sub: '/' })
	eq(plain(C.linkTarget(ORIGIN + '/index.php/f/42', ORIGIN)), { fileid: '42' })
	eq(plain(C.linkTarget(ORIGIN + '/apps/files/files/42', ORIGIN)), { fileid: '42' })
	eq(plain(C.linkTarget(ORIGIN + '/apps/files/favorites/42/', ORIGIN)), { fileid: '42' })
	eq(plain(C.linkTarget(ORIGIN + '/index.php/apps/files/?fileid=7', ORIGIN)), { fileid: '7' })
	assert.equal(C.linkTarget(ORIGIN + '/apps/files/files/42?dir=/Music', ORIGIN), null, '?dir= wins: plain path')
	assert.equal(C.linkTarget('/f/123', ORIGIN), null, 'typed path, not a URL')
	assert.equal(C.linkTarget('Documents/s/abc', ORIGIN), null)
	assert.equal(C.linkTarget('https://example.org/blog/post', ORIGIN), null)
})

test('splitForCompletion', () => {
	const opts = { origin: ORIGIN }
	eq(plain(C.splitForCompletion('Documents\\Wo', '/', opts)), { typedParent: 'Documents/', prefix: 'Wo', parentDir: '/Documents', relative: false })
	eq(plain(C.splitForCompletion('../Be', '/Projects/Alpha', opts)), { typedParent: '../', prefix: 'Be', parentDir: '/Projects', relative: true })
	eq(plain(C.splitForCompletion('Mu', '/x', opts)), { typedParent: '', prefix: 'Mu', parentDir: '/', relative: false })
	eq(plain(C.splitForCompletion('X:\\', '/', opts)), { typedParent: '/', prefix: '', parentDir: '/', relative: false })
})

test('fold: case and accents, NFC and NFD alike', () => {
	assert.equal(C.fold('Résumé'), 'resume')
	assert.equal(C.fold('Re\u0301sume\u0301'), 'resume')
	assert.equal(C.fold('MENÜ'), 'menu')
	assert.equal(C.foldCase('Re\u0301SUME\u0301'), 'résumé')
	assert.notEqual(C.foldCase('Résumé'), C.foldCase('Resume'))
})

test('pickFolder: most exact match first, loose matches only when unique', () => {
	const list = folders('/', 'Resume', 'Résumé', 'Café', 'work', 'Work')
	assert.equal(C.pickFolder(list, 'Resume').name, 'Resume')
	assert.equal(C.pickFolder(list, 'Re\u0301sume\u0301').name, 'Résumé', 'NFD input')
	assert.equal(C.pickFolder(list, 'RÉSUMÉ').name, 'Résumé', 'case only')
	assert.equal(C.pickFolder(list, 'resume').name, 'Resume', 'case-insensitive beats accent-insensitive')
	assert.equal(C.pickFolder(list, 'cafe').name, 'Café', 'accent-insensitive')
	assert.equal(C.pickFolder(list, 'Work').name, 'Work')
	assert.equal(C.pickFolder(list, 'WORK'), null, 'ambiguous ignoring case')
	assert.equal(C.pickFolder(list, 'Nope'), null)
})

test('matchFolders: prefix first, then contains; hidden folders; rank per group', () => {
	const list = folders('/', 'Work', 'Homework', 'Workshop', '.hidden', 'Résumé', 'Other')
	eq(C.matchFolders(list, 'wo').map((f) => f.name), ['Work', 'Workshop', 'Homework'])
	eq(C.matchFolders(list, '').map((f) => f.name), ['Work', 'Homework', 'Workshop', 'Résumé', 'Other'])
	eq(C.matchFolders(list, '.').map((f) => f.name), ['.hidden'])
	eq(C.matchFolders(list, 'resu').map((f) => f.name), ['Résumé'])
	const reverse = (group) => group.slice().reverse()
	eq(C.matchFolders(list, 'wo', reverse).map((f) => f.name), ['Workshop', 'Work', 'Homework'])
})

test('compareNames: natural order, ignoring case', () => {
	const sorted = folders('/', 'Album 10', 'album 2', 'Album 1').sort(C.compareNames).map((f) => f.name)
	eq(sorted, ['Album 1', 'album 2', 'Album 10'])
})

test('history: addVisit counts, caps and ignores the root', () => {
	let list = []
	list = C.addVisit(list, '/a', 1000, 3)
	list = C.addVisit(list, '/a', 2000, 3)
	list = C.addVisit(list, '/', 3000, 3)
	eq(plain(list), [{ p: '/a', n: 2, t: 2000 }])
	list = C.addVisit(list, '/b', 3000, 3)
	list = C.addVisit(list, '/c', 4000, 3)
	list = C.addVisit(list, '/d', 5000, 3)
	assert.equal(list.length, 3)
	assert.ok(list.some((e) => e.p === '/a'), 'most visited survives')
	assert.ok(!list.some((e) => e.p === '/b'), 'oldest single visit goes')
})

test('history: forgetVisit drops the folder and what is below it', () => {
	const list = [{ p: '/a', n: 1, t: 1 }, { p: '/a/b', n: 1, t: 1 }, { p: '/ab', n: 1, t: 1 }]
	eq(C.forgetVisit(list, '/a').map((e) => e.p), ['/ab'])
})

test('history: cleanHistory rejects junk', () => {
	eq(plain(C.cleanHistory([null, { p: 'rel' }, { p: '/' }, { p: '/ok', n: 1, t: 1 }, 5])), [{ p: '/ok', n: 1, t: 1 }])
	eq(plain(C.cleanHistory('nope')), [])
})

test('recentEntries: newest first, without the current folder', () => {
	const list = [{ p: '/a', n: 9, t: 1 }, { p: '/b', n: 1, t: 3 }, { p: '/c', n: 1, t: 2 }]
	eq(C.recentEntries(list, '/b', 10).map((e) => e.p), ['/c', '/a'])
	eq(C.recentEntries(list, null, 2).map((e) => e.p), ['/b', '/c'])
})

test('frecency: age weights, parents get half', () => {
	const day = 86400000
	const now = 100 * day
	assert.equal(C.ageWeight(now, now), 100)
	assert.equal(C.ageWeight(now - 10 * day, now), 70)
	assert.equal(C.ageWeight(now - 20 * day, now), 50)
	assert.equal(C.ageWeight(now - 60 * day, now), 30)
	assert.equal(C.ageWeight(0, now), 10)
	const scores = C.frecencyScores([{ p: '/a/b/c', n: 2, t: now }, { p: '/a', n: 1, t: now - 60 * day }], now)
	assert.equal(scores.get('/a/b/c'), 200)
	assert.equal(scores.get('/a/b'), 100)
	assert.equal(scores.get('/a'), 130)
})

test('rankByScores: stable, unscored keep their order', () => {
	const list = folders('/', 'x', 'y', 'z', 'w')
	const scores = new Map([['/z', 5], ['/y', 5], ['/w', 1]])
	eq(C.rankByScores(list, scores).map((f) => f.name), ['y', 'z', 'w', 'x'])
})

test('listing cache: fresh, stale, expired', () => {
	let clock = 0
	const cache = C.createListingCache({ key: 'k', freshMs: 100, maxAgeMs: 1000, maxEntries: 10, now: () => clock })
	assert.equal(cache.get('/a'), null)
	assert.equal(cache.set('/a', folders('/a', 'x')), true)
	eq(plain(cache.get('/a')), { folders: [{ path: '/a/x', name: 'x', isDir: true, fileid: null }], stale: false })
	clock = 150
	assert.equal(cache.get('/a').stale, true)
	clock = 2000
	assert.equal(cache.get('/a'), null, 'expired')
})

test('listing cache: set reports changes; null listings are cached', () => {
	const cache = C.createListingCache({ key: 'k', freshMs: 100, maxAgeMs: 1000, maxEntries: 10 })
	assert.equal(cache.set('/a', folders('/a', 'x')), true)
	assert.equal(cache.set('/a', folders('/a', 'x')), false)
	assert.equal(cache.set('/a', folders('/a', 'x', 'y')), true)
	assert.equal(cache.set('/gone', null), true)
	eq(plain(cache.get('/gone')), { folders: null, stale: false })
})

test('listing cache: least recently used go first', () => {
	const cache = C.createListingCache({ key: 'k', freshMs: 100, maxAgeMs: 1000, maxEntries: 2 })
	cache.set('/a', [])
	cache.set('/b', [])
	cache.get('/a')
	cache.set('/c', [])
	assert.notEqual(cache.get('/a'), null)
	assert.equal(cache.get('/b'), null)
	assert.notEqual(cache.get('/c'), null)
})

test('listing cache: survives a reload through storage, ignores junk', () => {
	const storage = memoryStorage()
	const options = { storage, key: 'k', freshMs: 100, maxAgeMs: 1e12, maxEntries: 10 }
	C.createListingCache(options).set('/a', folders('/a', 'x'))
	eq(C.createListingCache(options).get('/a').folders.map((f) => f.name), ['x'])
	storage.setItem('k', '{not json')
	assert.equal(C.createListingCache(options).size, 0)
	storage.setItem('k', JSON.stringify({ v: 1, e: [['/ok', 1, []], [5, 'x', 'y']] }))
	assert.equal(C.createListingCache(options).size, 1)
})

test('listing cache: full storage keeps the newer half, never throws', () => {
	const storage = memoryStorage(200)
	const cache = C.createListingCache({ storage, key: 'k', freshMs: 100, maxAgeMs: 1e12, maxEntries: 100 })
	for (let i = 0; i < 20; i++) {
		cache.set('/folder-' + i, folders('/folder-' + i, 'child'))
	}
	assert.ok(cache.size < 20)
	assert.notEqual(cache.get('/folder-19'), null)
	cache.clear()
	assert.equal(storage.getItem('k'), null)
})
