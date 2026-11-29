import type {
  ConversationTurn,
  UserRecord,
  AssistantRecord,
  SystemRecord,
  LocalCommandOutput,
} from "@/types/session"
import { parseUserContent, parseLocalCommandOutput } from "./parse-user-content"
import { toolInputText, toolResultText } from "./tool-display"

/**
 * Keys of the searchable regions inside one turn. The components put the same
 * key on the element that renders the region (`data-search-key`), which is
 * how a match found in the data is located again in the DOM.
 */
export const SEARCH_KEYS = {
  /** Whole body of a plain user/system message */
  body: "body",
  /** Text block `i` of a user message with block content */
  userBlock: (i: number) => `u${i}`,
  /** Content block `i` of an assistant message (text or thinking) */
  block: (i: number) => `b${i}`,
  toolName: (i: number) => `b${i}:name`,
  toolInput: (i: number) => `b${i}:input`,
  toolResult: (i: number) => `b${i}:result`,
  commandName: "cmd:name",
  commandArgs: "cmd:args",
  commandStdout: "cmd:stdout",
  commandStderr: "cmd:stderr",
  taskSummary: "task:summary",
  taskResult: "task:result",
  artifactTitle: "artifact:title",
  artifactUrl: "artifact:url",
  artifactNote: "artifact:note",
} as const

export interface SearchSegment {
  key: string
  /** What the region is, for the results list ("thinking", "Bash output", ...) */
  label: string
  text: string
}

export interface SearchMatch {
  turnIndex: number
  turn: ConversationTurn
  /** Segment the match is in */
  key: string
  label: string
  /** Index of this match among the matches of the same segment */
  occurrence: number
  snippet: { before: string; match: string; after: string }
}

/** The match to reveal and scroll to. `seq` changes on every navigation. */
export interface SearchTarget {
  turnIndex: number
  key: string
  occurrence: number
  seq: number
}

/** More matches than this are not listed (the counter shows "N+") */
export const MAX_MATCHES = 2000

const SNIPPET_CONTEXT = 40

/**
 * Case-insensitive literal match. Whitespace in the query matches any run of
 * whitespace, so a phrase is still found across a line break.
 */
export function buildSearchRegex(query: string): RegExp | null {
  if (!query.trim()) return null
  const source = query
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+")
  return new RegExp(source, "gi")
}

function commandSegments(
  name: string | undefined,
  args: string | undefined,
  output: LocalCommandOutput | undefined,
): SearchSegment[] {
  return [
    { key: SEARCH_KEYS.commandName, label: "command", text: name ?? "" },
    { key: SEARCH_KEYS.commandArgs, label: "command", text: args ?? "" },
    { key: SEARCH_KEYS.commandStdout, label: "command output", text: output?.stdout ?? "" },
    { key: SEARCH_KEYS.commandStderr, label: "command output", text: output?.stderr ?? "" },
  ]
}

