import { describe, it, expect } from 'vitest'
import { steeringPrompt, rememberSteer, STEER_FORMAT, rememberSteerTarget, steerTargetOf, forgetSteerTargets, foldSteerRewrite } from './steer'

describe('steeringPrompt', () => {
    it('wraps the direction as a user OOC note', () => {
        expect(steeringPrompt('  더 냉정하게  ')).toEqual({ role: 'user', content: STEER_FORMAT.replace('{{slot}}', '더 냉정하게') })
    })
    it('uses the (OOC: …) form', () => {
        expect(steeringPrompt('카이가 끼어든다')!.content).toMatch(/^\(OOC: .*카이가 끼어든다\)$/)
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

describe('steeringPrompt: replacement patterns', () => {
    it('keeps $& and $1 literally', () => {
        expect(steeringPrompt('$& 그리고 $1')!.content).toContain('direction: $& 그리고 $1)')
    })
})

describe('steer recovery fold', () => {
    if (!globalThis.localStorage) {
        const store = new Map<string, string>()
        ;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) }
    }
    it('folds a recovered rewrite into the target swipes, once', () => {
        rememberSteerTarget('gen-9', 'old-1')
        expect(steerTargetOf('gen-9')).toBe('old-1')
        const msgs: any[] = [
            { chatId: 'u', data: '안녕' },
            { chatId: 'old-1', data: '원래 답', swipes: ['처음', '원래 답'], swipeId: 1 },
            { chatId: 'gen-9', data: '고친 답', generationInfo: { generationId: 'gen-9' } },
        ]
        expect(foldSteerRewrite(msgs, 'gen-9')).toBe(true)
        expect(msgs).toHaveLength(2)
        expect(msgs[1]).toMatchObject({ data: '고친 답', swipes: ['처음', '원래 답', '고친 답'], swipeId: 2, generationInfo: { generationId: 'gen-9' } })
        // A retry finds the target by generationId and changes nothing.
        expect(foldSteerRewrite(msgs, 'gen-9')).toBe(false)
        forgetSteerTargets('old-1')
        expect(steerTargetOf('gen-9')).toBeNull()
    })
    it('does nothing for an ordinary generation', () => {
        const msgs: any[] = [{ chatId: 'x', data: 'a' }, { chatId: 'gen-1', data: 'b' }]
        expect(foldSteerRewrite(msgs, 'gen-1')).toBe(false)
        expect(msgs).toHaveLength(2)
    })
})
