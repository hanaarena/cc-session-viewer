import { describe, it, expect } from "vitest"
import {
  applyDisplaySettings,
  findTurnNear,
  parseDisplaySettings,
  DEFAULT_DISPLAY_SETTINGS,
  type DisplaySettings,
} from "../lib/display-settings"
import { buildConversation } from "../lib/build-conversation"
import { findMatches } from "../lib/search"
import type {
  AssistantContentBlock,
  AssistantRecord,
  ConversationTurn,
  SessionRecord,
} from "../types/session"

let second = 0
const base = (uuid: string) => ({
  uuid,
  parentUuid: null,
  sessionId: "s",
  timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, second++)).toISOString(),
})

const user = (uuid: string, content: string): SessionRecord => ({
  ...base(uuid),
  type: "user",
  message: { role: "user", content },
})

const assistant = (
  uuid: string,
  content: AssistantContentBlock[],
  stop_reason: string | null = "end_turn",
): SessionRecord => ({
  ...base(uuid),
  type: "assistant",
  message: {
    model: "claude",
    id: uuid,
    type: "message",
    role: "assistant",
    content,
    stop_reason,
    usage: { input_tokens: 1, output_tokens: 1 },
  },
})

const text = (value: string): AssistantContentBlock => ({ type: "text", text: value })
const thinking: AssistantContentBlock = { type: "thinking", thinking: "pondering" }
const bash: AssistantContentBlock = {
  type: "tool_use",
  id: "t1",
  name: "Bash",
  input: { command: "ls" },
}

const session = buildConversation(
  [
    user("question", "please look"),
    assistant("step", [thinking, text("looking now"), bash], "tool_use"),
    assistant("tool-only", [bash], "tool_use"),
    // Live session: the tool_use record hasn't been written yet
    assistant("note-only", [text("one more look")], "tool_use"),
    { ...base("system"), type: "system", content: "compacted" },
    assistant("answer", [thinking, text("look: all good")]),
  ],
  "s.jsonl",
)

const show = (settings: Partial<DisplaySettings>) =>
  applyDisplaySettings(session, { ...DEFAULT_DISPLAY_SETTINGS, ...settings })
const ids = (turns: ConversationTurn[]) => turns.map((t) => t.id)
/** Text of every match for "look", which each message contains */
const found = (turns: ConversationTurn[]) =>
  findMatches(turns, "look").matches.map((m) => `${m.turn.id}/${m.key}`)

describe("applyDisplaySettings", () => {
  it("returns the session itself when nothing is hidden", () => {
    expect(show({})).toBe(session)
  })

  it("hides progress notes but keeps the tool calls next to them", () => {
    const { turns } = show({ hideProgress: true })
    expect(ids(turns)).toEqual(["question", "step", "tool-only", "system", "answer"])
    const content = (turns[1].record as AssistantRecord).message.content
    // Same positions as before: they key search matches and open blocks
    expect(content).toEqual([thinking, text(""), bash])
    expect(found(turns)).toEqual(["question/body", "answer/b1"])
  })

  it("shows only final answers, without their thinking", () => {
    const { turns } = show({ aiResponsesOnly: true })
    expect(ids(turns)).toEqual(["answer"])
    expect((turns[0].record as AssistantRecord).message.content).toEqual([
      text(""),
      text("look: all good"),
    ])
    expect(found(turns)).toEqual(["answer/b1"])
    expect(ids(show({ aiResponsesOnly: true, hideProgress: true }).turns)).toEqual([
      "answer",
    ])
  })

  it("leaves the original session untouched", () => {
    const before = structuredClone(session)
    show({ hideProgress: true })
    show({ aiResponsesOnly: true })
    expect(session).toEqual(before)
  })
})

describe("findTurnNear", () => {
  const all = session.turns
  const answers = show({ aiResponsesOnly: true }).turns

  it("finds the same turn at its new position", () => {
    expect(findTurnNear(all, 5, answers)).toBe(0)
    expect(findTurnNear(answers, 0, all)).toBe(5)
  })

  it("falls back to the closest turn before a hidden one, else the first", () => {
    const withoutNotes = show({ hideProgress: true }).turns
    expect(findTurnNear(all, 3, withoutNotes)).toBe(2)
    expect(findTurnNear(all, 1, answers)).toBe(0)
  })

  it("is -1 when everything is hidden", () => {
    expect(findTurnNear(all, 2, [])).toBe(-1)
  })
})

describe("parseDisplaySettings", () => {
  it("reads back what was saved", () => {
    const saved = { hideProgress: true, aiResponsesOnly: false }
    expect(parseDisplaySettings(JSON.stringify(saved))).toEqual(saved)
  })

  it("uses the defaults for missing or invalid values", () => {
    for (const saved of [null, "", "{", "null", "[]", '{"hideProgress":"yes"}']) {
      expect(parseDisplaySettings(saved)).toEqual(DEFAULT_DISPLAY_SETTINGS)
    }
  })
})
