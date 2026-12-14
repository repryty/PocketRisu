import { writable } from 'svelte/store'
import { classifySheetLines } from './sheet'

/**
 * A pending "go to this field" request from the blank tracker.
 * The editor that owns the target (description box, lorebook list) opens it,
 * calls focusTextareaLine and clears the request.
 */
export type SheetJump =
    | { kind: 'desc', line: number }
    | { kind: 'lore', index: number, line: number }

export const sheetJump = writable<SheetJump | null>(null)

const MIRROR_PROPS = [
    'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight',
    'textTransform', 'wordSpacing', 'tabSize', 'wordBreak', 'overflowWrap', 'whiteSpace',
] as const

/** Y offset (inside the textarea content) and height of the line starting at `start`, wraps included. */
function measureLine(ta: HTMLTextAreaElement, start: number, end: number): { top: number, height: number } {
    const style = getComputedStyle(ta)
    const mirror = document.createElement('div')
    for (const p of MIRROR_PROPS) mirror.style[p] = style[p]
    mirror.style.position = 'absolute'
    mirror.style.visibility = 'hidden'
    mirror.style.left = '-9999px'
    mirror.style.top = '0'
    mirror.style.height = 'auto'
    mirror.style.whiteSpace = 'pre-wrap'
    mirror.style.width = `${ta.clientWidth + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)}px`
    mirror.textContent = ta.value.slice(0, start)
    const marker = document.createElement('span')
    marker.textContent = ta.value.slice(start, end) || '​'
    mirror.appendChild(marker)
    document.body.appendChild(mirror)
    const top = marker.offsetTop - parseFloat(style.paddingTop) - parseFloat(style.borderTopWidth)
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4
    const height = Math.max(marker.offsetHeight, lineHeight)
    mirror.remove()
    return { top, height }
}

/** A translucent bar over the line and a small "line · label" pill, gone after a moment. */
function flash(ta: HTMLTextAreaElement, top: number, height: number, label: string) {
    const rect = ta.getBoundingClientRect()
    const style = getComputedStyle(ta)
    const y = rect.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) + top - ta.scrollTop
    const bar = document.createElement('div')
    Object.assign(bar.style, {
        position: 'fixed', left: `${rect.left + 2}px`, width: `${rect.width - 4}px`,
        top: `${y}px`, height: `${height}px`, background: 'rgba(250, 204, 21, 0.28)',
        borderRadius: '3px', pointerEvents: 'none', zIndex: '60', transition: 'opacity 500ms ease-out',
    })
    const pill = document.createElement('div')
    pill.textContent = label
    Object.assign(pill.style, {
        position: 'fixed', right: `${window.innerWidth - rect.right + 8}px`, top: `${Math.max(rect.top + 4, y - 24)}px`,
        background: 'rgba(250, 204, 21, 0.9)', color: '#1c1917', fontSize: '12px', fontWeight: '600',
        padding: '1px 8px', borderRadius: '9999px', pointerEvents: 'none', zIndex: '61',
        transition: 'opacity 400ms ease-out',
    })
    document.body.append(bar, pill)
    const fade = (el: HTMLElement, after: number) => setTimeout(() => {
        el.style.opacity = '0'
        setTimeout(() => el.remove(), 600)
    }, after)
    let gone = false
    const early = () => {
        if (gone) return
        gone = true
        bar.remove()
        ta.removeEventListener('scroll', early)
        ta.removeEventListener('input', early)
    }
    ta.addEventListener('scroll', early, { once: true })
    ta.addEventListener('input', early, { once: true })
    fade(bar, 700)
    fade(pill, 1500)
}

/**
 * Land on a field: center its line in the textarea, flash it, and place the
 * caret. A placeholder value (`???`, `(키, 몸매 등)`) is selected so typing
 * replaces it; an empty value gets the caret at the end of the line.
 */
export function focusTextareaLine(ta: HTMLTextAreaElement, line: number, labelText?: (n: number, label: string) => string) {
    const lines = ta.value.split('\n')
    const target = Math.min(Math.max(line, 0), lines.length - 1)
    let start = 0
    for (let i = 0; i < target; i++) start += lines[i].length + 1
    const end = start + (lines[target]?.length ?? 0)

    const info = classifySheetLines(ta.value)[target]
    let selStart = end
    let selEnd = end
    if (info?.kind === 'label' && info.valueStart !== undefined && info.valueEnd !== undefined && (info.value ?? '') !== '') {
        const raw = lines[target].slice(info.valueStart, info.valueEnd)
        const lead = raw.length - raw.trimStart().length
        const trail = raw.length - raw.trimEnd().length
        selStart = start + info.valueStart + lead
        selEnd = start + info.valueEnd - trail
    }

    ta.scrollIntoView({ block: 'center' })
    ta.focus({ preventScroll: true })
    ta.setSelectionRange(selStart, selEnd)
    const { top, height } = measureLine(ta, start, end)
    ta.scrollTop = Math.max(0, top - (ta.clientHeight - height) / 2)
    requestAnimationFrame(() => {
        const label = info?.label ?? ''
        flash(ta, top, height, labelText ? labelText(target + 1, label) : `${target + 1} · ${label}`)
    })
}
