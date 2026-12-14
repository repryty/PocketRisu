import { describe, it, expect } from 'vitest'
import { replaceKeyword, replaceInKeys, planRename } from './rename'

const r = (text: string, from: string, to: string) => replaceKeyword(text, from, to).text

describe('replaceKeyword: particles', () => {
    it.each([
        // batchim → no batchim
        ['서연이 웃었다.', '유나가 웃었다.'],
        ['서연은 갔다', '유나는 갔다'],
        ['서연을 봤다', '유나를 봤다'],
        ['서연과 함께', '유나와 함께'],
        ['서연아!', '유나야!'],
        ['서연으로', '유나로'],
        ['서연이랑 놀았다', '유나랑 놀았다'],
        ['서연이에요.', '유나예요.'],
        ['서연이라고 했다', '유나라고 했다'],
        ['서연이었다', '유나였다'],
        ['서연이다.', '유나다.'],
        ['서연이지만', '유나지만'],
        ['서연의 집', '유나의 집'],
        ['서연에게', '유나에게'],
        // diminutive 이
        ['서연이가 웃었다', '유나가 웃었다'],
        ['서연이는', '유나는'],
        ['서연이도 왔다', '유나도 왔다'],
        ['서연이한테', '유나한테'],
    ])('서연 → 유나: %s', (src, want) => {
        expect(r(src, '서연', '유나')).toBe(want)
    })

    it.each([
        ['유나가 웃었다.', '지은이 웃었다.'],
        ['유나는', '지은은'],
        ['유나를', '지은을'],
        ['유나와', '지은과'],
        ['유나야, 이리 와', '지은아, 이리 와'],
        ['유나로', '지은으로'],
        ['유나랑', '지은이랑'],
        ['유나예요', '지은이에요'],
        ['유나였다', '지은이었다'],
        ['유나라는 아이', '지은이라는 아이'],
        ['유나도', '지은도'],
    ])('유나 → 지은: %s', (src, want) => {
        expect(r(src, '유나', '지은')).toBe(want)
    })

    it('keeps the diminutive when the new name ends in a consonant', () => {
        expect(r('서연이가 왔다', '서연', '지은')).toBe('지은이가 왔다')
    })

    it('uses 로 after ㄹ', () => {
        expect(r('유나로 정했다', '유나', '하늘')).toBe('하늘로 정했다')
    })

    it('skips keywords glued to a preceding letter', () => {
        const res = replaceKeyword('스카이와 카이가', '카이', '레오')
        expect(res.text).toBe('스카이와 레오가')
        expect(res.count).toBe(1)
    })

    it('counts and leaves text alone without a match', () => {
        expect(replaceKeyword('서연, 서연!', '서연', '유나')).toMatchObject({ text: '유나, 유나!', count: 2, spans: [{ start: 0, end: 2 }, { start: 4, end: 6 }] })
        expect(replaceKeyword('없음', '서연', '유나')).toEqual({ text: '없음', count: 0 })
        expect(replaceKeyword('서연', '서연', '서연').count).toBe(0)
    })

    it('handles non-Hangul names as vowel-final', () => {
        expect(r('서연이 왔다', '서연', 'Kai')).toBe('Kai가 왔다')
    })

    it('escapes regex characters in the keyword', () => {
        expect(r('a.b가 왔다, axb', 'a.b', '유나')).toBe('유나가 왔다, axb')
    })
})

describe('replaceInKeys', () => {
    it('replaces whole tokens only', () => {
        expect(replaceInKeys('서연이, 서연, 한서연', '서연', '유나')).toMatchObject({ text: '서연이, 유나, 한서연', count: 1, spans: [{ start: 5, end: 7, replacement: '유나' }] })
    })
})

describe('planRename', () => {
    const make = () => ({
        desc: '이름: 서연', personality: '', scenario: '', firstMessage: '서연이 인사한다.',
        alternateGreetings: ['안녕', '서연아 안녕'], exampleMessage: '',
        globalLore: [
            { key: '서연', secondkey: '', comment: '서연', content: '서연은 학생', mode: 'normal' },
            { key: 'x', secondkey: '', comment: '폴더', content: '', mode: 'folder' },
        ],
    })

    it('plans changes per scope without writing', () => {
        const c = make()
        const msgs = [{ data: '서연을 만났다', role: 'char' }, { data: '안녕', role: 'user' }]
        const plan = planRename(c, msgs, '서연', '유나', new Set(['bot', 'lore', 'chat']))
        expect(plan.map((p) => p.field)).toEqual(['desc', 'firstMessage', 'altGreeting', 'loreTitle', 'loreKey', 'lore', 'chat'])
        expect(c.desc).toBe('이름: 서연')
        for (const p of plan) p.apply()
        expect(c.desc).toBe('이름: 유나')
        expect(c.alternateGreetings[1]).toBe('유나야 안녕')
        expect(c.globalLore[0]).toMatchObject({ key: '유나', comment: '유나', content: '유나는 학생' })
        expect(msgs[0].data).toBe('유나를 만났다')
    })

    it('respects scopes and empty input', () => {
        const c = make()
        expect(planRename(c, null, '서연', '유나', new Set(['lore'])).every((p) => p.scope === 'lore')).toBe(true)
        expect(planRename(c, null, '', '유나', new Set(['bot']))).toEqual([])
        expect(planRename(c, null, '서연', ' ', new Set(['bot']))).toEqual([])
    })
})

describe('replaceKeyword: word boundaries and ㄹ batchim (review)', () => {
    const r = (t: string, k: string, n: string) => replaceKeyword(t, k, n).text
    it.each([
        ['카이로에 갔다', '카이', '서연', '카이로에 갔다'],
        ['유나리가 왔다', '유나', '서연', '유나리가 왔다'],
        ['민수와 민', '민', '하늘', '민수와 하늘'],
        ['카이다운 말', '카이', '서연', '카이다운 말'],
        ['가을로 간다', '가을', '서연', '서연으로 간다'],
        ['가을로서 말한다', '가을', '유나', '유나로서 말한다'],
        ['가을으로 간다', '가을', '서연', '가을으로 간다'],
        ['카이로 간다', '카이', '서연', '서연으로 간다'],
        ['카이였다.', '카이', '서연', '서연이었다.'],
        ['카이라고 했다', '카이', '서연', '서연이라고 했다'],
        ['카이에게서 받았다', '카이', '서연', '서연에게서 받았다'],
        ['카이와는 달라', '카이', '서연', '서연과는 달라'],
        ['지훈이에게 말했다', '지훈', '유나', '유나에게 말했다'],
        ['카이다.', '카이', '서연', '서연이다.'],
    ])('%s (%s→%s)', (t, k, n, want) => expect(r(t, k, n)).toBe(want))
})

describe('planRename: chat swipes', () => {
    it('keeps the shown swipe in step with data and renames other swipes', () => {
        const msg = { role: 'char', data: '카이가 왔다', swipes: ['카이는 잤다', '카이가 왔다'], swipeId: 1 }
        const char = { desc: '', personality: '', scenario: '', firstMessage: '', alternateGreetings: [], exampleMessage: '', globalLore: [] }
        const plan = planRename(char, [msg], '카이', '서연', new Set(['chat'] as const))
        expect(plan.map((c) => c.title)).toEqual(['1', '1 · 1/2'])
        plan.forEach((c) => c.apply())
        expect(msg).toMatchObject({ data: '서연이 왔다', swipes: ['서연은 잤다', '서연이 왔다'] })
    })
})
