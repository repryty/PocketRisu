import { writable } from 'svelte/store'

/**
 * A pending "go to this field" request from the blank tracker.
 * The editor that owns the target (description box, lorebook list) opens it,
 * selects the line and clears the request.
 */
export type SheetJump =
    | { kind: 'desc', line: number }
    | { kind: 'lore', index: number, line: number }

export const sheetJump = writable<SheetJump | null>(null)

/** Focus a textarea and put the caret at the end of one line, so typing fills that field's value. */
export function focusTextareaLine(ta: HTMLTextAreaElement, line: number) {
    const lines = ta.value.split('\n')
    const target = Math.min(Math.max(line, 0), lines.length - 1)
    let start = 0
    for (let i = 0; i < target; i++) start += lines[i].length + 1
    // Trailing spaces after the colon stay before the caret.
    const end = start + (lines[target]?.length ?? 0)
    ta.scrollIntoView({ block: 'center' })
    ta.focus({ preventScroll: true })
    ta.setSelectionRange(end, end)
    const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 20
    ta.scrollTop = Math.max(0, target * lineHeight - ta.clientHeight / 3)
}
