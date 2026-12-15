import { describe, it, expect } from 'vitest'
import { buildReflectPrompt, parseReflectResponse, applyToText, chatTranscript, relevantSources, reflectSources, type ReflectProposal } from './reflect'

const char = {
    name: '리나',
    desc: '## 리나\n나이: 17\n좋아하는것:\n결점: ???',
    globalLore: [
        { comment: '카이', content: '## 카이\n관계: 소꿉친구', mode: 'normal' },
        { comment: '폴더', content: '', mode: 'folder', key: 'folder:x' },
        { comment: '학교', content: '위치: 수도', mode: 'normal' },
    ],
}

describe('buildReflectPrompt', () => {
    it('numbers lines, lists blanks, skips folders and includes the chat', () => {
        const [sys, user] = buildReflectPrompt(char, [
            { role: 'user', data: '카이 말고 좋아하는 게 뭐야?' },
            { role: 'char', data: '딸기 케이크!' },
            { role: 'char', data: 'x', isComment: true },
        ], [0, 1, 2], '유저')
        expect(sys.role).toBe('system')
        expect(user.content).toContain('[desc]')
        expect(user.content).toContain('3| 좋아하는것:')
        expect(user.content).toMatch(/Blanks: .*line 3 좋아하는것/)
        expect(user.content).toContain('[lore:0] 카이')
        expect(user.content).not.toContain('[lore:2]')
        expect(user.content).not.toContain('폴더')
        expect(user.content).toContain('유저: 카이 말고 좋아하는 게 뭐야?')
        expect(user.content).toContain('리나: 딸기 케이크!')
        expect(user.content).not.toContain('리나: x')
    })
})

describe('chatTranscript', () => {
    it('sends only the picked messages, in chat order', () => {
        const msgs = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'char' : 'user', data: `m${i}`, isComment: i === 8 }))
        expect(chatTranscript(msgs, 'c', 'u', [9, 2, 2, 8, 42])).toBe('u: m2\n\nc: m9')
        expect(chatTranscript(msgs, 'c', 'u', [])).toBe('')
    })
})

describe('parseReflectResponse', () => {
    it('reads a fenced array and validates each proposal', () => {
        const text = 'sure\n```json\n' + JSON.stringify([
            { target: 'desc', op: 'replace', line: 3, text: '좋아하는것: 딸기 케이크', reason: '대화' },
            { target: 'desc', op: 'replace', line: 2, text: '나이: 17' },
            { target: 'desc', op: 'replace', line: 99, text: 'x' },
            { target: 'lore:1', op: 'insert', line: 0, text: 'x' },
            { target: 'lore:0', op: 'insert', line: 2, text: '최근: 다툼' },
            { target: 'lore:2', op: 'insert', text: '분위기: 엄격' },
            { op: 'newLore', title: '세라', text: '## 세라\n관계: 라이벌' },
            { op: 'newLore', title: '', text: 'x' },
            'junk',
        ]) + '\n```'
        const p = parseReflectResponse(text, char)!
        expect(p.map((x) => [x.op, x.target && (x.target.kind === 'desc' ? 'desc' : x.target.index), x.line])).toEqual([
            ['replace', 'desc', 3], ['insert', 0, 2], ['insert', 2, null], ['newLore', null, null],
        ])
        expect(p[0].old).toBe('좋아하는것:')
        expect(p.map((x) => x.id)).toEqual([0, 1, 2, 3])
    })
    it('returns null without an array and [] for an empty one', () => {
        expect(parseReflectResponse('반영할 것 없음', char)).toBeNull()
        expect(parseReflectResponse('[]', char)).toEqual([])
    })
})

