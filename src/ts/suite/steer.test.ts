import { describe, it, expect } from 'vitest'
import { steeringPrompt, rememberSteer, STEER_FORMAT } from './steer'

describe('steeringPrompt', () => {
    it('wraps the direction as a system message', () => {
        expect(steeringPrompt('  더 냉정하게  ')).toEqual({ role: 'system', content: STEER_FORMAT.replace('{{slot}}', '더 냉정하게') })
    })
    it('returns null for empty input', () => {
        expect(steeringPrompt('')).toBeNull()
        expect(steeringPrompt('   ')).toBeNull()
        expect(steeringPrompt(undefined)).toBeNull()
    })
    it('appends when the format has no slot', () => {
        expect(steeringPrompt('a', 'OOC:')!.content).toBe('OOC:\na')
    })
})

describe('rememberSteer', () => {
    it('dedups, puts newest first and caps the list', () => {
        let l: string[] = []
        for (const s of ['a', 'b', 'c', 'a', 'd', 'e', 'f']) l = rememberSteer(l, s)
        expect(l).toEqual(['f', 'e', 'd', 'a', 'c'])
        expect(rememberSteer(l, '  ')).toBe(l)
    })
})
