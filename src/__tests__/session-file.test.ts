import { describe, it, expect } from "vitest"
import { JsonlTail } from "../lib/parse-jsonl"
import { SessionFile } from "../lib/session-file"

const line = (o: object) => JSON.stringify(o) + "\n"

function userLine(uuid: string, text: string, minute = 0) {
  return line({
    type: "user",
    uuid,
    parentUuid: null,
    sessionId: "s1",
    timestamp: `2026-01-01T00:${String(minute).padStart(2, "0")}:00Z`,
    message: { role: "user", content: text },
  })
}

function blob(...parts: (string | Uint8Array)[]): Blob {
  return new Blob(parts as BlobPart[])
}

/** Stand-in for a FileSystemFileHandle whose file grows between reads */
function growingHandle(name: string) {
  let parts: (string | Uint8Array)[] = []
  let calls = 0
  const handle = {
    kind: "file",
    name,
    getFile: async () => {
      calls++
      return new File(parts as BlobPart[], name, { lastModified: 1000 + calls })
    },
  } as unknown as FileSystemFileHandle
  return {
    handle,
    append: (s: string | Uint8Array) => {
      parts = [...parts, s]
    },
    replace: (s: string) => {
      parts = [s]
    },
  }
}

describe("JsonlTail", () => {
  it("only parses what was appended since the last read", async () => {
    const tail = new JsonlTail()
    const first = userLine("1", "a")
    await tail.read(blob(first))
    expect(tail.records).toHaveLength(1)
    expect(tail.offset).toBe(first.length)

    const v = tail.version
    await tail.read(blob(first, userLine("2", "b")))
    expect(tail.records.map((r) => (r as { uuid: string }).uuid)).toEqual(["1", "2"])
    expect(tail.version).toBeGreaterThan(v)
  })

  it("does not change when the file did not grow", async () => {
    const tail = new JsonlTail()
    const content = userLine("1", "a")
    await tail.read(blob(content))
    const v = tail.version
    await tail.read(blob(content))
    expect(tail.version).toBe(v)
    expect(tail.records).toHaveLength(1)
  })

  it("holds back a partially written line until it is complete", async () => {
    const tail = new JsonlTail()
    const full = userLine("1", "hello")
    const cut = full.length - 10

    await tail.read(blob(full.slice(0, cut)))
    expect(tail.records).toHaveLength(0)

    await tail.read(blob(full))
    expect(tail.records).toHaveLength(1)
  })

  it("accepts a complete last line without a trailing newline", async () => {
    const tail = new JsonlTail()
    const noNewline = userLine("1", "a").trimEnd()
    await tail.read(blob(noNewline))
    expect(tail.records).toHaveLength(1)

    // The newline arriving later must not duplicate the record
    await tail.read(blob(noNewline, "\n", userLine("2", "b")))
    expect(tail.records).toHaveLength(2)
  })

  it("keeps a multi-byte character split across reads intact", async () => {
    const tail = new JsonlTail()
    const bytes = new TextEncoder().encode(userLine("1", "日本語 ✓"))
    // Cut inside the 3-byte encoding of 日
    const cut = bytes.indexOf(0xe6) + 1

    await tail.read(blob(bytes.slice(0, cut)))
    await tail.read(blob(bytes))
    expect(tail.records).toHaveLength(1)
    const record = tail.records[0] as { message: { content: string } }
    expect(record.message.content).toBe("日本語 ✓")
  })

  it("starts over when the file shrinks", async () => {
    const tail = new JsonlTail()
    await tail.read(blob(userLine("1", "a"), userLine("2", "b")))
    expect(tail.records).toHaveLength(2)

    await tail.read(blob(userLine("3", "c")))
    expect(tail.records.map((r) => (r as { uuid: string }).uuid)).toEqual(["3"])
  })
})

describe("SessionFile", () => {
  it("picks up turns appended to a followed file", async () => {
    const file = growingHandle("abc.jsonl")
    file.append(userLine("1", "first", 0))
    const session = new SessionFile({ name: "abc.jsonl", handle: file.handle })

    await session.sync()
    expect(session.canFollow).toBe(true)
    expect(session.session.turns).toHaveLength(1)
    expect(session.lastModified).toBeGreaterThan(0)

    file.append(userLine("2", "second", 1))
    await session.sync()
    expect(session.session.turns).toHaveLength(2)
  })

  it("returns the same session object until records change", async () => {
    const file = growingHandle("abc.jsonl")
    file.append(userLine("1", "first"))
    const session = new SessionFile({ name: "abc.jsonl", handle: file.handle })

    await session.sync()
    const before = session.session
    await session.sync()
    expect(session.session).toBe(before)

    file.append(userLine("2", "second", 1))
    await session.sync()
    expect(session.session).not.toBe(before)
  })

  it("shares one read between concurrent syncs", async () => {
    const file = growingHandle("abc.jsonl")
    file.append(userLine("1", "first"))
    file.append(userLine("2", "second", 1))
    const session = new SessionFile({ name: "abc.jsonl", handle: file.handle })

    await Promise.all([session.sync(), session.sync(), session.sync()])
    expect(session.recordCount).toBe(2)
  })

  it("re-reads a file that was replaced with a shorter one", async () => {
    const file = growingHandle("abc.jsonl")
    file.append(userLine("1", "first"))
    file.append(userLine("2", "second", 1))
    const session = new SessionFile({ name: "abc.jsonl", handle: file.handle })
    await session.sync()

    file.replace(userLine("9", "fresh"))
    await session.sync()
    expect(session.session.turns.map((t) => t.id)).toEqual(["9"])
  })

  it("reads a plain File once and cannot follow it", async () => {
    const f = new File([userLine("1", "a")], "abc.jsonl")
    const session = new SessionFile({ name: f.name, file: f })
    await session.sync()
    expect(session.canFollow).toBe(false)
    expect(session.session.turns).toHaveLength(1)
  })
})
