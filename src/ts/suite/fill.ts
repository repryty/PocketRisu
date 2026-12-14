// Sheet Suite: candidate values for blank fields. Name fields are rolled from
// the name DB (no model); other fields ask the auxiliary model for a few
// distinct candidates, and the user picks one.

import type { UnfilledField } from './sheet'

export const FILL_CANDIDATES = 3

const NAME_LABEL = /^(?:이름|성명|본명|풀\s*네임|full\s*name|name)$/i

/** Whether a field holds a person's name, so it is filled from the name DB. */
export function isNameLabel(label: string): boolean {
    return NAME_LABEL.test(label.trim())
}

/** The gender a sheet states in a `성별:`-style line, for name rolls. */
export function genderFromSheet(text: string): 'male' | 'female' | 'random' {
    const m = /^\s*(?:[-*+•]\s*)?(?:\*\*)?(?:성별|gender|sex)(?:\*\*)?\s*[:：]\s*(.+)$/im.exec(text)
    if (!m) return 'random'
    const v = m[1].trim().toLowerCase()
    if (/^(?:여|여자|여성|female|f|woman|girl)\b|^여/.test(v)) return 'female'
    if (/^(?:남|남자|남성|male|m|man|boy)\b|^남/.test(v)) return 'male'
    return 'random'
}

export interface FillSource {
    /** Shown to the model as the entry's name. */
    title: string
    text: string
}

export const FILL_SYSTEM = `너는 캐릭터 봇 제작을 돕는 작가다. 시트의 빈칸마다 넣을 값 후보를 ${FILL_CANDIDATES}개씩 낸다.

규칙:
- 시트의 다른 내용과 맞아야 한다. 이미 적힌 설정을 바꾸지 않는다.
- 후보끼리는 분명히 달라야 한다. 흔하고 뻔한 설정은 피한다.
- 값만 쓴다. 라벨이나 설명은 붙이지 않는다. 시트의 다른 값과 비슷한 길이와 말투로 쓴다.
- 빈칸에 괄호 안내문이 있으면 그 안내를 따른다.

출력은 JSON 객체 하나만. 키는 줄 번호, 값은 후보 문자열 배열:
{"12":["후보1","후보2","후보3"],"15":[...]}`

function numbered(text: string): string {
    return text.split('\n').map((l, i) => `${i + 1}| ${l}`).join('\n')
}

/**
 * The prompt asking for candidates for `fields` of `source`. `context` is the
 * bot description when `source` is a lorebook entry, so the entry fits the bot.
 */
export function buildFillPrompt(source: FillSource, fields: UnfilledField[], context?: FillSource, system: string = FILL_SYSTEM) {
    const want = fields.map((f) => {
        const path = f.path.length ? `${f.path.join(' › ')} › ` : ''
        return `- ${f.line + 1}행: ${path}${f.label}${f.value ? ` (안내: ${f.value})` : ''}`
    }).join('\n')
    const parts: string[] = []
    if (context && context.text.trim()) parts.push(`## 참고: ${context.title}\n\`\`\`\n${context.text}\n\`\`\``)
    parts.push(`## 시트: ${source.title}\n\`\`\`\n${numbered(source.text)}\n\`\`\``)
    parts.push(`## 채울 빈칸\n${want}\n\n## 후보 (JSON 객체)`)
    return [
        { role: 'system' as const, content: system },
        { role: 'user' as const, content: parts.join('\n\n') },
    ]
}

/** Candidates per 0-based line; only the asked lines, trimmed, deduplicated, single-line. */
export function parseFillResponse(text: string, fields: UnfilledField[]): Map<number, string[]> | null {
    const cleaned = text.replace(/<Thoughts>[\s\S]*?<\/Thoughts>/g, '').replace(/```(?:json)?/gi, '')
    const start = cleaned.indexOf('{')
    if (start < 0) return null
    let obj: Record<string, unknown> | null = null
    for (let end = cleaned.lastIndexOf('}'); end > start && !obj; end = cleaned.lastIndexOf('}', end - 1)) {
        try {
            const v = JSON.parse(cleaned.slice(start, end + 1))
            if (v && typeof v === 'object' && !Array.isArray(v)) obj = v
        } catch { /* try a shorter span */ }
    }
    if (!obj) return null
    const asked = new Set(fields.map((f) => f.line))
    const out = new Map<number, string[]>()
    for (const [k, v] of Object.entries(obj)) {
        const line = Number(k) - 1
        if (!Number.isInteger(line) || !asked.has(line) || !Array.isArray(v)) continue
        const seen = new Set<string>()
        const list: string[] = []
        for (const c of v) {
            if (typeof c !== 'string') continue
            const s = c.replace(/\s*\n\s*/g, ' ').trim()
            if (!s || seen.has(s)) continue
            seen.add(s)
            list.push(s)
        }
        if (list.length) out.set(line, list)
    }
    return out
}
