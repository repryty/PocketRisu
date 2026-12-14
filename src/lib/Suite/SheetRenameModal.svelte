<script lang="ts">
    import { ArrowRightIcon, DicesIcon, XIcon } from "@lucide/svelte"
    import { untrack } from "svelte"
    import { language } from "src/lang"
    import type { character } from "src/ts/storage/database.svelte"
    import { planRename, type RenameChange, type RenameScope } from "src/ts/suite/rename"
    import { fetchNames, type GeneratedName, type NameGender, type NameQuery } from "src/ts/suite/names"
    import { recordWrite } from "src/ts/suite/history"

    interface Props {
        char: character
        onClose: () => void
    }
    let { char, onClose }: Props = $props()

    let keyword = $state(untrack(() => char.name ?? ''))
    let name = $state('')
    let scopes = $state<Record<RenameScope, boolean>>({ bot: true, lore: true, chat: false })
    let message = $state<string | null>(null)

    // ── Name suggestions (server/node/names.cjs) ──
    type Region = 'KR' | 'JP' | 'EU' | 'ALL'
    const REGIONS: { id: Region, label: string, query: NameQuery }[] = [
        { id: 'KR', label: language.sheetSuiteRenameKR, query: { country: 'KR' } },
        { id: 'JP', label: language.sheetSuiteRenameJP, query: { country: 'JP' } },
        { id: 'EU', label: language.sheetSuiteRenameEU, query: { scope: 'europe' } },
        { id: 'ALL', label: language.sheetSuiteRenameAll, query: { scope: 'extended' } },
    ]
    const GENDERS: { id: NameGender, label: string }[] = [
        { id: 'random', label: language.sheetSuiteRenameAny },
        { id: 'female', label: language.sheetSuiteRenameFemale },
        { id: 'male', label: language.sheetSuiteRenameMale },
    ]
    let region = $state<Region>('KR')
    let gender = $state<NameGender>('random')
    let withSurname = $state(false)
    let candidates = $state<GeneratedName[]>([])
    let loading = $state(false)
    let namesError = $state(false)
    let rollSeq = 0

    async function roll() {
        const seq = ++rollSeq
        loading = true
        namesError = false
        try {
            const q = REGIONS.find((r) => r.id === region)!.query
            const out = await fetchNames({ ...q, gender, count: 8 })
            if (seq === rollSeq) candidates = out
        } catch {
            if (seq === rollSeq) { candidates = []; namesError = true }
        } finally {
            if (seq === rollSeq) loading = false
        }
    }

    $effect(() => {
        region; gender
        roll()
    })

    // Korean spelling when there is one; otherwise the original for the user to adjust.
    /** A foreign name with no Korean spelling available: shown as written. */
    const untransliterated = (n: GeneratedName) => display(n) === original(n) && !/^[\uAC00-\uD7A3 ]+$/.test(display(n))
    const display = (n: GeneratedName) => (withSurname ? (n.hangul ?? n.name) : (n.given_hangul ?? n.given))
    const original = (n: GeneratedName) => (withSurname ? n.name : n.given)

    // ── Plan ──
    // Planning walks every field (and every chat swipe), so it follows the inputs after a short pause.
    let qKeyword = $state(untrack(() => keyword.trim()))
    let qName = $state('')
    $effect(() => {
        const k = keyword.trim(), n = name.trim()
        if (k === untrack(() => qKeyword) && n === untrack(() => qName)) return
        const timer = setTimeout(() => { qKeyword = k; qName = n }, 200)
        return () => clearTimeout(timer)
    })
    const settled = $derived(qKeyword === keyword.trim() && qName === name.trim())
    const messages = $derived(char.chats?.[char.chatPage]?.message ?? null)
    // One pass over every scope that is cheap to scan; the chat only when it is checked.
    // Without a new name yet, a placeholder still counts the matches per scope.
    const fullPlan = $derived.by(() => {
        const set = new Set<RenameScope>(['bot', 'lore'])
        if (scopes.chat) set.add('chat')
        return planRename(char, messages, qKeyword, qName || '\u0000', set)
    })
    const plan = $derived(qName ? fullPlan.filter((c) => scopes[c.scope]) : [])
    const total = $derived(plan.reduce((a, c) => a + c.count, 0))
    const counts = $derived.by(() => {
        const out: Record<RenameScope, number> = { bot: 0, lore: 0, chat: 0 }
        for (const c of fullPlan) out[c.scope] += c.count
        return out
    })
    const SHOWN = 100
    let shownChanges = $state(SHOWN)
    $effect(() => { void plan; shownChanges = SHOWN })

    function fieldLabel(c: RenameChange): string {
        switch (c.field) {
            case 'desc': return language.sheetSuiteFieldDesc
            case 'personality': return language.sheetSuiteFieldPersonality
            case 'scenario': return language.sheetSuiteFieldScenario
            case 'firstMessage': return language.sheetSuiteFieldFirstMessage
            case 'altGreeting': return language.sheetSuiteFieldAltGreeting.replace('{n}', c.title ?? '')
            case 'exampleMessage': return language.sheetSuiteFieldExample
            case 'loreTitle': return `${c.title || '(untitled)'} · ${language.sheetSuiteFieldLoreTitle}`
            case 'loreKey': return `${c.title || '(untitled)'} · ${language.sheetSuiteFieldLoreKey}`
            case 'lore': return c.title || '(untitled)'
            case 'chat': return language.sheetSuiteFieldChat.replace('{n}', c.title ?? '')
        }
        return c.field
    }

    const CONTEXT = 14
    const MAX_SNIPPETS = 3
    function snippets(c: RenameChange) {
        const flat = (s: string) => s.replace(/\s+/g, ' ')
        return c.spans.slice(0, MAX_SNIPPETS).map((sp) => {
            const from = Math.max(0, sp.start - CONTEXT)
            const to = Math.min(c.before.length, sp.end + CONTEXT)
            return {
                pre: (from > 0 ? '…' : '') + flat(c.before.slice(from, sp.start)),
                old: c.before.slice(sp.start, sp.end),
                neu: sp.replacement,
                post: flat(c.before.slice(sp.end, to)) + (to < c.before.length ? '…' : ''),
            }
        })
    }

    function apply() {
        if (!plan.length || !settled) return
        const n = total
        const changes = plan
        recordWrite(char, 'rename', () => { for (const c of changes) c.apply() })
        message = language.sheetSuiteRenameDone.replace('{n}', String(n))
        keyword = name.trim()
    }
