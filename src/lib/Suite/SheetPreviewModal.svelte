<script lang="ts">
    import { XIcon } from "@lucide/svelte"
    import { language } from "src/lang"
    import type { character } from "src/ts/storage/database.svelte"
    import { analyzeSheet, type SheetOptions } from "src/ts/suite/sheet"
    import CheckInput from "../UI/GUI/CheckInput.svelte"

    interface Props {
        char: character
        onClose: () => void
    }
    let { char, onClose }: Props = $props()

    let onlyChanged = $state(true)

    const opts = $derived<SheetOptions>({
        hintAsEmpty: char.sheetSuite?.hintAsEmpty ?? true,
        extraEmptyMarkers: (char.sheetSuite?.emptyMarkers ?? '').split('\n').map(v => v.trim()).filter(Boolean),
    })

    const entries = $derived.by(() => {
        const list: { title: string, source: string }[] = [
            { title: language.description, source: char.desc ?? '' },
        ]
        for (const lore of char.globalLore ?? []) {
            if (lore.mode === 'folder') continue
            list.push({ title: lore.comment || lore.key || '(untitled)', source: lore.content ?? '' })
        }
        return list.map(e => ({ ...e, result: analyzeSheet(e.source, opts) }))
    })

    const shown = $derived(onlyChanged ? entries.filter(e => e.result.removedCount > 0) : entries)
    const totalRemoved = $derived(entries.reduce((a, e) => a + e.result.removedCount, 0))
</script>

<div class="fixed inset-0 z-50 bg-black/50 flex justify-center items-center p-2 sm:p-6" role="presentation" onclick={onClose}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="bg-darkbg border border-darkborderc rounded-md w-full max-w-5xl max-h-full flex flex-col" onclick={(e) => e.stopPropagation()}>
        <div class="flex items-center gap-2 px-4 py-3 border-b border-darkborderc">
            <h2 class="text-xl font-bold text-textcolor flex-1">{language.sheetSuitePreviewTitle}</h2>
            <span class="text-sm text-textcolor2">{language.sheetSuiteRemovedLines.replace('{n}', String(totalRemoved))}</span>
            <button class="text-textcolor2 hover:text-textcolor" onclick={onClose} aria-label="close"><XIcon size={20} /></button>
        </div>
        <div class="px-4 pt-3 flex flex-col gap-1 text-sm">
            {#if !char.sheetSuite?.stripBlank}
                <span class="text-yellow-500">{language.sheetSuiteOffNotice}</span>
            {/if}
            <span class="text-textcolor2">{language.sheetSuiteRawNotice}</span>
            <CheckInput bind:check={onlyChanged} name={language.sheetSuiteOnlyChanged} className="mt-1" />
        </div>
        <div class="sheet-scroll overflow-y-auto px-4 pb-4 flex flex-col gap-4 mt-2">
            {#each shown as entry, i (i)}
                <section class="border border-darkborderc rounded-md">
                    <header class="flex items-center gap-2 px-3 py-2 bg-bgcolor/50 border-b border-darkborderc">
                        <span class="font-semibold text-textcolor truncate flex-1">{entry.title}</span>
                        <span class="text-xs shrink-0" class:text-red-400={entry.result.removedCount > 0} class:text-textcolor2={entry.result.removedCount === 0}>
                            {entry.result.removedCount > 0 ? language.sheetSuiteRemovedLines.replace('{n}', String(entry.result.removedCount)) : language.sheetSuiteNoChange}
                        </span>
                    </header>
                    <div class="grid grid-cols-1 md:grid-cols-2 md:divide-x divide-darkborderc">
                        <div class="min-w-0">
                            <div class="text-xs text-textcolor2 px-3 pt-2">{language.sheetSuiteOriginal}</div>
                            <pre class="sheet-pre">{#each entry.result.lines as line (line.index)}<span class:sheet-removed={line.removed && line.text.trim() !== ''}>{line.text || ' '}</span>{'\n'}{/each}</pre>
                        </div>
                        <div class="min-w-0 border-t md:border-t-0 border-darkborderc">
                            <div class="text-xs text-textcolor2 px-3 pt-2">{language.sheetSuiteSent}</div>
                            {#if entry.result.text.trim() === ''}
                                <pre class="sheet-pre text-textcolor2 italic">{language.sheetSuiteNothingSent}</pre>
                            {:else}
                                <pre class="sheet-pre">{entry.result.text}</pre>
                            {/if}
                        </div>
                    </div>
                </section>
            {:else}
                <span class="text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteNoChange}</span>
            {/each}
        </div>
    </div>
</div>

<style>
    .sheet-pre {
        white-space: pre-wrap;
        word-break: break-word;
        font-size: 0.85rem;
        line-height: 1.45;
        padding: 0.5rem 0.75rem 0.75rem;
        color: var(--risu-theme-textcolor);
        margin: 0;
    }
    .sheet-removed {
        background: rgba(239, 68, 68, 0.18);
        text-decoration: line-through;
        color: var(--risu-theme-textcolor2);
    }
</style>
