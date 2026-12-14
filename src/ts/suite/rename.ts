// Sheet Suite: replace a keyword (usually a character name) with another
// name across the bot and/or the current chat, fixing the particle that
// follows each occurrence (es-hangul josa).

import { josa, hasBatchim } from 'es-hangul'

type JosaOption = Parameters<typeof josa.pick>[1]

/** Every particle pair es-hangul can pick. */
export const JOSA_OPTIONS: JosaOption[] = [
    '이/가', '을/를', '은/는', '으로/로', '와/과', '이나/나', '이란/란', '아/야',
    '이랑/랑', '이에요/예요', '으로서/로서', '으로써/로써', '으로부터/로부터', '이라/라',
]

// Copula endings es-hangul does not cover: the 이 drops after a vowel (지은이다 / 유나다).
const COPULA: [string, string][] = [
    ['이었', '였'], ['이여', '여'], ['이다', '다'], ['이고', '고'], ['이지', '지'],
    ['이며', '며'], ['이면', '면'], ['이든', '든'], ['이니', '니'], ['이네', '네'],
]

// Particles that do not change with the final consonant.
const INVARIANT = ['도', '의', '만', '에게', '한테', '께', '처럼', '보다', '까지', '부터', '마저', '조차', '에', '하고', '밖에']

// A keyword glued to a preceding letter is part of another word (스카이 ≠ 카이).
const WORD_CHAR = /[\p{L}\p{N}_]/u

function escapeRe(s: string) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface Particle { form: string, pick: (name: string) => string }

/** The particle forms that are grammatical after a word with/without a final consonant, longest first. */
function particleTable(batchim: boolean): Particle[] {
    const probe = batchim ? '각' : '가'
    const out: Particle[] = JOSA_OPTIONS.map((option) => ({
        form: josa.pick(probe, option),
        pick: (name: string) => josa.pick(name, option),
    }))
    for (const [b, v] of COPULA) {
        out.push({ form: batchim ? b : v, pick: (name: string) => (hasBatchim(name) ? b : v) })
    }
    return out.sort((a, b) => b.form.length - a.form.length)
}

const TABLE = { true: particleTable(true), false: particleTable(false) }
// What can follow the diminutive 이 (서연이가, 서연이도): any post-vowel particle.
const AFTER_DIMINUTIVE = [...TABLE.false.map((p) => p.form), ...INVARIANT]

/** One replaced spot: `start`/`end` index the original text (particle included). */
export interface ReplaceSpan { start: number, end: number, replacement: string }
export interface ReplaceResult { text: string, count: number, spans?: ReplaceSpan[] }

/**
 * Replace each standalone `keyword` in `text` with `name`, re-picking the particle
 * right after it for `name` (서연이 → 유나가, 유나를 → 지은을, 서연이가 → 유나가,
 * 서연이었다 → 유나였다).
 */
export function replaceKeyword(text: string, keyword: string, name: string): ReplaceResult {
    if (!text || !keyword || keyword === name) return { text, count: 0 }
    const kb = hasBatchim(keyword)
    const particles = TABLE[String(kb) as 'true' | 'false']
    const re = new RegExp(escapeRe(keyword), 'g')
    let count = 0
    let out = ''
    let last = 0
    const spans: ReplaceSpan[] = []
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) {
        const start = m.index
        let end = start + keyword.length
        if (start > 0 && WORD_CHAR.test(text[start - 1])) continue
        let replacement = name
        const p = particles.find((p) => text.startsWith(p.form, end))
        if (p && p.form.length > 1) {
            replacement += p.pick(name)
            end += p.form.length
        } else if (kb && text[end] === '이' && AFTER_DIMINUTIVE.some((f) => text.startsWith(f, end + 1))) {
            // Diminutive 이: kept after a consonant, dropped after a vowel.
            if (hasBatchim(name)) replacement += '이'
            end += 1
        } else if (p) {
            replacement += p.pick(name)
            end += p.form.length
        }
        out += text.slice(last, start) + replacement
        spans.push({ start, end, replacement })
        last = end
        re.lastIndex = end
        count++
    }
    if (!count) return { text, count: 0 }
    return { text: out + text.slice(last), count, spans }
}

/** Plain replacement for lorebook keys: no particles, comma-separated tokens. */
export function replaceInKeys(keys: string, keyword: string, name: string): ReplaceResult {
    if (!keys || !keyword) return { text: keys, count: 0 }
    let count = 0
    let pos = 0
    const spans: ReplaceSpan[] = []
    const text = keys.split(',').map((k) => {
        const at = pos
        pos += k.length + 1
        if (k.trim() !== keyword) return k
        count++
        const start = at + k.indexOf(keyword)
        spans.push({ start, end: start + keyword.length, replacement: name })
        return k.replace(keyword, name)
    }).join(',')
    return { text, count, spans }
}

export type RenameScope = 'bot' | 'lore' | 'chat'

export interface RenameChange {
    scope: RenameScope
    /** Field label key, e.g. 'desc', 'firstMessage', 'lore', 'chat'. */
    field: string
    /** Display title: lore comment, greeting number, message number. */
    title?: string
    count: number
    before: string
    after: string
    spans: ReplaceSpan[]
    apply: () => void
}

interface LoreLike { key: string, secondkey: string, comment: string, content: string, mode: string }
interface MessageLike { data: string, role: string }
export interface RenameCharLike {
    desc: string, personality: string, scenario: string, firstMessage: string,
    alternateGreetings: string[], exampleMessage: string, globalLore: LoreLike[]
}

/** Every place `keyword` would change, with a setter to apply each. Nothing is written. */
export function planRename(
    char: RenameCharLike,
    messages: MessageLike[] | null,
    keyword: string,
    name: string,
    scopes: Set<RenameScope>,
): RenameChange[] {
    const out: RenameChange[] = []
    if (!keyword.trim() || !name.trim() || keyword === name) return out
    const push = (scope: RenameScope, field: string, before: string, set: (v: string) => void, title?: string, keys = false) => {
        const r = keys ? replaceInKeys(before, keyword, name) : replaceKeyword(before, keyword, name)
        if (r.count) out.push({ scope, field, title, count: r.count, before, after: r.text, spans: r.spans ?? [], apply: () => set(r.text) })
    }
    if (scopes.has('bot')) {
        push('bot', 'desc', char.desc, (v) => { char.desc = v })
        push('bot', 'personality', char.personality, (v) => { char.personality = v })
        push('bot', 'scenario', char.scenario, (v) => { char.scenario = v })
        push('bot', 'firstMessage', char.firstMessage, (v) => { char.firstMessage = v })
        char.alternateGreetings?.forEach((g, i) => {
            push('bot', 'altGreeting', g, (v) => { char.alternateGreetings[i] = v }, String(i + 1))
        })
        push('bot', 'exampleMessage', char.exampleMessage, (v) => { char.exampleMessage = v })
    }
    if (scopes.has('lore')) {
        for (const lore of char.globalLore ?? []) {
            const title = lore.comment
            push('lore', 'loreTitle', lore.comment, (v) => { lore.comment = v }, title)
            if (lore.mode !== 'folder') {
                push('lore', 'loreKey', lore.key, (v) => { lore.key = v }, title, true)
                push('lore', 'loreKey', lore.secondkey, (v) => { lore.secondkey = v }, title, true)
            }
            push('lore', 'lore', lore.content, (v) => { lore.content = v }, title)
        }
    }
    if (scopes.has('chat') && messages) {
        messages.forEach((msg, i) => {
            push('chat', 'chat', msg.data, (v) => { msg.data = v }, String(i + 1))
        })
    }
    return out
}
