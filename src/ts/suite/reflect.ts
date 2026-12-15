// Sheet Suite: "reflect this conversation". The auxiliary model reads the bot's
// sheets (description + lorebook entries, numbered by line) and the recent chat,
// and proposes line edits; the user picks which ones to apply.

import { findUnfilled, type SheetOptions } from './sheet'

export type ReflectTarget = { kind: 'desc' } | { kind: 'lore', index: number }

export interface ReflectProposal {
    id: number
    target: ReflectTarget | null
    /** replace: line `line` becomes `text` ('' deletes it). insert: `text` goes after line `line` (0 = top, null = end). newLore: a new entry. */
    op: 'replace' | 'insert' | 'newLore'
    line: number | null
    /** For replace: the line as it was when the proposal was made. */
    old?: string
    text: string
    title?: string
    reason?: string
}

interface LoreLike { comment?: string, key?: string, secondkey?: string, content?: string, mode?: string }
export interface ReflectCharLike { name?: string, desc?: string, globalLore?: LoreLike[] }
interface MessageLike { role: string, data: string, isComment?: boolean, disabled?: boolean | string }

/** Sheets the model may edit: the description and non-folder lorebook entries. */
export function reflectSources(char: ReflectCharLike): { target: ReflectTarget, title: string, text: string }[] {
    const out: { target: ReflectTarget, title: string, text: string }[] = [
        { target: { kind: 'desc' }, title: 'desc', text: char.desc ?? '' },
    ]
    ;(char.globalLore ?? []).forEach((lore, index) => {
        if (lore.mode === 'folder') return
        out.push({ target: { kind: 'lore', index }, title: lore.comment || lore.key || `#${index}`, text: lore.content ?? '' })
    })
    return out
}

/**
 * The sheets worth sending for these messages: the description, entries with
 * blanks, and entries whose title or keys appear in the messages. Sending every
 * entry of a large lorebook would cost far more than the messages themselves.
 */
export function relevantSources(char: ReflectCharLike, messages: MessageLike[], picked: Iterable<number>, opts: SheetOptions = {}) {
    const chat = [...new Set(picked)].map((i) => messages[i]).filter((m) => m && isUsableMessage(m)).map((m) => m.data).join('\n').toLowerCase()
    const mentioned = (lore: LoreLike) => [lore.comment, ...(lore.key ?? '').split(','), ...(lore.secondkey ?? '').split(',')]
        .map((k) => (k ?? '').trim().toLowerCase())
        .some((k) => k.length > 0 && chat.includes(k))
    return reflectSources(char).filter((src) => {
        if (src.target.kind === 'desc') return true
        const lore = char.globalLore?.[src.target.index]
        return !!lore && (findUnfilled(src.text, opts).length > 0 || mentioned(lore))
    })
}

export function targetId(t: ReflectTarget): string {
    return t.kind === 'desc' ? 'desc' : `lore:${t.index}`
}

function parseTargetId(s: unknown): ReflectTarget | null {
    if (s === 'desc') return { kind: 'desc' }
    const m = typeof s === 'string' ? /^lore:(\d+)$/.exec(s.trim()) : null
    return m ? { kind: 'lore', index: Number(m[1]) } : null
}

function numbered(text: string): string {
    return text.split('\n').map((l, i) => `${i + 1}| ${l}`).join('\n')
}

/** Whether a message can be sent: not a comment, not disabled, not empty. */
export function isUsableMessage(m: MessageLike): boolean {
    return !m.isComment && !m.disabled && !!m.data?.trim()
}

/** The chosen messages (indexes into `messages`), in chat order, as "name: text" blocks. */
export function chatTranscript(messages: MessageLike[], charName: string, userName: string, picked: Iterable<number>): string {
    return [...new Set(picked)].sort((a, b) => a - b)
        .map((i) => messages[i])
        .filter((m) => m && isUsableMessage(m))
        .map((m) => `${m.role === 'user' ? userName : charName}: ${m.data.trim()}`)
        .join('\n\n')
}

