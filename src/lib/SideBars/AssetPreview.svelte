<script lang="ts">
    // Thumbnail cell for the additional-asset manager. Nothing is fetched until
    // the row scrolls near the viewport; images use the server's small webp
    // thumbnail, and audio/video only load once the user asks to play them.
    import { onDestroy } from "svelte";
    import { FileIcon, PlayIcon } from "@lucide/svelte";
    import { getFileSrc } from "src/ts/globalApi.svelte";

    interface Props {
        path: string
        ext: string
        name: string
    }

    let { path, ext, name }: Props = $props()

    const THUMB_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])
    const IMAGE_EXTS = new Set([...THUMB_EXTS, 'avif', 'svg'])
    const VIDEO_EXTS = new Set(['mp4', 'webm'])
    const AUDIO_EXTS = new Set(['mp3', 'ogg', 'wav'])

    let host: HTMLDivElement | undefined = $state()
    let visible = $state(false)
    let src = $state('')
    let playing = $state(false)
    let failed = $state(false)
    let observer: IntersectionObserver | null = null

    const kind = $derived(
        IMAGE_EXTS.has(ext) ? 'image'
        : VIDEO_EXTS.has(ext) ? 'video'
        : AUDIO_EXTS.has(ext) ? 'audio'
        : 'other'
    )

    $effect(() => {
        if (!host || visible) return
        if (typeof IntersectionObserver === 'undefined') { visible = true; return }
        observer = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) {
                visible = true
                observer?.disconnect()
                observer = null
            }
        }, { rootMargin: '200px' })
        observer.observe(host)
        return () => { observer?.disconnect(); observer = null }
    })

    // Resolve the URL only for what is actually shown.
    $effect(() => {
        const p = path
        const want = (kind === 'image' && visible) || playing
        if (!want) return
        let cancelled = false
        failed = false
        getFileSrc(p).then((url) => {
            if (cancelled || !url) return
            const isNode = !!(globalThis as any).__NODE__
            src = kind === 'image' && isNode && THUMB_EXTS.has(ext) ? `${url}?thumb=1` : url
        }).catch(() => { if (!cancelled) failed = true })
        return () => { cancelled = true }
    })

    onDestroy(() => observer?.disconnect())
</script>

<div bind:this={host} class="shrink-0">
    {#if kind === 'image'}
        {#if src && !failed}
            <img {src} alt={name} loading="lazy" decoding="async" class="w-16 h-16 rounded-md object-cover bg-darkbg" onerror={() => failed = true} />
        {:else}
            <div class="w-16 h-16 rounded-md bg-darkbg flex items-center justify-center text-textcolor2 text-xs uppercase">{failed ? '!' : ext}</div>
        {/if}
    {:else if kind === 'video' || kind === 'audio'}
        {#if playing && src}
            {#if kind === 'video'}
                <!-- svelte-ignore a11y_media_has_caption -->
                <video controls autoplay preload="metadata" class="w-48 max-w-full rounded-md" src={src}></video>
            {:else}
                <audio controls autoplay preload="metadata" class="w-48 max-w-full" src={src}></audio>
            {/if}
        {:else}
            <button type="button" class="w-16 h-16 rounded-md bg-darkbg flex flex-col items-center justify-center text-textcolor2 hover:text-textcolor text-xs uppercase" title={name} onclick={() => playing = true}>
                <PlayIcon size={18} />
                <span>{ext}</span>
            </button>
        {/if}
    {:else}
        <div class="w-16 h-16 rounded-md bg-darkbg flex flex-col items-center justify-center text-textcolor2 text-xs uppercase">
            <FileIcon size={18} />
            <span>{ext}</span>
        </div>
    {/if}
</div>
