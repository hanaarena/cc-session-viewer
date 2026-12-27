import type { ParsedSession } from "@/types/session"

/** Claude Code caps a project folder name at this length, then adds a hash */
const MAX_DIR_NAME = 200

/** 32-bit string hash Claude Code uses to tell long project paths apart */
function hashPath(path: string): number {
  let h = 0
  for (let i = 0; i < path.length; i++) {
    h = ((h << 5) - h + path.charCodeAt(i)) | 0
  }
  return h
}

/**
 * Name of a project's folder under ~/.claude/projects, as Claude Code
 * derives it from the directory the session started in.
 */
export function projectDirName(cwd: string): string {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, "-")
  if (name.length <= MAX_DIR_NAME) return name
  return `${name.slice(0, MAX_DIR_NAME)}-${Math.abs(hashPath(cwd)).toString(36)}`
}

/**
 * Folder Claude Code saved the session file in, as path segments under
 * ~/.claude/projects. Sub-agent transcripts sit in
 * <project>/<parent sessionId>/subagents/.
 */
export function sessionFolderSegments(session: ParsedSession): string[] | null {
  if (!session.cwd) return null
  const segments = [projectDirName(session.cwd)]
  if (session.isSubAgent) {
    // From the file, so untrusted: it ends up in a shell command
    if (!/^[A-Za-z0-9-]+$/.test(session.sessionId)) return null
    segments.push(session.sessionId, "subagents")
  }
  return segments
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * The session's ID; for a sub-agent, its parent session's. It comes from the
 * records, since the file may have been renamed; the file name only stands in
 * until there is a reply to read it from. From the file, so untrusted: null
 * unless it's a UUID, which is safe in a shell command.
 */
export function sessionUuid(session: ParsedSession): string | null {
  const id = session.sessionId || session.fileName.replace(/\.jsonl$/, "")
  return UUID.test(id) ? id : null
}

/**
 * Shell command that resumes the session in Claude Code; for a sub-agent, its
 * parent session.
 */
export function resumeCommand(session: ParsedSession): string | null {
  const id = sessionUuid(session)
  return id ? `claude --resume ${id}` : null
}

export type Platform = "mac" | "windows" | "linux"

export function detectPlatform(userAgent: string): Platform {
  if (/Windows/i.test(userAgent)) return "windows"
  if (/Mac/i.test(userAgent)) return "mac"
  return "linux"
}

/**
 * Name of the loaded file, if it's safe to put in a shell command: Claude
 * Code names them <sessionId>.jsonl or agent-<agentId>.jsonl.
 */
function safeFileName(fileName: string): string | null {
  return /^[A-Za-z0-9._-]+\.jsonl$/.test(fileName) ? fileName : null
}

/**
 * Shell command that shows the session file in the file manager, selected in
 * its folder. A web page can't do that itself, so this is copied for the user
 * to run. Every path segment is [A-Za-z0-9._-], so nothing needs quoting.
 * Linux has no standard way to select a file, so it opens the folder; so does
 * every platform when the file name isn't a safe one. The Windows command is
 * for PowerShell, the default Windows terminal shell.
 */
export function revealFileCommand(
  session: ParsedSession,
  platform: Platform,
): string | null {
  const folder = sessionFolderSegments(session)
  if (!folder) return null
  const file = safeFileName(session.fileName)
  const path = (sep: string) => [...folder, ...(file ? [file] : [])].join(sep)
  switch (platform) {
    case "mac":
      return file
        ? `open -R ~/.claude/projects/${path("/")}`
        : `open ~/.claude/projects/${path("/")}`
    case "linux":
      return `xdg-open ~/.claude/projects/${folder.join("/")}`
    case "windows": {
      // Quoted as one argument: unquoted, PowerShell splits it at the comma
      const target = `$env:USERPROFILE\\.claude\\projects\\${path("\\")}`
      return file ? `explorer "/select,${target}"` : `explorer "${target}"`
    }
  }
}