/** Segments of a string that is a user message or a local-command record. */
function userTextSegments(
  content: string,
  commandOutput: LocalCommandOutput | undefined,
): SearchSegment[] {
  // Output whose invocation record is missing
  const orphanOutput = parseLocalCommandOutput(content)
  if (orphanOutput) return commandSegments(undefined, undefined, orphanOutput)

  const parsed = parseUserContent(content)
  switch (parsed.type) {
    case "command":
      return commandSegments(parsed.commandName, parsed.commandArgs, commandOutput)
    case "task-notification":
      return [
        { key: SEARCH_KEYS.taskSummary, label: "task", text: parsed.taskSummary ?? "" },
        { key: SEARCH_KEYS.taskResult, label: "task result", text: parsed.taskResult ?? "" },
      ]
    case "artifact-attached":
      return [
        { key: SEARCH_KEYS.artifactTitle, label: "artifact", text: parsed.artifactTitle ?? "" },
        {
          key: SEARCH_KEYS.artifactUrl,
          label: "artifact",
          text: parsed.artifactUrl?.replace(/^https?:\/\//i, "") ?? "",
        },
        { key: SEARCH_KEYS.artifactNote, label: "artifact", text: parsed.artifactNote ?? "" },
      ]
    default:
      return [{ key: SEARCH_KEYS.body, label: "user", text: parsed.text }]
  }
}

function buildSegments(turn: ConversationTurn): SearchSegment[] {
  if (turn.role === "assistant") {
    const segments: SearchSegment[] = []
    const blocks = (turn.record as AssistantRecord).message.content
    blocks.forEach((block, i) => {
      if (block.type === "text") {
        segments.push({ key: SEARCH_KEYS.block(i), label: "assistant", text: block.text })
      } else if (block.type === "thinking") {
        segments.push({ key: SEARCH_KEYS.block(i), label: "thinking", text: block.thinking })
      } else if (block.type === "tool_use") {
        segments.push(
          { key: SEARCH_KEYS.toolName(i), label: `${block.name} call`, text: block.name },
          {
            key: SEARCH_KEYS.toolInput(i),
            label: `${block.name} input`,
            text: toolInputText(block.name, block.input),
          },
          {
            key: SEARCH_KEYS.toolResult(i),
            label: `${block.name} output`,
            text: toolResultText(turn.toolResults?.get(block.id)),
          },
        )
      }
    })
    return segments
  }

  if (turn.role === "user") {
    const content = (turn.record as UserRecord).message.content
    if (typeof content === "string") {
      return userTextSegments(content, turn.commandOutput)
    }
    // tool_result blocks are indexed with the assistant turn that shows them
    return content
      .filter((b) => b.type === "text" || b.type === "image")
      .map((b, i) => ({
        key: SEARCH_KEYS.userBlock(i),
        label: "user",
        text: b.type === "text" ? parseUserContent(b.text).text : "",
      }))
  }

  const record = turn.record as SystemRecord
  const content = record.content ?? ""
  if (record.subtype === "local_command") {
    // Shown as a command bubble; anything else falls back to the raw content
    const segments = userTextSegments(content, turn.commandOutput)
    if (segments[0]?.key === SEARCH_KEYS.commandName) return segments
  }
  return [{ key: SEARCH_KEYS.body, label: "system", text: content }]
}

// Turns are rebuilt (new objects) whenever the session changes, so a turn's
// segments never go stale.
const segmentCache = new WeakMap<ConversationTurn, SearchSegment[]>()

/** The searchable text regions of a turn: exactly what its bubble displays. */
export function getTurnSegments(turn: ConversationTurn): SearchSegment[] {
  let segments = segmentCache.get(turn)
  if (!segments) {
    segments = buildSegments(turn).filter((s) => s.text)
    segmentCache.set(turn, segments)
  }
  return segments
}

function makeSnippet(text: string, start: number, end: number): SearchMatch["snippet"] {
  const from = Math.max(0, start - SNIPPET_CONTEXT)
  const to = Math.min(text.length, end + SNIPPET_CONTEXT)
  const flat = (s: string) => s.replace(/\s+/g, " ")
  return {
    before: (from > 0 ? "..." : "") + flat(text.slice(from, start)),
    match: flat(text.slice(start, end)),
    after: flat(text.slice(end, to)) + (to < text.length ? "..." : ""),
  }
}

/** Every occurrence of the query, in reading order. */
export function findMatches(
  turns: ConversationTurn[],
  query: string,
  limit = MAX_MATCHES,
): { matches: SearchMatch[]; truncated: boolean } {
  const matches: SearchMatch[] = []
  const regex = buildSearchRegex(query)
  if (!regex) return { matches, truncated: false }

  for (let turnIndex = 0; turnIndex < turns.length; turnIndex++) {
    const turn = turns[turnIndex]
    for (const segment of getTurnSegments(turn)) {
      regex.lastIndex = 0
      let occurrence = 0
      for (let m = regex.exec(segment.text); m; m = regex.exec(segment.text)) {
        if (matches.length >= limit) return { matches, truncated: true }
        matches.push({
          turnIndex,
          turn,
          key: segment.key,
          label: segment.label,
          occurrence: occurrence++,
          snippet: makeSnippet(segment.text, m.index, m.index + m[0].length),
        })
      }
    }
  }
  return { matches, truncated: false }
}
