<script lang="ts">
    import { LoaderCircleIcon, PlusIcon, SparklesIcon, XIcon } from "@lucide/svelte"
    import { v4 } from "uuid"
    import { untrack } from "svelte"
    import { tokenize } from "src/ts/tokenizer"
    import { language } from "src/lang"
    import { DBState } from "src/ts/stores.svelte"
    import { suitePrompt } from "src/ts/suite/prompts"
    import type { character } from "src/ts/storage/database.svelte"
    import { requestChatData } from "src/ts/process/request/request"
    import { getUserName } from "src/ts/util"
    import { sheetOptionsFromSettings } from "src/ts/suite/sheet"
    import { recordWrite } from "src/ts/suite/history"
    import { applyToText, buildReflectPrompt, isUsableMessage, parseReflectResponse, reflectSources, relevantSources, targetId, type ReflectProposal, type ReflectTarget } from "src/ts/suite/reflect"

    interface Props {
        char: character
        onClose: () => void
    }
    let { char, onClose }: Props = $props()

    type Phase = 'idle' | 'loading' | 'ready' | 'error'
    let phase = $state<Phase>('idle')
    let error = $state('')
    let proposals = $state<ReflectProposal[]>([])
    let picked = $state<Record<number, boolean>>({})
    let snapshot = new Map<string, string>()
    let message = $state<string | null>(null)
    let abort: AbortController | null = null

    const messages = $derived(char.chats?.[char.chatPage]?.message ?? [])
    const userName = getUserName()

    // ── Message picker: newest first; the last message is picked to start ──
    const PICKER_PAGE = 30
    let shown = $state(PICKER_PAGE)
    const candidates = $derived(messages.map((m, i) => ({ m, i })).filter(({ m }) => isUsableMessage(m)).reverse())
    // Every key exists up front so a newly checked row updates its highlight too.
    let chosen = $state<Record<number, boolean>>(untrack(() =>
        Object.fromEntries(candidates.map(({ i }, k) => [i, k === 0]))))
    const chosenIdx = $derived(Object.keys(chosen).map(Number).filter((i) => chosen[i]))
    let tokens = $state<Record<number, number>>({})
    // Rows already sent to the tokenizer: not reactive, so a rerun does not ask twice.
    const pendingTokens = new Set<number>()
    $effect(() => {
        for (const { m, i } of candidates.slice(0, shown)) {
            if (pendingTokens.has(i)) continue
            pendingTokens.add(i)
            tokenize(m.data).then((n) => { tokens[i] = n }).catch(() => {})
        }
    })
    const chosenTokens = $derived(chosenIdx.reduce((a, i) => a + (tokens[i] ?? 0), 0))
    // The sheets go along with the messages: show their share of the cost too.
    const sheetOpts = $derived(sheetOptionsFromSettings(char.sheetSuite))
    const sheets = $derived(reflectSources(char))
    let allowNewLore = $state(true)
    let manual = $state<string[] | null>(null)
    const relevant = $derived.by(() => {
        if (manual === null) return relevantSources(char, messages, chosenIdx, sheetOpts)
        const ids = new Set(manual)
        return sheets.filter(s => ids.has(targetId(s.target)))
    })
    const selectedIds = $derived(new Set(relevant.map(s => targetId(s.target))))
    function toggleSheet(id: string) {
        const ids = new Set(selectedIds)
        if (ids.has(id)) ids.delete(id)
        else ids.add(id)
        manual = [...ids]
    }
    const sheetTokenCache = new Map<string, number>()
    let sheetTokens = $state<number | null>(null)
    $effect(() => {
        const texts = relevant.map((s) => s.text)
        // Wait for the picker to settle (and the first paint) before tokenizing.
        sheetTokens = null
        let cancelled = false
        const timer = setTimeout(async () => {
            let sum = 0
            for (const t of texts) {
                if (cancelled) return
                let n = sheetTokenCache.get(t)
                if (n === undefined) {
                    try { n = await tokenize(t) } catch { n = 0 }
                    sheetTokenCache.set(t, n)
                }
                sum += n
            }
            if (!cancelled) sheetTokens = sum
        }, 150)
        return () => { cancelled = true; clearTimeout(timer) }
    })
    function pickRecent(n: number) {
        for (const [k, { i }] of candidates.entries()) chosen[i] = k < n
    }
    const preview = (t: string) => t.replace(/\s+/g, ' ').trim()

    async function run() {
        phase = 'loading'
        error = ''
        message = null
        abort?.abort()
        abort = new AbortController()
        const selected = relevant
        const includeNewLore = allowNewLore
        snapshot = new Map(relevant.map((s) => [targetId(s.target), s.text]))
        const prompt = buildReflectPrompt(char, messages, chosenIdx, userName, sheetOpts, suitePrompt(DBState.db.sheetSuitePrompts, 'reflect'), selected, includeNewLore)
        try {
            const res = await requestChatData({
                formated: prompt,
                currentChar: char,
                temperature: 0.3,
                maxTokens: 4000,
                bias: {},
                useStreaming: false,
                noMultiGen: true,
            }, 'submodel', abort.signal)
            if (res.type !== 'success') {
                phase = 'error'
                error = res.type === 'fail' ? res.result : 'Unexpected response type'
                return
            }
            const parsed = parseReflectResponse(res.result, char, selected, includeNewLore)
            if (!parsed) {
                phase = 'error'
                error = language.sheetSuiteReflectParseError
                return
            }
            proposals = parsed
            picked = Object.fromEntries(parsed.map((p) => [p.id, true]))
            phase = 'ready'
        } catch (e) {
            if (abort?.signal.aborted) return
            phase = 'error'
            error = String(e)
        }
    }

    function close() {
        abort?.abort()
        onClose()
    }

    type Group = { key: string, title: string, target: ReflectTarget | null, items: ReflectProposal[] }
    const groups = $derived.by(() => {
        const out: Group[] = []
        const byKey = new Map<string, Group>()
        for (const p of proposals) {
            const key = p.target ? targetId(p.target) : 'new'
            let g = byKey.get(key)
            if (!g) {
                const title = !p.target ? language.sheetSuiteReflectNewLore
                    : p.target.kind === 'desc' ? language.description
                    : (char.globalLore[p.target.index]?.comment || `#${p.target.index}`)
                g = { key, title, target: p.target, items: [] }
                byKey.set(key, g)
                out.push(g)
            }
            g.items.push(p)
        }
        return out
    })
    const pickedCount = $derived(proposals.filter((p) => picked[p.id]).length)

    function readTarget(t: ReflectTarget): string {
        return t.kind === 'desc' ? (char.desc ?? '') : (char.globalLore[t.index]?.content ?? '')
    }
    function writeTarget(t: ReflectTarget, text: string) {
        if (t.kind === 'desc') char.desc = text
        else char.globalLore[t.index].content = text
    }

    function apply() {
        const chosen = proposals.filter((p) => picked[p.id])
        if (!chosen.length) return
        let applied = 0
        let skipped = 0
        const rebased = new Map<number, ReflectProposal>()
        recordWrite(char, 'reflect', () => {
            for (const g of groups) {
                const items = g.items.filter((p) => picked[p.id])
                if (!items.length) continue
                if (!g.target) {
                    for (const p of items) {
                        char.globalLore.push({
                            key: p.title ?? '', secondkey: '', comment: p.title ?? '', content: p.text,
                            mode: 'normal', insertorder: 100, alwaysActive: false, selective: false, id: v4(),
                        })
                        applied++
                    }
                    continue
                }
                // Edited since the proposal was made: line numbers no longer hold.
                if (readTarget(g.target) !== snapshot.get(g.key)) { skipped += items.length; continue }
                const r = applyToText(readTarget(g.target), items)
                writeTarget(g.target, r.text)
                applied += r.applied.length
                skipped += items.length - r.applied.length
                // The proposals left unpicked stay usable: renumber them against the new text.
                snapshot.set(g.key, r.text)
                for (const p of g.items) if (!picked[p.id]) rebased.set(p.id, r.rebase(p))
            }
        })
        proposals = proposals.filter((p) => !picked[p.id]).map((p) => rebased.get(p.id) ?? p)
        message = language.sheetSuiteReflectApplied.replace('{n}', String(applied))
            + (skipped ? ' ' + language.sheetSuiteReflectSkipped.replace('{n}', String(skipped)) : '')
    }
