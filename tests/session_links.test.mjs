// Proof for the "Link to session" menu: a board row written by an agent has no
// title, so the menu printed a stored id, and one row carried a `local-...` key
// that is not a stored session at all. The label rule and the row filter live in
// the `pcc-session-links` block; this suite slices it out of the live file and
// runs it, so the cases are behaviour, not source regex.
//
// Run with:
//   node --test tests/session_links.test.mjs

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = join(resolve(HERE, '..'), 'desktop', 'plugin.js')
const source = readFileSync(PLUGIN, 'utf8')
const BEGIN = '// pcc-session-links:begin'
const END = '// pcc-session-links:end'
const at = source.indexOf(BEGIN)
const to = source.indexOf(END)

assert.ok(at >= 0, `${BEGIN} missing from desktop/plugin.js`)
assert.ok(to > at, `${END} missing or before ${BEGIN}`)

const block = source.slice(at, to + END.length)

// The block calls `ageText` for a title-less row. The real one lives above the
// block and reads the same module constants; the stub keeps this suite to the
// LABEL rule instead of copying the age table.
const context = vm.createContext({
  ageText: (stamp, now) => (Number(stamp) > 0 && Number(now) > Number(stamp) ? '2 days ago' : '')
})

vm.runInContext(`${block}
;globalThis.__PCC_LINKS__ = { sessionLinkId, sessionLinkLabel, sessionLinkRows }`, context, {
  filename: PLUGIN
})

const L = context.__PCC_LINKS__
const NOW = 1_800_000_000_000
const AGE = Math.floor(NOW / 1000) - 2 * 24 * 60 * 60

test('a title-less link row is named by its stored title, never by its id', () => {
  const link = { session_id: '20261113_021501_30b427', project_id: 'p1', issue: 12, created_at: AGE }

  assert.equal(L.sessionLinkLabel(link, {}, NOW), 'Session from 2 days ago')
  assert.equal(L.sessionLinkLabel(link, { '20261113_021501_30b427': 'Fix the board' }, NOW), 'Fix the board')
})

test('the board row title wins, and an id-shaped "title" is not a title', () => {
  const link = { session_id: 's1', title: 'Review the PR', created_at: AGE }

  assert.equal(L.sessionLinkLabel(link, { s1: 'Stored title' }, NOW), 'Review the PR')

  // A row that wrote its own id (or a bare hash) into the title column still must
  // not print an id: it falls through to the age sentence.
  assert.equal(L.sessionLinkLabel({ ...link, title: 's1' }, {}, NOW), 'Session from 2 days ago')
  assert.equal(L.sessionLinkLabel({ ...link, title: 'deadbeefdeadbeef' }, {}, NOW), 'Session from 2 days ago')
})

test('a row that is not a stored session is hidden once the labels read answers', () => {
  const rows = [
    { session_id: 'local-3f9c2a', issue: 12 },
    { session_id: '20261113_021501_30b427', issue: 12 },
    { session_id: '20261113_021501_30b427', issue: 12 },
    { session_id: 'gone_from_store', issue: 12 }
  ]

  // Before the read answers, the synthetic key is already hidden: `local-` is
  // never a stored session. The rest wait for the answer.
  assert.deepEqual(
    [...L.sessionLinkRows(rows, [], false)].map(link => link.session_id),
    ['20261113_021501_30b427', 'gone_from_store'],
    'the local key never renders, even before the read'
  )

  // After it answers, only ids the route POSITIVELY called missing disappear, one
  // row per id.
  assert.deepEqual(
    [...L.sessionLinkRows(rows, ['gone_from_store', 'local-3f9c2a'], true)].map(link => link.session_id),
    ['20261113_021501_30b427'],
    'an id the route confirmed is not stored is not a session this menu may offer'
  )
})

test('an id whose title read failed keeps its row, and its age, instead of vanishing', () => {
  const rows = [{ session_id: '20261113_021501_30b427', issue: 12, created_at: AGE }]
  const missing = [] // the single read raised: the route cannot call it missing

  assert.deepEqual(
    [...L.sessionLinkRows(rows, missing, true)].map(link => link.session_id),
    ['20261113_021501_30b427'],
    'a failed read is unresolved, not evidence of absence'
  )
  assert.equal(L.sessionLinkLabel(rows[0], {}, NOW), 'Session from 2 days ago', 'so the fallback still names it')
})

test('an id past the 60-id cap keeps its row too', () => {
  const rows = [{ session_id: 'beyond_the_cap', issue: 12, created_at: AGE }]

  // The route never looked this one up, so it is in neither `labels` nor `missing`.
  assert.deepEqual([...L.sessionLinkRows(rows, ['some_other_id'], true)].map(link => link.session_id), ['beyond_the_cap'])
  assert.equal(L.sessionLinkLabel(rows[0], {}, NOW), 'Session from 2 days ago')
})

test('the menu asks the labels route and says "No linked sessions yet" when none remain', () => {
  const menu = source.slice(source.indexOf('function GhLinkSessionMenu('), source.indexOf('function GhComment('))

  assert.match(menu, /boardRest\(`\/sessions\/labels\?ids=\$\{encodeURIComponent\(labelIds\.join\(','\)\)\}`\)/)
  assert.match(menu, /labelsQuery\.data\.missing/)
  assert.match(menu, /const rows = sessionLinkRows\(candidates, missing, labelsKnown\)/)
  assert.match(menu, /children: sessionLinkLabel\(link, labels, Date\.now\(\)\)/, 'the label is the rule, not the id')
  assert.match(menu, /children: 'No linked sessions yet'/, 'an empty group says so plainly')
  // The old fallback is what printed the raw id.
  assert.doesNotMatch(menu, /link\.title \|\| link\.session_id/)
})

test('the two comments that contradicted the code are corrected', () => {
  // The archived count is no longer "the only control": a toolbar toggle exists.
  assert.doesNotMatch(source, /count at the bottom of the\s+\/\/ board is the only control/)
  assert.match(source, /a count at the bottom of each view and a toolbar toggle/, 'the comment names both controls')
  // A comment permalink no longer "collapses to the item": bb769f7 lands on it.
  assert.doesNotMatch(source, /collapses to the item that holds it/)
  assert.match(source, /names the COMMENT\s+\/\/ the card points at/, 'the comment names the anchored comment')
})
