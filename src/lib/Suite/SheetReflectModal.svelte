<script lang="ts">
    import { LoaderCircleIcon, PlusIcon, SparklesIcon, XIcon } from "@lucide/svelte"
    import { v4 } from "uuid"
    import { language } from "src/lang"
    import type { character } from "src/ts/storage/database.svelte"
    import { requestChatData } from "src/ts/process/request/request"
    import { getUserName } from "src/ts/util"
    import { sheetOptionsFromSettings } from "src/ts/suite/sheet"
    import { recordWrite } from "src/ts/suite/history"
    import { applyToText, buildReflectPrompt, parseReflectResponse, reflectSources, targetId, type ReflectProposal, type ReflectTarget } from "src/ts/suite/reflect"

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
    const usableCount = $derived(messages.filter((m) => !m.isComment && !m.disabled && m.data?.trim()).length)

    async function run() {
        phase = 'loading'
        error = ''
        message = null
        abort?.abort()
        abort = new AbortController()
        snapshot = new Map(reflectSources(char).map((s) => [targetId(s.target), s.text]))
        const prompt = buildReflectPrompt(char, messages, getUserName(), sheetOptionsFromSettings(char.sheetSuite))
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
            const parsed = parseReflectResponse(res.result, char)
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
            }
        })
        proposals = proposals.filter((p) => !picked[p.id])
        message = language.sheetSuiteReflectApplied.replace('{n}', String(applied))
            + (skipped ? ' ' + language.sheetSuiteReflectSkipped.replace('{n}', String(skipped)) : '')
    }
</script>

<div class="fixed inset-0 z-50 bg-black/50 flex justify-center items-center p-2 sm:p-6" role="presentation" onclick={close}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="bg-darkbg border border-darkborderc rounded-md w-full max-w-2xl max-h-full flex flex-col break-keep" onclick={(e) => e.stopPropagation()}>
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
                <div class="flex flex-col items-center gap-3 py-6 text-center">
                    <p class="text-textcolor2 text-sm">{language.sheetSuiteReflectIntro.replace('{n}', String(Math.min(usableCount, 40)))}</p>
                    <button class="sheet-reflect-run flex items-center gap-1.5 rounded-md px-4 py-2 font-semibold bg-borderc text-white disabled:opacity-40" disabled={usableCount === 0} onclick={run}>
                        <SparklesIcon size={16} />{language.sheetSuiteReflectRun}
                    </button>
                </div>
            {:else if phase === 'loading'}
                <div class="flex items-center justify-center gap-2 py-10 text-textcolor2"><LoaderCircleIcon size={18} class="animate-spin" />{language.sheetSuiteReflectLoading}</div>
            {:else if phase === 'error'}
                <div class="rounded border border-rose-500/30 bg-rose-500/10 text-rose-300 px-3 py-2 text-sm whitespace-pre-wrap break-all">{error}</div>
            {:else if proposals.length === 0}
                {#if !message}
                    <span class="text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteReflectNone}</span>
                {/if}
            {:else}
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
                                            <div class="flex gap-2"><span class="text-xs text-textcolor2 w-8 shrink-0 text-right pt-0.5"><PlusIcon size={13} class="inline" /></span><span class="text-emerald-300 break-all whitespace-pre-wrap">{p.text}</span></div>
                                        {:else}
                                            <div class="text-textcolor font-semibold">{p.title}</div>
                                            <div class="text-emerald-300 whitespace-pre-wrap break-all">{p.text}</div>
                                        {/if}
                                        {#if p.reason}
                                            <div class={"text-xs text-textcolor2 " + (p.op === 'newLore' ? '' : 'pl-10')}>{p.reason}</div>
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
            <span class="text-xs text-textcolor2 flex-1">{language.sheetSuiteReflectFooter}</span>
            {#if phase === 'ready' || phase === 'error'}
                <button class="rounded-md px-3 py-1.5 text-sm text-textcolor2 hover:text-textcolor border border-darkborderc" onclick={run}>{language.sheetSuiteReflectRetry}</button>
            {/if}
            {#if phase === 'ready' && proposals.length}
                <button class="sheet-reflect-apply rounded-md px-3 py-1.5 text-sm font-semibold bg-borderc text-white disabled:opacity-40" disabled={pickedCount === 0} onclick={apply}>
                    {language.sheetSuiteReflectApply.replace('{n}', String(pickedCount))}
                </button>
            {/if}
        </div>
    </div>
</div>
