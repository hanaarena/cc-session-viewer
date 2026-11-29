import { createContext, useContext, useState } from "react"
import type { SearchTarget } from "@/lib/search"

/**
 * The active search match, provided only to the turn that contains it.
 * Collapsed blocks read it to open themselves when the match is inside them.
 */
export const SearchTargetContext = createContext<SearchTarget | null>(null)

/**
 * Open/expanded state for a collapsible block. It opens by itself when the
 * active search match lands in one of the given segments, once per
 * navigation, so the user can still close it afterwards.
 */
export function useRevealState(
  ...keys: (string | undefined)[]
): [boolean, (open: boolean) => void] {
  const target = useContext(SearchTargetContext)
  const seq = target && keys.includes(target.key) ? target.seq : null
  const [open, setOpen] = useState(false)
  const [seenSeq, setSeenSeq] = useState<number | null>(null)

  // Adjust state during render: a new navigation into this block opens it
  if (seq !== seenSeq) {
    setSeenSeq(seq)
    if (seq !== null) setOpen(true)
  }

  return [open, setOpen]
}
