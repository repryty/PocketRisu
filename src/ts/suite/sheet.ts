/**
 * Sheet Suite — sheet parser.
 *
 * A "sheet" is just the `label:` lines a bot author writes in a character's
 * description or lorebook entries. There is no enforced schema. This module
 * finds label lines whose value is still blank and, at send time, drops them
 * (together with groups and sections whose every child is blank) so the main
 * model never sees unfilled form fields. The stored text is never changed.
 *
 * Safety rule: a line that carries content is never removed. Only label,
 * heading, tag and blank lines can be dropped, and a label line only when its
 * value is blank.
 */

export interface SheetOptions {
    /** Treat a value that is only a parenthesised hint, e.g. `(눈 모양, 눈 색 등)`, as blank. Default true. */
    hintAsEmpty?: boolean
    /** Extra values (compared trimmed, case-insensitive) that count as blank for this bot. */
    extraEmptyMarkers?: string[]
}

export type SheetLineKind =
    | 'blank'       // whitespace only
    | 'code'        // inside or delimiting a fenced code block
    | 'content'     // anything that is not a recognised label
    | 'label'       // `label: value`, `[label] value`, `**label:** value`, `<tag>value</tag>`
    | 'heading'     // `## title`
    | 'tagOpen'     // `<tag>` alone on a line, with a matching close
    | 'tagClose'    // `</tag>` alone on a line

export interface SheetLine {
    index: number
    text: string
    kind: SheetLineKind
    indent: number
    /** Label name, heading title or tag name. */
    label?: string
    /** Label value, trimmed. */
    value?: string
    /** Raw value range in `text`, for writing a value back. */
    valueStart?: number
    valueEnd?: number
    /** Label line whose value is blank (it may still be kept as a group head or multi-line value). */
    blankValue?: boolean
    /** Heading level (number of #). */
    level?: number
    /** For tagOpen: index of the matching tagClose. */
    closeIndex?: number
    /** Final decision: dropped from the text sent to the model. */
    removed: boolean
    /** A label that is an unfilled field (a blank value with nothing under it). Used by the blank tracker. */
    unfilled: boolean
    /** Starts with a list marker: `- `, `* `, `+ `, `• `, `1. `. */
    listItem: boolean
    /** Index of the group head label this line belongs to, if any. */
    parent?: number
}

export interface SheetResult {
    lines: SheetLine[]
    /** Text after dropping blank fields. */
    text: string
    removedCount: number
}

const DEFAULT_EMPTY_MARKERS = ['미정', 'tbd', 'todo', '…', '...', '-', '—', '–']

const EMPTY_PAIRS = /^(\(\s*\)|\[\s*\]|\{\s*\}|""|''|“”|‘’|「」|『』|（\s*）|【\s*】)$/

function measureIndent(line: string): number {
    let n = 0
    for (const ch of line) {
        if (ch === ' ') n += 1
        else if (ch === '\t') n += 4
        else if (ch === '　') n += 2
        else break
    }
    return n
}

export function isBlankValue(raw: string, opts: SheetOptions = {}): boolean {
    let v = raw.trim()
    // Stray bold markers around an empty value, e.g. `**나이:** **`.
    v = v.replace(/^\*\*+|\*\*+$/g, '').trim()
    if (v === '') return true
    if (/^\?+$/.test(v) || /^？+$/.test(v)) return true
    if (/^[.…]+$/.test(v)) return true
    const lower = v.toLowerCase()
    if (DEFAULT_EMPTY_MARKERS.includes(lower)) return true
    if (opts.extraEmptyMarkers?.some(m => m.trim().toLowerCase() === lower && m.trim() !== '')) return true
    if (EMPTY_PAIRS.test(v)) return true
    if ((opts.hintAsEmpty ?? true) && isParenOnly(v)) return true
    return false
}

/** `(눈 모양, 눈 색 등)` — a single bracketed group with nothing outside it. */
function isParenOnly(v: string): boolean {
    const pairs: [string, string][] = [['(', ')'], ['（', '）']]
    for (const [o, c] of pairs) {
        if (!v.startsWith(o) || !v.endsWith(c)) continue
        let depth = 0
        for (let i = 0; i < v.length; i++) {
            const ch = v[i]
            if (ch === o) depth++
            else if (ch === c) {
                depth--
                if (depth === 0 && i !== v.length - 1) return false
            }
        }
        return depth === 0
    }
    return false
}

const LIST_PREFIX = String.raw`(?:(?:[-*+•]|\d+[.)])\s+)?`
const LIST_ITEM_RE = /^\s*(?:[-*+•]|\d+[.)])\s+/