</script>

<div class="fixed inset-0 z-50 bg-black/50 flex justify-center items-center p-2 sm:p-6" role="presentation" onclick={close}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="sheet-suite bg-darkbg border border-darkborderc rounded-md w-full max-w-2xl max-h-full flex flex-col break-keep" onclick={(e) => e.stopPropagation()}>
        <div class="flex items-center gap-2 px-4 py-3 border-b border-darkborderc">
            <h2 class="text-xl font-bold text-textcolor">{language.sheetSuiteReflectTitle}</h2>
            {#if phase === 'ready' && proposals.length}
                <span class="rounded-full bg-white/10 text-textcolor px-2 text-sm font-semibold tabular-nums">{proposals.length}</span>
            {/if}
            <div class="flex-1"></div>
            <button class="p-1 text-textcolor2 hover:text-textcolor" onclick={close} aria-label="close"><XIcon size={20} /></button>
        </div>

        <div class="overflow-y-auto px-4 py-3 flex flex-col gap-3 min-h-32">
            {#if message}
                <div class="rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 px-3 py-2 text-sm">{message}</div>
            {/if}
            {#if phase === 'idle'}
                <section class="rounded-md border border-darkborderc text-sm">
                    <div class="flex items-center flex-wrap gap-2 px-3 py-2">
                        <strong class="flex-1">{language.sheetSuiteTargets} ({relevant.length}/{sheets.length})</strong>
                        <button class="rounded border border-darkborderc px-2 py-1 text-xs" class:bg-borderc={manual === null} aria-pressed={manual === null} onclick={() => manual = null}>{language.sheetSuiteAuto}</button>
                        <button class="text-xs text-textcolor2 hover:text-textcolor" onclick={() => manual = []}>{language.sheetSuiteReflectPickNone}</button>
                    </div>
                    <label class="flex items-center gap-2 px-3 py-1 cursor-pointer hover:bg-selected/20">
                        <input type="checkbox" bind:checked={allowNewLore} />
                        {language.sheetSuiteReflectSuggestNewLore}
                    </label>
                    <div class="max-h-40 overflow-y-auto">
                        {#each sheets as sheet (targetId(sheet.target))}
                            {@const id = targetId(sheet.target)}
                            <label class="flex items-center gap-2 px-3 py-1 cursor-pointer hover:bg-selected/20">
                                <input type="checkbox" checked={selectedIds.has(id)} onchange={() => toggleSheet(id)} />
                                <span class="truncate">{sheet.target.kind === 'desc' ? language.description : sheet.title}</span>
                                {#if sheet.target.kind === 'lore'}<small class="text-textcolor2">#{sheet.target.index}</small>{/if}
                            </label>
                        {/each}
                    </div>
                </section>
                <div class="flex items-center gap-2 flex-wrap">
                    <p class="text-textcolor2 text-sm flex-1 min-w-48">{language.sheetSuiteReflectIntro}</p>
                    <button class="rounded border border-darkborderc px-2 py-0.5 text-xs text-textcolor2 hover:text-textcolor" onclick={() => pickRecent(5)}>{language.sheetSuiteReflectPickRecent.replace('{n}', '5')}</button>
                    <button class="rounded border border-darkborderc px-2 py-0.5 text-xs text-textcolor2 hover:text-textcolor" onclick={() => pickRecent(0)}>{language.sheetSuiteReflectPickNone}</button>
                </div>
                <div class="border border-darkborderc rounded-md divide-y divide-white/5">
                    {#each candidates.slice(0, shown) as { m, i } (i)}
                        <label class="sheet-reflect-msg flex items-start gap-2.5 px-3 py-2 cursor-pointer hover:bg-selected/20" class:sheet-picked={chosen[i]}>
                            <input type="checkbox" class="mt-1 shrink-0" bind:checked={chosen[i]} />
                            <div class="min-w-0 flex-1">
                                <div class="flex items-center gap-2 text-xs text-textcolor2">
                                    <span class="font-semibold" class:text-textcolor={m.role !== 'user'}>{m.role === 'user' ? userName : char.name}</span>
                                    <span class="tabular-nums">#{i + 1}</span>
                                    <div class="flex-1"></div>
                                    {#if tokens[i] !== undefined}<span class="tabular-nums">{language.sheetSuiteReflectTokens.replace('{n}', tokens[i].toLocaleString())}</span>{/if}
                                </div>
                                <div class="text-sm text-textcolor line-clamp-2 break-all">{preview(m.data)}</div>
                            </div>
                        </label>
                    {:else}
                        <span class="block text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteReflectNoMessages}</span>
                    {/each}
                </div>
                {#if candidates.length > shown}
                    <button class="self-center text-sm text-textcolor2 hover:text-textcolor" onclick={() => { shown += PICKER_PAGE }}>{language.sheetSuiteReflectMore}</button>
                {/if}
            {:else if phase === 'loading'}
                <div class="flex items-center justify-center gap-2 py-10 text-textcolor2"><LoaderCircleIcon size={18} class="animate-spin" />{language.sheetSuiteReflectLoading}</div>
            {:else if phase === 'error'}
                <div class="rounded border border-rose-500/30 bg-rose-500/10 text-rose-300 px-3 py-2 text-sm whitespace-pre-wrap break-all">{error}</div>
            {:else if proposals.length === 0}
                {#if !message}
                    <span class="text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteReflectNone}</span>
                {/if}
            {:else}
                {#if message}
                    <div class="text-xs font-semibold text-textcolor2">{language.sheetSuiteReflectRemaining.replace('{n}', String(proposals.length))}</div>
                {/if}
                {#each groups as g (g.key)}
                    <section>
                        <div class="font-semibold text-textcolor mb-1.5 truncate">{g.title}</div>
                        <div class="border border-darkborderc rounded-md divide-y divide-white/5">
                            {#each g.items as p (p.id)}
                                <label class="flex items-start gap-2.5 px-3 py-2 cursor-pointer hover:bg-selected/20">
                                    <input type="checkbox" class="mt-1 shrink-0" bind:checked={picked[p.id]} />
                                    <div class="min-w-0 flex-1 flex flex-col gap-0.5 text-sm">
                                        {#if p.op === 'replace'}
                                            <div class="flex gap-2"><span class="text-xs text-textcolor2 w-8 shrink-0 text-right tabular-nums pt-0.5">{p.line}</span><span class="text-rose-300/90 line-through decoration-rose-400/50 break-all">{p.old || ' '}</span></div>
                                            {#if p.text}
                                                <div class="flex gap-2"><span class="w-8 shrink-0"></span><span class="text-emerald-300 break-all whitespace-pre-wrap">{p.text}</span></div>
                                            {/if}
                                        {:else if p.op === 'insert'}
                                            <div class="pl-10 text-xs text-textcolor2">
                                                {p.line === null ? language.sheetSuiteReflectInsertEnd
                                                    : p.line === 0 ? language.sheetSuiteReflectInsertTop
                                                    : language.sheetSuiteReflectInsertAfter.replace('{n}', String(p.line))}
                                            </div>
                                            <div class="flex gap-2"><span class="text-xs text-textcolor2 w-8 shrink-0 text-right pt-0.5"><PlusIcon size={13} class="inline" /></span><span class="text-emerald-300 break-all whitespace-pre-wrap">{p.text}</span></div>
                                        {:else}
                                            <div class="text-textcolor font-semibold">{p.title}</div>
                                            <div class="text-emerald-300 whitespace-pre-wrap break-all">{p.text}</div>
                                        {/if}
                                        {#if p.reason}
                                            <div class={"text-xs text-textcolor2 italic " + (p.op === 'newLore' ? '' : 'pl-10')}><span class="not-italic font-semibold">{language.sheetSuiteReflectReason}</span> {p.reason}</div>
                                        {/if}
                                    </div>
                                </label>
                            {/each}
                        </div>
                    </section>
                {/each}
            {/if}
        </div>

        <div class="flex items-center gap-2 px-4 py-3 border-t border-darkborderc">
            {#if phase === 'idle'}
                <span class="text-xs text-textcolor2 flex-1 tabular-nums">{language.sheetSuiteReflectPicked.replace('{n}', String(chosenIdx.length)).replace('{t}', chosenTokens.toLocaleString())}{#if sheetTokens !== null}{' ' + language.sheetSuiteReflectSheetTokens.replace('{n}', String(relevant.length)).replace('{t}', sheetTokens.toLocaleString())}{/if}</span>
                <button class="sheet-reflect-run flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold bg-borderc text-white disabled:opacity-40" disabled={!chosenIdx.length || (!relevant.length && !allowNewLore)} onclick={run}>
                    <SparklesIcon size={15} />{language.sheetSuiteReflectRun}
                </button>
            {:else}
                <span class="text-xs text-textcolor2 flex-1">{language.sheetSuiteReflectFooter}</span>
            {/if}
            {#if phase === 'ready' || phase === 'error'}
                <button class="rounded-md px-3 py-1.5 text-sm text-textcolor2 hover:text-textcolor border border-darkborderc" onclick={() => { phase = 'idle'; message = null }}>{language.sheetSuiteReflectRepick}</button>
                <button class="rounded-md px-3 py-1.5 text-sm text-textcolor2 hover:text-textcolor border border-darkborderc" onclick={run}>{language.sheetSuiteReflectRetry}</button>
            {/if}
            {#if phase === 'ready' && proposals.length && pickedCount > 0}
                <button class="sheet-reflect-apply rounded-md px-3 py-1.5 text-sm font-semibold bg-borderc text-white" onclick={apply}>
                    {language.sheetSuiteReflectApply.replace('{n}', String(pickedCount))}
                </button>
            {:else if phase === 'ready'}
                <button class="sheet-reflect-done rounded-md px-3 py-1.5 text-sm font-semibold bg-borderc text-white" onclick={close}>{language.sheetSuiteReflectDone}</button>
            {/if}
        </div>
    </div>
</div>

<style>
    .sheet-picked { background-color: rgba(255, 255, 255, 0.06); }
</style>
