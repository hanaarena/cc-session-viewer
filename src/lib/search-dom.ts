import type { SearchTarget } from "./search"

/**
 * DOM side of search: find where a match is rendered and bring it into view.
 * Matches are located in the rendered text (not by mutating the markup), so
 * this works the same for markdown, code blocks and diffs.
 */

/** Text that is on screen but not part of the content (buttons, line numbers) */
const SKIP_SELECTOR = "button, [data-search-skip]"

const MATCH_HIGHLIGHT = "search-match"
const ACTIVE_HIGHLIGHT = "search-active"
/** Upper bound on highlighted ranges, to keep repaints cheap */
const MAX_PAINTED = 3000

/** Ranges of every match of `regex` in the text rendered inside `container`. */
export function findTextRanges(
  container: Element,
  regex: RegExp,
  limit = Infinity,
): Range[] {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(SKIP_SELECTOR)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  })

  // Match against the concatenated text so a hit can span elements
  // (e.g. "foo <strong>bar</strong>").
  const nodes: Text[] = []
  const starts: number[] = []
  let text = ""
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text)
    starts.push(text.length)
    text += (node as Text).data
  }

  const ranges: Range[] = []
  let startNode = 0
  regex.lastIndex = 0
  for (let m = regex.exec(text); m && ranges.length < limit; m = regex.exec(text)) {
    const start = m.index
    const end = start + m[0].length
    while (startNode + 1 < nodes.length && starts[startNode + 1] <= start) startNode++
    let endNode = startNode
    while (endNode + 1 < nodes.length && starts[endNode + 1] < end) endNode++

    const range = document.createRange()
    range.setStart(nodes[startNode], start - starts[startNode])
    range.setEnd(nodes[endNode], end - starts[endNode])
    ranges.push(range)
  }
  return ranges
}

export interface LocatedMatch {
  /** The turn's row, if it is mounted */
  row: HTMLElement | null
  /** The element rendering the match's segment, if it is mounted */
  container: HTMLElement | null
  /** The match itself, if its text is rendered */
  range: Range | null
}

/** Find where the target match currently is in the list. */
export function locateMatch(
  root: HTMLElement,
  target: SearchTarget,
  regex: RegExp,
): LocatedMatch {
  const row = root.querySelector<HTMLElement>(`[data-index="${target.turnIndex}"]`)
  const container =
    row?.querySelector<HTMLElement>(`[data-search-key="${target.key}"]`) ?? null
  if (!container) return { row, container, range: null }

  // The rendered text can differ slightly from the source (markdown syntax is
  // gone), so fall back to the last occurrence that does exist.
  const ranges = findTextRanges(container, regex, target.occurrence + 1)
  return { row, container, range: ranges[target.occurrence] ?? ranges.at(-1) ?? null }
}

/** First line box of a range, or null while it isn't rendered (closed <details>). */
export function rangeRect(range: Range): DOMRect | null {
  const rect = range.getClientRects()[0] ?? range.getBoundingClientRect()
  return rect.width === 0 && rect.height === 0 ? null : rect
}

function canScroll(el: Element): boolean {
  if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) {
    return false
  }
  const style = getComputedStyle(el)
  return /auto|scroll/.test(style.overflowY + style.overflowX)
}

/**
 * Scroll every scroll container between `from` and `root` so the rect ends up
 * vertically centered (a match is often inside a block with its own
 * scrollbar). Horizontally it only scrolls when the rect is out of view.
 * Returns whether anything had to move.
 */
export function centerInView(
  from: Element | null,
  getRect: () => DOMRect,
  root: HTMLElement,
): boolean {
  let moved = false
  for (let el = from; el; el = el.parentElement) {
    if (el === root || canScroll(el)) {
      const rect = getRect()
      const box = el.getBoundingClientRect()
      const top = el.scrollTop
      const left = el.scrollLeft

      const viewTop = box.top + el.clientTop
      el.scrollTop += rect.top + rect.height / 2 - (viewTop + el.clientHeight / 2)

      const viewLeft = box.left + el.clientLeft
      if (rect.left < viewLeft || rect.right > viewLeft + el.clientWidth) {
        el.scrollLeft += rect.left - viewLeft - 24
      }

      if (Math.abs(el.scrollTop - top) > 1 || Math.abs(el.scrollLeft - left) > 1) {
        moved = true
      }
    }
    if (el === root) break
  }
  return moved
}

const supportsHighlights = () =>
  typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined"

/**
 * Highlight all matches currently rendered under `root`, and the target match
 * in a stronger color (CSS Custom Highlight API; styles in index.css).
 */
export function paintHighlights(
  root: HTMLElement,
  regex: RegExp,
  target: SearchTarget | null,
): void {
  if (!supportsHighlights()) return

  const ranges: Range[] = []
  for (const container of root.querySelectorAll("[data-search-key]")) {
    if (ranges.length >= MAX_PAINTED) break
    ranges.push(...findTextRanges(container, regex, MAX_PAINTED - ranges.length))
  }
  CSS.highlights.set(MATCH_HIGHLIGHT, new Highlight(...ranges))

  const active = target ? locateMatch(root, target, regex).range : null
  if (active) {
    const highlight = new Highlight(active)
    highlight.priority = 1
    CSS.highlights.set(ACTIVE_HIGHLIGHT, highlight)
  } else {
    CSS.highlights.delete(ACTIVE_HIGHLIGHT)
  }
}

export function clearHighlights(): void {
  if (!supportsHighlights()) return
  CSS.highlights.delete(MATCH_HIGHLIGHT)
  CSS.highlights.delete(ACTIVE_HIGHLIGHT)
}
