import { beforeEach, describe, expect, it, test } from 'vitest'
import {
    HISTORY_BYTES, applyRevert, changeLines, ensureBaseline, flushHistory, flushHistorySaves, historyOf, lineStats,
    loadHistory, planRevert, recordWrite, setHistoryStorage, type CharLike, type SheetEdit,
} from './history'

let saved: Map<string, SheetEdit[]>
beforeEach(() => {
    saved = new Map()
    setHistoryStorage({
        load: async (id) => saved.get(id) ?? null,
        save: async (id, edits) => { saved.set(id, JSON.parse(JSON.stringify(edits))) },
    })
})

let n = 0
function makeChar(): CharLike {
    return {
        chaId: `c${n++}`,
        desc: '이름: 리나\n나이:\n성격:',
        globalLore: [
            { comment: '카이', content: '나이:\n눈:' },
            { comment: '폴더', mode: 'folder', content: '' },
            { comment: '학교', id: 'school', content: '[장소] 학교' },
        ],
    }
}
const hist = (c: CharLike) => historyOf(c.chaId)

describe('recording', () => {
    test('nothing is recorded until something changes', () => {
        const c = makeChar()
        ensureBaseline(c)
        expect(flushHistory(c)).toBe(0)
        expect(hist(c)).toEqual([])
    })
    test('one action records every changed entry together', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = c.desc!.replace('나이:', '나이: 17')
        c.globalLore![0].content = '나이: 18\n눈:'
        expect(flushHistory(c, 'manual', 1000)).toBe(2)
        expect(hist(c)).toHaveLength(1)
        expect(hist(c)[0].changes.map(e => [e.target.kind, e.target.title])).toEqual([['desc', undefined], ['lore', '카이']])
        expect(hist(c)[0].changes[0].labels).toEqual(['나이'])
        expect(hist(c)[0].changes[0].stats).toEqual({ added: 1, removed: 1 })
    })
    test('the character itself carries no history', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = 'x'
        flushHistory(c)
        expect(Object.keys(c)).not.toContain('sheetHistory')
    })
    test('typing in one entry within a minute coalesces', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = '이름: 리나\n나이: 1\n성격:'
        flushHistory(c, 'manual', 1000)
        c.desc = '이름: 리나\n나이: 17\n성격:'
        flushHistory(c, 'manual', 20_000)
        expect(hist(c)).toHaveLength(1)
        expect(changeLines(hist(c)[0].changes[0]).filter(l => l.kind === '+').map(l => l.text)).toEqual(['나이: 17'])
        c.desc = '이름: 리나\n나이: 17\n성격: 밝음'
        flushHistory(c, 'manual', 200_000)
        expect(hist(c)).toHaveLength(2)
    })
    test('typing back to the start leaves no record', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = 'x'
        flushHistory(c, 'manual', 1000)
        c.desc = '이름: 리나\n나이:\n성격:'
        flushHistory(c, 'manual', 2000)
        expect(hist(c)).toEqual([])
    })
    test('reordering lorebook entries is not an edit', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.globalLore = [c.globalLore![2], c.globalLore![0], c.globalLore![1]]
        expect(flushHistory(c)).toBe(0)
    })
    test('a quick fill is its own record', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = '이름: 리나\n나이: 1\n성격:'
        recordWrite(c, 'fill', () => { c.globalLore![0].content = '나이: 3\n눈:' }, 5000)
        expect(hist(c).map(e => e.source)).toEqual(['manual', 'fill'])
    })
    test('history is capped by size, oldest first', () => {
        const c = makeChar()
        ensureBaseline(c)
        const big = 'x'.repeat(40_000)
        for (let i = 0; i < 30; i++) {
            c.desc = `${big}\nv${i}`
            flushHistory(c, 'fill', i)
        }
        const total = hist(c).reduce((a, e) => a + e.bytes, 0)
        expect(total).toBeLessThanOrEqual(HISTORY_BYTES)
        expect(hist(c).length).toBeLessThan(30)
        expect(changeLines(hist(c).at(-1)!.changes[0]).some(l => l.text === 'v29')).toBe(true)
    })
    test('records hold diffs, not whole texts', () => {
        const c = makeChar()
        c.desc = Array.from({ length: 500 }, (_, i) => `줄${i}: 값`).join('\n')
        ensureBaseline(c)
        c.desc = c.desc.replace('줄250: 값', '줄250: 바뀜')
        flushHistory(c)
        expect(hist(c)[0].bytes).toBeLessThan(600)
    })
})

