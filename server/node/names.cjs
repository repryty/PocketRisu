'use strict';

// Random common-name generator for the Sheet Suite (name replacement).
// Port of common-name-generator's generate.py over the same bundled
// data/names.sqlite3 (sources: data/NAMES_SOURCES.md). Read-only.

const Database = require('better-sqlite3');
const path = require('path');

const DEFAULT_DB = path.join(__dirname, 'data', 'names.sqlite3');
const SCOPES = ['extended', 'europe', 'core', 'asia'];
const GENDERS = ['male', 'female', 'random'];
const MAX_COUNT = 1000;

class NameError extends Error {}

// mulberry32: deterministic when a seed is given, Math.random otherwise.
function makeRng(seed) {
    if (seed === undefined || seed === null) return Math.random;
    let a = (Number(seed) >>> 0) || 0x9e3779b9;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function choice(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
}

const HANGUL_ONLY = /^[\uAC00-\uD7A3 ]+$/;

// Pool rows carry a prefix-sum so a weighted pick is a binary search.
// `hangul` holds each name's Korean spelling (null when there is none).
function buildPool(rows) {
    const cum = new Float64Array(rows.length);
    let total = 0;
    for (let i = 0; i < rows.length; i++) {
        total += Math.max(Number(rows[i].weight) || 0, 0);
        cum[i] = total;
    }
    const hangul = rows.map((r) => r.hangul ?? (HANGUL_ONLY.test(r.name) ? r.name : null));
    return { names: rows.map((r) => r.name), hangul, cum, total };
}

/** Index of a weighted (or uniform) random row of the pool. */
function weightedIndex(rng, pool, uniform) {
    if (!pool.names.length) throw new NameError('no names available for selection');
    if (uniform || pool.total <= 0) return Math.floor(rng() * pool.names.length);
    const x = rng() * pool.total;
    let lo = 0, hi = pool.cum.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (pool.cum[mid] > x) hi = mid; else lo = mid + 1;
    }
    return lo;
}

function weightedPick(rng, pool, uniform) {
    return pool.names[weightedIndex(rng, pool, uniform)];
}

function createNameGenerator(dbPath = DEFAULT_DB) {
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const q = {
        alias: db.prepare('SELECT country_code FROM country_aliases WHERE alias = ? COLLATE NOCASE'),
        scope: {
            core: db.prepare('SELECT code FROM countries WHERE in_core = 1 ORDER BY code'),
            europe: db.prepare('SELECT code FROM countries WHERE in_europe = 1 ORDER BY code'),
            extended: db.prepare('SELECT code FROM countries WHERE in_extended = 1 ORDER BY code'),
        },
        given: db.prepare(`SELECT g.name, g.weight, h.hangul FROM given_names g
            LEFT JOIN hangul_names h ON h.country_code = g.country_code AND h.name = g.name
            WHERE g.country_code = ? AND g.gender = ?`),
        surnames: db.prepare(`SELECT s.name, s.weight, h.hangul FROM surnames s
            LEFT JOIN hangul_names h ON h.country_code = s.country_code AND h.name = s.name
            WHERE s.country_code = ? AND (s.gender = ? OR s.gender = 'U')`),
        country: db.prepare('SELECT name, name_order FROM countries WHERE code = ?'),
        countries: db.prepare('SELECT code, name, name_order, in_core, in_europe, in_extended FROM countries ORDER BY code'),
    };
    const cache = new Map();

    function resolveCountry(token) {
        const t = String(token).trim();
        const row = q.alias.get(t);
        if (!row) throw new NameError(`unknown country: ${t}`);
        return row.country_code;
    }

    function scopeCountries(scope) {
        if (scope === 'asia') return ['KR', 'JP'];
        return q.scope[scope].all().map((r) => r.code);
    }

    function loadPool(cc, g) {
        const key = cc + g;
        let pool = cache.get(key);
        if (!pool) {
            const c = q.country.get(cc);
            pool = {
                given: buildPool(q.given.all(cc, g)),
                surnames: buildPool(q.surnames.all(cc, g)),
                order: c.name_order,
                countryName: c.name,
            };
            cache.set(key, pool);
        }
        return pool;
    }

    /**
     * @param {{count?:number, scope?:string, country?:string|string[], gender?:string,
     *          uniform?:boolean, allowDuplicates?:boolean, seed?:number}} opts
     * @returns {{name:string, given:string, surname:string, hangul:string|null, given_hangul:string|null,
     *           surname_hangul:string|null, country:string, country_name:string, gender:'male'|'female'}[]}
     */
    function generate(opts = {}) {
        const count = opts.count ?? 10;
        const scope = opts.scope ?? 'extended';
        const gender = opts.gender ?? 'random';
        if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) throw new NameError(`count must be between 1 and ${MAX_COUNT}`);
        if (!SCOPES.includes(scope)) throw new NameError(`unknown scope: ${scope}`);
        if (!GENDERS.includes(gender)) throw new NameError(`unknown gender: ${gender}`);

        let countries;
        const tokens = Array.isArray(opts.country) ? opts.country
            : opts.country ? String(opts.country).split(',') : [];
        if (tokens.length) {
            countries = [];
            for (const t of tokens) {
                const cc = resolveCountry(t);
                if (!countries.includes(cc)) countries.push(cc);
            }
        } else {
            countries = scopeCountries(scope);
        }

        const rng = makeRng(opts.seed);
        const out = [];
        const seen = new Set();
        const maxAttempts = Math.max(1000, count * 100);
        for (let attempts = 0; out.length < count && attempts < maxAttempts; attempts++) {
            const cc = choice(rng, countries);
            const gname = gender === 'random' ? choice(rng, ['male', 'female']) : gender;
            const g = gname === 'male' ? 'M' : 'F';
            const pool = loadPool(cc, g);
            if (!pool.given.names.length || !pool.surnames.names.length) continue;
            const gi = weightedIndex(rng, pool.given, opts.uniform);
            const si = weightedIndex(rng, pool.surnames, opts.uniform);
            const given = pool.given.names[gi];
            const surname = pool.surnames.names[si];
            const givenH = pool.given.hangul[gi];
            const surnameH = pool.surnames.hangul[si];
            // Korean names are written without a space (윤서윤).
            const sep = cc === 'KR' ? '' : ' ';
            const join = (g, s) => (pool.order === 'family_first' ? `${s}${sep}${g}` : `${g}${sep}${s}`);
            const full = join(given, surname);
            const id = `${cc}\u0000${full}\u0000${g}`;
            if (!opts.allowDuplicates && seen.has(id)) continue;
            seen.add(id);
            out.push({
                name: full, given, surname,
                // Korean spellings (외래어 표기법); null where hangulize had none.
                hangul: givenH && surnameH ? join(givenH, surnameH) : null,
                given_hangul: givenH,
                surname_hangul: surnameH,
                country: cc, country_name: pool.countryName, gender: gname,
            });
        }
        return out;
    }

    function countries() {
        return q.countries.all().map((r) => ({
            code: r.code, name: r.name, order: r.name_order,
            core: !!r.in_core, europe: !!r.in_europe, extended: !!r.in_extended,
        }));
    }

    return { generate, countries, resolveCountry, close: () => db.close() };
}

let shared = null;
function getNameGenerator() {
    if (!shared) shared = createNameGenerator();
    return shared;
}

module.exports = { createNameGenerator, getNameGenerator, makeRng, weightedPick, weightedIndex, buildPool, NameError, MAX_COUNT };
