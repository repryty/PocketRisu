<script lang="ts">
    import { ArrowUpRightIcon, CheckIcon, DicesIcon, LoaderCircleIcon, SparklesIcon, Undo2Icon, XIcon } from "@lucide/svelte"
    import { onDestroy, tick } from "svelte"
    import { language } from "src/lang"
    import { DBState } from "src/ts/stores.svelte"
    import { suitePrompt } from "src/ts/suite/prompts"
    import type { character } from "src/ts/storage/database.svelte"
    import { classifySheetLines, fillField, findUnfilled, sheetOptionsFromSettings, type UnfilledField } from "src/ts/suite/sheet"
    import { sheetJump, type SheetJump } from "src/ts/suite/jump"
    import { recordWrite } from "src/ts/suite/history"
    import { requestChatData } from "src/ts/process/request/request"
    import { fetchNames, type NameQuery } from "src/ts/suite/names"
    import { buildFillPrompt, genderFromSheet, isNameLabel, parseFillResponse } from "src/ts/suite/fill"

    interface Props {
        char: character
        onClose: () => void
    }
    let { char, onClose }: Props = $props()

    let listEl: HTMLDivElement | undefined = $state()

    const opts = $derived(sheetOptionsFromSettings(char.sheetSuite))

    type Source = { kind: 'desc' } | { kind: 'lore', index: number }
    type Row = UnfilledField & { flat: number }
    type Section = { path: string, rows: Row[] }
    type Group = { key: string, title: string, source: Source, count: number, sections: Section[] }

    function readSource(src: Source): string {
        return src.kind === 'desc' ? (char.desc ?? '') : (char.globalLore[src.index]?.content ?? '')
    }
    function writeSource(src: Source, text: string) {
        if (src.kind === 'desc') char.desc = text
        else char.globalLore[src.index].content = text
    }

    /** Drop the top heading from paths when the entry has exactly one top-level heading: it only repeats the entry. */
    function topHeadingToStrip(text: string): string | null {
        const heads = classifySheetLines(text).filter(l => l.kind === 'heading')
        if (heads.length === 0) return null
        const min = Math.min(...heads.map(h => h.level!))
        const tops = heads.filter(h => h.level === min)
        return tops.length === 1 ? tops[0].label! : null
    }

    // Parsed per entry text: typing in one entry re-parses only that entry.
    type Parsed = { fields: UnfilledField[], strip: string | null }
    let parseCache = new Map<string, Parsed>()
    let parseOpts = ''
    function parse(text: string): Parsed {
        let hit = parseCache.get(text)
        if (!hit) {
            const fields = findUnfilled(text, opts)
            hit = { fields, strip: fields.length ? topHeadingToStrip(text) : null }
            parseCache.set(text, hit)
        }
        return hit
    }

    const groups = $derived.by(() => {
        const optsKey = JSON.stringify(opts)
        const prev = optsKey === parseOpts ? parseCache : new Map<string, Parsed>()
        parseOpts = optsKey
        // Keep only the texts still in use, so the cache does not grow while editing.
        parseCache = new Map()
        const lookup = (text: string) => {
            const hit = prev.get(text)
            if (hit) { parseCache.set(text, hit); return hit }
            return parse(text)
        }
        const sources: { title: string, source: Source }[] = [{ title: language.description, source: { kind: 'desc' } }]
        ;(char.globalLore ?? []).forEach((lore, index) => {
            if (lore.mode === 'folder') return
            sources.push({ title: lore.comment || lore.key || '(untitled)', source: { kind: 'lore', index } })
        })
        let flat = 0
        const out: Group[] = []
        for (const { title, source } of sources) {
            const { fields, strip } = lookup(readSource(source))
            if (fields.length === 0) continue
            const sections: Section[] = []
            for (const f of fields) {
                const parts = strip !== null && f.path[0] === strip ? f.path.slice(1) : f.path
                const path = parts.join(' › ')
                let sec = sections[sections.length - 1]
                if (!sec || sec.path !== path) {
                    sec = { path, rows: [] }
                    sections.push(sec)
                }
                sec.rows.push({ ...f, flat: flat++ })
            }
            out.push({ key: source.kind === 'desc' ? 'desc' : `lore-${source.index}`, title, source, count: fields.length, sections })
        }
        return out
    })

    const total = $derived(groups.reduce((a, g) => a + g.count, 0))
    // A big sheet can have hundreds of blanks: render the first rows and more on request.
    const ROW_PAGE = 80
    let shownRows = $state(ROW_PAGE)

    function jumpFor(src: Source, line: number): SheetJump {
        return src.kind === 'desc' ? { kind: 'desc', line } : { kind: 'lore', index: src.index, line }
    }

    function go(src: Source, line: number) {
        sheetJump.set(jumpFor(src, line))
        onClose()
    }

    // ── Candidates (7b): names from the name DB, other fields from the auxiliary model ──
    type Region = 'KR' | 'JP' | 'EU' | 'ALL'
    const REGIONS: { id: Region, label: string, query: NameQuery }[] = [
        { id: 'KR', label: language.sheetSuiteRenameKR, query: { country: 'KR' } },
        { id: 'JP', label: language.sheetSuiteRenameJP, query: { country: 'JP' } },
        { id: 'EU', label: language.sheetSuiteRenameEU, query: { scope: 'europe' } },
        { id: 'ALL', label: language.sheetSuiteRenameAll, query: { scope: 'extended' } },
    ]
    let region = $state<Region>('KR')
    const hasNameField = $derived(groups.some((g) => g.sections.some((s) => s.rows.some((r) => isNameLabel(r.label)))))

    /** Candidates per `${group.key}:${line}`. */
    let cands = $state<Record<string, string[]>>({})
    let busy = $state<Record<string, boolean>>({})
    let errors = $state<Record<string, string>>({})
    const aborts = new Set<AbortController>()
    onDestroy(() => { for (const a of aborts) a.abort() })

    const rowKey = (g: Group, line: number) => `${g.key}:${line}`

    async function rollName(g: Group, row: Row) {
        const key = rowKey(g, row.line)
        busy[key] = true
        delete errors[key]
        try {
            const gender = genderFromSheet(readSource(g.source))
            const q = REGIONS.find((r) => r.id === region)!.query
            const names = await fetchNames({ ...q, gender, count: 4 })
            cands[key] = [...new Set(names.map((n) => n.hangul ?? n.name))]
        } catch (e) {
            errors[key] = String(e instanceof Error ? e.message : e)
        } finally {
            delete busy[key]
        }
    }

    function contextFor(g: Group) {
        return g.source.kind === 'lore' ? { title: language.description, text: char.desc ?? '' } : undefined
    }

    /** Ask the auxiliary model for candidates for `rows` of one entry. `busyKey` marks what spins. */
    async function suggest(g: Group, rows: Row[], busyKeys: string[]) {
        if (rows.length === 0) return
        for (const k of busyKeys) { busy[k] = true; delete errors[k] }
        const abort = new AbortController()
        aborts.add(abort)
        try {
            const res = await requestChatData({
                formated: buildFillPrompt({ title: g.title, text: readSource(g.source) }, rows, contextFor(g), suitePrompt(DBState.db.sheetSuitePrompts, 'fill')),
                currentChar: char,
                temperature: 0.9,
                maxTokens: 2000,
                bias: {},
                useStreaming: false,
                noMultiGen: true,
            }, 'submodel', abort.signal)
            if (abort.signal.aborted) return
            if (res.type !== 'success') throw new Error(res.type === 'fail' ? res.result : 'Unexpected response type')
            const parsed = parseFillResponse(res.result, rows)
            if (!parsed || parsed.size === 0) throw new Error(language.sheetSuiteFillParseError)
            for (const [line, list] of parsed) cands[rowKey(g, line)] = list
        } catch (e) {
            if (abort.signal.aborted) return
            const msg = String(e instanceof Error ? e.message : e)
            for (const k of busyKeys) errors[k] = msg
        } finally {
            aborts.delete(abort)
            for (const k of busyKeys) delete busy[k]
        }
    }

    function suggestRow(g: Group, row: Row) {
        if (isNameLabel(row.label)) return rollName(g, row)
        return suggest(g, [row], [rowKey(g, row.line)])
    }

    function suggestAll(g: Group) {
        const rows = g.sections.flatMap((s) => s.rows)
        const names = rows.filter((r) => isNameLabel(r.label))
        const rest = rows.filter((r) => !isNameLabel(r.label))
        for (const r of names) rollName(g, r)
        suggest(g, rest, [g.key, ...rest.map((r) => rowKey(g, r.line))])
    }

    /** A bracketed hint like `(키, 몸매 등)`: shown as the placeholder, unlike a marker such as `미정`. */
    const isHint = (v: string) => /^[(（].*[)）]$/.test(v.trim())

    /** Rows with text typed in, so a ✓ button can commit without Enter (mobile keyboards). */
    let typed = $state<Record<string, boolean>>({})

    /** The last fill, for a one-tap undo. */
    let lastFill = $state<{ source: Source, before: string, after: string, label: string, value: string } | null>(null)

    function write(g: Group, row: Row, value: string) {
        const before = readSource(g.source)
        const after = fillField(before, row.line, value)
        recordWrite(char, 'fill', () => writeSource(g.source, after))
        delete cands[rowKey(g, row.line)]
        // The list re-renders after a fill and typed text in other rows can be reset with it.
        typed = {}
        lastFill = { source: g.source, before, after, label: row.label, value: value.trim() }
    }

    function undoFill() {
        const f = lastFill
        lastFill = null
        // Only when nothing changed since: otherwise the edit history handles it.
        if (!f || readSource(f.source) !== f.after) return
        recordWrite(char, 'revert', () => writeSource(f.source, f.before))
    }

    async function commit(g: Group, row: Row, input: HTMLInputElement) {
        const value = input.value.trim()
        if (!value) return
        write(g, row, value)
        input.value = ''
        // The filled row disappears; the next field now holds the same position.
        await tick()
        const next = listEl?.querySelector<HTMLInputElement>(`input[data-flat="${row.flat}"]`)
            ?? listEl?.querySelector<HTMLInputElement>(`input[data-flat="${row.flat - 1}"]`)
        next?.focus()
    }