describe('storage', () => {
    test('saved under its own key and loaded back after earlier records', async () => {
        const c = makeChar()
        saved.set(c.chaId!, [{ id: 'old', ts: 1, source: 'manual', changes: [], bytes: 10 }])
        ensureBaseline(c)
        c.desc = 'x'
        flushHistory(c, 'fill', 5)
        await loadHistory(c.chaId)
        expect(hist(c).map(e => e.id)[0]).toBe('old')
        await flushHistorySaves()
        expect(saved.get(c.chaId!)!.map(e => e.source)).toEqual(['manual', 'fill'])
    })
})

describe('revert', () => {
    test('undo the latest edit', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = '이름: 리나\n나이: 17\n성격:'
        flushHistory(c, 'manual', 0)
        const plan = planRevert(c, hist(c)[0])
        expect(plan).toEqual({ ok: true, texts: [{ target: { kind: 'desc' }, text: '이름: 리나\n나이:\n성격:' }] })
    })
    test('undo an older edit and keep later edits on other lines', () => {
        const c = makeChar()
        c.desc = 'a: 1\nb:\nc:\nd:\ne:\nf:\ng: 7'
        ensureBaseline(c)
        c.desc = 'a: 1\nb: 2\nc:\nd:\ne:\nf:\ng: 7'
        flushHistory(c, 'manual', 0)
        c.desc = 'a: 1\nb: 2\nc:\nd:\ne:\nf: 6\ng: 7'
        flushHistory(c, 'manual', 100_000)
        const plan = planRevert(c, hist(c)[0])
        expect(plan.ok && plan.texts[0].text).toBe('a: 1\nb:\nc:\nd:\ne:\nf: 6\ng: 7')
    })
    test('an overlapping later edit is a conflict', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = '이름: 리나\n나이: 17\n성격:'
        flushHistory(c, 'manual', 0)
        c.desc = '이름: 리나\n나이: 18\n성격:'
        flushHistory(c, 'manual', 100_000)
        expect(planRevert(c, hist(c)[0])).toEqual({ ok: false, reason: 'conflict' })
    })
    test('a multi-entry action reverts every entry and records itself', () => {
        const c = makeChar()
        ensureBaseline(c)
        recordWrite(c, 'rename', () => {
            c.desc = '이름: 서연\n나이:\n성격:'
            c.globalLore![2].content = '[장소] 서연 학교'
        }, 0)
        c.globalLore!.unshift({ comment: '새 항목', content: '' })
        const plan = planRevert(c, hist(c)[0])
        expect(plan.ok).toBe(true)
        if (plan.ok) applyRevert(c, plan, 100_000)
        expect(c.desc).toBe('이름: 리나\n나이:\n성격:')
        expect(c.globalLore![3].content).toBe('[장소] 학교')
        expect(hist(c).at(-1)!.source).toBe('revert')
    })
    test('missing entry', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.globalLore![0].content = '나이: 1'
        flushHistory(c, 'manual', 0)
        c.globalLore!.splice(0, 1)
        expect(planRevert(c, hist(c)[0])).toEqual({ ok: false, reason: 'missing' })
    })
    test('texts with a trailing newline survive a revert', () => {
        const c = makeChar()
        c.desc = 'a\nb\n'
        ensureBaseline(c)
        c.desc = 'a\nB\n'
        flushHistory(c)
        const plan = planRevert(c, hist(c)[0])
        expect(plan.ok && plan.texts[0].text).toBe('a\nb\n')
    })
})

test('line stats', () => {
    expect(lineStats('a\nb\nc', 'a\nB\nc\nd')).toEqual({ added: 2, removed: 1 })
})

describe('lineStats on empty text', () => {
    it('counts a new entry as added lines only', () => {
        expect(lineStats('', 'a\nb')).toEqual({ added: 2, removed: 0 })
        expect(lineStats('a', '')).toEqual({ added: 0, removed: 1 })
    })
})
