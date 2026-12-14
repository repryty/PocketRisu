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

export const FILL_SYSTEM = `You are a writer helping to build a character bot. For each blank field in the sheet, give ${FILL_CANDIDATES} candidate values.

Rules:
- Stay consistent with the rest of the sheet. Do not change anything already written.
- Make the candidates clearly different from each other. Avoid common, predictable choices.
- Write only the value, with no label or explanation. Match the length and tone of the other values in the sheet.
- If a blank has a hint in parentheses, follow it.
- Write in the same language as the sheet.

Output a single JSON object only. Keys are line numbers, values are arrays of candidate strings:
{"12":["candidate 1","candidate 2","candidate 3"],"15":[...]}`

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
        return `- line ${f.line + 1}: ${path}${f.label}${f.value ? ` (hint: ${f.value})` : ''}`
    }).join('\n')
    const parts: string[] = []
    if (context && context.text.trim()) parts.push(`## Reference: ${context.title}\n\`\`\`\n${context.text}\n\`\`\``)
    parts.push(`## Sheet: ${source.title}\n\`\`\`\n${numbered(source.text)}\n\`\`\``)
    parts.push(`## Blanks to fill\n${want}\n\n## Candidates (JSON object)`)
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