// **label:** value   /   **label**: value
const BOLD_RE = new RegExp(String.raw`^\s*${LIST_PREFIX}\*\*([^*]+?)\s*[:：]\s*\*\*(.*)$|^\s*${LIST_PREFIX}\*\*([^*]+?)\*\*\s*[:：](.*)$`)
// [label] value   /   【label】 value
const BRACKET_RE = new RegExp(String.raw`^\s*${LIST_PREFIX}(?:\[([^\]\n]+)\]|【([^】\n]+)】)(.*)$`)
// label: value   /   label : value   /   label：value
const COLON_RE = new RegExp(String.raw`^\s*${LIST_PREFIX}([^:：\n]+?)\s*[:：](.*)$`)
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const TAG_INLINE_RE = /^\s*<([A-Za-z_가-힣][\w가-힣.\- ]{0,40})>(.*)<\/\1>\s*$/
const TAG_OPEN_RE = /^\s*<([A-Za-z_가-힣][\w가-힣.\- ]{0,40})>\s*$/
const TAG_CLOSE_RE = /^\s*<\/([A-Za-z_가-힣][\w가-힣.\- ]{0,40})>\s*$/
const FENCE_RE = /^\s*(```|~~~)/

function isPlausibleLabel(label: string): boolean {
    const l = label.trim()
    if (l.length === 0 || l.length > 30) return false
    // Must contain a letter of some script; rejects times like `15:30` and bare numbers.
    if (!/[\p{L}]/u.test(l)) return false
    if (/[.!?。！？`"“”]/.test(l)) return false
    if (/^(https?|ftp|mailto|file|data)$/i.test(l)) return false
    if (l.includes('{{') && !l.includes('}}')) return false
    const words = l.split(/\s+/)
    if (words.length > 4) return false
    // "다음과 같다:" — a sentence that ends in a verb, not a label.
    if (words.length > 1 && /(다|요|죠|니다|까|라|네)$/.test(l)) return false
    return true
}

interface LabelMatch { label: string, value: string }

function matchLabel(line: string): LabelMatch | null {
    let m = BOLD_RE.exec(line)
    if (m) {
        const label = (m[1] ?? m[3]).trim()
        const value = (m[2] ?? m[4] ?? '')
        if (isPlausibleLabel(label)) return { label, value }
    }
    m = BRACKET_RE.exec(line)
    if (m) {
        const label = (m[1] ?? m[2]).trim()
        const value = m[3] ?? ''
        // `[text](url)` is a markdown link, `[ ]` a checkbox: not labels.
        if (label !== '' && !value.startsWith('(') && isPlausibleLabel(label)) return { label, value }
    }
    m = COLON_RE.exec(line)
    if (m) {
        const label = m[1].trim()
        const value = m[2] ?? ''
        if (value.trimStart().startsWith('//')) return null // URL
        if (/\d$/.test(label) && /^\d/.test(value)) return null // time / ratio
        if (isPlausibleLabel(label)) return { label, value }
    }
    return null
}

/** Classify each line of the text without deciding removals. */
export function classifySheetLines(text: string, opts: SheetOptions = {}): SheetLine[] {
    const raw = text.split('\n')
    const lines: SheetLine[] = []
    let inFence = false
    const openStack: number[] = []

    for (let i = 0; i < raw.length; i++) {
        const t = raw[i]
        const base: SheetLine = { index: i, text: t, kind: 'content', indent: measureIndent(t), removed: false, unfilled: false, listItem: LIST_ITEM_RE.test(t) }
        if (FENCE_RE.test(t)) {
            inFence = !inFence
            base.kind = 'code'
            lines.push(base)
            continue
        }
        if (inFence) {
            base.kind = 'code'
            lines.push(base)
            continue
        }
        if (t.trim() === '') {
            base.kind = 'blank'
            lines.push(base)
            continue
        }
        let m: RegExpExecArray | null
        if ((m = HEADING_RE.exec(t))) {
            base.kind = 'heading'
            base.level = m[1].length
            base.label = m[2]
            lines.push(base)
            continue
        }
        if ((m = TAG_INLINE_RE.exec(t))) {
            base.kind = 'label'
            base.label = m[1]
            base.value = m[2].trim()
            base.valueStart = t.indexOf('>') + 1
            base.valueEnd = t.lastIndexOf('</')
            base.blankValue = isBlankValue(m[2], opts)
            lines.push(base)
            continue
        }
        if ((m = TAG_OPEN_RE.exec(t))) {
            base.kind = 'tagOpen'
            base.label = m[1]
            openStack.push(i)
            lines.push(base)
            continue
        }
        if ((m = TAG_CLOSE_RE.exec(t))) {
            // Match with the nearest open tag of the same name.
            for (let s = openStack.length - 1; s >= 0; s--) {
                const oi = openStack[s]
                if (lines[oi].label === m[1]) {
                    lines[oi].closeIndex = i
                    openStack.splice(s)
                    base.kind = 'tagClose'
                    base.label = m[1]
                    break
                }
            }
            lines.push(base)
            continue
        }
        const lm = matchLabel(t)
        if (lm) {
            base.kind = 'label'
            base.label = lm.label
            base.value = lm.value.trim()
            base.valueStart = t.length - lm.value.length
            base.valueEnd = t.length
            base.blankValue = isBlankValue(lm.value, opts)
        }
        lines.push(base)
    }
    // Unmatched open tags are plain content.
    for (const oi of openStack) lines[oi].kind = 'content'
    return lines
}

