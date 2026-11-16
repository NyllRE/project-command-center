// Proof for the board fixes that are about STATE, not layout: the running-session
// ring on a Status card, the drop target a drag is actually over, and the archived
// sessions the gateway will not list.
//
// There is no renderer harness in this repo, so the LAYOUT claims are pinned as
// source invariants that FAIL when the defect comes back. The ARCHIVED data claims
// are executed instead: the `pcc-archived` block is sliced out of the live file and
// run in a vm, because the footer's words (a failed read's reason, a capped page's
// "of", a Projects page's unplaced count) are decisions, not markup.
//   - the ring was on every Projects card and on no Status card;
//   - the column's border was inline, so `.pcc-kcol[data-drop="true"]` could never win
//     and the drop target was invisible while the folded rail beside it lit up;
//   - archived sessions were absent from every read the board had;
//   - the footer printed a total it had not drawn, and a failed read printed zero.
//
// Run with:
//   node --test tests/archived_sessions.test.mjs

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const PLUGIN = join(ROOT, 'desktop', 'plugin.js')
const API = join(ROOT, 'dashboard', 'plugin_api.py')

const source = readFileSync(PLUGIN, 'utf8')
const api = readFileSync(API, 'utf8')

// The archived half's pure data, sliced out of the live file and run here. These
// cases used to be source regexes, which stayed green while the footer reported a
// total it had never drawn; now the model is executed.
function block(begin, end) {
  const at = source.indexOf(begin)
  const to = source.indexOf(end)

  assert.ok(at >= 0, `${begin} missing from desktop/plugin.js`)
  assert.ok(to > at, `${end} missing or before ${begin}`)

  return source.slice(at, to + end.length)
}

const archivedBlock = block('// pcc-archived:begin', '// pcc-archived:end')
// `archivedPlacement` answers "which project owns this folder", so it needs the
// real longest-folder matcher. Slice it from the live file instead of copying it.
const projectForPathSource = source.slice(
  source.indexOf('function projectForPath('),
  source.indexOf('function projectFoldersOf(')
)

vm.runInThisContext(`${archivedBlock}\n${projectForPathSource}
;globalThis.__PCC_ARCHIVED__ = {
  archivedRead,
  archivedToggleView,
  archivedFooterModel,
  archivedPlacement,
  archivedShownCount,
  mergeSessionCards
}`, { filename: PLUGIN })

const A = globalThis.__PCC_ARCHIVED__

const cardSource = () => source.slice(source.indexOf('function KanbanCard('), source.indexOf('function KanbanColumn('))
const columnSource = () => source.slice(source.indexOf('function KanbanColumn('), source.indexOf('function KanbanTable('))

// --- the running ring ---------------------------------------------------------

