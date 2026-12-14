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

export const REFLECT_SYSTEM = `너는 캐릭터 봇 제작을 돕는 편집자다. 봇의 시트(설명, 로어북 항목)와 대화 일부를 읽고, 대화에서 새로 확정된 사실을 시트에 반영할 수정안을 낸다.

규칙:
- 대화에서 분명히 드러난 것만 반영한다. 추측하지 않는다.
- 비어 있는 칸(아래 "빈칸" 목록)을 대화로 채울 수 있으면 우선 채운다.
- 기존 표기 방식(라벨: 값, 제목, 목록 기호)을 그대로 따른다.
- 관련 없는 줄은 건드리지 않는다. 문장을 다듬기만 하는 수정은 하지 않는다.
- 시트에 없는 새 인물·장소가 대화에서 중요해졌으면 새 로어북 항목을 제안할 수 있다.
- 반영할 것이 없으면 빈 배열을 낸다.

출력은 JSON 배열 하나만. 설명이나 코드 블록 표시는 붙이지 않는다. 각 원소:
{"target":"desc" 또는 "lore:번호","op":"replace","line":줄번호,"text":"바뀐 줄 전체","reason":"짧은 근거"}
{"target":...,"op":"insert","line":이 줄 뒤에 넣음(0이면 맨 앞),"text":"새 줄","reason":...}
{"op":"newLore","title":"항목 제목","text":"항목 내용(여러 줄 가능)","reason":...}`

/** The prompt for the auxiliary model. */
export function buildReflectPrompt(char: ReflectCharLike, messages: MessageLike[], pickedIn: Iterable<number>, userName: string, opts: SheetOptions = {}, system: string = REFLECT_SYSTEM) {
    const picked = [...pickedIn]
    const charName = char.name || 'char'
    const parts: string[] = []
    for (const src of relevantSources(char, messages, picked, opts)) {
        const blanks = findUnfilled(src.text, opts).map((f) => `${f.line + 1}행 ${f.label}`)
        parts.push(`### [${targetId(src.target)}] ${src.target.kind === 'desc' ? '설명' : src.title}\n`
            + (blanks.length ? `빈칸: ${blanks.join(', ')}\n` : '')
            + '```\n' + numbered(src.text) + '\n```')
    }
    const user = `## 시트\n\n${parts.join('\n\n')}\n\n## 대화\n\n${chatTranscript(messages, charName, userName, picked)}\n\n## 수정안 (JSON 배열)`
    return [
        { role: 'system' as const, content: system },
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
export function parseReflectResponse(text: string, char: ReflectCharLike): ReflectProposal[] | null {
    const arr = extractArray(text)
    if (!arr) return null
    const sources = new Map(reflectSources(char).map((s) => [targetId(s.target), s.text.split('\n')]))
    const out: ReflectProposal[] = []
    for (const raw of arr) {
        if (!raw || typeof raw !== 'object') continue
        const r = raw as Record<string, unknown>
        const text = typeof r.text === 'string' ? r.text : ''
        const reason = typeof r.reason === 'string' ? r.reason : undefined
        if (r.op === 'newLore') {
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
