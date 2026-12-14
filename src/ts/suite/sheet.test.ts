import { describe, expect, test } from 'vitest'
import { analyzeSheet, fillField, findUnfilled, hasSheetKeep, isBlankValue, sanitizeSheetSettings, sheetOptionsFromSettings, stripBlankFields } from './sheet'

const s = (t: string) => stripBlankFields(t)

describe('isBlankValue', () => {
    test.each(['', '   ', '?', '???', '-', '…', '...', '미정', 'TBD', 'todo', '()', '[]', '""', '(눈 모양, 눈 색 등)'])('blank: %j', v => {
        expect(isBlankValue(v)).toBe(true)
    })
    test.each(['없음', '17', '검은 머리', '(비밀) 실은 왕족', '0', 'N/A?'])('not blank: %j', v => {
        expect(isBlankValue(v)).toBe(false)
    })
    test('hint can be turned off', () => {
        expect(isBlankValue('(눈 모양)', { hintAsEmpty: false })).toBe(false)
    })
    test('per-bot markers', () => {
        expect(isBlankValue('XX', { extraEmptyMarkers: ['xx'] })).toBe(true)
    })
})

describe('label forms', () => {
    test.each([
        '나이:', '나이 :', '나이：', '- 나이:', '* 나이:', '1. 나이:',
        '**나이:**', '**나이**:', '[나이]', '【나이】', '<나이></나이>',
    ])('%j with no value is dropped', label => {
        expect(s(`이름: 리나\n${label}\n성별: 여`)).toBe('이름: 리나\n성별: 여')
    })
    test.each([
        '나이: 17', '나이 : 17', '나이：17', '- 나이: 17', '**나이:** 17', '**나이**: 17', '[나이] 17', '【나이】 17', '<나이>17</나이>',
    ])('%j with a value is kept', line => {
        expect(s(`${line}\n성별:`)).toBe(line)
    })
})

describe('never drops content', () => {
    test('sentence colon, time, url', () => {
        const t = '그녀는 이렇게 말했다:\n- 첫째\n약속은 15:30\nhttps://example.com\n시간:'
        expect(s(t)).toBe('그녀는 이렇게 말했다:\n- 첫째\n약속은 15:30\nhttps://example.com')
    })
    test('code block is untouched', () => {
        const t = '```\n나이:\n```'
        expect(s(t)).toBe(t)
    })
    test('없음 is information', () => {
        expect(s('가족: 없음')).toBe('가족: 없음')
    })
    test('markdown link is not a label', () => {
        expect(s('[링크](https://a.b)')).toBe('[링크](https://a.b)')
    })
    test('every content line survives', () => {
        const t = '## 외형\n키:\n자유 서술 문단입니다.\n### 배경\n과거:\n\n그냥 문장'
        const out = s(t)
        expect(out).toContain('자유 서술 문단입니다.')
        expect(out).toContain('그냥 문장')
    })
})

describe('multi-line and groups', () => {
    test('value continues on the next line', () => {
        const t = '과거:\n어릴 적 마을이 불탔다.\n성격:'
        expect(s(t)).toBe('과거:\n어릴 적 마을이 불탔다.')
    })
    test('indented children are judged one by one', () => {
        const t = '외형:\n  키: 160\n  눈:\n성격: 밝음'
        expect(s(t)).toBe('외형:\n  키: 160\n성격: 밝음')
    })
    test('group with all blank children disappears', () => {
        const t = '이름: 리나\n- 외형:\n  - 키:\n  - 눈: ?\n성격: 밝음'
        expect(s(t)).toBe('이름: 리나\n성격: 밝음')
    })
    test('list items under a plain label are its children', () => {
        expect(s('[규칙]\n- 통금: 22:00\n- 외출:\n[소문] ???')).toBe('[규칙]\n- 통금: 22:00')
        expect(s('외형:\n- 키:\n- 눈:\n성격: 밝음')).toBe('성격: 밝음')
        expect(s('취미:\n- 독서\n- 낚시')).toBe('취미:\n- 독서\n- 낚시')
    })
    test('list items next to a list label are siblings', () => {
        expect(s('- 외형:\n- 키: 160\n- 눈:')).toBe('- 키: 160')
    })
    test('unindented siblings: only the blank head goes', () => {
        const t = '외형:\n키: 160\n눈:'
        expect(s(t)).toBe('키: 160')
    })
    test('heading section with only blanks disappears', () => {
        const t = '## 리나\n나이: 17\n### 외형\n체형:\n얼굴:\n\n### 성격\n성격: 밝음'
        expect(s(t)).toBe('## 리나\n나이: 17\n### 성격\n성격: 밝음')
    })
    test('tag block with only blanks disappears', () => {
        const t = '<외형>\n키:\n눈:\n</외형>\n<성격>\n밝음\n</성격>'
        expect(s(t)).toBe('<성격>\n밝음\n</성격>')
    })
    test('blank lines do not pile up', () => {
        const t = '이름: 리나\n\n### 외형\n체형:\n\n### 성격\n성격: 밝음\n\n### 취향\n좋아하는것:\n'
        expect(s(t)).toBe('이름: 리나\n\n### 성격\n성격: 밝음')
    })
})

