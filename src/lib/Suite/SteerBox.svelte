<script lang="ts">
    import { WandSparklesIcon, XIcon } from "@lucide/svelte"
    import { onMount } from "svelte"
    import { language } from "src/lang"
    import { recentSteers, rememberSteer } from "src/ts/suite/steer"

    interface Props {
        onSubmit: (text: string) => void
        onClose: () => void
    }
    let { onSubmit, onClose }: Props = $props()

    let text = $state('')
    let input: HTMLTextAreaElement | undefined = $state()

    onMount(() => input?.focus())

    function submit(value = text) {
        const t = value.trim()
        if (!t) return
        recentSteers.update((l) => rememberSteer(l, t))
        onSubmit(t)
        onClose()
    }
</script>

<div class="sheet-steer-box mt-2 rounded-md border border-darkborderc bg-darkbg/80 p-2 flex flex-col gap-1.5 break-keep">
    <div class="flex items-center gap-1.5 text-xs text-textcolor2">
        <WandSparklesIcon size={14} />
        <span>{language.sheetSuiteSteerTitle}</span>
        <div class="flex-1"></div>
        <button class="p-0.5 hover:text-textcolor" onclick={onClose} aria-label="close"><XIcon size={14} /></button>
    </div>
    <div class="flex items-end gap-2">
        <textarea
            bind:this={input}
            bind:value={text}
            rows="1"
            class="sheet-steer-input flex-1 min-w-0 resize-none bg-darkbutton border border-darkborderc focus:border-borderc rounded px-2 py-1.5 text-sm text-textcolor placeholder:text-textcolor2/70 outline-hidden field-sizing-content max-h-32"
            placeholder={language.sheetSuiteSteerPlaceholder}
            onkeydown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit() }
                if (e.key === 'Escape') { e.preventDefault(); onClose() }
            }}
        ></textarea>
        <button
            class="sheet-steer-submit shrink-0 rounded-md px-3 py-1.5 text-sm font-semibold bg-borderc text-white disabled:opacity-40"
            disabled={!text.trim()}
            onclick={() => submit()}
        >{language.sheetSuiteSteerSubmit}</button>
    </div>
    {#if $recentSteers.length}
        <div class="flex flex-wrap gap-1">
            {#each $recentSteers as s (s)}
                <button class="max-w-full truncate rounded-full border border-darkborderc px-2 py-0.5 text-xs text-textcolor2 hover:text-textcolor hover:border-borderc" title={s} onclick={() => submit(s)}>{s}</button>
            {/each}
        </div>
    {/if}
</div>
