<script lang="ts">
    // Additional-asset editor shared by characters and modules.
    //
    // Built for owners with thousands of assets: only one page of rows is
    // rendered, previews load lazily as thumbnails, edits target absolute
    // indices (also from a filtered search), uploads stream file by file and
    // are committed in batches, and bulk deletes go out as a few positional
    // requests instead of one reload per row.
    import type { Snippet } from "svelte";
    import { untrack } from "svelte";
    import { SvelteSet } from "svelte/reactivity";
    import { PlusIcon, TrashIcon, SearchIcon, ChevronsLeftIcon, ChevronLeftIcon, ChevronRightIcon, ChevronsRightIcon, CheckSquareIcon, SquareIcon, XIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import { DBState } from "src/ts/stores.svelte";
    import { editAssetManifest, forageStorage, isAssetManifestConflict, recoverAssetManifestConflict, saveAsset } from "src/ts/globalApi.svelte";
    import type { AssetManifestDescriptor } from "src/ts/storage/nodeStorage";
    import { alertConfirm, notifyError, notifySuccess } from "src/ts/alert";
    import { selectFileByDom } from "src/ts/util";
    import {
        assetExtension,
        buildRemoveOperationChunks,
        clampOffset,
        lastPageOffset,
        manifestPageRows,
        mapWithConcurrency,
        MANIFEST_OPS_PER_REQUEST,
        pageInlineAssets,
        removeInlineIndices,
        type AssetRow,
        type AssetTuple,
    } from "src/ts/assetManagerOps";
    import ShInput from "../UI/GUI/ShInput.svelte";
    import ShButton from "../UI/GUI/ShButton.svelte";
    import AssetPreview from "./AssetPreview.svelte";

    interface Props {
        /** Changes whenever the edited owner changes (character / module id). */
        ownerKey: string
        getManifest: () => AssetManifestDescriptor | undefined
        setManifest: (descriptor: AssetManifestDescriptor) => void
        getInline: () => AssetTuple[] | undefined
        setInline: (items: AssetTuple[]) => void
        /** Called after assets were removed. */
        onRemoved?: () => void
        rowActions?: Snippet<[AssetTuple]>
    }

    let { ownerKey, getManifest, setManifest, getInline, setInline, onRemoved, rowActions }: Props = $props()

    const PAGE_SIZE = 50
    const UPLOAD_BATCH = 50
    const UPLOAD_CONCURRENCY = 3
    const ACCEPTED = ['png', 'webp', 'mp4', 'mp3', 'gif', 'jpeg', 'jpg', 'ttf', 'otf', 'css', 'webm', 'woff', 'woff2', 'svg', 'avif']

    let searchText = $state('')
    let query = $state('')
    let offset = $state(0)
    let manifestRows: AssetRow[] = $state([])
    let manifestTotal = $state(0)
    let loading = $state(false)
    let loadError = $state('')
    let busy = $state(false)
    let progress = $state<{ done: number; total: number } | null>(null)
    const selected = new SvelteSet<number>()
    // The manifest revision the selection's indices belong to.
    let selectionRevision: string | null = null
    let loadSeq = 0
    let searchTimer: ReturnType<typeof setTimeout> | undefined

    const usingManifest = $derived(!!getManifest())
    const inlineView = $derived.by(() => {
        if (usingManifest) return null
        return pageInlineAssets(getInline() ?? [], query, offset, PAGE_SIZE)
    })
    const rows = $derived(inlineView ? inlineView.rows : manifestRows)
    const total = $derived(inlineView ? inlineView.total : manifestTotal)
    const shownOffset = $derived(inlineView ? inlineView.offset : offset)
    const preview = $derived(!!DBState.db.useAdditionalAssetsPreview)
    const editableRows = $derived(rows.filter((row) => row.index >= 0))
    const pageAllSelected = $derived(editableRows.length > 0 && editableRows.every((row) => selected.has(row.index)))

    function currentRevision(): string {
        return getManifest()?.id ?? 'inline'
    }

    function clearSelection() {
        selected.clear()
        selectionRevision = null
    }

    // Owner switch: start over.
    $effect(() => {
        ownerKey
        untrack(() => {
            clearTimeout(searchTimer)
            searchText = ''
            query = ''
            offset = 0
            manifestRows = []
            manifestTotal = 0
            loadError = ''
            clearSelection()
        })
    })

    // (Re)load the visible manifest page whenever its revision, the search or
    // the page changes. The old rows stay on screen until the new ones arrive,
    // so edits don't flash the list empty or reset the scroll position.
    $effect(() => {
        const manifest = getManifest()
        const id = manifest?.id
        const q = query
        const off = offset
        ownerKey
        if (!manifest || !id) return
        untrack(() => void loadManifestPage(manifest, q, off))
    })

    async function loadManifestPage(manifest: AssetManifestDescriptor, q: string, off: number) {
        const seq = ++loadSeq
        loading = true
        try {
            const page = await forageStorage.getAssetManifestPage(manifest, {
                offset: off,
                limit: PAGE_SIZE,
                search: q || undefined,
            })
            if (seq !== loadSeq) return
            if (page.items.length === 0 && page.total > 0 && off > 0) {
                // The page vanished (rows deleted): step back to the last one.
                offset = lastPageOffset(page.total, PAGE_SIZE)
                return
            }
            manifestRows = manifestPageRows(page as { offset: number; items: AssetTuple[]; indices?: number[] }, !!q)
            manifestTotal = page.total
            loadError = ''
        } catch (error) {
            if (seq !== loadSeq) return
            loadError = error instanceof Error ? error.message : String(error)
        } finally {
            if (seq === loadSeq) loading = false
        }
    }

    function onSearchInput() {
        clearTimeout(searchTimer)
        searchTimer = setTimeout(() => {
            query = searchText.trim()
            offset = 0
        }, 300)
    }

    function gotoOffset(next: number) {
        offset = clampOffset(next, total, PAGE_SIZE)
    }

    function toggleRow(index: number) {
        if (index < 0) return
        if (selected.size === 0) selectionRevision = currentRevision()
        if (selected.has(index)) selected.delete(index)
        else selected.add(index)
    }

    function togglePage() {
        if (pageAllSelected) {
            for (const row of editableRows) selected.delete(row.index)
            return
        }
        if (selected.size === 0) selectionRevision = currentRevision()
        for (const row of editableRows) selected.add(row.index)
    }

    // A manifest edit that fails with a conflict leaves the descriptor
    // refreshed in place; push it through so the page reloads from it.
    async function handleEditError(error: unknown) {
        const manifest = getManifest()
        if (await recoverAssetManifestConflict(error, async () => {
            clearSelection()
            if (manifest) setManifest({ ...manifest })
        })) return
        notifyError(error)
    }

    async function addFiles() {
        if (busy) return
        const files = await selectFileByDom(ACCEPTED, 'multiple')
        if (!files || files.length === 0) return
        busy = true
        progress = { done: 0, total: files.length }
        let added = 0
        let failed = 0
        try {
            for (let start = 0; start < files.length; start += UPLOAD_BATCH) {
                const batch = files.slice(start, start + UPLOAD_BATCH)
                // Files are read one at a time inside the workers, so only a
                // few are ever held in memory, whatever the selection size.
                const saved = await mapWithConcurrency(batch, UPLOAD_CONCURRENCY, async (file): Promise<AssetTuple | null> => {
                    try {
                        const data = new Uint8Array(await file.arrayBuffer())
                        const extension = (file.name.split('.').pop() ?? '').toLowerCase()
                        const path = await saveAsset(data, '', extension)
                        return [file.name, path, extension]
                    } catch (error) {
                        console.error('[Assets] upload failed', file.name, error)
                        failed++
                        return null
                    } finally {
                        if (progress) progress = { done: progress.done + 1, total: progress.total }
                    }
                })
                const items = saved.filter((item): item is AssetTuple => !!item)
                if (items.length === 0) continue
                // Commit each batch: an interrupted upload keeps what finished.
                await appendItems(items)
                added += items.length
            }
            if (added > 0) {
                // Show the newly added rows.
                query = ''
                searchText = ''
                const count = usingManifest ? (getManifest()?.count ?? 0) : (getInline()?.length ?? 0)
                offset = lastPageOffset(count, PAGE_SIZE)
            }
            if (failed > 0) notifyError(language.assetUploadFailed.replace('{n}', String(failed)))
        } catch (error) {
            await handleEditError(error)
        } finally {
            busy = false
            progress = null
        }
    }

    async function appendItems(items: AssetTuple[]) {
        if (!getManifest()) {
            const list = getInline() ?? []
            list.push(...items)
            setInline(list)
            return
        }
        for (let i = 0; i < items.length; i += MANIFEST_OPS_PER_REQUEST) {
            const ops = items.slice(i, i + MANIFEST_OPS_PER_REQUEST).map((item) => ({ type: 'append' as const, item }))
            const sameRevision = selectionRevision === getManifest()!.id
            try {
                setManifest(await editAssetManifest(getManifest()!, ops))
            } catch (error) {
                // A conflicting append changed nothing and appending never
                // shifts other rows, so retrying on the refreshed revision is
                // safe (unlike remove/rename).
                if (!isAssetManifestConflict(error)) throw error
                clearSelection()
                setManifest(await editAssetManifest({ ...getManifest()! }, ops))
            }
            // Appends keep every existing index, so a selection stays valid.
            if (sameRevision && selected.size > 0) selectionRevision = getManifest()!.id
        }
    }

    async function removeIndices(indices: number[]) {
        if (busy || indices.length === 0) return
        busy = true
        try {
            if (!getManifest()) {
                setInline(removeInlineIndices(getInline() ?? [], indices))
            } else {
                const chunks = buildRemoveOperationChunks(indices)
                if (chunks.length > 1) progress = { done: 0, total: indices.length }
                for (const ops of chunks) {
                    setManifest(await editAssetManifest(getManifest()!, ops))
                    if (progress) progress = { done: progress.done + ops.length, total: progress.total }
                }
            }
            clearSelection()
            onRemoved?.()
        } catch (error) {
            await handleEditError(error)
        } finally {
            busy = false
            progress = null
        }
    }

    async function removeSelected() {
        if (selected.size === 0) return
        if (selectionRevision !== currentRevision()) {
            // The list changed under the selection (e.g. edited elsewhere).
            clearSelection()
            notifyError(language.errors.assetManifestConflictTitle, { description: language.errors.assetManifestConflictDesc })
            return
        }
        const count = selected.size
        if (!await alertConfirm(language.assetDeleteSelectedConfirm.replace('{n}', String(count)))) return
        await removeIndices([...selected])
        notifySuccess(language.assetDeleted.replace('{n}', String(count)))
    }

    async function removeRow(row: AssetRow) {
        if (row.index < 0) return
        if (selected.size > 0) clearSelection()
        await removeIndices([row.index])
    }

    async function renameRow(row: AssetRow, name: string) {
        if (row.index < 0 || busy || name === row.item[0]) return
        if (!getManifest()) {
            const list = getInline()
            if (!list?.[row.index]) return
            list[row.index][0] = name
            setInline(list)
            return
        }
        busy = true
        try {
            const sameRevision = selectionRevision === getManifest()!.id
            setManifest(await editAssetManifest(getManifest()!, [{ type: 'rename', index: row.index, name }]))
            if (sameRevision && selected.size > 0) selectionRevision = getManifest()!.id
        } catch (error) {
            await handleEditError(error)
        } finally {
            busy = false
        }
    }
</script>

<div class="w-full max-w-full border border-selected rounded-md p-2 mt-2 flex flex-col gap-2">
    <div class="flex items-center gap-2">
        <div class="relative flex-1 min-w-0">
            <ShInput
                className="w-full pl-9"
                autocomplete="off"
                placeholder={language.assetSearchPlaceholder}
                bind:value={searchText}
                oninput={onSearchInput}
            />
            <SearchIcon size={16} class="absolute left-3 top-1/2 -translate-y-1/2 text-textcolor2 pointer-events-none" />
        </div>
        <ShButton size="icon" variant="outline" disabled={busy} onclick={addFiles}>
            <PlusIcon />
        </ShButton>
    </div>

    <div class="flex items-center gap-2 flex-wrap text-sm text-textcolor2">
        <button type="button" class="flex items-center gap-1 hover:text-textcolor disabled:opacity-50" disabled={editableRows.length === 0 || busy} onclick={togglePage}>
            {#if pageAllSelected}<CheckSquareIcon size={16} />{:else}<SquareIcon size={16} />{/if}
            <span>{language.assetSelectPage}</span>
        </button>
        {#if selected.size > 0}
            <ShButton size="sm" variant="destructive" disabled={busy} onclick={removeSelected}>
                <TrashIcon size={14} />
                {language.assetDeleteSelected.replace('{n}', String(selected.size))}
            </ShButton>
            <button type="button" class="hover:text-textcolor" title="Clear" onclick={clearSelection}><XIcon size={16} /></button>
        {/if}
        <span class="ml-auto">{total}</span>
        {#if loading}<div class="loadmove mx-1"></div>{/if}
    </div>

    {#if progress}
        <div class="text-sm text-textcolor2">
            {language.assetWorking.replace('{done}', String(progress.done)).replace('{total}', String(progress.total))}
            <div class="h-1 mt-1 rounded bg-darkbg overflow-hidden">
                <div class="h-full bg-primary transition-all" style:width={`${progress.total ? (progress.done / progress.total) * 100 : 0}%`}></div>
            </div>
        </div>
    {/if}

    {#if loadError && rows.length === 0}
        <div class="text-draculared text-sm">{loadError}</div>
    {:else if loading && rows.length === 0}
        <div class="text-textcolor2">{language.storageLoading}</div>
    {:else if total === 0}
        <div class="text-textcolor2">{query ? language.assetNoSearchResult : language.noData}</div>
    {:else}
        <div class="flex flex-col divide-y divide-darkborderc" class:opacity-60={loading}>
            {#each rows as row (`${row.index}:${row.item[1]}`)}
                <div class="flex items-center gap-2 py-1.5 min-w-0">
                    <button
                        type="button"
                        class="shrink-0 text-textcolor2 hover:text-textcolor disabled:opacity-40"
                        disabled={row.index < 0}
                        onclick={() => toggleRow(row.index)}
                    >
                        {#if selected.has(row.index)}<CheckSquareIcon size={18} class="text-primary" />{:else}<SquareIcon size={18} />{/if}
                    </button>
                    {#if preview}
                        <AssetPreview path={row.item[1]} ext={assetExtension(row.item)} name={row.item[0]} />
                    {/if}
                    <div class="flex-1 min-w-0">
                        <ShInput
                            className="w-full"
                            autocomplete="off"
                            value={row.item[0]}
                            disabled={row.index < 0}
                            onchange={(event) => renameRow(row, event.currentTarget.value)}
                            placeholder="..."
                        />
                    </div>
                    {#if rowActions}{@render rowActions(row.item)}{/if}
                    <button type="button" class="shrink-0 hover:text-draculared disabled:opacity-40" disabled={busy || row.index < 0} onclick={() => removeRow(row)}>
                        <TrashIcon />
                    </button>
                </div>
            {/each}
        </div>
    {/if}

    {#if total > PAGE_SIZE}
        <div class="flex items-center justify-between gap-1">
            <div class="flex gap-1">
                <ShButton size="icon-sm" variant="outline" disabled={shownOffset === 0} onclick={() => gotoOffset(0)}><ChevronsLeftIcon /></ShButton>
                <ShButton size="icon-sm" variant="outline" disabled={shownOffset === 0} onclick={() => gotoOffset(shownOffset - PAGE_SIZE)}><ChevronLeftIcon /></ShButton>
            </div>
            <span class="text-sm">{shownOffset + 1}–{Math.min(shownOffset + PAGE_SIZE, total)} / {total}</span>
            <div class="flex gap-1">
                <ShButton size="icon-sm" variant="outline" disabled={shownOffset + PAGE_SIZE >= total} onclick={() => gotoOffset(shownOffset + PAGE_SIZE)}><ChevronRightIcon /></ShButton>
                <ShButton size="icon-sm" variant="outline" disabled={shownOffset + PAGE_SIZE >= total} onclick={() => gotoOffset(lastPageOffset(total, PAGE_SIZE))}><ChevronsRightIcon /></ShButton>
            </div>
        </div>
    {/if}
</div>
