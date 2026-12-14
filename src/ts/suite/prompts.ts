// Sheet Suite: prompts the user can override in Other Bot Settings.
// An empty override means the built-in default.

import { FILL_SYSTEM } from './fill'
import { REFLECT_SYSTEM } from './reflect'
import { STEER_FORMAT } from './steer'

export type SuitePromptKind = 'fill' | 'reflect' | 'steer'
export type SuitePrompts = Partial<Record<SuitePromptKind, string>>

export const SUITE_PROMPT_DEFAULTS: Record<SuitePromptKind, string> = {
    fill: FILL_SYSTEM,
    reflect: REFLECT_SYSTEM,
    steer: STEER_FORMAT,
}

export function suitePrompt(prompts: SuitePrompts | null | undefined, kind: SuitePromptKind): string {
    const v = prompts?.[kind]
    return typeof v === 'string' && v.trim() ? v : SUITE_PROMPT_DEFAULTS[kind]
}
