import { describe, it, expect } from "vitest"
import { sliceNodeSource, hastText } from "../lib/markdown-source"

/** Position of `block` inside `source`, the way mdast/hast reports it. */
function positionOf(source: string, block: string) {
  const offset = source.indexOf(block)
  const before = source.slice(0, offset)
  const line = before.split("\n").length
  const column = offset - (before.lastIndexOf("\n") + 1) + 1
  return {
    position: {
      start: { line, column, offset },
      end: { line: line + block.split("\n").length - 1, column: 1, offset: offset + block.length },
    },
  }
}

describe("sliceNodeSource", () => {
  it("returns a top-level table verbatim", () => {
    const table = "| A | B |\n|---|---|\n| `x` | **y** |"
    const source = `Intro\n\n${table}\n\nOutro`
    expect(sliceNodeSource(source, positionOf(source, table))).toBe(table)
  })

  it("strips the list-item indent from a table nested in a list (artifact-example.jsonl)", () => {
    const nested = "| Theme | Kinds |\n   |---|---|\n   | 開発・CI/CD・監視ツール | 13 |"
    const source = `1. Leak themes:\n\n   ${nested}\n\n2. Next`
    expect(sliceNodeSource(source, positionOf(source, nested))).toBe(
      "| Theme | Kinds |\n|---|---|\n| 開発・CI/CD・監視ツール | 13 |",
    )
  })

  it("strips the blockquote prefix from a table inside a quote", () => {
    const nested = "| a | b |\n> |---|---|\n> | 1 | 2 |"
    const source = `> ${nested}`
    expect(sliceNodeSource(source, positionOf(source, nested))).toBe("| a | b |\n|---|---|\n| 1 | 2 |")
  })

  it("returns undefined without position info", () => {
    expect(sliceNodeSource("| a |", undefined)).toBeUndefined()
    expect(sliceNodeSource("| a |", {})).toBeUndefined()
  })
})

describe("hastText", () => {
  it("concatenates nested text values", () => {
    const pre = {
      type: "element",
      children: [{ type: "element", children: [{ type: "text", value: "go build\n" }, { type: "text", value: "go test\n" }] }],
    }
    expect(hastText(pre)).toBe("go build\ngo test\n")
  })
})
