import type {
  SessionRecord,
  UserRecord,
  AssistantRecord,
  SystemRecord,
  ConversationTurn,
  ParsedSession,
  ToolResultContent,
  ToolUseBlock,
  AssistantContentBlock,
  AssistantMessage,
  LocalCommandOutput,
  SummaryRecord,
} from "@/types/session"
import {
  userContentToText,
  parseUserContent,
  parseLocalCommandOutput,
} from "./parse-user-content"

function isUserRecord(r: SessionRecord): r is UserRecord {
  return r.type === "user"
}

function isAssistantRecord(r: SessionRecord): r is AssistantRecord {
  return r.type === "assistant"
}

function isSystemRecord(r: SessionRecord): r is SystemRecord {
  return r.type === "system"
}

type ConversationRecord = UserRecord | AssistantRecord | SystemRecord

function isConversationRecord(
  r: SessionRecord,
): r is ConversationRecord {
  return isUserRecord(r) || isAssistantRecord(r) || isSystemRecord(r)
}

export function buildConversation(
  records: SessionRecord[],
  fileName: string,
): ParsedSession {
  const allConversationRecords = records.filter(
    (r): r is UserRecord | AssistantRecord | SystemRecord =>
      isConversationRecord(r),
  )

  const mainRecords = allConversationRecords.filter((r) => !r.isSidechain)
  const isSubAgent =
    mainRecords.length === 0 && allConversationRecords.length > 0
  const conversationRecords = isSubAgent ? allConversationRecords : mainRecords

  let agentId: string | undefined
  if (isSubAgent) {
    for (const r of conversationRecords) {
      if (r.agentId) {
        agentId = r.agentId
        break
      }
    }
  }

  // Sort by timestamp
  conversationRecords.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  )

  const deduped = mergeAssistantRecordsByRequest(conversationRecords)

  const localCommands = pairLocalCommandOutputs(deduped)

  // Build turns and pair tool_use → tool_result
  const turns: ConversationTurn[] = []

  for (let i = 0; i < deduped.length; i++) {
    const record = deduped[i]

    if (isAssistantRecord(record)) {
      // Find tool_use blocks in this assistant message
      const toolUseBlocks = record.message.content.filter(
        (c): c is ToolUseBlock => c.type === "tool_use",
      )

      // Look ahead for tool_result in subsequent user messages
      const toolResults = new Map<
        string,
        ToolResultContent & { toolUseResult?: UserRecord["toolUseResult"] }
      >()

      if (toolUseBlocks.length > 0) {
        // Scan forward for user messages with tool results
        for (let j = i + 1; j < deduped.length; j++) {
          const next = deduped[j]
          if (isAssistantRecord(next)) break // stop at next assistant message

          if (isUserRecord(next) && Array.isArray(next.message.content)) {
            for (const content of next.message.content) {
              if (
                typeof content === "object" &&
                content.type === "tool_result"
              ) {
                toolResults.set(content.tool_use_id, {
                  ...content,
                  toolUseResult: next.toolUseResult,
                })
              }
            }
          }
        }
      }

      turns.push({
        id: record.uuid,
        role: "assistant",
        timestamp: record.timestamp,
        record,
        toolResults: toolResults.size > 0 ? toolResults : undefined,
      })
    } else if (isUserRecord(record)) {
      // Output records already attached to their command turn
      if (localCommands.consumed.has(record.uuid)) continue
      const content = record.message.content

      // array content: render text/image blocks as a user turn, but skip arrays that are purely tool results
      if (Array.isArray(content)) {
        const hasImage = content.some((b) => b.type === "image")
        const text = userContentToText(content)

        if (!hasImage && !text.trim()) continue
        if (!hasImage && isNoisyUserMessage(text)) continue

        turns.push({
          id: record.uuid,
          role: "user",
          timestamp: record.timestamp,
          record,
        })
        continue
      }

      const text = typeof content === "string" ? content : ""

      // Skip meta-only messages with no meaningful text
      if (record.isMeta && !text.trim()) continue

      // Skip noisy system injections
      if (isNoisyUserMessage(text)) continue

      turns.push({
        id: record.uuid,
        role: "user",
        timestamp: record.timestamp,
        record,
        commandOutput: localCommands.outputs.get(record.uuid),
      })
    } else if (isSystemRecord(record)) {
      // Output records already attached to their command turn
      if (localCommands.consumed.has(record.uuid)) continue
      // Skip noisy system records
      if (isNoisySystemRecord(record)) continue

      turns.push({
        id: record.uuid,
        role: "system",
        timestamp: record.timestamp,
        record,
        commandOutput: localCommands.outputs.get(record.uuid),
      })
    }
  }

  // Extract session metadata
  let sessionId = ""
  let model = ""
  let gitBranch = ""
  let cwd = ""
  let totalInputTokens = 0
  let totalOutputTokens = 0

  for (const record of deduped) {
    if (isAssistantRecord(record)) {
      if (!sessionId) sessionId = record.sessionId
      if (!model) model = record.message.model
      totalInputTokens += record.message.usage.input_tokens
      totalOutputTokens += record.message.usage.output_tokens
    }
    if (isUserRecord(record) || isAssistantRecord(record)) {
      if (!gitBranch) gitBranch = record.gitBranch ?? ""
      // Where the session started: names its folder under ~/.claude/projects
      if (!cwd) cwd = record.cwd ?? ""
    }
  }

  const startTime = deduped[0]?.timestamp ?? ""
  const endTime = deduped[deduped.length - 1]?.timestamp ?? ""

  return {
    sessionId,
    title: findSessionTitle(records),
    model,
    gitBranch,
    cwd,
    startTime,
    endTime,
    totalInputTokens,
    totalOutputTokens,
    turnCount: turns.length,
    turns,
    fileName,
    isSubAgent: isSubAgent || undefined,
    agentId,
  }
}

