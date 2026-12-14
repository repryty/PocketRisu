import { describe, expect, it, test } from 'vitest'
import { applyRevert, ensureBaseline, flushHistory, lineStats, planRevert, recordWrite, type CharLike } from './history'

function makeChar(): CharLike {
    return {
        desc: '이름: 리나\n나이:\n성격:',
        globalLore: [
            { comment: '카이', content: '나이:\n눈:' },
            { comment: '폴더', mode: 'folder', content: '' },
            { comment: '학교', id: 'school', content: '[장소] 학교' },
        ],
    }
}

describe('recording', () => {
    test('nothing is recorded until something changes', () => {
        const c = makeChar()
        ensureBaseline(c)
        expect(flushHistory(c)).toBe(0)
        expect(c.sheetHistory ?? []).toEqual([])
    })
    test('one record per changed entry', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = c.desc!.replace('나이:', '나이: 17')
        c.globalLore![0].content = '나이: 18\n눈:'
        expect(flushHistory(c, 'manual', 1000)).toBe(2)
        expect(c.sheetHistory!.map(e => [e.target.kind, e.target.title])).toEqual([['desc', undefined], ['lore', '카이']])
        expect(c.sheetHistory![0].before).toBe('이름: 리나\n나이:\n성격:')
    })
    test('typing in one entry within a minute coalesces', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = '이름: 리나\n나이: 1\n성격:'
        flushHistory(c, 'manual', 1000)
        c.desc = '이름: 리나\n나이: 17\n성격:'
        flushHistory(c, 'manual', 20_000)
        expect(c.sheetHistory).toHaveLength(1)
        expect(c.sheetHistory![0].after).toBe('이름: 리나\n나이: 17\n성격:')
        c.desc = '이름: 리나\n나이: 17\n성격: 밝음'
        flushHistory(c, 'manual', 200_000)
        expect(c.sheetHistory).toHaveLength(2)
    })
    test('typing back to the start leaves no record', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = 'x'
        flushHistory(c, 'manual', 1000)
        c.desc = '이름: 리나\n나이:\n성격:'
        flushHistory(c, 'manual', 2000)
        expect(c.sheetHistory).toEqual([])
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
        expect(c.sheetHistory!.map(e => e.source)).toEqual(['manual', 'fill'])
    })
    test('history is capped', () => {
        const c = makeChar()
        ensureBaseline(c)
        for (let i = 0; i < 130; i++) {
            c.desc = `v${i}`
            flushHistory(c, 'fill', i)
        }
        expect(c.sheetHistory).toHaveLength(100)
        expect(c.sheetHistory![99].after).toBe('v129')
    })
})

describe('revert', () => {
    test('undo the latest edit', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = '이름: 리나\n나이: 17\n성격:'
        flushHistory(c, 'manual', 0)
        const plan = planRevert(c, c.sheetHistory![0])
        expect(plan).toEqual({ ok: true, text: '이름: 리나\n나이:\n성격:', clean: true })
    })
    test('undo an older edit and keep later edits on other lines', () => {
        const c = makeChar()
        c.desc = 'a: 1\nb:\nc:\nd:\ne:\nf:\ng: 7'
        ensureBaseline(c)
        c.desc = 'a: 1\nb: 2\nc:\nd:\ne:\nf:\ng: 7'
        flushHistory(c, 'manual', 0)
        c.desc = 'a: 1\nb: 2\nc:\nd:\ne:\nf: 6\ng: 7'
        flushHistory(c, 'manual', 100_000)
        const plan = planRevert(c, c.sheetHistory![0])
        expect(plan).toEqual({ ok: true, text: 'a: 1\nb:\nc:\nd:\ne:\nf: 6\ng: 7', clean: true })
    })
    test('overlapping later edit falls back to the old text', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.desc = '이름: 리나\n나이: 17\n성격:'
        flushHistory(c, 'manual', 0)
        c.desc = '이름: 리나\n나이: 18\n성격:'
        flushHistory(c, 'manual', 100_000)
        const plan = planRevert(c, c.sheetHistory![0])
        expect(plan).toEqual({ ok: true, text: '이름: 리나\n나이:\n성격:', clean: false })
    })
    test('revert finds the entry by id after it moved and records itself', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.globalLore![2].content = '[장소] 학교\n[분위기] 조용함'
        flushHistory(c, 'manual', 0)
        c.globalLore!.unshift({ comment: '새 항목', content: '' })
        const edit = c.sheetHistory![0]
        const plan = planRevert(c, edit)
        expect(plan.ok).toBe(true)
        if (plan.ok) applyRevert(c, edit, plan.text, 100_000)
        expect(c.globalLore![3].content).toBe('[장소] 학교')
        expect(c.sheetHistory!.at(-1)!.source).toBe('revert')
    })
    test('missing entry', () => {
        const c = makeChar()
        ensureBaseline(c)
        c.globalLore![0].content = '나이: 1'
        flushHistory(c, 'manual', 0)
        c.globalLore!.splice(0, 1)
        expect(planRevert(c, c.sheetHistory![0])).toEqual({ ok: false, reason: 'missing' })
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
