import { describe, expect, it } from 'vitest'
import {
    buildRemoveOperationChunks,
    clampOffset,
    lastPageOffset,
    manifestPageRows,
    mapWithConcurrency,
    buildNameMatcher,
    pageLocalAssets,
    removeInlineIndices,
    toThumbnailSrc,
    type AssetTuple,
} from './assetManagerOps'

const t = (name: string): AssetTuple => [name, `assets/${name}.png`, 'png']

describe('assetManagerOps', () => {
    it('computes page offsets', () => {
        expect(lastPageOffset(0, 50)).toBe(0)
        expect(lastPageOffset(50, 50)).toBe(0)
        expect(lastPageOffset(51, 50)).toBe(50)
        expect(clampOffset(500, 120, 50)).toBe(100)
    })

    it('orders removals high to low, deduped and chunked', () => {
        const chunks = buildRemoveOperationChunks([3, 10, 3, 7, -1], 2)
        expect(chunks).toEqual([
            [{ type: 'remove', index: 10 }, { type: 'remove', index: 7 }],
            [{ type: 'remove', index: 3 }],
        ])
    })

    it('applies chunked removals to the right tuples', () => {
        const items = Array.from({ length: 12 }, (_, i) => t(`a${i}`))
        const next = items.slice()
        for (const chunk of buildRemoveOperationChunks([1, 5, 11, 6], 3)) {
            for (const op of chunk) next.splice(op.index, 1)
        }
        expect(next).toEqual(removeInlineIndices(items, [1, 5, 11, 6]))
    })

    it('pages a filtered inline list with absolute indices', () => {
        const items = [t('cat'), t('dog'), t('Cat2'), t('bird'), t('catfish')]
        const page = pageLocalAssets(items, buildNameMatcher('cat'), 1, 2)
        expect(page.total).toBe(3)
        expect(page.rows.map((r) => r.index)).toEqual([2, 4])
        // Offset past the end snaps to the last page.
        expect(pageLocalAssets(items, buildNameMatcher(''), 99, 2).offset).toBe(4)
    })

    it('matches names by regex', () => {
        const items = [t('smile_01.png'), t('angry_02.png'), t('bgm.mp3'), t('SMILE_10.webp')]
        const page = pageLocalAssets(items, buildNameMatcher('^smile_\\d+\\.(png|webp)$', true), 0, 50)
        expect(page.rows.map((r) => r.index)).toEqual([0, 3])
        const bad = buildNameMatcher('(', true)
        expect(bad.error).toBeTruthy()
        expect(bad.match('anything')).toBe(false)
    })

    it('builds thumbnail URLs only for server images', () => {
        expect(toThumbnailSrc('/api/asset/abcd', 'PNG')).toBe('/api/asset/abcd?thumb=1')
        expect(toThumbnailSrc('/api/asset/abcd', 'svg')).toBe('/api/asset/abcd')
        expect(toThumbnailSrc('data:image/png;base64,xx', 'png')).toBe('data:image/png;base64,xx')
    })

    it('maps manifest page rows', () => {
        expect(manifestPageRows({ offset: 100, items: [t('a'), t('b')] }, false).map((r) => r.index)).toEqual([100, 101])
        expect(manifestPageRows({ offset: 0, items: [t('a')], indices: [42] }, true)[0].index).toBe(42)
        expect(manifestPageRows({ offset: 0, items: [t('a')] }, true)[0].index).toBe(-1)
    })

    it('limits concurrency and keeps order', async () => {
        let active = 0
        let peak = 0
        const out = await mapWithConcurrency([5, 1, 3, 2], 2, async (n) => {
            active++
            peak = Math.max(peak, active)
            await new Promise((r) => setTimeout(r, n))
            active--
            return n * 2
        })
        expect(out).toEqual([10, 2, 6, 4])
        expect(peak).toBe(2)
    })
})