/**
 * Decide removals. Works bottom-up over containers: a container (heading
 * section, tag block, label group) is dropped only when every non-blank line
 * inside it was dropped.
 */
function decide(lines: SheetLine[]): void {
    const n = lines.length

    // Exclusive end of the scope a line opens, or -1 if it opens none.
    const scopeEnd = (i: number): number => {
        const l = lines[i]
        if (l.kind === 'heading') {
            let j = i + 1
            for (; j < n; j++) {
                const o = lines[j]
                if (o.kind === 'heading' && o.level! <= l.level!) break
                if (o.kind === 'tagClose') break
            }
            return j
        }
        if (l.kind === 'tagOpen') return l.closeIndex!
        if (l.kind === 'label' && l.blankValue) {
            // Children: following lines indented deeper than the label, and,
            // under a label that is not itself a list item, the list items
            // right below it (`[규칙]` then `- 통금: 22:00`).
            let j = i + 1
            let lastChild = i
            for (; j < n; j++) {
                const o = lines[j]
                if (o.kind === 'blank') continue
                if (o.kind === 'heading' || o.kind === 'tagClose' || o.kind === 'tagOpen') break
                if (o.indent > l.indent) { lastChild = j; continue }
                if (!l.listItem && o.listItem && o.indent >= l.indent) { lastChild = j; continue }
                break
            }
            return lastChild + 1
        }
        return -1
    }

    // Process from the bottom so inner containers are decided before outer ones.
    for (let i = n - 1; i >= 0; i--) {
        const l = lines[i]
        if (l.kind === 'heading' || l.kind === 'tagOpen') {
            const end = scopeEnd(i)
            let allGone = true
            for (let j = i + 1; j < end; j++) {
                const o = lines[j]
                if (o.kind === 'blank') continue
                if (!o.removed) { allGone = false; break }
            }
            if (allGone) {
                l.removed = true
                for (let j = i + 1; j < end; j++) lines[j].removed = true
                if (l.kind === 'tagOpen') lines[l.closeIndex!].removed = true
            }
            continue
        }
        if (l.kind === 'label' && l.blankValue) {
            const end = scopeEnd(i)
            if (end > i + 1) {
                for (let j = i + 1; j < end; j++) lines[j].parent ??= i
                // A group head: drop only if every child was dropped.
                let allGone = true
                for (let j = i + 1; j < end; j++) {
                    const o = lines[j]
                    if (o.kind === 'blank') continue
                    if (!o.removed) { allGone = false; break }
                }
                if (allGone) {
                    l.removed = true
                    for (let j = i + 1; j < end; j++) lines[j].removed = true
                }
                continue
            }
            // No deeper children. If the next non-blank line is plain content at
            // the same level, it is this label's multi-line value: keep.
            let j = i + 1
            while (j < n && lines[j].kind === 'blank') j++
            const next = lines[j]
            if (next && (next.kind === 'content' || next.kind === 'code') && next.indent >= l.indent) continue
            l.removed = true
            l.unfilled = true
        }
    }
}

/** Collapse blank lines that became adjacent (or dangling) because of removals. */
function render(lines: SheetLine[]): string {
    const out: string[] = []
    let removedSinceLast = false
    for (const l of lines) {
        if (l.removed) { removedSinceLast = true; continue }
        if (l.kind === 'blank' && removedSinceLast) {
            const prev = out[out.length - 1]
            if (prev === undefined || prev.trim() === '') continue
        }
        if (l.kind !== 'blank') removedSinceLast = false
        out.push(l.text)
    }
    // Drop trailing blank lines left behind when the tail of the text was removed.
    if (removedSinceLast) {
        while (out.length > 0 && out[out.length - 1].trim() === '') out.pop()
    }
    return out.join('\n')
}

/**
 * A lorebook entry that opts out of the suite with a `@@sheet_keep` decorator
 * line at its top (decorators are dropped before sending): nothing in it is
 * stripped or tracked, e.g. output-format templates the model should copy.
 */
export function hasSheetKeep(text: string): boolean {
    for (const line of text.trim().split('\n')) {
        const t = line.trim()
        if (!t.startsWith('@@')) return false
        if (/^@@@?sheet_keep\b/.test(t)) return true
    }
    return false
}