</script>

<div class="fixed inset-0 z-50 bg-black/50 flex justify-center items-center p-2 sm:p-6" role="presentation" onclick={onClose}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="sheet-suite bg-darkbg border border-darkborderc rounded-md w-full max-w-xl max-h-full flex flex-col break-keep" onclick={(e) => e.stopPropagation()}>
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-4 py-3 border-b border-darkborderc">
            <h2 class="text-xl font-bold text-textcolor">{language.sheetSuiteTrackerTitle}</h2>
            {#if total > 0}
                <span class="rounded-full bg-amber-500/20 text-amber-300 px-2 text-sm font-semibold tabular-nums">{total}</span>
            {/if}
            <div class="flex-1"></div>
            <button class="p-1 text-textcolor2 hover:text-textcolor sm:order-last" onclick={onClose} aria-label="close"><XIcon size={20} /></button>
            {#if hasNameField}
                <div class="flex items-center gap-1.5 text-xs text-textcolor2 w-full sm:w-auto" title={language.sheetSuiteFillNameRegionHint}>
                    <DicesIcon size={14} />
                    <span>{language.sheetSuiteFillNameRegion}</span>
                    <div class="flex rounded border border-darkborderc overflow-hidden">
                        {#each REGIONS as r (r.id)}
                            <button class="px-2 py-1 sm:px-1.5 sm:py-0.5 sheet-region" class:sheet-region-on={region === r.id} onclick={() => { region = r.id }}>{r.label}</button>
                        {/each}
                    </div>
                </div>
            {/if}
        </div>
        <div class="overflow-y-auto px-4 py-3 flex flex-col gap-4" bind:this={listEl}>
            {#each groups.filter((g) => g.sections[0].rows[0].flat < shownRows) as group (group.key)}
                <section>
                    <div class="flex items-center gap-2 mb-1.5">
                        <span class="font-semibold text-textcolor truncate">{group.title}</span>
                        <span class="rounded-full bg-white/10 text-textcolor px-1.5 text-xs tabular-nums">{group.count}</span>
                        <div class="flex-1"></div>
                        <button
                            class="sheet-suggest-all shrink-0 flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-textcolor2 hover:text-textcolor hover:bg-selected/40 disabled:opacity-50"
                            disabled={busy[group.key]}
                            title={language.sheetSuiteFillSuggestAllTitle}
                            onclick={() => suggestAll(group)}
                        >
                            {#if busy[group.key]}<LoaderCircleIcon size={13} class="animate-spin" />{:else}<SparklesIcon size={13} />{/if}
                            {language.sheetSuiteFillSuggestAll} <span class="tabular-nums">({group.count})</span>
                        </button>
                    </div>
                    <div class="border border-darkborderc rounded-md">
                        {#each group.sections.filter((sec) => sec.rows[0].flat < shownRows) as sec, si (si)}
                            {#if sec.path}
                                <div class="px-3 pt-1.5 pb-0.5 text-xs text-textcolor2" class:border-t={si > 0} class:border-white-5={si > 0}>{sec.path}</div>
                            {/if}
                            {#each sec.rows.filter((r) => r.flat < shownRows) as row (row.line)}
                                {@const key = rowKey(group, row.line)}
                                {@const isName = isNameLabel(row.label)}
                                <div class="group px-3 py-1 hover:bg-selected/30">
                                <div class="flex items-center gap-2">
                                    <span class="text-xs text-textcolor2 w-6 text-right tabular-nums shrink-0">{row.line + 1}</span>
                                    <span class="text-textcolor shrink-0 max-w-[40%] truncate">{row.label}</span>
                                    {#if row.value && !isHint(row.value)}
                                        <span class="shrink-0 rounded bg-amber-500/15 text-amber-300/90 px-1 text-xs" title={language.sheetSuiteFillMarker}>{row.value}</span>
                                    {/if}
                                    <input
                                        data-flat={row.flat}
                                        class="min-w-0 flex-1 bg-white/5 border border-darkborderc hover:border-textcolor2/40 focus:border-borderc rounded px-1.5 py-1 sm:py-0.5 text-sm text-textcolor placeholder:text-textcolor2/60 placeholder:italic outline-hidden"
                                        placeholder={row.value && isHint(row.value) ? row.value : language.sheetSuiteFillPlaceholder}
                                        title={language.sheetSuiteFillPlaceholder}
                                        enterkeyhint="done"
                                        oninput={(e) => { typed[key] = e.currentTarget.value.trim() !== '' }}
                                        onkeydown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commit(group, row, e.currentTarget) } }}
                                    />
                                    {#if typed[key]}
                                        <button
                                            class="sheet-commit shrink-0 p-1.5 sm:p-1 rounded text-emerald-300 hover:bg-emerald-500/15"
                                            title={language.sheetSuiteFillCommit}
                                            aria-label={language.sheetSuiteFillCommit}
                                            onclick={(e) => { const input = e.currentTarget.parentElement?.querySelector('input'); if (input) commit(group, row, input) }}
                                        ><CheckIcon size={15} /></button>
                                    {/if}
                                    <button
                                        class="sheet-suggest shrink-0 p-1.5 sm:p-1 rounded text-textcolor2 hover:text-textcolor sm:opacity-60 sm:group-hover:opacity-100 disabled:opacity-40"
                                        data-line={row.line}
                                        disabled={busy[key]}
                                        title={isName ? language.sheetSuiteFillRollName : language.sheetSuiteFillSuggest}
                                        aria-label={isName ? language.sheetSuiteFillRollName : language.sheetSuiteFillSuggest}
                                        onclick={() => suggestRow(group, row)}
                                    >
                                        {#if busy[key]}<LoaderCircleIcon size={15} class="animate-spin" />{:else if isName}<DicesIcon size={15} />{:else}<SparklesIcon size={15} />{/if}
                                    </button>
                                    <button
                                        class="shrink-0 p-1.5 sm:p-1 rounded text-textcolor2 hover:text-textcolor sm:opacity-60 sm:group-hover:opacity-100"
                                        title={language.sheetSuiteJumpTo}
                                        aria-label={language.sheetSuiteJumpTo}
                                        onclick={() => go(group.source, row.line)}
                                    ><ArrowUpRightIcon size={15} /></button>
                                </div>
                                {#if cands[key]?.length}
                                    <div class="flex flex-wrap gap-1.5 pl-8 pt-1 pb-0.5">
                                        {#each cands[key] as c, ci (ci)}
                                            <button
                                                class="sheet-cand text-left rounded-md border border-darkborderc bg-white/5 hover:bg-selected hover:border-borderc px-2 py-1 sm:py-0.5 text-sm text-textcolor"
                                                title={language.sheetSuiteFillPick}
                                                onclick={() => write(group, row, c)}
                                            >{c}</button>
                                        {/each}
                                    </div>
                                {/if}
                                {#if errors[key]}
                                    <div class="pl-8 pt-0.5 text-xs text-red-400 break-all">{errors[key]}</div>
                                {/if}
                                </div>
                            {/each}
                        {/each}
                    </div>
                </section>
            {:else}
                <span class="text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteNoBlanks}</span>
            {/each}
            {#if total > shownRows}
                <button class="self-center text-sm text-textcolor2 hover:text-textcolor py-1" onclick={() => { shownRows += ROW_PAGE }}>{language.sheetSuiteShowMore.replace('{n}', String(total - shownRows))}</button>
            {/if}
        </div>
        {#if lastFill}
            <div class="sheet-undo-bar flex items-center gap-2 px-4 py-2 border-t border-darkborderc text-sm">
                <span class="min-w-0 flex-1 truncate text-textcolor2">{language.sheetSuiteFillDone.replace('{label}', lastFill.label).replace('{value}', lastFill.value)}</span>
                <button class="sheet-undo shrink-0 flex items-center gap-1 rounded px-2 py-1 text-textcolor hover:bg-selected/40" onclick={undoFill}><Undo2Icon size={14} />{language.sheetSuiteFillUndo}</button>
            </div>
        {/if}
    </div>
</div>

<style>
    .border-white-5 { border-color: rgba(255, 255, 255, 0.05); }
    .sheet-region { color: var(--risu-theme-textcolor2); }
    .sheet-region-on { background: var(--risu-theme-selected); color: var(--risu-theme-textcolor); }
</style>
