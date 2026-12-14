/**
 * Sheet Suite — edit history.
 *
 * Records changes to a bot's description and character lorebook entries so the
 * author can pick one action and undo it. One action (a typing pause, a fill,
 * a rename across many entries, a reflect) is one record holding a diff per
 * changed entry. Typing is coalesced: consecutive manual edits to the same
 * entry within a minute become one record.
 *
 * History is kept apart from the character (its own storage key per bot), so
 * it never inflates character saves, sync or card export. Records hold diffs,
 * not texts, and the history is capped by size.
 */
import { applyPatch, diffLines, reversePatch, structuredPatch, type Hunk, type ParsedDiff } from 'diff'
import { v4 } from 'uuid'
import { writable } from 'svelte/store'
import { classifySheetLines } from './sheet'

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

export interface LineStats { added: number, removed: number }

/** One entry's change within an action: a forward diff (before → after). */
export interface SheetChange {
    target: SheetEditTarget
    hunks: Hunk[]
    stats: LineStats
    /** Labels of the changed lines, for the list. */
    labels: string[]
}

export interface SheetEdit {
    id: string
    ts: number
    source: SheetEditSource
    changes: SheetChange[]
    /** Approximate stored size, for the cap. */
    bytes: number
}

export const HISTORY_LIMIT = 300
export const HISTORY_BYTES = 512 * 1024
const COALESCE_MS = 60_000

interface LoreLike { id?: string, comment?: string, key?: string, content?: string, mode?: string }
export interface CharLike { chaId?: string, desc?: string, globalLore?: LoreLike[] }

// ── Storage ──

export interface HistoryStorage {
    load(chaId: string): Promise<SheetEdit[] | null>
    save(chaId: string, edits: SheetEdit[]): Promise<void>
}

const KEY_PREFIX = 'sheetSuite/history/'

let storage: HistoryStorage = {
    async load(chaId) {
        const kv = await import('../storage/persistentKv')
        return kv.readPersistentJson<SheetEdit[]>(kv.makeEncodedStorageKey(KEY_PREFIX, chaId))
    },
    async save(chaId, edits) {
        const kv = await import('../storage/persistentKv')
        await kv.writePersistentJson(kv.makeEncodedStorageKey(KEY_PREFIX, chaId), edits)
    },
}

/** Tests swap in an in-memory storage. */
export function setHistoryStorage(s: HistoryStorage) {
    storage = s
    histories.clear()
    loads.clear()
}

const histories = new Map<string, SheetEdit[]>()
const loads = new Map<string, Promise<void>>()
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingSaves = new Set<Promise<void>>()
/** Bumped on every change, so views can re-read `historyOf`. */
export const historyVersion = writable(0)
const bump = () => historyVersion.update((n) => n + 1)

function charKey(char: CharLike): string {
    return char.chaId || 'unknown'
}

/** Records of a bot, oldest first. Empty until `loadHistory` resolves (pending writes show at once). */
export function historyOf(chaId: string | undefined): readonly SheetEdit[] {
    return histories.get(chaId || 'unknown') ?? []
}

/** Read a bot's stored history once; edits made before it resolves are kept after the stored ones. */
export function loadHistory(chaId: string | undefined): Promise<void> {
    const id = chaId || 'unknown'
    let p = loads.get(id)
    if (!p) {
        p = (async () => {
            let stored: SheetEdit[] = []
            try {
                const v = await storage.load(id)
                if (Array.isArray(v)) stored = v.filter((e) => e && Array.isArray(e.changes))
            } catch { /* unreadable: start over */ }
            histories.set(id, trim([...stored, ...(histories.get(id) ?? [])]))
            bump()
        })()
        loads.set(id, p)
    }
    return p
}

function scheduleSave(id: string) {
    const t = saveTimers.get(id)
    if (t) clearTimeout(t)
    saveTimers.set(id, setTimeout(() => {
        saveTimers.delete(id)
        const p = (async () => {
            // Never write before the stored records were read in: that would drop them.
            await loadHistory(id)
            await storage.save(id, histories.get(id) ?? [])
        })().catch((e) => console.warn('[SheetSuite] history save failed', e))
        pendingSaves.add(p)
        p.finally(() => pendingSaves.delete(p))
    }, 1000))
}

/** Write pending saves now (tests, page hide). */
export async function flushHistorySaves() {
    for (const [id, t] of [...saveTimers]) {
        clearTimeout(t)
        saveTimers.delete(id)
        await loadHistory(id)
        await storage.save(id, histories.get(id) ?? [])
    }
    await Promise.all([...pendingSaves])
}

function trim(list: SheetEdit[]): SheetEdit[] {
    let total = list.reduce((a, e) => a + (e.bytes || 0), 0)
    let drop = 0
    while (drop < list.length - 1 && (list.length - drop > HISTORY_LIMIT || total > HISTORY_BYTES)) {
        total -= list[drop].bytes || 0
        drop++
    }
    return drop ? list.slice(drop) : list
}

function store(id: string, list: SheetEdit[]) {
    histories.set(id, trim(list))
    bump()
    scheduleSave(id)
}

// ── Recording ──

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

// Texts of the latest manual record, in memory only, so typing can keep extending it.
const coalesceTexts = new WeakMap<SheetEdit, { before: string, after: string }>()

const lines = (t: string) => (t ? t + '\n' : '')

