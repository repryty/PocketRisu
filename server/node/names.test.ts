import { describe, it, expect, afterAll } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { createNameGenerator, buildPool, weightedPick, makeRng, NameError } = require('./names.cjs')

const gen = createNameGenerator()
afterAll(() => gen.close())

const HANGUL = /^[가-힣]+$/

describe('name generator', () => {
    it('generates the requested count with metadata', () => {
        const out = gen.generate({ count: 20 })
        expect(out).toHaveLength(20)
        for (const r of out) {
            expect(r.name).toContain(r.given)
            expect(r.name).toContain(r.surname)
            expect(['male', 'female']).toContain(r.gender)
            expect(r.country).toMatch(/^[A-Z]{2}$/)
        }
    })

    it('orders Korean names family-first in Hangul without a space', () => {
        const out = gen.generate({ count: 15, country: 'KR', gender: 'female' })
        for (const r of out) {
            expect(r.country).toBe('KR')
            expect(r.gender).toBe('female')
            expect(r.name).toMatch(HANGUL)
            expect(r.name).toBe(`${r.surname}${r.given}`)
        }
    })

    it('orders given-first countries given-first', () => {
        const [r] = gen.generate({ count: 1, country: 'GB' })
        expect(r.name).toBe(`${r.given} ${r.surname}`)
    })

    it('resolves aliases case-insensitively and dedups country list', () => {
        const out = gen.generate({ count: 10, country: 'korea,KR, Korea ' })
        expect(new Set(out.map((r: any) => r.country))).toEqual(new Set(['KR']))
    })

    it('restricts scopes', () => {
        expect(new Set(gen.generate({ count: 30, scope: 'core' }).map((r: any) => r.country)).size).toBeLessThanOrEqual(3)
        for (const r of gen.generate({ count: 30, scope: 'asia' })) expect(['KR', 'JP']).toContain(r.country)
    })

    it('is deterministic with a seed and unique by default', () => {
        const a = gen.generate({ count: 50, scope: 'asia', seed: 7 })
        const b = gen.generate({ count: 50, scope: 'asia', seed: 7 })
        expect(a).toEqual(b)
        expect(new Set(a.map((r: any) => r.country + r.name + r.gender)).size).toBe(50)
    })

    it('adds Korean spellings for hangulized countries', () => {
        for (const r of gen.generate({ count: 20, country: 'DE,IT,JP,RU' })) {
            expect(r.given_hangul).toMatch(/^[\uAC00-\uD7A3]+$/)
            if (r.hangul) expect(r.hangul).toBe(r.country === 'JP' ? `${r.surname_hangul} ${r.given_hangul}` : `${r.given_hangul} ${r.surname_hangul}`)
        }
        const [kr] = gen.generate({ count: 1, country: 'KR' })
        expect(kr.hangul).toBe(kr.name)
        for (const r of gen.generate({ count: 10, country: 'GB' })) expect(r.hangul).toBeNull()
    })

    it('rejects bad input', () => {
        expect(() => gen.generate({ count: 0 })).toThrow(NameError)
        expect(() => gen.generate({ scope: 'mars' })).toThrow(NameError)
        expect(() => gen.generate({ country: 'atlantis' })).toThrow(NameError)
        expect(() => gen.generate({ gender: 'x' })).toThrow(NameError)
    })

    it('weighted pick follows weights, ignores negatives', () => {
        const pool = buildPool([{ name: 'a', weight: 0 }, { name: 'b', weight: -5 }, { name: 'c', weight: 1 }])
        const rng = makeRng(1)
        for (let i = 0; i < 200; i++) expect(weightedPick(rng, pool, false)).toBe('c')
        const seen = new Set<string>()
        for (let i = 0; i < 200; i++) seen.add(weightedPick(rng, pool, true))
        expect(seen).toEqual(new Set(['a', 'b', 'c']))
    })
})