describe('applyToText', () => {
    const P = (p: Partial<ReflectProposal>): ReflectProposal => ({ id: 0, target: { kind: 'desc' }, op: 'replace', line: null, text: '', ...p })
    it('applies replaces and inserts against the original numbering', () => {
        const r = applyToText('a\nb\nc', [
            P({ id: 1, op: 'replace', line: 2, old: 'b', text: 'B' }),
            P({ id: 2, op: 'insert', line: 0, text: 'top' }),
            P({ id: 3, op: 'insert', line: 2, text: 'after b\nmore' }),
            P({ id: 4, op: 'insert', line: null, text: 'end' }),
            P({ id: 5, op: 'replace', line: 3, old: 'c', text: '' }),
        ])
        expect(r.text).toBe('top\na\nB\nafter b\nmore\nend')
        expect(r.applied).toEqual([1, 2, 3, 4, 5])
    })
    it('skips a replace whose line changed', () => {
        const r = applyToText('a\nchanged', [P({ id: 1, op: 'replace', line: 2, old: 'b', text: 'B' })])
        expect(r).toMatchObject({ text: 'a\nchanged', applied: [] })
    })
    it('renumbers the proposals left for later so they still apply', () => {
        const all = [
            P({ id: 1, op: 'insert', line: 1, text: 'x\ny' }),
            P({ id: 2, op: 'replace', line: 3, old: 'c', text: 'C' }),
            P({ id: 3, op: 'insert', line: 3, text: 'after c' }),
            P({ id: 4, op: 'replace', line: 2, old: 'b', text: 'B1\nB2' }),
        ]
        const first = applyToText('a\nb\nc', all.filter((p) => p.id === 1 || p.id === 4))
        expect(first.text).toBe('a\nx\ny\nB1\nB2\nc')
        const rest = all.filter((p) => p.id === 2 || p.id === 3).map(first.rebase)
        expect(rest.map((p) => p.line)).toEqual([6, 6])
        expect(applyToText(first.text, rest).text).toBe('a\nx\ny\nB1\nB2\nC\nafter c')
    })
})

describe('relevantSources', () => {
    const big = {
        name: '리나',
        desc: '## 리나\n나이: 17',
        globalLore: [
            { comment: '카이', key: '카이, 소꿉친구', content: '관계: 친구' },
            { comment: '세라', key: '세라', content: '나이:' },
            { comment: '학교', key: '마법학교', content: '[장소] 학교' },
            { comment: '폴더', mode: 'folder', content: '' },
        ],
    }
    it('sends the description, entries with blanks, and entries mentioned in the picked messages', () => {
        const msgs = [{ role: 'user', data: '마법학교 얘기' }, { role: 'char', data: '카이가 왔다' }]
        expect(relevantSources(big, msgs, [1]).map((s) => s.title)).toEqual(['desc', '카이', '세라'])
        expect(relevantSources(big, msgs, [0, 1]).map((s) => s.title)).toEqual(['desc', '카이', '세라', '학교'])
    })
})

it('limits manual reflection to the exact sheets selected, retaining original indexes', () => {
    const selected = reflectSources(char).filter(s => s.title === '학교')
    const [system, user] = buildReflectPrompt(char, [{ role: 'user', data: '카이' }], [0], '유저', {}, undefined, selected)
    expect(user.content).toContain('[lore:2]')
    expect(user.content).not.toContain('[desc]')
    expect(user.content).not.toContain('[lore:0]')
    const edits = ['desc', 'lore:0', 'lore:2'].map(target => ({ target, op: 'replace', line: 1, text: '위치: 북쪽' }))
    const result = parseReflectResponse(JSON.stringify([...edits, { op: 'newLore', title: '새 항목', text: '내용' }]), char, selected)
    expect(system.content).not.toContain('Do not propose newLore')
    expect(result?.map(p => p.target)).toEqual([{ kind: 'lore', index: 2 }, null])
})

it('supports new entries alone and respects opting out', () => {
    const response = JSON.stringify([
        { op: 'newLore', title: '검은 숲', text: '왕국 북쪽의 숲' },
        { op: 'insert', target: 'desc', line: 0, text: '숲' },
    ])
    expect(buildReflectPrompt(char, [], [], '', {}, undefined, [])[0].content).toContain('Only propose newLore')
    expect(parseReflectResponse(response, char, [])?.map(p => p.op)).toEqual(['newLore'])
    expect(buildReflectPrompt(char, [], [], '', {}, undefined, undefined, false)[0].content).toContain('Do not propose newLore')
    expect(parseReflectResponse(response, char, undefined, false)?.map(p => p.op)).toEqual(['insert'])
})

it('inserts a missing field inside an existing entry even with new entries disabled', () => {
    const selected = [{ target: { kind: 'lore' as const, index: 0 }, title: '카이', text: '이름: 카이\n성격: 활발함\n## 관계' }]
    const [system] = buildReflectPrompt(char, [{ role: 'user', data: '카이의 취미는 등산이야.' }], [0], '유저', {}, undefined, selected, false)
    expect(system.content).toContain('one insert per new "label: value"')
    const proposals = parseReflectResponse(JSON.stringify([
        { target: 'lore:0', op: 'insert', line: 2, text: '취미: 등산' },
        { op: 'newLore', title: '카이', text: '취미: 등산' },
    ]), char, selected, false)
    expect(proposals).toHaveLength(1)
    expect(applyToText(selected[0].text, proposals!).text).toBe('이름: 카이\n성격: 활발함\n취미: 등산\n## 관계')
})
