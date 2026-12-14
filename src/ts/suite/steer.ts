// Sheet Suite: steering reroll. The chat is sent as usual (prompt template and
// all) with the last reply kept, plus an OOC note asking the model to rewrite
// only that reply; the result replaces it as a new swipe. Nothing else is saved.

import { writable } from 'svelte/store'

export const STEER_FORMAT = '(OOC: Rewrite only your previous response, following this direction: {{slot}})'

export interface SteerChat { role: 'user', content: string }

/** The OOC prompt message for a steering direction, or null when there is none. */
export function steeringPrompt(text: string | null | undefined, format = STEER_FORMAT): SteerChat | null {
    const t = text?.trim()
    if (!t) return null
    return { role: 'user', content: format.includes('{{slot}}') ? format.replaceAll('{{slot}}', () => t) : `${format}\n${t}` }
}

/** Last directions used this session, newest first (not persisted). */
export const recentSteers = writable<string[]>([])
export const RECENT_STEER_LIMIT = 5

export function rememberSteer(list: string[], text: string): string[] {
    const t = text.trim()
    if (!t) return list
    return [t, ...list.filter((s) => s !== t)].slice(0, RECENT_STEER_LIMIT)
}

// ── Recovery: which reply a steering generation rewrites ──
// If the tab dies mid-generation, server-side job recovery slots the result in
// as a new message. This map (generationId → chatId of the reply being
// rewritten) lets recovery fold it into that reply's swipes instead.

const TARGETS_KEY = 'sheetSuite.steerTargets'
const TARGET_TTL = 3 * 24 * 60 * 60 * 1000

type TargetMap = Record<string, { target: string, at: number }>

function readTargets(): TargetMap {
    try {
        const raw = globalThis.localStorage?.getItem(TARGETS_KEY)
        const v = raw ? JSON.parse(raw) : {}
        return v && typeof v === 'object' ? v : {}
    } catch { return {} }
}

function writeTargets(map: TargetMap) {
    try {
        const now = Date.now()
        for (const [k, v] of Object.entries(map)) if (!v || now - v.at > TARGET_TTL) delete map[k]
        if (Object.keys(map).length) globalThis.localStorage?.setItem(TARGETS_KEY, JSON.stringify(map))
        else globalThis.localStorage?.removeItem(TARGETS_KEY)
    } catch { /* storage unavailable: recovery just inserts as before */ }
}

export function rememberSteerTarget(generationId: string, target: string) {
    const map = readTargets()
    map[generationId] = { target, at: Date.now() }
    writeTargets(map)
}

export function steerTargetOf(generationId: string | null | undefined): string | null {
    return generationId ? readTargets()[generationId]?.target ?? null : null
}

export function forgetSteerTargets(target: string) {
    const map = readTargets()
    for (const [k, v] of Object.entries(map)) if (v.target === target) delete map[k]
    writeTargets(map)
}

interface SwipeMessage { chatId?: string, data: string, swipes?: string[], swipeId?: number, generationInfo?: unknown }

/**
 * Fold the reply generated under `generationId` into the swipes of the reply it
 * rewrites, removing it from `messages`. Returns whether anything changed.
 * The target takes the rewrite's generationInfo, so recovery finds it again by
 * generationId and does not re-insert the text on a retry.
 */
export function foldSteerRewrite(messages: SwipeMessage[], generationId: string | null | undefined): boolean {
    const target = steerTargetOf(generationId)
    if (!target || !generationId) return false
    const ri = messages.findIndex((m) => m?.chatId === generationId
        || (m?.generationInfo as { generationId?: string } | undefined)?.generationId === generationId)
    const ti = messages.findIndex((m) => m?.chatId === target)
    if (ri < 0 || ti < 0 || ri === ti) return false
    const rewrite = messages[ri]
    const old = messages[ti]
    const swipes = old.swipes?.length ? [...old.swipes] : [old.data]
    if (swipes[swipes.length - 1] !== rewrite.data) swipes.push(rewrite.data)
    old.swipes = swipes
    old.swipeId = swipes.length - 1
    old.data = rewrite.data
    if (rewrite.generationInfo) old.generationInfo = rewrite.generationInfo
    messages.splice(ri, 1)
    return true
}
