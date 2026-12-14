<script lang="ts">
    import { XIcon } from "@lucide/svelte"
    import { language } from "src/lang"
    import type { character } from "src/ts/storage/database.svelte"
    import { findUnfilled, type SheetOptions } from "src/ts/suite/sheet"
    import { sheetJump, type SheetJump } from "src/ts/suite/jump"

    interface Props {
        char: character
        onClose: () => void
    }
    let { char, onClose }: Props = $props()

    const opts = $derived<SheetOptions>({
        hintAsEmpty: char.sheetSuite?.hintAsEmpty ?? true,
        extraEmptyMarkers: (char.sheetSuite?.emptyMarkers ?? '').split('\n').map(v => v.trim()).filter(Boolean),
    })

    const groups = $derived.by(() => {
        const list: { title: string, jump: (line: number) => SheetJump, fields: ReturnType<typeof findUnfilled> }[] = [
            { title: language.description, jump: (line) => ({ kind: 'desc', line }), fields: findUnfilled(char.desc ?? '', opts) },
        ]
        ;(char.globalLore ?? []).forEach((lore, index) => {
            if (lore.mode === 'folder') return
            list.push({
                title: lore.comment || lore.key || '(untitled)',
                jump: (line) => ({ kind: 'lore', index, line }),
                fields: findUnfilled(lore.content ?? '', opts),
            })
        })
        return list.filter(g => g.fields.length > 0)
    })

    const total = $derived(groups.reduce((a, g) => a + g.fields.length, 0))

    function go(j: SheetJump) {
        sheetJump.set(j)
        onClose()
    }
</script>

<div class="fixed inset-0 z-50 bg-black/50 flex justify-center items-center p-2 sm:p-6" role="presentation" onclick={onClose}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="bg-darkbg border border-darkborderc rounded-md w-full max-w-2xl max-h-full flex flex-col" onclick={(e) => e.stopPropagation()}>
        <div class="flex items-center gap-2 px-4 py-3 border-b border-darkborderc">
            <h2 class="text-xl font-bold text-textcolor flex-1">{language.sheetSuiteTrackerTitle}</h2>
            <span class="text-sm text-textcolor2">{language.sheetSuiteBlankCount.replace('{n}', String(total))}</span>
            <button class="text-textcolor2 hover:text-textcolor" onclick={onClose} aria-label="close"><XIcon size={20} /></button>
        </div>
        <div class="overflow-y-auto px-4 py-3 flex flex-col gap-4">
            {#each groups as group, gi (gi)}
                <section>
                    <div class="flex items-center gap-2 mb-1">
                        <span class="font-semibold text-textcolor truncate flex-1">{group.title}</span>
                        <span class="text-xs text-textcolor2 shrink-0">{group.fields.length}</span>
                    </div>
                    <div class="flex flex-col border border-darkborderc rounded-md divide-y divide-darkborderc">
                        {#each group.fields as field (field.line)}
                            <button class="flex items-baseline gap-2 px-3 py-2 text-left hover:bg-selected/40 transition-colors" onclick={() => go(group.jump(field.line))}>
                                <span class="text-xs text-textcolor2 shrink-0 w-8 text-right tabular-nums">{field.line + 1}</span>
                                <span class="min-w-0 flex-1">
                                    {#if field.path.length > 0}
                                        <span class="text-textcolor2 text-sm">{field.path.join(' › ')} › </span>
                                    {/if}
                                    <span class="text-textcolor">{field.label}</span>
                                    {#if field.value}
                                        <span class="text-textcolor2 text-sm ml-1">{field.value}</span>
                                    {/if}
                                </span>
                            </button>
                        {/each}
                    </div>
                </section>
            {:else}
                <span class="text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteNoBlanks}</span>
            {/each}
        </div>
    </div>
</div>
