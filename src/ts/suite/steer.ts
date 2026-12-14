// Sheet Suite: steering reroll. The chat is sent as usual (prompt template and
// all) with the last reply kept, plus an OOC note asking the model to rewrite
// only that reply; the result replaces it as a new swipe. Nothing else is saved.

import { writable } from 'svelte/store'

export const STEER_FORMAT = '(OOC: 바로 앞의 응답만 다음 지시에 맞게 고쳐서 다시 써. 지시: {{slot}})'

export interface SteerChat { role: 'user', content: string }

/** The OOC prompt message for a steering direction, or null when there is none. */
export function steeringPrompt(text: string | null | undefined, format = STEER_FORMAT): SteerChat | null {
    const t = text?.trim()
    if (!t) return null
    return { role: 'user', content: format.includes('{{slot}}') ? format.replaceAll('{{slot}}', t) : `${format}\n${t}` }
}

/** Last directions used this session, newest first (not persisted). */
export const recentSteers = writable<string[]>([])
export const RECENT_STEER_LIMIT = 5

export function rememberSteer(list: string[], text: string): string[] {
    const t = text.trim()
    if (!t) return list
    return [t, ...list.filter((s) => s !== t)].slice(0, RECENT_STEER_LIMIT)
}
