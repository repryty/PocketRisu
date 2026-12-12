// Helpers for AdditionalAssetManager.svelte.

export type AssetTuple = [string, string, string]

export interface AssetRow {
    /** Absolute index in the owner's list. */
    index: number
    item: AssetTuple
}

export const MANIFEST_OPS_PER_REQUEST = 1000

export function lastPageOffset(total: number, pageSize: number): number {
    if (total <= 0) return 0
    return Math.floor((total - 1) / pageSize) * pageSize
}

export function clampOffset(offset: number, total: number, pageSize: number): number {
    return Math.max(0, Math.min(offset, lastPageOffset(total, pageSize)))
}

/** Remove ops, high→low so earlier removals never shift later ones. */
export function buildRemoveOperationChunks(indices: Iterable<number>, perRequest = MANIFEST_OPS_PER_REQUEST) {
    const sorted = [...new Set(indices)]
        .filter((index) => Number.isInteger(index) && index >= 0)
        .sort((a, b) => b - a)
    const chunks: { type: 'remove'; index: number }[][] = []
    for (let i = 0; i < sorted.length; i += perRequest) {
        chunks.push(sorted.slice(i, i + perRequest).map((index) => ({ type: 'remove' as const, index })))
    }
    return chunks
}

export interface NameMatcher {
    match: (name: string) => boolean
    error?: string
}

/** Substring (case-insensitive) or regex matcher; empty query matches all. */
export function buildNameMatcher(query: string, regex = false): NameMatcher {
    const q = query.trim()
    if (!q) return { match: () => true }
    if (regex) {
        try {
            const re = new RegExp(q, 'i')
            return { match: (name) => re.test(name) }
        } catch (error) {
            return { match: () => false, error: error instanceof Error ? error.message : String(error) }
        }
    }
    const lower = q.toLocaleLowerCase()
    return { match: (name) => name.toLocaleLowerCase().includes(lower) }
}

export function filterAssetIndices(items: readonly AssetTuple[], matcher: NameMatcher): number[] {
    const out: number[] = []
    for (let i = 0; i < items.length; i++) {
        if (matcher.match(String(items[i]?.[0] ?? ''))) out.push(i)
    }
    return out
}

/** One page of a locally held list. */
export function pageLocalAssets(items: readonly AssetTuple[], matcher: NameMatcher, offset: number, pageSize: number) {
    const matched = filterAssetIndices(items, matcher)
    const start = clampOffset(offset, matched.length, pageSize)
    const rows: AssetRow[] = matched.slice(start, start + pageSize).map((index) => ({ index, item: items[index] }))
    return { rows, total: matched.length, offset: start }
}

/** Rows of a manifest page; searched pages carry absolute `indices`. */
export function manifestPageRows(page: { offset: number; items: AssetTuple[]; indices?: number[] }, searched: boolean): AssetRow[] {
    return page.items.map((item, i) => ({
        // No indices on a searched page → not safely editable.
        index: page.indices ? page.indices[i] : (searched ? -1 : page.offset + i),
        item,
    }))
}

const THUMB_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])

/** Server thumbnail URL for an /api/asset/ image (NodeOnly); others unchanged. */
export function toThumbnailSrc(url: string, ext: string): string {
    if (!url || !url.startsWith('/api/asset/') || !THUMB_EXTS.has(ext.toLowerCase())) return url
    return `${url}${url.includes('?') ? '&' : '?'}thumb=1`
}

export function assetExtension(item: AssetTuple): string {
    return (item[2] || item[1]?.split('.').pop() || '').toLowerCase()
}

export function removeInlineIndices<T>(items: readonly T[], indices: Iterable<number>): T[] {
    const drop = new Set(indices)
    return items.filter((_, i) => !drop.has(i))
}

/** At most `limit` workers in flight; results keep input order. */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length)
    let next = 0
    const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        while (next < items.length) {
            const i = next++
            results[i] = await worker(items[i], i)
        }
    })
    await Promise.all(runners)
    return results
}
