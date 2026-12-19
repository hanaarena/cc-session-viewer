import { describe, it, expect } from "vitest"
import {
  buildSearchRegex,
  findMatches,
  getTurnSegments,
  SEARCH_KEYS,
} from "../lib/search"
import type {
  AssistantContentBlock,
  AssistantRecord,
  ConversationTurn,
  SystemRecord,
  UserContent,
  UserRecord,
} from "../types/session"

const base = {
  uuid: "uuid",
  parentUuid: null,
  sessionId: "session",
  timestamp: "2026-01-01T00:00:00Z",
}

function userTurn(
  content: UserContent,
  extra: Partial<ConversationTurn> = {},
): ConversationTurn {
  const record: UserRecord = { ...base, type: "user", message: { role: "user", content } }
  return { id: "u", role: "user", timestamp: base.timestamp, record, ...extra }
}

function assistantTurn(
  content: AssistantContentBlock[],
  toolResults?: ConversationTurn["toolResults"],
): ConversationTurn {
  const record: AssistantRecord = {
    ...base,
    type: "assistant",
    message: {
      model: "claude",
      id: "msg",
      type: "message",
      role: "assistant",
      content,
      stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  }
  return { id: "a", role: "assistant", timestamp: base.timestamp, record, toolResults }
}

function systemTurn(
  content: string,
  subtype?: string,
  extra: Partial<ConversationTurn> = {},
): ConversationTurn {
  const record: SystemRecord = { ...base, type: "system", content, subtype }
  return { id: "s", role: "system", timestamp: base.timestamp, record, ...extra }
}

const hits = (turns: ConversationTurn[], query: string) =>
  findMatches(turns, query).matches.map((m) => `${m.turnIndex}/${m.key}#${m.occurrence}`)

describe("buildSearchRegex", () => {
  it("returns null for a blank query", () => {
    expect(buildSearchRegex("")).toBeNull()
    expect(buildSearchRegex("   ")).toBeNull()
  })

  it("matches literally and case-insensitively", () => {
    const regex = buildSearchRegex("a.b(c)")!
    expect(regex.test("xA.B(C)x")).toBe(true)
    regex.lastIndex = 0
    expect(regex.test("aXb(c)")).toBe(false)
  })

  it("lets whitespace match across line breaks", () => {
    expect(buildSearchRegex("foo bar")!.test("foo\n  bar")).toBe(true)
  })
})

describe("getTurnSegments", () => {
  it("indexes thinking, tool input and tool output of an assistant turn", () => {
    const turn = assistantTurn(
      [
        { type: "thinking", thinking: "let me check the cache" },
        { type: "text", text: "Checking." },
        { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls -la" } },
      ],
      new Map([
        ["t1", { type: "tool_result", tool_use_id: "t1", content: "total 42" }],
      ]),
    )

    expect(getTurnSegments(turn)).toEqual([
      { key: SEARCH_KEYS.block(0), label: "thinking", text: "let me check the cache" },
      { key: SEARCH_KEYS.block(1), label: "assistant", text: "Checking." },
      { key: SEARCH_KEYS.toolName(2), label: "Bash call", text: "Bash" },
      { key: SEARCH_KEYS.toolInput(2), label: "Bash input", text: "ls -la" },
      { key: SEARCH_KEYS.toolResult(2), label: "Bash output", text: "total 42" },
    ])
  })

  it("indexes a tool's input as it is displayed, not as escaped JSON", () => {
    const turn = assistantTurn([
      {
        type: "tool_use",
        id: "t1",
        name: "Edit",
        input: { file_path: "/a.ts", old_string: 'say "hi"', new_string: "bye" },
      },
    ])
    const input = getTurnSegments(turn).find((s) => s.key === SEARCH_KEYS.toolInput(0))
    expect(input?.text).toBe('file: /a.ts\n- say "hi"\n+ bye')
  })

  it("indexes the visible fields of a sub-agent call", () => {
    const turn = assistantTurn([
      {
        type: "tool_use",
        id: "t1",
        name: "Agent",
        input: { description: "Find usages", prompt: "Look for foo()" },
      },
    ])
    const input = getTurnSegments(turn).find((s) => s.key === SEARCH_KEYS.toolInput(0))
    expect(input?.text).toBe("general-purpose\nFind usages\nLook for foo()")
  })

  it("falls back to stdout when the tool result has no content", () => {
    const turn = assistantTurn(
      [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }],
      new Map([
        [
          "t1",
          {
            type: "tool_result",
            tool_use_id: "t1",
            content: undefined as unknown as string,
            toolUseResult: { stdout: "from stdout" },
          },
        ],
      ]),
    )
    const result = getTurnSegments(turn).find((s) => s.key === SEARCH_KEYS.toolResult(0))
    expect(result?.text).toBe("from stdout")
  })

  it("indexes the displayed user text, without hidden system reminders", () => {
    const turn = userTurn("fix the bug<system-reminder>secret note</system-reminder>")
    expect(getTurnSegments(turn)).toEqual([
      { key: SEARCH_KEYS.body, label: "user", text: "fix the bug" },
    ])
  })

  it("keys user text blocks by their position among displayed blocks", () => {
    const turn = userTurn([
      { type: "tool_result", tool_use_id: "t0", content: "ignored here" },
      { type: "image", source: { type: "url", url: "https://example.com/a.png" } },
      { type: "text", text: "what is this?" },
    ])
    expect(getTurnSegments(turn)).toEqual([
      { key: SEARCH_KEYS.userBlock(1), label: "user", text: "what is this?" },
    ])
  })

  it("indexes a slash command with its output", () => {
    const turn = systemTurn(
      "<command-name>/status</command-name><command-message>status</command-message><command-args>--verbose</command-args>",
      "local_command",
      { commandOutput: { stdout: "all good" } },
    )
    expect(getTurnSegments(turn)).toEqual([
      { key: SEARCH_KEYS.commandName, label: "command", text: "/status" },
      { key: SEARCH_KEYS.commandArgs, label: "command", text: "--verbose" },
      { key: SEARCH_KEYS.commandStdout, label: "command output", text: "all good" },
    ])
  })

  it("indexes a task notification's summary and result", () => {
    const turn = userTurn(
      "<task-notification><status>completed</status><summary>Build done</summary><result>0 errors</result></task-notification>",
    )
    expect(getTurnSegments(turn)).toEqual([
      { key: SEARCH_KEYS.taskSummary, label: "task", text: "Build done" },
      { key: SEARCH_KEYS.taskResult, label: "task result", text: "0 errors" },
    ])
  })

  it("indexes plain system messages", () => {
    expect(getTurnSegments(systemTurn("Conversation compacted"))).toEqual([
      { key: SEARCH_KEYS.body, label: "system", text: "Conversation compacted" },
    ])
  })
})

describe("findMatches", () => {
  const turns = [
    userTurn("Why is the Cache slow?"),
    assistantTurn(
      [
        { type: "thinking", thinking: "The cache key is wrong. cache again." },
        { type: "tool_use", id: "t1", name: "Grep", input: { pattern: "cache" } },
      ],
      new Map([
        ["t1", { type: "tool_result", tool_use_id: "t1", content: "src/cache.ts" }],
      ]),
    ),
  ]

  it("finds every occurrence, including thinking and tool calls, in reading order", () => {
    expect(hits(turns, "cache")).toEqual([
      "0/body#0",
      "1/b0#0",
      "1/b0#1",
      "1/b1:input#0",
      "1/b1:result#0",
    ])
  })

  it("returns nothing for a blank query", () => {
    expect(findMatches(turns, "  ")).toEqual({ matches: [], truncated: false })
  })

  it("builds a snippet around the match", () => {
    const [match] = findMatches([userTurn("alpha\nbeta gamma")], "beta").matches
    expect(match.snippet).toEqual({ before: "alpha ", match: "beta", after: " gamma" })
  })

  it("marks cut-off snippet context with an ellipsis", () => {
    const text = "x".repeat(100) + "needle" + "y".repeat(100)
    const [match] = findMatches([userTurn(text)], "needle").matches
    expect(match.snippet).toEqual({
      before: "..." + "x".repeat(40),
      match: "needle",
      after: "y".repeat(40) + "...",
    })
  })

  it("stops at the limit and reports truncation", () => {
    const result = findMatches([userTurn("a a a a a")], "a", 3)
    expect(result.matches).toHaveLength(3)
    expect(result.truncated).toBe(true)
  })

  it("is not truncated when the matches exactly fit the limit", () => {
    expect(findMatches([userTurn("a a a")], "a", 3).truncated).toBe(false)
  })
})
