<script lang="ts">
    import { CircleQuestionMarkIcon } from "@lucide/svelte"

    interface Props {
        text: string
        /** Open the bubble toward the left (for hints near the right edge). */
        alignRight?: boolean
    }
    let { text, alignRight = false }: Props = $props()
    let open = $state(false)
</script>

<span class="relative inline-flex align-middle">
    <button
        type="button"
        class="text-textcolor2 hover:text-textcolor inline-flex"
        title={text}
        aria-label={text}
        onclick={(e) => { e.stopPropagation(); open = !open }}
        onblur={() => { open = false }}
    >
        <CircleQuestionMarkIcon size={14} />
    </button>
    {#if open}
        <span
            class="absolute top-full mt-1 z-[70] w-56 rounded-md border border-darkborderc bg-bgcolor px-2.5 py-1.5 text-xs font-normal text-textcolor shadow-lg break-keep"
            class:left-0={!alignRight}
            class:right-0={alignRight}
        >{text}</span>
    {/if}
</span>
