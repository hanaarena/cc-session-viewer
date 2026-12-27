import type {
  AssistantRecord,
  ConversationTurn,
  ParsedSession,
  TextBlock,
} from "@/types/session"
import { isInterimResponse } from "./build-conversation"

/** What the conversation view leaves out; everything is shown by default */
export interface DisplaySettings {
  /** Leave out "Progress" notes: text the AI writes between tool calls */
  hideProgress: boolean
  /** Show the AI's final answers and nothing else */
  aiResponsesOnly: boolean
}

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  hideProgress: false,
  aiResponsesOnly: false,
}

/** Read saved settings, falling back to the default for anything invalid. */
export function parseDisplaySettings(saved: string | null): DisplaySettings {
  let values: Partial<Record<keyof DisplaySettings, unknown>> = {}
  try {
    values = JSON.parse(saved ?? "{}") ?? {}
  } catch {
    // not JSON: use the defaults
  }
  return {
    hideProgress: values.hideProgress === true,
    aiResponsesOnly: values.aiResponsesOnly === true,
  }
}

export function hidesAnything(settings: DisplaySettings): boolean {
  return settings.hideProgress || settings.aiResponsesOnly
}

const BLANK: TextBlock = { type: "text", text: "" }

/** The part of a turn the settings leave visible, or null if there is none. */
function visibleTurn(
  turn: ConversationTurn,
  { hideProgress, aiResponsesOnly }: DisplaySettings,
): ConversationTurn | null {
  if (turn.role !== "assistant") return aiResponsesOnly ? null : turn

  const record = turn.record as AssistantRecord
  const { message } = record
  const interim = isInterimResponse(message)
  if (aiResponsesOnly && interim) return null
  if (!aiResponsesOnly && !(hideProgress && interim)) return turn

  // Hidden blocks are blanked rather than removed: a block's index is its
  // search key and React key, so the others keep their open/closed state.
  const content = message.content.map((block) =>
    (block.type === "text") === aiResponsesOnly ? block : BLANK,
  )
  if (content.every((b) => b.type === "text" && !b.text.trim())) return null
  return { ...turn, record: { ...record, message: { ...message, content } } }
}

/**
 * The session as the settings show it. Everything that lists, counts or
 * searches turns has to use this one, so that turn indices agree.
 */
export function applyDisplaySettings(
  session: ParsedSession,
  settings: DisplaySettings,
): ParsedSession {
  if (!hidesAnything(settings)) return session
  return {
    ...session,
    turns: session.turns.flatMap((turn) => visibleTurn(turn, settings) ?? []),
  }
}

/**
 * Where the turn at `index` of `before` is in `after`: the turn itself, or if
 * it's hidden there, the closest one before it. -1 if `after` is empty.
 */
export function findTurnNear(
  before: ConversationTurn[],
  index: number,
  after: ConversationTurn[],
): number {
  const positions = new Map(after.map((turn, i) => [turn.id, i]))
  for (let i = Math.min(index, before.length - 1); i >= 0; i--) {
    const position = positions.get(before[i].id)
    if (position !== undefined) return position
  }
  return after.length > 0 ? 0 : -1
}
