'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { load, plain, eq } = require('./load.js')

const M = load(['mappings.js']).GotoPathMappings
const map = (text, path) => M.apply(path.replace(/\\/g, '/'), M.compile(M.parse(text).rules))

const DEFAULTS = [
	'# Desktop sync client folders (Windows, macOS, Linux)',
	'C:\\Users\\*\\Nextcloud => /',
	'/Users/*/Nextcloud => /',
	'/Users/*/Library/CloudStorage/Nextcloud-* => /',
	'/home/*/Nextcloud => /',
].join('\n')

test('parse: rules, comments, separators, errors', () => {
	const { rules, errors } = M.parse('# comment\n\n  P: => /Projects  \nQ: -> Team\\Space\\\nR: → /\nbroken line\n* => /x\n/x => ../up')
	eq(plain(rules), [['P:', '/Projects'], ['Q:', '/Team/Space'], ['R:', '/']])
	eq(plain(errors).map((e) => e.line), [6, 7, 8])
})

test('parse: too many rules', () => {
	const text = Array.from({ length: 101 }, (_, i) => `/p${i} => /`).join('\n')
	assert.equal(M.parse(text).errors.length, 1)
})

test('default rules: sync client folders on Windows, macOS, Linux', () => {
	assert.equal(map(DEFAULTS, 'C:\\Users\\anna\\Nextcloud\\Documents\\Work'), '/Documents/Work')
	assert.equal(map(DEFAULTS, 'c:\\users\\ANNA\\nextcloud'), '/')
	assert.equal(map(DEFAULTS, '/Users/anna/Nextcloud/Music'), '/Music')
	assert.equal(map(DEFAULTS, '/Users/anna/Library/CloudStorage/Nextcloud-anna@cloud.example.org/Photos'), '/Photos')
	assert.equal(map(DEFAULTS, '/home/anna/Nextcloud/Documents'), '/Documents')
	assert.equal(map(DEFAULTS, 'C:\\Users\\anna\\Nextcloud2\\Documents'), null, 'segment must end')
	assert.equal(map(DEFAULTS, 'D:\\Users\\anna\\Nextcloud\\Documents'), null)
	assert.equal(map(DEFAULTS, 'Documents/Work'), null)
})

test('apply: UNC paths, drive letters, wildcards inside a name, case, NFD', () => {
	const rules = '\\\\fileserver\\projects => /Archive/Projects\nP: => /Team Space\n/Volumes/Team* => /Team Space'
	assert.equal(map(rules, '\\\\FILESERVER\\Projects\\2026\\Bids'), '/Archive/Projects/2026/Bids')
	assert.equal(map(rules, '\\\\fileserver\\projects'), '/Archive/Projects')
	assert.equal(map(rules, '\\\\fileserver\\projects-old\\x'), null)
	assert.equal(map(rules, 'P:\\Plans'), '/Team Space/Plans')
	assert.equal(map(rules, 'p:'), '/Team Space')
	assert.equal(map(rules, '/Volumes/TeamDrive/Plans'), '/Team Space/Plans')
	assert.equal(map('/Users/*/Café => /', '/Users/a/Cafe\u0301/x'), '/x', 'decomposed input matches a composed rule')
})

test('apply: first matching rule wins; special characters are literal', () => {
	const rules = 'C:\\Data (old) => /Old\nC: => /New'
	assert.equal(map(rules, 'C:\\Data (old)\\x'), '/Old/x')
	assert.equal(map(rules, 'C:\\Data\\x'), '/New/Data/x')
	assert.equal(map('a.b => /x', 'aXb/y'), null, 'a dot is not a wildcard')
})

test('compile: skips malformed rules', () => {
	assert.equal(M.compile([['*', '/']]).length, 0)
	assert.equal(M.compile([['/ok', '/']]).length, 1)
	assert.equal(M.compile('nope').length, 0)
	assert.equal(M.compile([[1, 2], null]).length, 0)
})

test('startsRule: a path still being typed towards a rule', () => {
	const compiled = M.compile(M.parse(DEFAULTS + '\n\\\\fileserver\\projects => /Projects\nP: => /Projects').rules)
	const starts = (path) => M.startsRule(path.replace(/\\/g, '/'), compiled)
	assert.equal(starts('C:\\Users\\anna\\Nextcl'), 'C:\\Users\\*\\Nextcloud')
	assert.equal(starts('c:\\users\\an'), 'C:\\Users\\*\\Nextcloud')
	assert.equal(starts('C:\\Us'), 'C:\\Users\\*\\Nextcloud')
	assert.equal(starts('/home/anna/'), '/home/*/Nextcloud')
	assert.equal(starts('/Users/anna/Library/CloudStorage/Nextcl'), '/Users/*/Library/CloudStorage/Nextcloud-*')
	assert.equal(starts('/Users/anna/Library/CloudStorage/Nextcloud-an'), null, 'already matches the wildcard')
	assert.equal(starts('\\\\fileser'), '\\\\fileserver\\projects')
	assert.equal(starts('P'), 'P:')
	assert.equal(starts('C:\\Users\\anna\\Nextcloud2'), null, 'name typed past the rule')
	assert.equal(starts('C:\\Users\\anna\\Nextcloud'), null, 'complete: apply() takes over')
	assert.equal(starts('C:\\Users\\anna\\Nextcloud\\Documents'), null)
	assert.equal(starts('D:\\Users'), null)
	assert.equal(starts('Documents/Work'), null)
})