test('the Status card draws the running-session ring, gated on RUNNING', () => {
  const card = cardSource()

  // Same widget the Projects lane mounts, and the same gate: a card whose session is
  // merely 'waiting' is not running and must not shimmer.
  assert.match(card, /RUNNING\.has\(state\) \? jsx\(ArcRing, \{ radius: '8px' \}\)/, 'the ring must be on the card')
  // `.arc-border` is absolutely positioned and reads `--arc-radius`: a host without
  // positioning puts the ring somewhere else on the page.
  assert.match(source, /  kcard: \{\n    \/\/ Host for the app's own[\s\S]{0,240}?position: 'relative',/, 'the card hosts the ring')
  assert.match(source, /  kcard: \{[\s\S]{0,400}?'--arc-radius': '8px'/, 'the card declares the ring radius')
})

// --- the drop target ----------------------------------------------------------

test('the kanban column has no inline border, so the drop state can win', () => {
  const start = source.indexOf('  kcol: {')
  const end = source.indexOf('\n  },', start)
  const block = source.slice(start, end)

  assert.ok(block.length > 0, 'S.kcol must exist')
  // Inline styles outrank any selector. A border or background here is the exact bug
  // that made the hovered column look identical to every other column.
  assert.doesNotMatch(block, /\n    border:/, 'no inline border on the column')
  assert.doesNotMatch(block, /\n    background:/, 'no inline background on the column')
  // ...and the paint has to exist in CSS, before the drop rule so the drop rule wins.
  const base = source.indexOf('.pcc-kcol:not(.pcc-krail) {')
  const drop = source.indexOf('.pcc-kcol[data-drop="true"] {')

  assert.ok(base >= 0, '.pcc-kcol paint must live in CSS')
  assert.ok(drop > base, 'the drop rule must come after the base rule, not before it')
})

test('the hovered lane says the drop will land there, in words', () => {
  const column = columnSource()

  assert.match(column, /Release to drop in \$\{lane\.label\}/, 'the hint must name the lane')
  assert.match(column, /over\n\s+\? jsx\(/, 'the hint is conditional on being the hovered lane')
  assert.match(source, /  kdropHint: \{/, 'the hint style must exist')
})

test('the whole column accepts the drop, so no strip is a dead zone', () => {
  const column = columnSource()

  // The handlers are on the OUTER `.pcc-kcol` element: the header, the hint and
  // the card area are one target, so releasing on the hint cannot snap the card
  // back with no drop and no toast.
  assert.match(column, /className: 'pcc-kcol',[\s\S]{0,320}?onDragOver: event => \{/, 'the column owns the drag handlers')
  assert.match(column, /className: 'pcc-kcol',[\s\S]{0,420}?onDrop: event => \{/, 'the column owns the drop handler')
  assert.match(column, /className: 'pcc-kcol',[\s\S]{0,320}?onDragLeave: event => \{/, 'and the leave that clears the lane')
  // The body must NOT carry its own handlers: a bubbling inner onDrop followed by
  // the column's would move the card twice.
  const body = column.slice(column.indexOf('style: S.kcolBody'))
  const bodyBeforeChildren = body.slice(0, body.indexOf('children:'))

  assert.doesNotMatch(bodyBeforeChildren, /onDrop|onDragOver|onDragLeave/, 'the body is not a second drop target')
})

test('the hint mounts inside the card area, so showing it cannot fire dragleave', () => {
  const column = columnSource()
  const bodyAt = column.indexOf('style: S.kcolBody')
  const hintAt = column.indexOf("className: 'pcc-kdrop-hint'")

  assert.ok(bodyAt >= 0, 'the body must exist')
  assert.ok(hintAt > bodyAt, 'the hint renders inside the body, not between header and body')
  // ...and it adds no margin that pushes the body's box: the body is `flex: 1 1 0`
  // and its position does not move, which is what ended the flicker loop. It is
  // sticky now, because the body scrolls and the hint must stay in view.
  assert.match(source, /  kdropHint: \{[\s\S]{0,700}?position: 'sticky',\n    top: 0,\n    zIndex: 1,/, 'the hint sticks to the top of the scrolling body')
  assert.match(source, /  kdropHint: \{[\s\S]{0,700}?pointerEvents: 'none'/, 'and is still paint, not a target')
  assert.match(source, /  kdropHint: \{[\s\S]{0,700}?margin: '0 0 2px'/, 'the hint still sits in the body flow')
  assert.match(source, /@keyframes pcc-hint-in \{/, 'the hint needs its own animation')
  assert.match(source, /\.pcc-kdrop-hint \{ animation: pcc-hint-in/, 'the animation must be applied')
  assert.match(column, /className: 'pcc-kdrop-hint'/, 'the hint element must carry the class')
  // And reduced motion wins: a drag is not a place to insist on an animation.
  assert.match(source, /\.pcc-kdrop-hint, \.pcc-kcard\[data-dropped="true"\] \{ animation: none !important; \}/, 'reduced motion must disable it')
})

test('only the card that landed animates, and only once', () => {
  assert.match(cardSource(), /'data-dropped': dropped === card\.id \? 'true' : 'false'/, 'the flag is per card')
  assert.match(source, /@keyframes pcc-drop-in \{/, 'the settle animation must exist')
  assert.match(source, /\.pcc-kcard\[data-dropped="true"\] \{ animation: pcc-drop-in/, 'and be applied')
  // Set on drop, cleared on a timer: a card that keeps the flag replays the
  // animation on every re-render (each poll), which looks like a nervous tick.
  assert.match(
    source,
    /if \(card && card\.id && card\.projectId && card\.lane !== laneId\) setDroppedId\(String\(card\.id\)\)/,
    'only a real lane change on a card with a project animates'
  )
  assert.match(source, /setTimeout\(\(\) => setDroppedId\(''\), 400\)/, 'and the flag is cleared')
})

test('the column is still the drop target it was, not a click-through', () => {
  const column = columnSource()

  assert.match(column, /onDragOver: event => \{\n\s+event\.preventDefault\(\)/, 'preventDefault is what makes a drop legal')
  assert.match(column, /onDrop: event => \{\n\s+event\.preventDefault\(\)/, 'the drop handler must preventDefault too')
})

// --- archived sessions --------------------------------------------------------

test('the archived read is the plugin route, and its total matches the listing', () => {
  // The gateway method lists with `archived_only=False` and exposes no flag for it,
  // so a plugin-side read is the only honest source.
  assert.match(api, /@router\.get\("\/sessions\/archived"\)/, 'the route must exist')
  assert.match(api, /archived_only=True/, 'it must ask the store for archived rows')
  // The listing omits lineage children; the total must ask for the SAME filter or
  // it counts rows the page can never return (1,944 against a 677-row listing).
  assert.match(
    api,
    /session_count\(archived_only=True, exclude_children=True\)/,
    'the total must be the count the listing can return, not the lineage-inclusive count'
  )
  assert.match(api, /"code": "sessions_unavailable"/, 'an unreadable store is a sentence, not a 500')
  // The frontend's cap has to match the route's, or every request 422s.
  const cap = Number((api.match(/ARCHIVED_MAX = (\d+)/) || [])[1])

  assert.ok(cap > 0, 'ARCHIVED_MAX must be declared')
  assert.match(source, new RegExp(`const ARCHIVED_LIMIT = ${cap}\\b`), 'the two caps must be the same number')
})

test('a failed archived read says so, names the reason, and offers Retry', () => {
  // "0 archived" would read as "nothing is hidden" and quietly close the question.
  const failed = A.archivedRead({ ok: false, code: 'sessions_unavailable', error: 'state.db is locked.' }, true, null)

  assert.equal(failed.failed, true)
  assert.deepEqual(failed.rows, [], 'a failure is not a page of rows')
  assert.equal(failed.total, 0, 'and not a confident zero to print')
  assert.equal(failed.reason, 'state.db is locked', 'the backend sentence survives')

  const model = A.archivedFooterModel({ failed: true, reason: failed.reason, on: false, shown: 0, total: 0 })

  assert.equal(model.text, 'Archived sessions could not be read: state.db is locked.')
  assert.equal(model.label, 'Retry', 'the same control must retry')
  assert.match(source, /archived\.query\.refetch\(\)/, 'and the control calls refetch')

  // A transport error is a reason too, not a blank.
  assert.equal(A.archivedRead(undefined, true, new Error('REST 503')).reason, 'REST 503')
  // Before the first read settles, nothing is failed and nothing is claimed.
  assert.equal(A.archivedRead(undefined, false, null).failed, false)
})

test('the archived filter says what it shows, and refuses to turn on while broken', () => {
  const off = A.archivedFooterModel({ failed: false, on: false, shown: 0, total: 7 })
  const on = A.archivedFooterModel({ failed: false, on: true, shown: 7, total: 7 })
  const capped = A.archivedFooterModel({ failed: false, on: true, shown: 300, total: 677 })

  assert.equal(off.text, '7 archived sessions')
  assert.equal(off.label, 'Show')
  assert.equal(on.text, 'Showing 7 archived sessions')
  assert.equal(on.label, 'Hide')
  assert.equal(capped.text, 'Showing 300 of 677 archived sessions', 'a capped page never claims the store size')

  const broken = A.archivedToggleView({ failed: true, total: 0, on: false })

  assert.equal(broken.disabled, true, 'the filter cannot be turned on while its source failed')
  assert.match(broken.title, /Retry under the board/, 'and says where the fix is')
  assert.equal(A.archivedToggleView({ failed: false, total: 3, on: false }).disabled, false)
  assert.match(A.archivedToggleView({ failed: false, total: 3, on: false }).title, /Show 3 archived sessions/)
})

test('Projects says how many archived rows it could not place, instead of "all shown"', () => {
  // A row in no tree and no link row belongs to no project column. The page used
  // to skip it and print the read's total as if every row had been drawn.
  const placed = A.archivedPlacement(
    [
      { id: 'a1', cwd: '/repo/one' },
      { id: 'a2', cwd: '/nowhere' },
      { id: 'a1', cwd: '/repo/one' }
    ],
    new Map(),
    [{ id: 'p1', path: '/repo/one' }],
    new Set()
  )

  assert.equal(placed.byProject.get('p1').length, 1, 'the placed row lands once')
  assert.equal(placed.unplaced, 1, 'the row with no project is counted, not forgotten')
  assert.equal(placed.duplicates, 1, 'a repeated id is a duplicate, never a second card')

  const model = A.archivedFooterModel({ failed: false, on: true, shown: 6, total: 7, unplaced: 1 })

  assert.equal(model.text, 'Showing 6 of 7 archived sessions; 1 belongs to no project (see Status).')

  // The link row wins over cwd, and a live id is deduped out of the archived set.
  const linked = A.archivedPlacement(
    [{ id: 'a3', cwd: '/repo/one' }, { id: 'live1', cwd: '/repo/one' }],
    new Map([['a3', { project_id: 'p2' }]]),
    [{ id: 'p1', path: '/repo/one' }],
    new Set(['live1'])
  )

  assert.equal(linked.byProject.get('p2').length, 1)
  assert.equal(linked.byProject.has('p1'), false, 'a live id does not become an archived card again')
  assert.equal(linked.duplicates, 1)
})

test('live and archived cards merge to one card per id, live first', () => {
  const merged = A.mergeSessionCards(
    [{ id: 's1', title: 'live' }],
    [{ id: 's1', title: 'archived' }, { id: 's2', title: 'only archived' }]
  )

  assert.deepEqual(merged.map(card => card.id), ['s1', 's2'])
  assert.equal(merged[0].title, 'live', 'the gateway row wins for an id both reads returned')
})

test('the Status footer counts archived rows the merge KEPT, not the read', () => {
  // A live id is also in the archived read, but it is drawn once: the footer may
  // say 1, because 1 is what this board drew.
  const shown = A.archivedShownCount(
    [{ id: 's1' }, { id: 's2' }],
    [{ id: 's1' }, { id: 's9' }]
  )

  assert.equal(shown, 1, 'a live id is not drawn a second time as an archived card')
  // And the Status view hands that number to the footer it mounts.
  assert.match(source, /jsx\(ArchivedFooter, \{ archived, on: showArchived, onToggle: setArchivedFilter, shown: archivedShown \}\)/)
})

test('Projects hands the footer the rows it actually placed, and the ones it could not', () => {
  // Execute the call site's own expressions rather than matching their text: the
  // `archivedShown` memo that counts columns, and the `archivedPlacement` call
  // whose `unplaced` the footer prints.
  const start = source.indexOf('const archivedShown = useMemo(() => {\n    let shown = 0')
  const end = source.indexOf('}, [visible, archivedByProject])', start)

  assert.ok(start >= 0 && end > start, 'the Projects archivedShown memo moved')

  const memo = source.slice(start, end + '}, [visible, archivedByProject])'.length)
  const ctx = vm.createContext({
    visible: [{ id: 'p1' }, { id: 'p2' }],
    archivedByProject: new Map([
      ['p1', [{ id: 'a1' }, { id: 'a2' }]],
      ['p3', [{ id: 'a3' }]]
    ]),
    useMemo: fn => fn()
  })

  vm.runInContext(`${memo}\n;globalThis.__shown = archivedShown`, ctx)
  assert.equal(ctx.__shown, 2, 'a project search hid draws no archived row, so it is not counted as shown')

  const placementCall = source.match(/archivedPlacement\(showArchived \? archivedState\.rows : \[\], linkBySession, archivedFolders, liveSessionIds\)/)

  assert.ok(placementCall, 'the Projects placement expression moved')

  const placed = vm.runInNewContext(`(${placementCall[0]})`, {
    archivedPlacement: A.archivedPlacement,
    showArchived: true,
    archivedState: {
      rows: [
        { id: 'a1', cwd: '/repo/one' },
        { id: 'a2', cwd: '/nowhere' },
        { id: 'live1', cwd: '/repo/one' }
      ]
    },
    linkBySession: new Map(),
    archivedFolders: [{ id: 'p1', path: '/repo/one' }],
    liveSessionIds: new Set(['live1'])
  })

  assert.equal(placed.unplaced, 1, 'the footer is told the one row it could not place')
})

test('the archived rows ride the real card builder, with the folders to place them', () => {
  // A hand-built card would drift from the six rules the builder owns; feeding it the
  // rows is what makes an archived card draggable and lane-correct like any other.
  assert.match(source, /kanbanCardsFrom\(archived\.rows, \{/, 'the Status view sends the archived rows through the builder')
  // The Projects view places the same rows with the same cwd rule, through the one
  // placement helper that counts what it could not place.
  assert.match(source, /archivedPlacement\(showArchived \? archivedState\.rows : \[\], linkBySession, archivedFolders, liveSessionIds\)/)
  // The cwd fallback is the only thing that names a project for a session in no tree.
  assert.match(source, /session\.cwd && Array\.isArray\(source\.folders\) \? projectForPath\(source\.folders, session\.cwd\)/, 'the builder needs the folders')
  // An archived card that looks like a live one is a trap: both row shapes say so.
  assert.match(source, /card\.archived\s*\n?\s*\? jsx\('span', \{ style: \{ \.\.\.S\.chip, color: 'var\(--ui-orange\)' \}, children: 'Archived' \}/, 'the kanban card must be marked')
  assert.match(source, /session\.archived\s*\n?\s*\? jsx\('span', \{ style: \{ \.\.\.S\.chip, color: 'var\(--ui-orange\)' \}, children: 'Archived' \}/, 'the project row must be marked')
})

test('the archived filter survives a reload like every other stored choice', () => {
  assert.match(source, /\$showArchived\.set\(readShowArchived\(\)\)/, 'restoreStoredState must seed the filter')
  assert.match(source, /const ARCHIVED_KEY = 'kanbanShowArchived\.v1'/, 'the key is versioned like the others')
})

test('the code this pass added carries no em dash', () => {
  const column = columnSource()
  const added = column.slice(column.indexOf('Release now and it lands HERE'), column.indexOf('onDragLeave'))

  assert.doesNotMatch(cardSource(), /\u2014/)
  assert.doesNotMatch(added, /\u2014/)
})