/**
 * Title saved in the session file: the user's own (/rename) if there is one,
 * else the generated one, else an older version's summary. Titles are written
 * again as the session goes on, so the last of each kind is the current one.
 */
function findSessionTitle(records: SessionRecord[]): string | undefined {
  let custom = ""
  let generated = ""
  const summaries: SummaryRecord[] = []
  for (const r of records) {
    if (r.type === "custom-title") custom = r.customTitle?.trim() ?? ""
    else if (r.type === "ai-title") generated = r.aiTitle?.trim() || generated
    else if (r.type === "summary") summaries.push(r)
  }
  if (custom || generated) return custom || generated
  if (summaries.length === 0) return undefined

  // Older versions could also save summaries of other sessions in the file
  const uuids = new Set(records.map((r) => ("uuid" in r ? r.uuid : undefined)))
  const own = summaries.filter((s) => uuids.has(s.leafUuid))
  return own[own.length - 1]?.summary?.trim() || undefined
}

/**
 * One API response is written as several assistant records sharing a
 * requestId, one content block each: thinking, then any text the model says
 * while it works ("Found X, now checking Y"), then each tool_use. Fold them
 * into a single record holding every block in order, placed where the
 * response started so its turn id stays put while a live session appends
 * blocks. Usage/stop_reason come from the newest record, which is the most
 * complete. Records are copied, never mutated: live sessions rebuild from
 * the same record objects on every sync.
 */
