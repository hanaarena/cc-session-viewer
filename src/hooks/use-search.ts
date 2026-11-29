import { useState, useMemo, useRef, useCallback, useEffect } from "react"
import type { ParsedSession } from "@/types/session"
import { findMatches, type SearchMatch, type SearchTarget } from "@/lib/search"

export type { SearchMatch }

export interface UseSearchResult {
  query: string
  setQuery: (q: string) => void
  debouncedQuery: string
  matches: SearchMatch[]
  /** More matches exist than `matches` holds */
  truncated: boolean
  activeMatchIndex: number
  setActiveMatchIndex: (i: number) => void
  nextMatch: () => void
  prevMatch: () => void
  /** The active match, as something the message list can scroll to */
  target: SearchTarget | null
}

export function useSearch(session: ParsedSession): UseSearchResult {
  const [query, setQuery] = useState("")
  const [debouncedQuery, setDebouncedQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  // Bumped on every navigation, so stepping onto the same match (a single
  // result, or one the user scrolled away from) still brings it into view.
  const [focusSeq, setFocusSeq] = useState(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Debounce query
  useEffect(() => {
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setDebouncedQuery(query)
      setActiveIndex(0)
      setFocusSeq((seq) => seq + 1)
    }, 300)
    return () => clearTimeout(timerRef.current)
  }, [query])

  const { matches, truncated } = useMemo(
    () => findMatches(session.turns, debouncedQuery),
    [debouncedQuery, session.turns],
  )

  const setActiveMatchIndex = useCallback((i: number) => {
    setActiveIndex(i)
    setFocusSeq((seq) => seq + 1)
  }, [])

  const step = useCallback(
    (delta: number) => {
      if (matches.length === 0) return
      setActiveIndex((prev) => (prev + delta + matches.length) % matches.length)
      setFocusSeq((seq) => seq + 1)
    },
    [matches.length],
  )
  const nextMatch = useCallback(() => step(1), [step])
  const prevMatch = useCallback(() => step(-1), [step])

  // A live session can change the match list under the active index
  const activeMatchIndex = Math.min(activeIndex, Math.max(0, matches.length - 1))
  const active = matches.at(activeMatchIndex)
  const turnIndex = active?.turnIndex
  const key = active?.key
  const occurrence = active?.occurrence

  // Keyed on the match's position rather than the match object, which is
  // rebuilt on every live update: the list only re-scrolls on navigation.
  const target = useMemo<SearchTarget | null>(
    () =>
      turnIndex === undefined || key === undefined || occurrence === undefined
        ? null
        : { turnIndex, key, occurrence, seq: focusSeq },
    [turnIndex, key, occurrence, focusSeq],
  )

  return {
    query,
    setQuery,
    debouncedQuery,
    matches,
    truncated,
    activeMatchIndex,
    setActiveMatchIndex,
    nextMatch,
    prevMatch,
    target,
  }
}
