import { describe, it, expect } from 'vitest'
import { suitePrompt, SUITE_PROMPT_DEFAULTS } from './prompts'
import { buildFillPrompt } from './fill'
import { steeringPrompt } from './steer'

describe('suitePrompt', () => {
    it('falls back to the default when unset or blank', () => {
        expect(suitePrompt(undefined, 'fill')).toBe(SUITE_PROMPT_DEFAULTS.fill)
        expect(suitePrompt({ reflect: '   ' }, 'reflect')).toBe(SUITE_PROMPT_DEFAULTS.reflect)
        expect(suitePrompt({ steer: '[지시: {{slot}}]' }, 'steer')).toBe('[지시: {{slot}}]')
    })
    it('is what the builders send', () => {
        const [sys] = buildFillPrompt({ title: 't', text: '이름:' }, [], undefined, suitePrompt({ fill: '커스텀' }, 'fill'))
        expect(sys.content).toBe('커스텀')
        expect(steeringPrompt('더 짧게', suitePrompt({ steer: '[지시: {{slot}}]' }, 'steer'))?.content).toBe('[지시: 더 짧게]')
    })
})