</script>

<div class="fixed inset-0 z-50 bg-black/50 flex justify-center items-center p-2 sm:p-6" role="presentation" onclick={onClose}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="sheet-suite bg-darkbg border border-darkborderc rounded-md w-full max-w-xl max-h-full flex flex-col break-keep" onclick={(e) => e.stopPropagation()}>
        <div class="flex items-center gap-2 px-4 py-3 border-b border-darkborderc">
            <h2 class="text-xl font-bold text-textcolor">{language.sheetSuiteRename}</h2>
            <div class="flex-1"></div>
            <button class="p-1 text-textcolor2 hover:text-textcolor" onclick={onClose} aria-label="close"><XIcon size={20} /></button>
        </div>

        <div class="px-4 py-3 flex flex-col gap-3 border-b border-darkborderc">
            <div class="flex flex-col sm:flex-row sm:items-end gap-2">
                <label class="flex-1 min-w-0 flex flex-col gap-1">
                    <span class="text-xs text-textcolor2">{language.sheetSuiteRenameFrom}</span>
                    <input class="sheet-rename-from bg-darkbutton border border-darkborderc focus:border-borderc rounded px-2 py-1.5 text-textcolor outline-hidden" bind:value={keyword} oninput={() => { message = null }} />
                </label>
                <ArrowRightIcon size={18} class="text-textcolor2 mb-2 shrink-0 hidden sm:block" />
                <label class="flex-1 min-w-0 flex flex-col gap-1">
                    <span class="text-xs text-textcolor2">{language.sheetSuiteRenameTo}</span>
                    <input class="sheet-rename-to bg-darkbutton border border-darkborderc focus:border-borderc rounded px-2 py-1.5 text-textcolor outline-hidden" bind:value={name} oninput={() => { message = null }} />
                </label>
            </div>

            <div class="flex flex-col gap-1.5">
                <div class="flex items-center gap-1.5 flex-wrap text-sm">
                    <span class="text-xs text-textcolor2 mr-1">{language.sheetSuiteRenameCandidates}</span>
                    <div class="flex rounded border border-darkborderc overflow-hidden">
                        {#each REGIONS as r (r.id)}
                            <button class="px-2 py-1 sm:py-0.5" class:bg-selected={region === r.id} class:text-textcolor={region === r.id} class:text-textcolor2={region !== r.id} onclick={() => { region = r.id }}>{r.label}</button>
                        {/each}
                    </div>
                    <div class="flex rounded border border-darkborderc overflow-hidden">
                        {#each GENDERS as g (g.id)}
                            <button class="px-2 py-1 sm:py-0.5" class:bg-selected={gender === g.id} class:text-textcolor={gender === g.id} class:text-textcolor2={gender !== g.id} onclick={() => { gender = g.id }}>{g.label}</button>
                        {/each}
                    </div>
                    <label class="flex items-center gap-1 text-textcolor2 ml-1 cursor-pointer">
                        <input type="checkbox" bind:checked={withSurname} class="accent-current" />
                        {language.sheetSuiteRenameWithSurname}
                    </label>
                    <div class="flex-1"></div>
                    <button class="p-1 rounded text-textcolor2 hover:text-textcolor" class:animate-spin={loading} title={language.sheetSuiteRenameReroll} aria-label={language.sheetSuiteRenameReroll} onclick={roll}><DicesIcon size={17} /></button>
                </div>
                <div class="flex flex-wrap gap-1.5 min-h-7">
                    {#if namesError}
                        <span class="text-sm text-rose-300">{language.sheetSuiteRenameNamesError}</span>
                    {/if}
                    {#each candidates as c, i (i + c.name)}
                        <button
                            class="sheet-rename-candidate rounded-full border px-2.5 py-0.5 text-sm transition-colors"
                            class:border-borderc={name === display(c)}
                            class:bg-selected={name === display(c)}
                            class:border-darkborderc={name !== display(c)}
                            class:italic={untransliterated(c)}
                            class:text-textcolor2={untransliterated(c)}
                            title={`${display(c) === original(c) ? '' : original(c) + ' · '}${c.country_name}`}
                            onclick={() => { name = display(c); message = null }}
                        >{display(c)}</button>
                    {/each}
                </div>
                {#if candidates.some((c) => untransliterated(c))}
                    <span class="text-xs text-textcolor2"><span class="italic">Aa</span> = {language.sheetSuiteRenameNoHangul}</span>
                {/if}
            </div>

            <div class="flex items-center gap-3 text-sm flex-wrap">
                {#each [['bot', language.sheetSuiteRenameScopeBot], ['lore', language.sheetSuiteRenameScopeLore], ['chat', language.sheetSuiteRenameScopeChat]] as [id, label] (id)}
                    {@const n = counts[id as RenameScope]}
                    {@const hidden = id === 'chat' && !scopes.chat}
                    <label class="flex items-center gap-1.5 cursor-pointer text-textcolor">
                        <input type="checkbox" bind:checked={scopes[id as RenameScope]} />
                        {label}
                        {#if !hidden}<span class="rounded-full px-1.5 text-xs tabular-nums" class:bg-white-10={n > 0} class:text-textcolor2={n === 0}>{n}</span>{/if}
                    </label>
                {/each}
            </div>
        </div>

        <div class="overflow-y-auto px-4 py-3 flex flex-col gap-2 min-h-24">
            {#if message}
                <div class="rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 px-3 py-2 text-sm">{message}</div>
            {/if}
            {#each plan.slice(0, shownChanges) as c, i (i)}
                <div class="border border-darkborderc rounded-md px-3 py-2">
                    <div class="flex items-center gap-2 mb-1">
                        <span class="text-sm font-semibold text-textcolor truncate">{fieldLabel(c)}</span>
                        <span class="rounded-full bg-white/10 text-textcolor px-1.5 text-xs tabular-nums">{c.count}</span>
                    </div>
                    {#each snippets(c) as s, si (si)}
                        <div class="text-sm text-textcolor2 leading-relaxed break-all">{s.pre}<span class="rounded bg-rose-500/15 px-0.5 text-rose-300 line-through decoration-rose-400/60">{s.old}</span><span class="mx-0.5 text-xs text-textcolor2">→</span><span class="rounded bg-emerald-500/15 px-0.5 text-emerald-300 font-semibold">{s.neu}</span>{s.post}</div>
                    {/each}
                    {#if c.spans.length > MAX_SNIPPETS}
                        <div class="text-xs text-textcolor2">+{c.spans.length - MAX_SNIPPETS}</div>
                    {/if}
                </div>
            {:else}
                {#if !message}
                    <span class="text-textcolor2 text-sm py-6 text-center">{keyword.trim() && name.trim() ? language.sheetSuiteRenameNoMatch : language.sheetSuiteRenameHint}</span>
                {/if}
            {/each}
            {#if plan.length > shownChanges}
                <button class="self-center text-sm text-textcolor2 hover:text-textcolor py-1" onclick={() => { shownChanges += SHOWN }}>{language.sheetSuiteShowMore.replace('{n}', String(plan.length - shownChanges))}</button>
            {/if}
        </div>

        <div class="flex items-center gap-2 px-4 py-3 border-t border-darkborderc">
            <span class="text-xs text-textcolor2 flex-1">{language.sheetSuiteRenameHint}</span>
            <button
                class="sheet-rename-apply rounded-md px-3 py-1.5 text-sm font-semibold bg-borderc text-white disabled:opacity-40 disabled:cursor-not-allowed"
                disabled={total === 0 || !settled}
                onclick={apply}
            >{language.sheetSuiteRenameApply.replace('{n}', String(total))}</button>
        </div>
    </div>
</div>

<style>
    .bg-white-10 { background-color: rgba(255, 255, 255, 0.1); color: var(--risu-theme-textcolor); }
</style>