export const REFLECT_SYSTEM = `You are an editor helping to build a character bot. Read the bot's sheets (description, lorebook entries) and part of a chat, and propose edits that add facts newly established in the chat to the sheets.

Rules:
- Only add what the chat makes clear. Do not guess.
- If a blank field (the "Blanks" list below) can be filled from the chat, fill it first.
- Follow the existing format (label: value, headings, list markers).
- Leave unrelated lines alone. Do not make edits that only polish wording.
- Propose a new lorebook entry (newLore) for an important new subject such as a character, place, group, object, or event that deserves its own entry. Use a concise title suitable as a trigger keyword. Prefer updating an existing entry for the same subject.
- Write in Korean.
- If there is nothing to add, output an empty array.

Output a single JSON array only, with no explanation or code fences. Each item is one of:
{"target":"desc" or "lore:N","op":"replace","line":line number,"text":"the whole new line","reason":"short reason"}
{"target":...,"op":"insert","line":insert after this line (0 = at the top),"text":"new line","reason":...}
{"op":"newLore","title":"entry title","text":"entry content (may span lines)","reason":...}`

/** The prompt for the auxiliary model. */
export function buildReflectPrompt(char: ReflectCharLike, messages: MessageLike[], pickedIn: Iterable<number>, userName: string, opts: SheetOptions = {}, system: string = REFLECT_SYSTEM, selected?: ReturnType<typeof reflectSources>, allowNewLore = true) {
    const picked = [...pickedIn]
    const charName = char.name || 'char'
    const parts: string[] = []
    const sources = selected ?? relevantSources(char, messages, picked, opts)
    for (const src of sources) {
        const blanks = findUnfilled(src.text, opts).map((f) => `line ${f.line + 1} ${f.label}`)
        parts.push(`### [${targetId(src.target)}] ${src.target.kind === 'desc' ? 'Description' : src.title}\n`
            + (blanks.length ? `Blanks: ${blanks.join(', ')}\n` : '')
            + '```\n' + numbered(src.text) + '\n```')
    }
    const fieldRule = sources.some(src => src.target.kind === 'lore')
        ? `
For an existing lorebook subject, actively look for newly established facts even when there are no blanks. If a relevant field is missing, propose one insert per new "label: value" line inside that entry. Match nearby formatting and place it after the most related line in the correct section. If the field already exists, update it instead of duplicating it. Never use newLore for a field.
Example only: if the chat establishes reading as a hobby, use {"target":"lore:N","op":"insert","line":2,"text":"취미: 독서","reason":"대화에서 취미를 밝힘"}. Use the actual target ID and preceding line number from the sheet.`
        : ''
    const scope = sources.length === 0 && allowNewLore
        ? 'Only propose newLore entries. Do not replace or insert lines.'
        : 'Only replace or insert lines in the listed sheets.' + (allowNewLore
            ? ' You may also propose new lorebook entries using {"op":"newLore","title":"entry title","text":"entry content","reason":"short reason"}.'
            : ' Do not propose newLore.')
    const user = `## Sheets\n\n${parts.join('\n\n')}\n\n## Chat\n\n${chatTranscript(messages, charName, userName, picked)}\n\n## Edits (JSON array)`
    return [
        { role: 'system' as const, content: system + '\n' + scope + fieldRule },
        { role: 'user' as const, content: user },
    ]
}

