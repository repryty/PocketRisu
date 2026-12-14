<script lang="ts">
    import { ArrowUpRightIcon, XIcon } from "@lucide/svelte"
    import { tick } from "svelte"
    import { language } from "src/lang"
    import type { character } from "src/ts/storage/database.svelte"
    import { classifySheetLines, fillField, findUnfilled, sheetOptionsFromSettings, type UnfilledField } from "src/ts/suite/sheet"
    import { sheetJump, type SheetJump } from "src/ts/suite/jump"
    import { recordWrite } from "src/ts/suite/history"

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

    const groups = $derived.by(() => {
        const sources: { title: string, source: Source }[] = [{ title: language.description, source: { kind: 'desc' } }]
        ;(char.globalLore ?? []).forEach((lore, index) => {
            if (lore.mode === 'folder') return
            sources.push({ title: lore.comment || lore.key || '(untitled)', source: { kind: 'lore', index } })
        })
        let flat = 0
        const out: Group[] = []
        for (const { title, source } of sources) {
            const text = readSource(source)
            const fields = findUnfilled(text, opts)
            if (fields.length === 0) continue
            const strip = topHeadingToStrip(text)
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

    function jumpFor(src: Source, line: number): SheetJump {
        return src.kind === 'desc' ? { kind: 'desc', line } : { kind: 'lore', index: src.index, line }
    }

    function go(src: Source, line: number) {
        sheetJump.set(jumpFor(src, line))
        onClose()
    }

    async function commit(src: Source, row: Row, input: HTMLInputElement) {
        const value = input.value.trim()
        if (!value) return
        recordWrite(char, 'fill', () => writeSource(src, fillField(readSource(src), row.line, value)))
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
    <div class="bg-darkbg border border-darkborderc rounded-md w-full max-w-xl max-h-full flex flex-col break-keep" onclick={(e) => e.stopPropagation()}>
        <div class="flex items-center gap-2 px-4 py-3 border-b border-darkborderc">
            <h2 class="text-xl font-bold text-textcolor">{language.sheetSuiteTrackerTitle}</h2>
            {#if total > 0}
                <span class="rounded-full bg-amber-500/20 text-amber-300 px-2 text-sm font-semibold tabular-nums">{total}</span>
            {/if}
            <div class="flex-1"></div>
            <button class="p-1 text-textcolor2 hover:text-textcolor" onclick={onClose} aria-label="close"><XIcon size={20} /></button>
        </div>
        <div class="overflow-y-auto px-4 py-3 flex flex-col gap-4" bind:this={listEl}>
            {#each groups as group (group.key)}
                <section>
                    <div class="flex items-center gap-2 mb-1.5">
                        <span class="font-semibold text-textcolor truncate">{group.title}</span>
                        <span class="rounded-full bg-white/10 text-textcolor px-1.5 text-xs tabular-nums">{group.count}</span>
                    </div>
                    <div class="border border-darkborderc rounded-md">
                        {#each group.sections as sec, si (si)}
                            {#if sec.path}
                                <div class="px-3 pt-1.5 pb-0.5 text-xs text-textcolor2" class:border-t={si > 0} class:border-white-5={si > 0}>{sec.path}</div>
                            {/if}
                            {#each sec.rows as row (row.line)}
                                <div class="group flex items-center gap-2 px-3 py-1 hover:bg-selected/30">
                                    <span class="text-xs text-textcolor2 w-6 text-right tabular-nums shrink-0">{row.line + 1}</span>
                                    <span class="text-textcolor shrink-0 max-w-[40%] truncate">{row.label}</span>
                                    <input
                                        data-flat={row.flat}
                                        class="min-w-0 flex-1 bg-transparent border border-transparent hover:border-darkborderc focus:border-borderc rounded px-1.5 py-0.5 text-sm text-textcolor placeholder:text-textcolor2/70 outline-hidden"
                                        placeholder={row.value || language.sheetSuiteFillPlaceholder}
                                        title={language.sheetSuiteFillPlaceholder}
                                        onkeydown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commit(group.source, row, e.currentTarget) } }}
                                    />
                                    <button
                                        class="shrink-0 p-1 rounded text-textcolor2 hover:text-textcolor opacity-60 group-hover:opacity-100"
                                        title={language.sheetSuiteJumpTo}
                                        aria-label={language.sheetSuiteJumpTo}
                                        onclick={() => go(group.source, row.line)}
                                    ><ArrowUpRightIcon size={15} /></button>
                                </div>
                            {/each}
                        {/each}
                    </div>
                </section>
            {:else}
                <span class="text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteNoBlanks}</span>
            {/each}
        </div>
    </div>
</div>

<style>
    .border-white-5 { border-color: rgba(255, 255, 255, 0.05); }
</style>
