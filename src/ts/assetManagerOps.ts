// Pure helpers behind AdditionalAssetManager.svelte (character / module
// additional assets). Kept free of Svelte and storage imports so they can be
// unit-tested.

export type AssetTuple = [string, string, string]

export interface AssetRow {
    /** Absolute index in the owner's asset list (what positional edits target). */
    index: number
    item: AssetTuple
}

export const MANIFEST_OPS_PER_REQUEST = 1000

/** Offset of the last page holding `total` rows (0 when empty). */
export function lastPageOffset(total: number, pageSize: number): number {
    if (total <= 0) return 0
    return Math.floor((total - 1) / pageSize) * pageSize
}

/** Clamp an offset so it never points past the last page. */
export function clampOffset(offset: number, total: number, pageSize: number): number {
    return Math.max(0, Math.min(offset, lastPageOffset(total, pageSize)))
}

/**
 * Remove operations for a set of absolute indices. Indices are de-duplicated
 * and ordered high→low so removing one never shifts another still pending,
 * both inside a request and across the chunked requests.
 */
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

/** Inline (non-manifest) list: indices whose name contains `query`, case-insensitive. */
export function filterAssetIndices(items: readonly AssetTuple[], query: string): number[] {
    const q = query.trim().toLocaleLowerCase()
    const out: number[] = []
    for (let i = 0; i < items.length; i++) {
        if (!q || String(items[i]?.[0] ?? '').toLocaleLowerCase().includes(q)) out.push(i)
    }
    return out
}

/** One page of an inline list, as rows carrying their absolute index. */
export function pageInlineAssets(items: readonly AssetTuple[], query: string, offset: number, pageSize: number) {
    const matched = filterAssetIndices(items, query)
    const start = clampOffset(offset, matched.length, pageSize)
    const rows: AssetRow[] = matched.slice(start, start + pageSize).map((index) => ({ index, item: items[index] }))
    return { rows, total: matched.length, offset: start }
}

/** Rows of a manifest page; searched pages carry absolute `indices`. */
export function manifestPageRows(page: { offset: number; items: AssetTuple[]; indices?: number[] }, searched: boolean): AssetRow[] {
    return page.items.map((item, i) => ({
        // A searched page without indices (old server) cannot be edited safely.
        index: page.indices ? page.indices[i] : (searched ? -1 : page.offset + i),
        item,
    }))
}

export function assetExtension(item: AssetTuple): string {
    return (item[2] || item[1]?.split('.').pop() || '').toLowerCase()
}

/** Removes the given absolute indices from an inline list (returns a new array). */
export function removeInlineIndices<T>(items: readonly T[], indices: Iterable<number>): T[] {
    const drop = new Set(indices)
    return items.filter((_, i) => !drop.has(i))
}

/** Runs `worker` over `items` with at most `limit` in flight; results keep input order. */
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
