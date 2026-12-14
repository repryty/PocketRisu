<script lang="ts">
    import { language } from "src/lang"
    import type { character } from "src/ts/storage/database.svelte"
    import CheckInput from "../UI/GUI/CheckInput.svelte"
    import TextInput from "../UI/GUI/TextInput.svelte"
    import SheetHint from "./SheetHint.svelte"

    interface Props {
        char: character
    }
    let { char }: Props = $props()

    function update(patch: Partial<NonNullable<character['sheetSuite']>>) {
        char.sheetSuite = { ...(char.sheetSuite ?? {}), ...patch }
    }
</script>

<div class="flex flex-col gap-1.5 break-keep">
    <div class="flex items-center gap-1">
        <CheckInput
            check={char.sheetSuite?.hintAsEmpty ?? true}
            onChange={(v) => update({ hintAsEmpty: v })}
            name={language.sheetSuiteHintAsEmpty}
            margin={false}
        />
        <SheetHint text={language.sheetSuiteHintAsEmptyHint} />
    </div>
    <span class="text-textcolor text-sm mt-1">{language.sheetSuiteEmptyMarkers}</span>
    <span class="text-xs text-textcolor2 -mt-1">{language.sheetSuiteEmptyMarkersSub}</span>
    <TextInput
        size="sm"
        placeholder="N/A, XXX"
        value={char.sheetSuite?.emptyMarkers ?? ''}
        oninput={(e) => update({ emptyMarkers: e.currentTarget.value })}
    />
</div>