export function lineStats(before: string, after: string): LineStats {
    let added = 0, removed = 0
    // A trailing newline on both sides keeps the last line from counting as changed;
    // an empty text has no lines at all.
    for (const part of diffLines(lines(before), lines(after))) {
        if (part.added) added += part.count ?? 0
        else if (part.removed) removed += part.count ?? 0
    }
    return { added, removed }
}

function makeChange(target: SheetEditTarget, before: string, after: string): SheetChange {
    const { hunks } = structuredPatch('a', 'b', lines(before), lines(after), '', '', { context: 2 })
    let added = 0, removed = 0
    const labels: string[] = []
    for (const h of hunks) {
        const changed: string[] = []
        for (const l of h.lines) {
            if (l[0] === '+') added++
            else if (l[0] === '-') removed++
            else continue
            changed.push(l.slice(1))
        }
        for (const l of classifySheetLines(changed.join('\n'))) {
            if (l.kind === 'label' && l.label && !labels.includes(l.label)) labels.push(l.label)
        }
    }
    return { target, hunks, stats: { added, removed }, labels }
}

function finish(edit: Omit<SheetEdit, 'bytes'>): SheetEdit {
    const e = { ...edit, bytes: 0 }
    e.bytes = JSON.stringify(e).length
    return e
}

/**
 * Record every entry whose text changed since the baseline, as one action.
 * New entries count from an empty text; deleted entries are not recorded.
 * Returns the number of changed entries.
 */
export function flushHistory(char: CharLike, source: SheetEditSource = 'manual', now = Date.now()): number {
    const base = baselines.get(char)
    if (!base) { ensureBaseline(char); return 0 }
    const snap = snapshot(char)
    const changed: { target: SheetEditTarget, before: string, after: string }[] = []
    for (const [k, cur] of snap) {
        const before = base.get(k) ?? ''
        if (before === cur.text) continue
        base.set(k, cur.text)
        changed.push({ target: cur.target, before, after: cur.text })
    }
    for (const k of [...base.keys()]) if (!snap.has(k)) base.delete(k)
    if (!changed.length) return 0

    const id = charKey(char)
    const list = [...(histories.get(id) ?? [])]
    const last = list[list.length - 1]
    const texts = last && coalesceTexts.get(last)
    if (source === 'manual' && changed.length === 1 && last && texts && last.source === 'manual'
        && now - last.ts < COALESCE_MS && last.changes.length === 1
        && sameTarget(last.changes[0].target, changed[0].target) && texts.after === changed[0].before) {
        list.pop()
        if (texts.before !== changed[0].after) {
            const merged = finish({ id: last.id, ts: now, source, changes: [makeChange(changed[0].target, texts.before, changed[0].after)] })
            coalesceTexts.set(merged, { before: texts.before, after: changed[0].after })
            list.push(merged)
        }
        store(id, list)
        return 1
    }
    const edit = finish({ id: v4(), ts: now, source, changes: changed.map((c) => makeChange(c.target, c.before, c.after)) })
    if (source === 'manual' && changed.length === 1) coalesceTexts.set(edit, { before: changed[0].before, after: changed[0].after })
    list.push(edit)
    store(id, list)
    return changed.length
}

/** Run a programmatic write (a fill, a rename, a reflect) as its own record. */
export function recordWrite(char: CharLike, source: SheetEditSource, write: () => void, now = Date.now()) {
    flushHistory(char, 'manual', now)
    write()
    flushHistory(char, source, now)
}

// ── Revert ──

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

function asPatch(hunks: Hunk[]): ParsedDiff {
    return { oldFileName: 'a', newFileName: 'b', oldHeader: '', newHeader: '', hunks }
}

export type RevertPlan =
    | { ok: true, texts: { target: SheetEditTarget, text: string }[] }
    | { ok: false, reason: 'missing' | 'conflict' }

/**
 * Undo one action against the current texts. Later edits on other lines are
 * kept. When a later edit touched the same lines, the action cannot be undone
 * on its own (`conflict`): undo the later one first. All or nothing.
 */
export function planRevert(char: CharLike, edit: SheetEdit): RevertPlan {
    const texts: { target: SheetEditTarget, text: string }[] = []
    for (const c of edit.changes) {
        const cur = currentText(char, c.target)
        if (cur === null) return { ok: false, reason: 'missing' }
        const undone = applyPatch(lines(cur), reversePatch(asPatch(c.hunks)))
        if (undone === false) return { ok: false, reason: 'conflict' }
        texts.push({ target: c.target, text: undone.endsWith('\n') ? undone.slice(0, -1) : undone })
    }
    return { ok: true, texts }
}

/** Write a planned revert back and record it as a revert. */
export function applyRevert(char: CharLike, plan: Extract<RevertPlan, { ok: true }>, now = Date.now()): boolean {
    flushHistory(char, 'manual', now)
    for (const { target, text } of plan.texts) {
        if (target.kind === 'desc') char.desc = text
        else {
            const l = findLoreFor(char, target)
            if (!l) return false
            l.content = text
        }
    }
    flushHistory(char, 'revert', now)
    return true
}

/** Diff lines of a change for display: hunks with `…` between them. */
export function changeLines(c: SheetChange): { kind: '+' | '-' | ' ', text: string }[] {
    const out: { kind: '+' | '-' | ' ', text: string }[] = []
    c.hunks.forEach((h, i) => {
        if (i > 0) out.push({ kind: ' ', text: '…' })
        for (const l of h.lines) {
            if (l[0] === '\\') continue
            out.push({ kind: l[0] as '+' | '-' | ' ', text: l.slice(1) })
        }
    })
    return out
}
