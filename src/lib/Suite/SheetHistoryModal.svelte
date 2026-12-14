<script lang="ts">
    import { ChevronDownIcon, ChevronRightIcon, XIcon } from "@lucide/svelte"
    import { language } from "src/lang"
    import type { character } from "src/ts/storage/database.svelte"
    import { applyRevert, changeLines, findLoreFor, historyOf, historyVersion, loadHistory, planRevert, type SheetChange, type SheetEdit } from "src/ts/suite/history"

    interface Props {
        char: character
        onClose: () => void
    }
    let { char, onClose }: Props = $props()

    let openId = $state<string | null>(null)
    let message = $state<{ id: string, text: string } | null>(null)

    $effect(() => { void loadHistory(char.chaId) })
    const edits = $derived.by(() => { void $historyVersion; return [...historyOf(char.chaId)].reverse() })

    function changeTitle(c: SheetChange): string {
        if (c.target.kind === 'desc') return language.description
        const l = findLoreFor(char, c.target)
        return (l ? (l.comment || l.key) : null) || c.target.title || '(untitled)'
    }

    function title(e: SheetEdit): string {
        if (!e.changes.length) return ''
        const first = changeTitle(e.changes[0])
        return e.changes.length > 1 ? language.sheetSuiteHistoryMore.replace('{title}', first).replace('{n}', String(e.changes.length - 1)) : first
    }

    /** Labels of the changed lines, e.g. "결점, 목표 +1". */
    function labelSummary(e: SheetEdit): string {
        if (e.changes.length !== 1) return ''
        const labels = e.changes[0].labels
        if (labels.length <= 2) return labels.join(', ')
        return `${labels.slice(0, 2).join(', ')} +${labels.length - 2}`
    }

    function totals(e: SheetEdit) {
        return e.changes.reduce((a, c) => ({ added: a.added + c.stats.added, removed: a.removed + c.stats.removed }), { added: 0, removed: 0 })
    }

    function when(ts: number): string {
        const d = new Date(ts)
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }

    /** Day heading: 오늘 / 어제 / a date. */
    function day(ts: number): string {
        const d = new Date(ts)
        const today = new Date()
        const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
        if (d.toDateString() === today.toDateString()) return language.sheetSuiteToday
        if (d.toDateString() === yesterday.toDateString()) return language.sheetSuiteYesterday
        return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) })
    }

    const BADGES: Record<string, { cls: string, label: string }> = {
        manual: { cls: 'bg-white/10 text-textcolor2', label: language.sheetSuiteSourceManual },
        fill: { cls: 'bg-sky-500/15 text-sky-300', label: language.sheetSuiteSourceFill },
        revert: { cls: 'bg-violet-500/15 text-violet-300', label: language.sheetSuiteSourceRevert },
        rename: { cls: 'bg-emerald-500/15 text-emerald-300', label: language.sheetSuiteSourceRename },
        reflect: { cls: 'bg-amber-500/15 text-amber-300', label: language.sheetSuiteSourceReflect },
    }

    function undo(e: SheetEdit) {
        const plan = planRevert(char, e)
        if ('reason' in plan) {
            message = { id: e.id, text: plan.reason === 'missing' ? language.sheetSuiteRevertMissing : language.sheetSuiteRevertConflict }
            return
        }
        applyRevert(char, plan)
        openId = null
    }
</script>

