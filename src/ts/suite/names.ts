// Client for the server's random name generator (/api/suite/names,
// server/node/names.cjs over data/names.sqlite3).

export type NameScope = 'extended' | 'europe' | 'core' | 'asia'
export type NameGender = 'male' | 'female' | 'random'

export interface GeneratedName {
    name: string
    given: string
    surname: string
    /** Korean spelling (외래어 표기법, via hangulize); null when unavailable. */
    hangul: string | null
    given_hangul: string | null
    surname_hangul: string | null
    country: string
    country_name: string
    gender: 'male' | 'female'
}

export interface NameQuery {
    count?: number
    scope?: NameScope
    country?: string
    gender?: NameGender
    uniform?: boolean
    seed?: number
}

export function nameQueryString(q: NameQuery): string {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) {
        if (v === undefined || v === null || v === '') continue
        p.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v))
    }
    return p.toString()
}

export async function fetchNames(q: NameQuery): Promise<GeneratedName[]> {
    const { forageStorage } = await import('../globalApi.svelte')
    const auth = await forageStorage.createAuth()
    const res = await fetch('/api/suite/names?' + nameQueryString(q), { headers: { 'risu-auth': auth } })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body?.success) throw new Error(body?.error ?? `HTTP ${res.status}`)
    return body.names
}
