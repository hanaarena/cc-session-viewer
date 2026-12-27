import { describe, it, expect } from "vitest"
import {
  projectDirName,
  revealFileCommand,
  resumeCommand,
  detectPlatform,
} from "../lib/session-path"
import { buildConversation } from "../lib/build-conversation"
import type { ParsedSession, SessionRecord } from "../types/session"

function session(overrides: Partial<ParsedSession> = {}): ParsedSession {
  return {
    sessionId: "0effb744-784b-41fd-acbe-211346c04010",
    model: "",
    gitBranch: "",
    cwd: "/Users/lanz/work/jp-works/cc-session-viewer",
    startTime: "",
    endTime: "",
    totalInputTokens: 0,
    totalOutputTokens: 0,
    turnCount: 0,
    turns: [],
    fileName: "0effb744-784b-41fd-acbe-211346c04010.jsonl",
    ...overrides,
  }
}

describe("projectDirName", () => {
  it("replaces every non-alphanumeric character with a dash", () => {
    expect(projectDirName("/Users/lanz/work/jp-works/cc-session-viewer")).toBe(
      "-Users-lanz-work-jp-works-cc-session-viewer",
    )
    expect(projectDirName("/Users/a/.config/my_app")).toBe("-Users-a--config-my-app")
    expect(projectDirName("C:\\Users\\a\\proj")).toBe("C--Users-a-proj")
  })

  it("caps long names at 200 characters plus a hash of the path", () => {
    const cwd =
      "/Users/someone/" +
      Array.from({ length: 8 }, (_, i) => `very-long-directory-name-0${i}`).join("/")
    const name = projectDirName(cwd)
    expect(name).toBe(
      "-Users-someone-very-long-directory-name-00-very-long-directory-name-01-very-long-directory-name-02-very-long-directory-name-03-very-long-directory-name-04-very-long-directory-name-05-very-long-directo-tuf0gw",
    )
  })
})

describe("revealFileCommand", () => {
  const dir = "-Users-lanz-work-jp-works-cc-session-viewer"
  const file = "0effb744-784b-41fd-acbe-211346c04010.jsonl"

  it("selects the session file in its folder", () => {
    expect(revealFileCommand(session(), "mac")).toBe(
      `open -R ~/.claude/projects/${dir}/${file}`,
    )
    expect(revealFileCommand(session(), "windows")).toBe(
      `explorer "/select,$env:USERPROFILE\\.claude\\projects\\${dir}\\${file}"`,
    )
  })

  it("opens the folder on Linux, which can't select a file", () => {
    expect(revealFileCommand(session(), "linux")).toBe(
      `xdg-open ~/.claude/projects/${dir}`,
    )
  })

  it("finds a sub-agent's file under its parent session", () => {
    expect(
      revealFileCommand(
        session({ isSubAgent: true, fileName: "agent-a04e0407d97ecd184.jsonl" }),
        "mac",
      ),
    ).toBe(
      `open -R ~/.claude/projects/${dir}/0effb744-784b-41fd-acbe-211346c04010/subagents/agent-a04e0407d97ecd184.jsonl`,
    )
  })

  it("opens just the folder when the file name isn't safe to run", () => {
    const renamed = session({ fileName: "my session $(id).jsonl" })
    expect(revealFileCommand(renamed, "mac")).toBe(`open ~/.claude/projects/${dir}`)
    expect(revealFileCommand(renamed, "windows")).toBe(
      `explorer "$env:USERPROFILE\\.claude\\projects\\${dir}"`,
    )
  })

  it("never puts shell syntax from the file into the command", () => {
    const hostile = session({
      cwd: "/tmp/$(touch pwned); echo `id` & ~",
      isSubAgent: true,
      sessionId: "x; rm -rf ~",
    })
    expect(revealFileCommand(hostile, "mac")).toBeNull()
    expect(revealFileCommand({ ...hostile, isSubAgent: false }, "mac")).toBe(
      `open -R ~/.claude/projects/-tmp---touch-pwned---echo--id-----/${file}`,
    )
  })

  it("is null without a working directory", () => {
    expect(revealFileCommand(session({ cwd: "" }), "mac")).toBeNull()
  })
})

describe("resumeCommand", () => {
  const id = "0effb744-784b-41fd-acbe-211346c04010"

  it("uses the session ID, not the file name", () => {
    expect(resumeCommand(session({ fileName: "renamed.jsonl" }))).toBe(
      `claude --resume ${id}`,
    )
  })

  it("reads the ID off the file name while no record gives it", () => {
    expect(resumeCommand(session({ sessionId: "" }))).toBe(`claude --resume ${id}`)
  })

  it("is null without a valid session ID", () => {
    expect(
      resumeCommand(session({ sessionId: "", fileName: "renamed.jsonl" })),
    ).toBeNull()
    expect(resumeCommand(session({ sessionId: `${id}; rm -rf ~` }))).toBeNull()
  })
})

describe("detectPlatform", () => {
  it("reads the user agent", () => {
    expect(
      detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"),
    ).toBe("mac")
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows")
    expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux")
  })
})

describe("session cwd", () => {
  it("is where the session started, even outside a git repo", () => {
    const record = (uuid: string, second: number, cwd: string) =>
      ({
        type: "user",
        uuid,
        parentUuid: null,
        sessionId: "s",
        timestamp: `2026-01-01T00:00:0${second}Z`,
        cwd,
        message: { role: "user", content: "hi" },
      }) as SessionRecord
    const parsed = buildConversation(
      [record("a", 0, "/work/app"), record("b", 1, "/work/app/sub")],
      "s.jsonl",
    )
    expect(parsed.cwd).toBe("/work/app")
  })
})
