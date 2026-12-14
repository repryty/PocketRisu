/**
 * Sheet Suite — edit history.
 *
 * Records changes to a bot's description and character lorebook entries as
 * before/after pairs, so the author can pick one edit and undo it. Typing is
 * coalesced: consecutive manual edits to the same entry within a minute
 * become one record. The history lives on the character (`sheetHistory`) and
 * is not exported with the card.
 */
import { applyPatch, diffLines, structuredPatch } from 'diff'
import { v4 } from 'uuid'

export type SheetEditSource = 'manual' | 'fill' | 'revert' | 'rename' | 'reflect'

export interface SheetEditTarget {
    kind: 'desc' | 'lore'
    /** Lorebook entry id when the entry has one. */
    loreId?: string
    /** Lorebook index when the edit was made; a fallback for locating the entry. */
    index?: number
    /** Entry title when the edit was made. */
    title?: string
}

export interface SheetEdit {
    id: string
    ts: number
    target: SheetEditTarget
    before: string
    after: string
    source: SheetEditSource
}

export const HISTORY_LIMIT = 100
const COALESCE_MS = 60_000

interface LoreLike { id?: string, comment?: string, key?: string, content?: string, mode?: string }
export interface CharLike { desc?: string, globalLore?: LoreLike[], sheetHistory?: SheetEdit[] }

// Runtime identity of lorebook entries, so reordering does not look like edits.
const loreKeys = new WeakMap<object, string>()
function loreKey(lore: LoreLike): string {
    let k = loreKeys.get(lore)
    if (!k) {
        k = lore.id ? `id:${lore.id}` : `rt:${v4()}`
        loreKeys.set(lore, k)
    }
    return k
}

interface EntryState { text: string, target: SheetEditTarget }

function snapshot(char: CharLike): Map<string, EntryState> {
    const m = new Map<string, EntryState>()
    m.set('desc', { text: char.desc ?? '', target: { kind: 'desc' } })
    ;(char.globalLore ?? []).forEach((lore, index) => {
        if (lore.mode === 'folder') return
        m.set(loreKey(lore), {
            text: lore.content ?? '',
            target: { kind: 'lore', loreId: lore.id, index, title: lore.comment || lore.key || '' },
        })
    })
    return m
}

const baselines = new WeakMap<object, Map<string, string>>()

/** Take the current texts as the starting point, without recording anything. */
export function ensureBaseline(char: CharLike) {
    if (baselines.has(char)) return
    const m = new Map<string, string>()
    for (const [k, v] of snapshot(char)) m.set(k, v.text)
    baselines.set(char, m)
}

function sameTarget(a: SheetEditTarget, b: SheetEditTarget): boolean {
    if (a.kind !== b.kind) return false
    if (a.kind === 'desc') return true
    if (a.loreId || b.loreId) return a.loreId === b.loreId
    return a.index === b.index && a.title === b.title
}

/**
 * Record every entry whose text changed since the baseline. New entries count
 * from an empty text; deleted entries are not recorded.
 */
export function flushHistory(char: CharLike, source: SheetEditSource = 'manual', now = Date.now()): number {
    const base = baselines.get(char)
    if (!base) { ensureBaseline(char); return 0 }
    const snap = snapshot(char)
    let recorded = 0
    for (const [k, cur] of snap) {
        const before = base.get(k) ?? ''
        if (before === cur.text) continue
        base.set(k, cur.text)
        // Assign, then read back: on a Svelte state proxy the assigned array is
        // wrapped, and pushing to the raw array would be lost.
        if (!char.sheetHistory) char.sheetHistory = []
        const history = char.sheetHistory
        const last = history[history.length - 1]
        if (source === 'manual' && last && last.source === 'manual' && now - last.ts < COALESCE_MS
            && sameTarget(last.target, cur.target) && last.after === before) {
            last.after = cur.text
            last.ts = now
            last.target = cur.target
            if (last.after === last.before) history.pop()
        } else {
            history.push({ id: v4(), ts: now, target: cur.target, before, after: cur.text, source })
        }
        recorded++
    }
    for (const k of [...base.keys()]) if (!snap.has(k)) base.delete(k)
    if (char.sheetHistory && char.sheetHistory.length > HISTORY_LIMIT) {
        char.sheetHistory.splice(0, char.sheetHistory.length - HISTORY_LIMIT)
    }
    return recorded
}

/** Find the lorebook entry an edit was made to, or null if it is gone. */
export function findLoreFor(char: CharLike, target: SheetEditTarget): LoreLike | null {
    const lore = char.globalLore ?? []
    if (target.loreId) return lore.find(l => l.id === target.loreId) ?? null
    const byIndex = target.index !== undefined ? lore[target.index] : undefined
    if (byIndex && byIndex.mode !== 'folder' && (byIndex.comment || byIndex.key || '') === (target.title ?? '')) return byIndex
    const byTitle = lore.filter(l => l.mode !== 'folder' && (l.comment || l.key || '') === (target.title ?? ''))
    return byTitle.length === 1 ? byTitle[0] : null
}

export function currentText(char: CharLike, target: SheetEditTarget): string | null {
    if (target.kind === 'desc') return char.desc ?? ''
    const l = findLoreFor(char, target)
    return l ? (l.content ?? '') : null
}

export interface LineStats { added: number, removed: number }

export function lineStats(before: string, after: string): LineStats {
    let added = 0, removed = 0
    // A trailing newline on both sides keeps the last line from counting as changed;
    // an empty text has no lines at all.
    for (const part of diffLines(before ? before + '\n' : '', after ? after + '\n' : '')) {
        if (part.added) added += part.count ?? 0
        else if (part.removed) removed += part.count ?? 0
    }
    return { added, removed }
}

export type RevertPlan =
    | { ok: true, text: string, clean: boolean }
    | { ok: false, reason: 'missing' }

/**
 * Undo one edit against the current text. When later edits touched other
 * lines, only this edit's lines are put back (`clean: true`). When they
 * overlap, the fallback is the text from before this edit (`clean: false`),
 * which also drops the later changes.
 */
export function planRevert(char: CharLike, edit: SheetEdit): RevertPlan {
    const cur = currentText(char, edit.target)
    if (cur === null) return { ok: false, reason: 'missing' }
    if (cur === edit.after) return { ok: true, text: edit.before, clean: true }
    const patch = structuredPatch('a', 'b', edit.after, edit.before, '', '', { context: 2 })
    const applied = applyPatch(cur, patch)
    if (applied !== false) return { ok: true, text: applied, clean: true }
    return { ok: true, text: edit.before, clean: false }
}

/** Write a reverted text back and record it as a revert. */
export function applyRevert(char: CharLike, edit: SheetEdit, text: string, now = Date.now()): boolean {
    flushHistory(char, 'manual', now)
    if (edit.target.kind === 'desc') char.desc = text
    else {
        const l = findLoreFor(char, edit.target)
        if (!l) return false
        l.content = text
    }
    flushHistory(char, 'revert', now)
    return true
}

/** Run a programmatic write (e.g. a quick fill) as its own history record. */
export function recordWrite(char: CharLike, source: SheetEditSource, write: () => void, now = Date.now()) {
    flushHistory(char, 'manual', now)
    write()
    flushHistory(char, source, now)
}
