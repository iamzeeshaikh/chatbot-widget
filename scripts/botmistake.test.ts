// Marked chat mistakes (lib/botmistake.ts) and pinned chat lessons (lib/chatlearn.ts).
// Ported from WizPack; ZeeOps keeps one list per team. Run: npm run test:botmistake
import assert from 'node:assert/strict'
import { chooseLesson, whyRejectLesson, foldMarks, parseMark, CHAT_MISTAKE_ROLE } from '../lib/botmistake.ts'
import { capChatLessons, pinnedChatLesson, MAX_CHAT_LESSONS, CHAT_LESSONS_CACHE_MS } from '../lib/chatlearn.ts'
import { CRM_ROLES } from '../lib/crm.ts'
import { isControlRole } from '../lib/controlroles.ts'
import type { BotLesson } from '../lib/botlearn.ts'

// The role is a control row: never shown as a message, never counted.
assert.ok((CRM_ROLES as readonly string[]).includes(CHAT_MISTAKE_ROLE))
assert.ok(isControlRole(CHAT_MISTAKE_ROLE))

// A lesson reaches every server instance within a few minutes.
assert.ok(CHAT_LESSONS_CACHE_MS <= 2 * 60_000)

// Safety: no price, no "can't see files", no promise.
assert.match(String(whyRejectLesson('Tell the visitor boxes start from $0.50 per unit.')), /price/)
assert.match(String(whyRejectLesson('Say we cannot see the file and ask them to describe the logo.')), /files/)
assert.match(String(whyRejectLesson('Promise delivery within 5 days.')), /delivery time|guarantee/)
assert.equal(whyRejectLesson('When a visitor gives only the width of a box, ask for the length and height too.'), null)
assert.match(String(whyRejectLesson('ok')), /too short/)

// The model's rule wins; a bad one falls back to the correction; both bad = rejected with a reason.
assert.deepEqual(chooseLesson('Ask for the box size before asking for an email.', 'should ask size first'), { text: 'Ask for the box size before asking for an email.', from: 'model' })
assert.deepEqual(chooseLesson('', 'It should have asked for the box size first.'), { text: 'It should have asked for the box size first.', from: 'correction' })
assert.deepEqual(chooseLesson('Quote $2 per unit.', 'It should have asked for the quantity first.'), { text: 'It should have asked for the quantity first.', from: 'correction' })
const bad = chooseLesson('Tell them it costs $2 per box.', 'Should have said $2 per box.')
assert.ok(bad.rejected && /price/.test(bad.rejected))

// Marks fold newest per id; a removal hides it.
const m = { id: 'mk_1', chat: 's1', site: 'x', messageId: 'a', botText: 'b', correction: 'c', by: 'e', byName: 'E', at: '2026-12-16T00:00:00Z' }
assert.equal(parseMark('nope'), null)
const folded = foldMarks([{ message: JSON.stringify(m) }, { message: JSON.stringify({ ...m, removed: true }) }])
assert.equal(folded.length, 1); assert.equal(folded[0].removed, true)

// Pinned lessons survive the cap; the OLDEST automatic lesson goes first.
const L = (id: string, at: string, extra: Partial<BotLesson> = {}): BotLesson => ({ id, text: id, from: 'human', at, ...extra })
const auto = Array.from({ length: MAX_CHAT_LESSONS }, (_, i) => L(`a${i}`, new Date(Date.UTC(2026, 11, 1 + (i % 28), i)).toISOString()))
const marked = L('m1', '2026-12-16T00:00:00Z', { from: 'owner', markId: 'mk_1', markedByName: 'Jenny' })
assert.ok(pinnedChatLesson(marked)); assert.ok(!pinnedChatLesson(auto[0]))
const capped = capChatLessons([marked, ...auto])
assert.equal(capped.length, MAX_CHAT_LESSONS)
assert.ok(capped.some((l) => l.id === 'm1'))
const oldest = auto.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]
assert.ok(!capped.some((l) => l.id === oldest.id), 'oldest automatic dropped')
// Under the cap nothing changes.
assert.deepEqual(capChatLessons(auto.slice(0, 3)), auto.slice(0, 3))
// Only pinned lessons over the cap: newest pinned kept.
const pins = Array.from({ length: MAX_CHAT_LESSONS + 2 }, (_, i) => L(`p${i}`, new Date(Date.UTC(2026, 10, 1 + i)).toISOString(), { from: 'owner' }))
const cp = capChatLessons(pins)
assert.equal(cp.length, MAX_CHAT_LESSONS); assert.ok(!cp.some((l) => l.id === 'p0'))

console.log('botmistake: all checks passed')

// The model's answer read in every shape it comes in.
import { lessonFromAnswer } from '../lib/botmistake.ts'
assert.equal(lessonFromAnswer('{"lesson":"Ask the size first."}'), 'Ask the size first.')
assert.equal(lessonFromAnswer('```json\n{"lesson": "Ask the size first."}\n```'), 'Ask the size first.')
assert.equal(lessonFromAnswer('{"lesson":"Ask for the "size" first."}'), 'Ask for the "size" first.')
assert.equal(lessonFromAnswer('Ask the size first.'), 'Ask the size first.')
assert.equal(lessonFromAnswer('{"other":1}'), '')
console.log('botmistake: answer parsing passed')

// A correction that asks for a price is refused outright, however it is worded.
import { correctionPriceProblem } from '../lib/botmistake.ts'
assert.ok(correctionPriceProblem('It should have told them mailer boxes start from $0.80 per unit.'))
assert.ok(correctionPriceProblem('It should have given a ballpark price for 500 boxes.'))
assert.equal(correctionPriceProblem('It should have asked for the box size first.'), null)
assert.equal(correctionPriceProblem('It should never state a price; say the team confirms it on the custom quote.'), null)
// ZeeOps: the nightly review's run record is a control row too, and a mark teaches the team of its site.
import { CHAT_LEARN_ROLE, teamSites, chatLessonsSession, ruleChecks } from '../lib/chatlearn.ts'
import { teamOfSite } from '../lib/botmistake.ts'
assert.ok((CRM_ROLES as readonly string[]).includes(CHAT_LEARN_ROLE))
assert.ok(isControlRole(CHAT_LEARN_ROLE))
assert.equal(teamOfSite('thetinboxes'), 'zeedesk')
assert.equal(teamOfSite('shopcardboardboxes'), 'packaging')
assert.equal(teamOfSite('baseballjerseys'), null, 'sports never has chat lessons')
assert.ok(teamSites('zeedesk').includes('thetinboxes') && !teamSites('packaging').includes('thetinboxes'))
assert.ok(!teamSites('packaging').includes('baseballjerseys') && !teamSites('zeedesk').includes('baseballjerseys'))
assert.notEqual(chatLessonsSession('packaging'), chatLessonsSession('zeedesk'))
const rc = ruleChecks([{ lines: ['ASSISTANT: Hi! How can I help?', 'VISITOR: boxes', 'ASSISTANT: What size do you need? And how many?', 'ASSISTANT: Sure.'] }])
assert.equal(rc.replies, 2, 'the greeting before the visitor is not a reply')
assert.equal(rc.counts['several questions'], 1)
console.log('botmistake (ZeeOps): all checks passed')