export function analyzeSheet(text: string, opts: SheetOptions = {}): SheetResult {
    const lines = classifySheetLines(text, opts)
    if (hasSheetKeep(text)) return { lines, text, removedCount: 0 }
    decide(lines)
    const removedCount = lines.filter(l => l.removed).length
    return {
        lines,
        text: removedCount === 0 ? text : render(lines),
        removedCount,
    }
}

/** The text sent to the model: blank fields dropped, everything else untouched. */
export function stripBlankFields(text: string, opts: SheetOptions = {}): string {
    if (!text || !text.includes('\n') && !/[:：\]】>]/.test(text)) return text
    return analyzeSheet(text, opts).text
}

interface SuiteSettingsLike { stripBlank?: boolean, hintAsEmpty?: boolean, emptyMarkers?: string }

/** Imported card data → well-typed settings, or undefined. Unknown fields are dropped. */
export function sanitizeSheetSettings(raw: unknown): { stripBlank?: boolean, hintAsEmpty?: boolean, emptyMarkers?: string } | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
    const r = raw as Record<string, unknown>
    const out: { stripBlank?: boolean, hintAsEmpty?: boolean, emptyMarkers?: string } = {}
    if (typeof r.stripBlank === 'boolean') out.stripBlank = r.stripBlank
    if (typeof r.hintAsEmpty === 'boolean') out.hintAsEmpty = r.hintAsEmpty
    if (typeof r.emptyMarkers === 'string') out.emptyMarkers = r.emptyMarkers
    else if (Array.isArray(r.emptyMarkers)) out.emptyMarkers = r.emptyMarkers.filter((v) => typeof v === 'string').join('\n')
    return out
}

/** Parser options from a bot's settings, whether or not stripping is on. Markers split on commas or newlines. */
export function sheetOptionsFromSettings(settings: SuiteSettingsLike | null | undefined): SheetOptions {
    // Settings come from imported cards too: tolerate wrong types instead of throwing on every send.
    const markers: unknown = settings?.emptyMarkers
    const list = typeof markers === 'string' ? markers.split(/[,\n]/)
        : Array.isArray(markers) ? markers.filter((v): v is string => typeof v === 'string')
        : []
    return {
        hintAsEmpty: typeof settings?.hintAsEmpty === 'boolean' ? settings.hintAsEmpty : true,
        extraEmptyMarkers: list.map(v => v.trim()).filter(Boolean),
    }
}

/** Per-bot settings → parser options. Null when blank stripping is off for this bot. */
export function sheetOptionsFor(char: { type?: string, sheetSuite?: SuiteSettingsLike } | null | undefined): SheetOptions | null {
    if (!char || char.type === 'group' || !char.sheetSuite?.stripBlank) return null
    return sheetOptionsFromSettings(char.sheetSuite)
}

/**
 * Write a value into the field on `line`, replacing a placeholder if there is
 * one. Returns the text unchanged when that line is not a label.
 */
export function fillField(text: string, line: number, value: string): string {
    const lines = classifySheetLines(text)
    const l = lines[line]
    if (!l || l.kind !== 'label' || l.valueStart === undefined || l.valueEnd === undefined) return text
    const raw = text.split('\n')
    const before = raw[line].slice(0, l.valueStart)
    const after = raw[line].slice(l.valueEnd)
    const v = value.trim()
    raw[line] = after.startsWith('</') ? before + v + after : before.replace(/\s+$/, '') + ' ' + v
    return raw.join('\n')
}

export interface UnfilledField {
    /** 0-based line in the source text. */
    line: number
    label: string
    /** The placeholder value, e.g. `???` or `(눈 모양)`; empty when nothing was written. */
    value: string
    /** Headings, tags and group labels above the field, outermost first. */
    path: string[]
}

/** Every unfilled field in a text, for the blank tracker. Independent of the send-time toggle. */
export function findUnfilled(text: string, opts: SheetOptions = {}): UnfilledField[] {
    if (!text || hasSheetKeep(text)) return []
    const { lines } = analyzeSheet(text, opts)
    const out: UnfilledField[] = []
    const headings: { level: number, title: string }[] = []
    const tags: string[] = []
    for (const l of lines) {
        if (l.kind === 'heading') {
            while (headings.length && headings[headings.length - 1].level >= l.level!) headings.pop()
            headings.push({ level: l.level!, title: l.label! })
            continue
        }
        if (l.kind === 'tagOpen') { tags.push(l.label!); continue }
        if (l.kind === 'tagClose') { tags.pop(); continue }
        if (!l.unfilled) continue
        const groups: string[] = []
        for (let p = l.parent; p !== undefined; p = lines[p].parent) groups.unshift(lines[p].label!)
        out.push({
            line: l.index,
            label: l.label!,
            value: l.value ?? '',
            path: [...headings.map(h => h.title), ...tags, ...groups],
        })
    }
    return out
}