describe('full template', () => {
    const template = `## (이름)
별명:
나이:
성별:
종족:
### 외형
체형:
얼굴:
특징:
자주 입는 복장:
### 배경
소속:
가족:
과거:
### 성격
성격:
말투:
목표:
결점:

### 취향
좋아하는것:
싫어하는것: `
    test('an empty template sends nothing', () => {
        expect(s(template)).toBe('')
    })
    test('partly filled template keeps only filled lines', () => {
        const filled = template
            .replace('## (이름)', '## 리나')
            .replace('나이:', '나이: 17')
            .replace('말투:', '말투: 존댓말')
        expect(s(filled)).toBe('## 리나\n나이: 17\n### 성격\n말투: 존댓말')
    })
    test('unfilled list for the tracker', () => {
        const r = analyzeSheet(template.replace('나이:', '나이: 17'))
        const unfilled = r.lines.filter(l => l.unfilled).map(l => l.label)
        expect(unfilled).toContain('별명')
        expect(unfilled).not.toContain('나이')
    })
})

test('text without blanks is returned as is', () => {
    const t = '이름: 리나\n\n\n나이: 17\n'
    expect(s(t)).toBe(t)
})

describe('findUnfilled', () => {
    test('paths from headings, tags and groups', () => {
        const t = '## 리나\n나이: 17\n### 외형\n체형: (키, 몸매)\n얼굴:\n<배경>\n소속:\n</배경>\n[규칙]\n- 외출:\n- 통금: 22:00'
        expect(findUnfilled(t)).toEqual([
            { line: 3, label: '체형', value: '(키, 몸매)', path: ['리나', '외형'] },
            { line: 4, label: '얼굴', value: '', path: ['리나', '외형'] },
            { line: 6, label: '소속', value: '', path: ['리나', '외형', '배경'] },
            { line: 9, label: '외출', value: '', path: ['리나', '외형', '규칙'] },
        ])
    })
    test('group heads are not listed, only their fields', () => {
        expect(findUnfilled('외형:\n- 키:\n- 눈:').map(f => f.label)).toEqual(['키', '눈'])
    })
    test('multi-line values are filled', () => {
        expect(findUnfilled('과거:\n어릴 적 마을이 불탔다.')).toEqual([])
    })
})

describe('fillField', () => {
    test.each([
        ['나이:', '나이: 17'],
        ['나이 :  ', '나이 : 17'],
        ['나이：???', '나이： 17'],
        ['- 나이: (숫자)', '- 나이: 17'],
        ['**나이:**', '**나이:** 17'],
        ['**나이**:', '**나이**: 17'],
        ['[나이]', '[나이] 17'],
        ['【나이】 미정', '【나이】 17'],
        ['<나이></나이>', '<나이>17</나이>'],
    ])('%j', (line, expected) => {
        expect(fillField(`이름: 리나\n${line}\n끝`, 1, ' 17 ')).toBe(`이름: 리나\n${expected}\n끝`)
    })
    test('non-label line is left alone', () => {
        expect(fillField('그냥 문장', 0, 'x')).toBe('그냥 문장')
    })
})

test('markers split on commas and newlines', () => {
    expect(sheetOptionsFromSettings({ emptyMarkers: 'N/A, XXX\n없음 ' }).extraEmptyMarkers).toEqual(['N/A', 'XXX', '없음'])
})

describe('@@sheet_keep', () => {
    const tpl = '@@sheet_keep\n@@depth 0\n[상태창 형식]\n위치:\nHP:'
    test('detected only among the leading decorator lines', () => {
        expect(hasSheetKeep(tpl)).toBe(true)
        expect(hasSheetKeep('@@depth 0\n@@sheet_keep\n이름:')).toBe(true)
        expect(hasSheetKeep('이름:\n@@sheet_keep')).toBe(false)
        expect(hasSheetKeep('@@sheet_keeper\n이름:')).toBe(false)
    })
    test('nothing is stripped or tracked', () => {
        expect(stripBlankFields(tpl)).toBe(tpl)
        expect(findUnfilled(tpl)).toEqual([])
    })
})

describe('imported settings', () => {
    test('wrong types do not throw', () => {
        expect(sanitizeSheetSettings({ stripBlank: 'yes', emptyMarkers: ['없음?', 3], hintAsEmpty: false })).toEqual({ emptyMarkers: '없음?', hintAsEmpty: false })
        expect(sanitizeSheetSettings([1])).toBeUndefined()
        expect(sheetOptionsFromSettings({ emptyMarkers: ['x'] as unknown as string }).extraEmptyMarkers).toEqual(['x'])
        expect(sheetOptionsFromSettings({ emptyMarkers: 5 as unknown as string }).extraEmptyMarkers).toEqual([])
    })
})