/** First JSON array in the text (fences and prose around it are ignored). */
function extractArray(text: string): unknown[] | null {
    const cleaned = text.replace(/<Thoughts>[\s\S]*?<\/Thoughts>/g, '').replace(/```(?:json)?/gi, '')
    const start = cleaned.indexOf('[')
    if (start < 0) return null
    for (let end = cleaned.lastIndexOf(']'); end > start; end = cleaned.lastIndexOf(']', end - 1)) {
        try {
            const v = JSON.parse(cleaned.slice(start, end + 1))
            if (Array.isArray(v)) return v
        } catch { /* try a shorter span */ }
    }
    return null
}

/**
 * Parse the model's answer against the sheets it was shown. Proposals that do
 * not fit (unknown target, line out of range, no-op) are dropped.
 */
export function parseReflectResponse(text: string, char: ReflectCharLike, selected?: ReturnType<typeof reflectSources>, allowNewLore = true): ReflectProposal[] | null {
    const arr = extractArray(text)
    if (!arr) return null
    const sources = new Map((selected ?? reflectSources(char)).map((s) => [targetId(s.target), s.text.split('\n')]))
    const out: ReflectProposal[] = []
    for (const raw of arr) {
        if (!raw || typeof raw !== 'object') continue
        const r = raw as Record<string, unknown>
        const text = typeof r.text === 'string' ? r.text : ''
        const reason = typeof r.reason === 'string' ? r.reason : undefined
        if (r.op === 'newLore') {
            if (!allowNewLore) continue
            const title = typeof r.title === 'string' ? r.title.trim() : ''
            if (!title || !text.trim()) continue
            out.push({ id: out.length, target: null, op: 'newLore', line: null, text: text.trim(), title, reason })
            continue
        }
        const target = parseTargetId(r.target)
        const lines = target ? sources.get(targetId(target)) : undefined
        if (!target || !lines) continue
        const line = typeof r.line === 'number' && Number.isInteger(r.line) ? r.line : null
        if (r.op === 'replace') {
            if (line === null || line < 1 || line > lines.length) continue
            const old = lines[line - 1]
            if (old === text) continue
            out.push({ id: out.length, target, op: 'replace', line, old, text, reason })
        } else if (r.op === 'insert') {
            if (!text.trim()) continue
            if (line !== null && (line < 0 || line > lines.length)) continue
            out.push({ id: out.length, target, op: 'insert', line, text, reason })
        }
    }
    return out
}

/**
 * Apply proposals to one text. Line numbers refer to the text the proposals
 * were made against; a replace whose line no longer matches `old` is skipped.
 * Returns the new text and the ids that were applied.
 */
export function applyToText(text: string, proposals: ReflectProposal[]): { text: string, applied: number[], rebase: (p: ReflectProposal) => ReflectProposal } {
    const lines = text.split('\n')
    const replace = new Map<number, ReflectProposal>()
    const inserts = new Map<number, ReflectProposal[]>()
    const applied: number[] = []
    for (const p of proposals) {
        if (p.op === 'replace' && p.line !== null) {
            if (lines[p.line - 1] !== p.old || replace.has(p.line)) continue
            replace.set(p.line, p)
            applied.push(p.id)
        } else if (p.op === 'insert') {
            const at = p.line === null ? lines.length : Math.min(p.line, lines.length)
            const list = inserts.get(at) ?? []
            list.push(p)
            inserts.set(at, list)
            applied.push(p.id)
        }
    }
    const out: string[] = []
    // start[k]: output length before old line k (1-based); after[k]: after line k and its inserts (k = 0: the top).
    const start: number[] = []
    const after: number[] = []
    const emitInserts = (at: number) => { for (const p of inserts.get(at) ?? []) out.push(...p.text.split('\n')) }
    emitInserts(0)
    after[0] = out.length
    lines.forEach((l, i) => {
        start[i + 1] = out.length
        const r = replace.get(i + 1)
        if (!r) out.push(l)
        else if (r.text !== '') out.push(...r.text.split('\n'))
        emitInserts(i + 1)
        after[i + 1] = out.length
    })
    /** A proposal not applied now, renumbered against the new text (a replaced line keeps its number but no longer matches `old`). */
    const rebase = (p: ReflectProposal): ReflectProposal => {
        if (p.line === null || p.op === 'newLore') return p
        if (p.op === 'replace') return start[p.line] === undefined ? p : { ...p, line: start[p.line] + 1 }
        const at = Math.min(p.line, lines.length)
        return { ...p, line: after[at] }
    }
    return { text: out.join('\n'), applied, rebase }
}
