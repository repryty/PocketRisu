import { describe, it, expect } from 'vitest'
import { isNameLabel, genderFromSheet, buildFillPrompt, parseFillResponse } from './fill'
import { findUnfilled } from './sheet'

describe('isNameLabel', () => {
    it.each(['이름', '성명', '본명', 'Name', 'full name', ' 이름 '])('%s is a name field', (l) => expect(isNameLabel(l)).toBe(true))
    it.each(['별명', '이름의 뜻', '나이', 'nickname'])('%s is not', (l) => expect(isNameLabel(l)).toBe(false))
})

describe('genderFromSheet', () => {
    it.each([
        ['성별: 여', 'female'], ['- 성별: 여성', 'female'], ['**성별**: 남자', 'male'], ['Gender: male', 'male'],
        ['성별: ???', 'random'], ['나이: 17', 'random'], ['성별：F', 'female'],
    ])('%s → %s', (t, g) => expect(genderFromSheet(`## x\n${t}\n키: 160`)).toBe(g))
})

describe('fill prompt and response', () => {
    const text = '## 카이\n나이: 17\n성격: ???\n외모:\n- 눈: (눈 모양, 색)\n이름:'
    const fields = findUnfilled(text)

    it('lists the blank lines with path and hint, plus context', () => {
        const [, user] = buildFillPrompt({ title: '카이', text }, fields, { title: '설명', text: '## 리나' })
        expect(user.content).toContain('## Reference: 설명')
        expect(user.content).toContain('3| 성격: ???')
        expect(user.content).toMatch(/- line 3: .*성격/)
        expect(user.content).toMatch(/- line 5: .*눈 \(hint: \(눈 모양, 색\)\)/)
    })

    it('keeps only asked lines and cleans candidates', () => {
        const res = parseFillResponse('```json\n{"3":["까칠함","까칠함"," 다정함\\n그러나 서툼 ",1],"2":["x"],"5":[],"99":["y"]}\n```', fields)!
        expect([...res.entries()]).toEqual([[2, ['까칠함', '다정함 그러나 서툼']]])
        expect(parseFillResponse('없음', fields)).toBeNull()
    })
})
