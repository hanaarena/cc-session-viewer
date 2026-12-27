import { describe, it, expect } from "vitest"
import { buildConversation, isInterimResponse } from "../lib/build-conversation"
import { parseJsonlFile } from "../lib/parse-jsonl"
import type { SessionRecord, UserRecord, AssistantRecord } from "../types/session"

// Real session transcripts in test/ are gitignored (private), so a fresh
// checkout such as CI doesn't have them: a glob just matches nothing there.
const middleTextSession = Object.values(
  import.meta.glob<string>("../../test/middle-system-response.jsonl", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0]

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    type: "user",
    uuid: crypto.randomUUID(),
    parentUuid: null,
    sessionId: "test-session",
    timestamp: new Date().toISOString(),
    message: { role: "user", content: "hello" },
    ...overrides,
  }
}

function makeAssistant(overrides: Partial<AssistantRecord> = {}): AssistantRecord {
  return {
    type: "assistant",
    uuid: crypto.randomUUID(),
    parentUuid: null,
    sessionId: "test-session",
    timestamp: new Date().toISOString(),
    message: {
      model: "claude-opus-4-6",
      id: "msg_test",
      type: "message",
      role: "assistant",
      content: [{ type: "text", text: "Hello!" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 100, output_tokens: 50 },
    },
    ...overrides,
  }
}

describe("session title", () => {
  const aiTitle = (aiTitle: string): SessionRecord => ({
    type: "ai-title",
    aiTitle,
    sessionId: "test-session",
  })
  const customTitle = (customTitle: string): SessionRecord => ({
    type: "custom-title",
    customTitle,
    sessionId: "test-session",
  })
  const titleOf = (...records: SessionRecord[]) =>
    buildConversation([makeUser({ uuid: "own" }), ...records], "test.jsonl").title

  it("is undefined when the file has none", () => {
    expect(titleOf()).toBeUndefined()
  })

  it("uses the latest generated title", () => {
    expect(titleOf(aiTitle("First"), aiTitle("Second"))).toBe("Second")
  })

  it("prefers the user's own title, even over later generated ones", () => {
    expect(
      titleOf(aiTitle("Generated"), customTitle("Mine"), aiTitle("Generated")),
    ).toBe("Mine")
  })

  it("ignores blank titles", () => {
    expect(titleOf(aiTitle("Generated"), customTitle(" "), aiTitle(""))).toBe(
      "Generated",
    )
  })

  it("falls back to a summary of this session, not of another one", () => {
    const own: SessionRecord = { type: "summary", summary: "Own", leafUuid: "own" }
    const other: SessionRecord = { type: "summary", summary: "Other", leafUuid: "x" }
    expect(titleOf(own, other)).toBe("Own")
    expect(titleOf(other)).toBeUndefined()
    expect(titleOf(aiTitle("Generated"), own)).toBe("Generated")
  })
})

describe("buildConversation", () => {
  it("filters out progress and file-history records", () => {
    const records: SessionRecord[] = [
      makeUser({ timestamp: "2026-01-01T00:00:00Z" }),
      { type: "progress", timestamp: "2026-01-01T00:00:01Z", sessionId: "s" } as SessionRecord,
      makeAssistant({ timestamp: "2026-01-01T00:00:02Z" }),
      { type: "file-history-snapshot", messageId: "m", snapshot: {}, isSnapshotUpdate: false } as SessionRecord,
    ]

    const session = buildConversation(records, "test.jsonl")
    expect(session.turns).toHaveLength(2)
    expect(session.turns[0].role).toBe("user")
    expect(session.turns[1].role).toBe("assistant")
  })

  it("filters out sidechain messages when main-chain records exist", () => {
    const records: SessionRecord[] = [
      makeUser({ timestamp: "2026-01-01T00:00:00Z", isSidechain: false }),
      makeAssistant({ timestamp: "2026-01-01T00:00:01Z", isSidechain: true }),
      makeAssistant({ timestamp: "2026-01-01T00:00:02Z", isSidechain: false }),
    ]

    const session = buildConversation(records, "test.jsonl")
    expect(session.turns).toHaveLength(2)
    expect(session.isSubAgent).toBeUndefined()
  })

  it("renders sub-agent transcripts when every record is a sidechain", () => {
    const records: SessionRecord[] = [
      makeUser({
        timestamp: "2026-01-01T00:00:00Z",
        isSidechain: true,
        agentId: "ae02608",
      }),
      makeAssistant({
        timestamp: "2026-01-01T00:00:01Z",
        isSidechain: true,
        agentId: "ae02608",
      }),
    ]

    const session = buildConversation(records, "sub-agent.jsonl")
    expect(session.turns).toHaveLength(2)
    expect(session.isSubAgent).toBe(true)
    expect(session.agentId).toBe("ae02608")
  })

  it("sorts by timestamp", () => {
    const records: SessionRecord[] = [
      makeAssistant({ timestamp: "2026-01-01T00:00:02Z", uuid: "b" }),
      makeUser({ timestamp: "2026-01-01T00:00:00Z", uuid: "a" }),
    ]

    const session = buildConversation(records, "test.jsonl")
    expect(session.turns[0].id).toBe("a")
    expect(session.turns[1].id).toBe("b")
  })

  describe("assistant records sharing a requestId", () => {
    // Claude Code writes one record per content block of a response
    function responseRecords(): SessionRecord[] {
      const block = (
        uuid: string,
        second: number,
        content: AssistantRecord["message"]["content"],
      ) =>
        makeAssistant({
          timestamp: `2026-01-01T00:00:0${second}Z`,
          requestId: "req1",
          uuid,
          message: {
            model: "claude-opus-4-6",
            id: "msg1",
            type: "message",
            role: "assistant",
            content,
            stop_reason: "tool_use",
            usage: { input_tokens: 100, output_tokens: 50 },
          },
        })
      return [
        makeUser({ timestamp: "2026-01-01T00:00:00Z" }),
        block("r-thinking", 1, [{ type: "thinking", thinking: "hmm", signature: "sig" }]),
        block("r-text", 2, [{ type: "text", text: "Found it, now checking the caller." }]),
        block("r-tool-a", 3, [{ type: "tool_use", id: "tu_a", name: "Read", input: {} }]),
        block("r-tool-b", 4, [{ type: "tool_use", id: "tu_b", name: "Grep", input: {} }]),
        makeUser({
          timestamp: "2026-01-01T00:00:05Z",
          message: {
            role: "user",
            content: [
              { tool_use_id: "tu_a", type: "tool_result", content: "a" },
              { tool_use_id: "tu_b", type: "tool_result", content: "b" },
            ],
          },
        }),
      ]
    }

    it("merges every block, including interim text, into one turn", () => {
      const session = buildConversation(responseRecords(), "test.jsonl")
      const assistantTurns = session.turns.filter((t) => t.role === "assistant")
      expect(assistantTurns).toHaveLength(1)

      const turn = assistantTurns[0]
      expect(turn.id).toBe("r-thinking") // where the response started
      const content = (turn.record as AssistantRecord).message.content
      expect(content.map((b) => b.type)).toEqual([
        "thinking",
        "text",
        "tool_use",
        "tool_use",
      ])
      expect(turn.toolResults?.get("tu_a")?.content).toBe("a")
      expect(turn.toolResults?.get("tu_b")?.content).toBe("b")
      // Usage is per response, not per record
      expect(session.totalOutputTokens).toBe(50)
    })

    it("does not mutate the input records, so rebuilds are stable", () => {
      const records = responseRecords()
      const first = buildConversation(records, "test.jsonl")
      const second = buildConversation(records, "test.jsonl")
      const blocks = (s: typeof first) =>
        (s.turns.find((t) => t.role === "assistant")!.record as AssistantRecord)
          .message.content.length
      expect(blocks(second)).toBe(blocks(first))
      expect((records[1] as AssistantRecord).message.content).toHaveLength(1)
    })

    it("skips blocks a later record repeats", () => {
      const records = responseRecords()
      const repeat = records[3] as AssistantRecord
      repeat.message.content = [
        { type: "thinking", thinking: "hmm", signature: "sig" },
        ...repeat.message.content,
      ]
      const session = buildConversation(records, "test.jsonl")
      const content = (
        session.turns.find((t) => t.role === "assistant")!.record as AssistantRecord
      ).message.content
      expect(content.filter((b) => b.type === "thinking")).toHaveLength(1)
    })
  })

  describe("isInterimResponse", () => {
    const message = (
      stop_reason: string | null,
      content: AssistantRecord["message"]["content"],
    ) => makeAssistant({ message: { ...makeAssistant().message, stop_reason, content } }).message
    const text = { type: "text" as const, text: "Checking the caller." }
    const tool = { type: "tool_use" as const, id: "tu", name: "Read", input: {} }

    it("is true for a response that hands off to a tool", () => {
      expect(isInterimResponse(message("tool_use", [text, tool]))).toBe(true)
    })

    it("is true before the tool_use record of a live response arrives", () => {
      expect(isInterimResponse(message("tool_use", [text]))).toBe(true)
    })

    it("is true when stop_reason is not written yet but a tool call is", () => {
      expect(isInterimResponse(message(null, [text, tool]))).toBe(true)
    })

    it("is false for the turn's final answer", () => {
      expect(isInterimResponse(message("end_turn", [text]))).toBe(false)
    })
  })

  it.skipIf(!middleTextSession)("keeps interim assistant text from a real session file", async () => {
    const file = new File([middleTextSession], "middle-system-response.jsonl")
    const session = buildConversation(await parseJsonlFile(file), file.name)
    const texts = session.turns.flatMap((t) => {
      if (t.role !== "assistant") return []
      const message = (t.record as AssistantRecord).message
      return message.content.flatMap((b) =>
        b.type === "text" ? [{ text: b.text, interim: isInterimResponse(message) }] : [],
      )
    })
    expect(texts).toHaveLength(3)
    expect(texts[0].text).toMatch(/^Found the likely root cause/)
    expect(texts[1].text).toMatch(/^Confirmed the mac tracker/)
    expect(texts[2].text).toMatch(/^## What I found/)
    expect(texts.map((t) => t.interim)).toEqual([true, true, false])
  })

  it("pairs tool_use with tool_result", () => {
    const toolUseId = "tu_123"
    const records: SessionRecord[] = [
      makeUser({ timestamp: "2026-01-01T00:00:00Z" }),
      makeAssistant({
        timestamp: "2026-01-01T00:00:01Z",
        uuid: "asst1",
        message: {
          model: "claude-opus-4-6",
          id: "msg1",
          type: "message",
          role: "assistant",
          content: [
            { type: "tool_use", id: toolUseId, name: "Read", input: { file_path: "/test" } },
          ],
          stop_reason: "tool_use",
          usage: { input_tokens: 100, output_tokens: 50 },
        },
      }),
      makeUser({
        timestamp: "2026-01-01T00:00:02Z",
        message: {
          role: "user",
          content: [
            { tool_use_id: toolUseId, type: "tool_result", content: "file contents here" },
          ],
        },
      }),
    ]

    const session = buildConversation(records, "test.jsonl")
    const assistantTurn = session.turns.find((t) => t.role === "assistant")!
    expect(assistantTurn.toolResults).toBeDefined()
    expect(assistantTurn.toolResults!.get(toolUseId)?.content).toBe("file contents here")
  })

  it("skips user messages that are purely tool results", () => {
    const records: SessionRecord[] = [
      makeUser({ timestamp: "2026-01-01T00:00:00Z" }),
      makeAssistant({
        timestamp: "2026-01-01T00:00:01Z",
        message: {
          model: "claude-opus-4-6",
          id: "msg1",
          type: "message",
          role: "assistant",
          content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls" } }],
          stop_reason: "tool_use",
          usage: { input_tokens: 100, output_tokens: 50 },
        },
      }),
      makeUser({
        timestamp: "2026-01-01T00:00:02Z",
        message: {
          role: "user",
          content: [{ tool_use_id: "tu1", type: "tool_result", content: "output" }],
        },
      }),
    ]

    const session = buildConversation(records, "test.jsonl")
    const userTurns = session.turns.filter((t) => t.role === "user")
    expect(userTurns).toHaveLength(1) // only the first real user message
  })

  it("keeps user messages that contain text and image blocks", () => {
    const records: SessionRecord[] = [
      makeUser({
        timestamp: "2026-01-01T00:00:00Z",
        message: {
          role: "user",
          content: [
            { type: "text", text: "why does this log show an error?" },
            {
              type: "image",
              source: {
                type: "base64",
                media_type: "image/png",
                data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
              },
            },
          ],
        },
      }),
    ]

    const session = buildConversation(records, "test.jsonl")
    const userTurns = session.turns.filter((t) => t.role === "user")
    expect(userTurns).toHaveLength(1)
    expect(Array.isArray((userTurns[0].record as UserRecord).message.content)).toBe(true)
  })

  it("keeps image-only user messages but still skips pure tool-result messages", () => {
    const records: SessionRecord[] = [
      makeUser({
        timestamp: "2026-01-01T00:00:00Z",
        message: {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: "abc123" },
            },
          ],
        },
      }),
      makeUser({
        timestamp: "2026-01-01T00:00:01Z",
        message: {
          role: "user",
          content: [{ tool_use_id: "tu1", type: "tool_result", content: "output" }],
        },
      }),
    ]

    const session = buildConversation(records, "test.jsonl")
    const userTurns = session.turns.filter((t) => t.role === "user")
    expect(userTurns).toHaveLength(1) // image kept, tool-result skipped
  })

  it("extracts session metadata", () => {
    const records: SessionRecord[] = [
      makeUser({
        timestamp: "2026-01-01T00:00:00Z",
        gitBranch: "main",
        cwd: "/home/user/project",
      }),
      makeAssistant({
        timestamp: "2026-01-01T00:05:00Z",
        sessionId: "sess-123",
        message: {
          model: "claude-opus-4-6",
          id: "msg1",
          type: "message",
          role: "assistant",
          content: [{ type: "text", text: "hi" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 200, output_tokens: 100 },
        },
      }),
    ]

    const session = buildConversation(records, "my-session.jsonl")
    expect(session.sessionId).toBe("sess-123")
    expect(session.model).toBe("claude-opus-4-6")
    expect(session.gitBranch).toBe("main")
    expect(session.cwd).toBe("/home/user/project")
    expect(session.totalInputTokens).toBe(200)
    expect(session.totalOutputTokens).toBe(100)
    expect(session.fileName).toBe("my-session.jsonl")
  })

  it("handles empty records", () => {
    const session = buildConversation([], "empty.jsonl")
    expect(session.turns).toHaveLength(0)
    expect(session.startTime).toBe("")
  })
})