function mergeAssistantRecordsByRequest(
  records: ConversationRecord[],
): ConversationRecord[] {
  const groups = new Map<string, AssistantRecord[]>()
  for (const r of records) {
    if (!isAssistantRecord(r) || !r.requestId) continue
    const group = groups.get(r.requestId)
    if (group) group.push(r)
    else groups.set(r.requestId, [r])
  }

  const out: ConversationRecord[] = []
  for (const r of records) {
    if (!isAssistantRecord(r) || !r.requestId) {
      out.push(r)
      continue
    }
    const group = groups.get(r.requestId)!
    if (group.length === 1) {
      out.push(r)
      continue
    }
    if (group[0] !== r) continue // folded into the first record of its request

    const latest = group[group.length - 1]
    const seen = new Set<string>()
    const content: AssistantContentBlock[] = []
    for (const part of group) {
      for (const block of part.message.content) {
        // Guards against a writer that repeats earlier blocks in later records
        const key = blockKey(block)
        if (seen.has(key)) continue
        seen.add(key)
        content.push(block)
      }
    }
    out.push({ ...r, message: { ...latest.message, content } })
  }
  return out
}

/**
 * Whether a response is a step mid-turn rather than the turn's final answer:
 * it hands off to a tool, so any text in it is an interim progress note
 * ("Found X, now checking Y"). stop_reason covers a live session whose text
 * record is written before the tool_use record it belongs to.
 */
export function isInterimResponse(message: AssistantMessage): boolean {
  return (
    message.stop_reason === "tool_use" ||
    message.content.some((b) => b.type === "tool_use")
  )
}

function blockKey(block: AssistantContentBlock): string {
  switch (block.type) {
    case "tool_use":
      return `tool_use:${block.id}`
    case "text":
      return `text:${block.text}`
    case "thinking":
      return `thinking:${block.signature || block.thinking}`
    default:
      // Block types this viewer doesn't model (e.g. redacted_thinking)
      return JSON.stringify(block)
  }
}

/**
 * Text of a record that can hold a local command invocation or its output:
 * system `local_command` records (newer sessions) or user records (older ones).
 */
function localCommandText(r: ConversationRecord): string | undefined {
  if (isSystemRecord(r)) return r.subtype === "local_command" ? r.content : undefined
  if (isUserRecord(r)) return userContentToText(r.message.content)
  return undefined
}

/**
 * Local slash commands (/status, /artifacts, /copy, ...) are written as two
 * records: the invocation (<command-name>...) and its output
 * (<local-command-stdout>...), whose parentUuid points at the invocation.
 * Newer sessions store both as system `local_command` records, older ones as
 * user records. Map each invocation to its output, and collect the output
 * records so they aren't rendered a second time on their own.
 */
function pairLocalCommandOutputs(records: ConversationRecord[]): {
  outputs: Map<string, LocalCommandOutput>
  consumed: Set<string>
} {
  const invocations = new Set<string>()
  for (const r of records) {
    const text = localCommandText(r)
    // Same check the bubbles use to render a command, so paired output is always shown
    if (text?.includes("<command-name>") && parseUserContent(text).type === "command") {
      invocations.add(r.uuid)
    }
  }

  const outputs = new Map<string, LocalCommandOutput>()
  const consumed = new Set<string>()
  for (const r of records) {
    if (!r.parentUuid) continue
    // Pair only once; any extra output record still renders standalone
    if (!invocations.has(r.parentUuid) || outputs.has(r.parentUuid)) continue
    const output = parseLocalCommandOutput(localCommandText(r) ?? "")
    if (!output) continue
    outputs.set(r.parentUuid, output)
    consumed.add(r.uuid)
  }
  return { outputs, consumed }
}

const NOISY_USER_PATTERNS = [
  /^<local-command-caveat>[\s\S]*<\/local-command-caveat>\s*$/,
  /^<local-command-stdout>\s*<\/local-command-stdout>\s*$/,
  /^<system-reminder>[\s\S]*<\/system-reminder>\s*$/,
]

function isNoisyUserMessage(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  return NOISY_USER_PATTERNS.some((p) => p.test(trimmed))
}

const NOISY_SYSTEM_SUBTYPES = new Set([
  "turn_duration",
])

function isNoisySystemRecord(record: SystemRecord): boolean {
  if (record.subtype && NOISY_SYSTEM_SUBTYPES.has(record.subtype)) return true
  if (!record.content?.trim()) return true
  return false
}
