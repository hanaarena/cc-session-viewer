import type { ToolResultContent, UserRecord } from "@/types/session"

/**
 * How a tool call is shown: header summary, input and output text. Shared by
 * ToolUseBlock (rendering) and search (indexing), so a search hit always
 * points at text that is actually on screen.
 */

export type ToolResult = ToolResultContent & {
  toolUseResult?: UserRecord["toolUseResult"]
}

export interface AskQuestion {
  question: string
  header?: string
  options?: { label: string; description?: string }[]
  multiSelect?: boolean
}

/** One-line summary shown next to the tool name in the collapsed header. */
export function getToolSummary(name: string, input: Record<string, unknown>): string {
  if (name === "Read" && input.file_path) return String(input.file_path)
  if (name === "Write" && input.file_path) return String(input.file_path)
  if (name === "Edit" && input.file_path) return String(input.file_path)
  if (name === "Bash" && input.command) {
    const cmd = String(input.command)
    return cmd.length > 80 ? cmd.slice(0, 80) + "..." : cmd
  }
  if (name === "Glob" && input.pattern) return String(input.pattern)
  if (name === "Grep" && input.pattern) return String(input.pattern)
  if (name === "Agent" && input.description) return String(input.description)
  if (name === "AskUserQuestion" && input.questions) {
    const questions = input.questions as { question: string }[]
    if (questions.length === 1) return questions[0].question
    return `${questions.length} questions`
  }
  return ""
}

/** Tool input as shown in the code block: cleaner than raw JSON for common tools. */
export function formatInput(name: string, input: Record<string, unknown>): string {
  if (name === "Bash" && input.command) {
    return String(input.command)
  }
  if (name === "Edit" && input.old_string != null) {
    const parts: string[] = []
    if (input.file_path) parts.push(`file: ${input.file_path}`)
    parts.push(`- ${input.old_string}`)
    parts.push(`+ ${input.new_string}`)
    return parts.join("\n")
  }
  return JSON.stringify(input, null, 2)
}

/**
 * The text of a tool's input as the user reads it. Agent and AskUserQuestion
 * have their own layouts, so list their visible strings in display order.
 */
export function toolInputText(name: string, input: Record<string, unknown>): string {
  if (name === "Agent") {
    return [
      input.subagent_type || "general-purpose",
      input.model,
      input.isolation,
      input.description,
      input.prompt,
    ]
      .filter(Boolean)
      .map(String)
      .join("\n")
  }
  if (name === "AskUserQuestion" && Array.isArray(input.questions)) {
    return (input.questions as AskQuestion[])
      .flatMap((q) => [
        q.header,
        q.question,
        ...(q.options ?? []).flatMap((o) => [o.label, o.description]),
      ])
      .filter(Boolean)
      .join("\n")
  }
  return formatInput(name, input)
}

/** Tool output as shown in the "Output" code block. */
export function toolResultText(result: ToolResult | undefined): string {
  const raw: unknown =
    result?.content ??
    result?.toolUseResult?.stdout ??
    result?.toolUseResult?.stderr ??
    ""
  return typeof raw === "object" && raw !== null
    ? JSON.stringify(raw, null, 2)
    : String(raw)
}
