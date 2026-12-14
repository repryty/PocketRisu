// Sheet Suite: steering reroll. A one-off direction for the next response,
// appended to the end of the prompt for that generation only; nothing is saved.

import { writable } from 'svelte/store'

export const STEER_FORMAT = '[Direction for this response only: {{slot}}]'

export interface SteerChat { role: 'system', content: string }

/** The prompt message for a steering direction, or null when there is none. */
export function steeringPrompt(text: string | null | undefined, format = STEER_FORMAT): SteerChat | null {
    const t = text?.trim()
    if (!t) return null
    return { role: 'system', content: format.includes('{{slot}}') ? format.replaceAll('{{slot}}', t) : `${format}\n${t}` }
}

/** Last directions used this session, newest first (not persisted). */
export const recentSteers = writable<string[]>([])
export const RECENT_STEER_LIMIT = 5

export function rememberSteer(list: string[], text: string): string[] {
    const t = text.trim()
    if (!t) return list
    return [t, ...list.filter((s) => s !== t)].slice(0, RECENT_STEER_LIMIT)
}
