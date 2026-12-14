<script lang="ts">
    import { ChevronDownIcon, ChevronRightIcon, SettingsIcon, XIcon } from "@lucide/svelte"
    import { language } from "src/lang"
    import type { character } from "src/ts/storage/database.svelte"
    import { analyzeSheet, sheetOptionsFromSettings, type SheetResult } from "src/ts/suite/sheet"
    import CheckInput from "../UI/GUI/CheckInput.svelte"
    import SheetHint from "./SheetHint.svelte"
    import SheetRulesEditor from "./SheetRulesEditor.svelte"

    interface Props {
        char: character
        onClose: () => void
    }
    let { char, onClose }: Props = $props()

    let onlyChanged = $state(true)
    let mode = $state<'compare' | 'final'>('compare')
    let rulesOpen = $state(false)
    // Only the description opens by default; an entry's lines render once it is opened.
    let expanded = $state(new Set<number>([-1]))

    const opts = $derived(sheetOptionsFromSettings(char.sheetSuite))

    // Analysis per entry text, reused while the modal stays open.
    let cache = new Map<string, SheetResult>()
    let cacheOpts = ''
    const entries = $derived.by(() => {
        const list: { id: number, title: string, source: string }[] = [
            { id: -1, title: language.description, source: char.desc ?? '' },
        ]
        ;(char.globalLore ?? []).forEach((lore, i) => {
            if (lore.mode === 'folder') return
            list.push({ id: i, title: lore.comment || lore.key || '(untitled)', source: lore.content ?? '' })
        })
        const optsKey = JSON.stringify(opts)
        const prev = optsKey === cacheOpts ? cache : new Map<string, SheetResult>()
        cacheOpts = optsKey
        cache = new Map()
        return list.map(e => {
            const result = prev.get(e.source) ?? cache.get(e.source) ?? analyzeSheet(e.source, opts)
            cache.set(e.source, result)
            return { ...e, result }
        })
    })

    const shown = $derived(onlyChanged ? entries.filter(e => e.result.removedCount > 0) : entries)
    const totalRemoved = $derived(entries.reduce((a, e) => a + e.result.removedCount, 0))

    function toggle(id: number) {
        const next = new Set(expanded)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        expanded = next
    }
</script>

<div class="fixed inset-0 z-50 bg-black/50 flex justify-center items-center p-2 sm:p-6" role="presentation" onclick={onClose}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="sheet-suite bg-darkbg border border-darkborderc rounded-md w-full max-w-3xl max-h-full flex flex-col break-keep" onclick={(e) => e.stopPropagation()}>
        <div class="flex items-center gap-2 px-4 py-3 border-b border-darkborderc">
            <h2 class="text-xl font-bold text-textcolor">{language.sheetSuitePreviewTitle}</h2>
            <SheetHint text={language.sheetSuitePreviewHint} />
            {#if totalRemoved > 0}
                <span class="rounded-full bg-white/10 text-textcolor px-2 text-sm font-semibold tabular-nums">{language.sheetSuiteRemovedLines.replace('{n}', String(totalRemoved))}</span>
            {/if}
            <div class="flex-1"></div>
            <button
                class="p-1 rounded-md hover:text-textcolor"
                class:text-textcolor={rulesOpen}
                class:text-textcolor2={!rulesOpen}
                title={language.sheetSuiteRules}
                aria-label={language.sheetSuiteRules}
                onclick={() => { rulesOpen = !rulesOpen }}
            ><SettingsIcon size={18} /></button>
            <button class="p-1 ml-2 text-textcolor2 hover:text-textcolor" onclick={onClose} aria-label="close"><XIcon size={20} /></button>
        </div>

        {#if rulesOpen}
            <div class="px-4 py-3 border-b border-darkborderc max-w-sm">
                <SheetRulesEditor char={char} />
            </div>
        {/if}

        {#if !char.sheetSuite?.stripBlank}
            <div class="mx-4 mt-3 flex items-center gap-2 rounded-md bg-amber-500/10 border border-amber-500/30 px-3 py-1.5 text-sm text-amber-300">
                <span class="flex-1">{language.sheetSuiteOffNotice}</span>
                <button
                    class="rounded-md bg-amber-500/20 hover:bg-amber-500/30 px-2 py-0.5 font-semibold"
                    onclick={() => { char.sheetSuite = { ...(char.sheetSuite ?? {}), stripBlank: true } }}
                >{language.sheetSuiteTurnOn}</button>
            </div>
        {/if}

        <div class="px-4 pt-3 flex items-center gap-3">
            <div class="inline-flex rounded-md border border-darkborderc overflow-hidden text-sm" role="tablist">
                <button class="px-3 py-1" class:bg-selected={mode === 'compare'} class:text-textcolor2={mode !== 'compare'} onclick={() => { mode = 'compare' }}>{language.sheetSuiteCompare}</button>
                <button class="px-3 py-1 border-l border-darkborderc" class:bg-selected={mode === 'final'} class:text-textcolor2={mode !== 'final'} onclick={() => { mode = 'final' }}>{language.sheetSuiteFinal}</button>
            </div>
            <CheckInput bind:check={onlyChanged} name={language.sheetSuiteOnlyChanged} margin={false} />
        </div>

        <div class="sheet-scroll overflow-y-auto px-4 pb-4 flex flex-col gap-3 mt-3">
            {#each shown as entry (entry.id)}
                {@const isCollapsed = !expanded.has(entry.id)}
                <section class="border border-darkborderc rounded-md">
                    <button class="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-selected/30" onclick={() => toggle(entry.id)}>
                        {#if isCollapsed}<ChevronRightIcon size={16} class="text-textcolor2 shrink-0" />{:else}<ChevronDownIcon size={16} class="text-textcolor2 shrink-0" />{/if}
                        <span class="font-semibold text-textcolor truncate flex-1">{entry.title}</span>
                        {#if entry.result.removedCount > 0}
                            <span class="text-xs font-semibold text-textcolor2 tabular-nums shrink-0">{language.sheetSuiteRemovedLines.replace('{n}', String(entry.result.removedCount))}</span>
                        {:else}
                            <span class="text-xs text-textcolor2 shrink-0">{language.sheetSuiteNoChange}</span>
                        {/if}
                    </button>
                    {#if !isCollapsed}
                        <div class="border-t border-darkborderc py-2 text-sm leading-relaxed">
                            {#if mode === 'compare'}
                                {#each entry.result.lines as line (line.index)}
                                    {#if line.removed && line.text.trim() !== ''}
                                        <div class="sheet-line sheet-removed">{line.text}</div>
                                    {:else if !line.removed}
                                        <div class="sheet-line">{line.text || ' '}</div>
                                    {/if}
                                {/each}
                            {:else if entry.result.text.trim() === ''}
                                <div class="sheet-line text-textcolor2 italic">{language.sheetSuiteNothingSent}</div>
                            {:else}
                                {#each entry.result.text.split('\n') as text, i (i)}
                                    <div class="sheet-line">{text || ' '}</div>
                                {/each}
                            {/if}
                        </div>
                    {/if}
                </section>
            {:else}
                <span class="text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteNoChange}</span>
            {/each}
        </div>
    </div>
</div>

<style>
    .sheet-line {
        white-space: pre-wrap;
        word-break: keep-all;
        overflow-wrap: anywhere;
        padding: 0 0.75rem;
        color: var(--risu-theme-textcolor);
    }
    .sheet-removed {
        background: rgba(239, 68, 68, 0.1);
        color: rgb(253, 164, 175);
        opacity: 0.85;
        text-decoration: line-through;
        text-decoration-color: rgba(253, 164, 175, 0.6);
    }
</style>