<div class="fixed inset-0 z-50 bg-black/50 flex justify-center items-center p-2 sm:p-6" role="presentation" onclick={onClose}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="sheet-suite bg-darkbg border border-darkborderc rounded-md w-full max-w-xl max-h-full flex flex-col break-keep" onclick={(e) => e.stopPropagation()}>
        <div class="flex items-center gap-2 px-4 py-3 border-b border-darkborderc">
            <h2 class="text-xl font-bold text-textcolor">{language.sheetSuiteHistoryTitle}</h2>
            {#if edits.length > 0}
                <span class="rounded-full bg-white/10 text-textcolor px-2 text-sm tabular-nums">{edits.length}</span>
            {/if}
            <div class="flex-1"></div>
            <button class="p-1 text-textcolor2 hover:text-textcolor" onclick={onClose} aria-label="close"><XIcon size={20} /></button>
        </div>
        <div class="overflow-y-auto px-4 py-3 flex flex-col">
            {#each edits as e, ei (e.id)}
                {@const stats = totals(e)}
                {@const isOpen = openId === e.id}
                {#if ei === 0 || day(edits[ei - 1].ts) !== day(e.ts)}
                    <div class="pt-2 pb-1 text-xs font-semibold text-textcolor2">{day(e.ts)}</div>
                {/if}
                <div class="border-b border-white/5 last:border-0">
                    <button class="w-full flex items-center gap-2 py-2 text-left hover:bg-selected/30 rounded px-1" onclick={() => { openId = isOpen ? null : e.id; message = null }}>
                        {#if isOpen}<ChevronDownIcon size={15} class="text-textcolor2 shrink-0" />{:else}<ChevronRightIcon size={15} class="text-textcolor2 shrink-0" />{/if}
                        <span class="text-xs text-textcolor2 tabular-nums w-10 shrink-0">{when(e.ts)}</span>
                        <span class="truncate flex-1 min-w-0"><span class="text-textcolor">{title(e)}</span>{#if labelSummary(e)}<span class="text-textcolor2 text-sm"> · {labelSummary(e)}</span>{/if}</span>
                        <span class={"rounded px-1.5 text-xs shrink-0 " + (BADGES[e.source] ?? BADGES.manual).cls}>{(BADGES[e.source] ?? BADGES.manual).label}</span>
                        <span class="text-xs tabular-nums shrink-0 w-14 text-right">
                            {#if stats.added}<span class="text-emerald-400">+{stats.added}</span>{/if}
                            {#if stats.removed}<span class="text-rose-400 ml-1">−{stats.removed}</span>{/if}
                        </span>
                    </button>
                    {#if isOpen}
                        <div class="ml-6 mb-2 rounded-md border border-darkborderc overflow-hidden">
                            <div class="py-1 text-sm max-h-72 overflow-y-auto">
                                {#each e.changes as c, ci (ci)}
                                    {#if e.changes.length > 1}
                                        <div class="px-2 pt-1 text-xs font-semibold text-textcolor2">{changeTitle(c)}</div>
                                    {/if}
                                    {#each changeLines(c) as l, i (i)}
                                        <div class="hist-line" class:hist-add={l.kind === '+'} class:hist-del={l.kind === '-'}><span class="hist-mark">{l.kind}</span>{l.text || ' '}</div>
                                    {/each}
                                {/each}
                            </div>
                            <div class="flex items-center gap-2 px-2 py-1.5 border-t border-darkborderc bg-bgcolor/40">
                                {#if message?.id === e.id}
                                    <span class="text-xs text-amber-300 flex-1">{message.text}</span>
                                {:else}
                                    <span class="text-xs text-textcolor2 flex-1">{e.source === 'rename' ? language.sheetSuiteRevertRenameNote : ''}</span>
                                {/if}
                                <button class="rounded-md bg-selected hover:bg-selected/70 text-textcolor px-2.5 py-0.5 text-sm shrink-0" onclick={() => undo(e)}>{language.sheetSuiteRevert}</button>
                            </div>
                        </div>
                    {/if}
                </div>
            {:else}
                <span class="text-textcolor2 text-sm py-6 text-center">{language.sheetSuiteNoHistory}</span>
            {/each}
        </div>
        <div class="px-4 py-2 border-t border-darkborderc text-xs text-textcolor2">{language.sheetSuiteHistoryLimit}</div>
    </div>
</div>

<style>
    .hist-line {
        white-space: pre-wrap;
        word-break: keep-all;
        overflow-wrap: anywhere;
        padding: 0 0.6rem 0 0.25rem;
        color: var(--risu-theme-textcolor2);
    }
    .hist-mark {
        display: inline-block;
        width: 1.1rem;
        text-align: center;
        opacity: 0.7;
    }
    .hist-add { background: rgba(16, 185, 129, 0.12); color: rgb(167, 243, 208); }
    .hist-del { background: rgba(239, 68, 68, 0.1); color: rgb(253, 164, 175); text-decoration: line-through; text-decoration-color: rgba(253, 164, 175, 0.5); }
</style>
