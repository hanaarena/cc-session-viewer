import { useRef, useEffect, useState, useCallback } from "react";
import type { ParsedSession } from "@/types/session";
import type { SearchMatch } from "@/hooks/use-search";
import { formatDuration, formatTokens, formatTimestamp } from "@/lib/format";
import {
  revealFileCommand,
  resumeCommand,
  detectPlatform,
} from "@/lib/session-path";
import { summaryLink } from "@/lib/deep-link";
import { hidesAnything, type DisplaySettings } from "@/lib/display-settings";
import { LiveToggle } from "./LiveToggle";
import { SettingsDrawer } from "./SettingsDrawer";
import type { LiveSessionState } from "@/hooks/use-live-session";

/** Matches listed in the dropdown; Enter / Shift+Enter still reach the rest */
const MAX_LISTED = 200;

interface SessionMetaProps {
  session: ParsedSession;
  onBack: () => void;
  query: string;
  onQueryChange: (q: string) => void;
  matches: SearchMatch[];
  /** More matches exist than `matches` holds */
  matchesTruncated?: boolean;
  activeMatchIndex: number;
  onSelectMatch: (index: number) => void;
  onNextMatch: () => void;
  onPrevMatch: () => void;
  /** Present when the session file can be followed for changes */
  live?: LiveSessionState;
  settings: DisplaySettings;
  onSettingsChange: (settings: DisplaySettings) => void;
}

export function SessionMeta({
  session,
  onBack,
  query,
  onQueryChange,
  matches,
  matchesTruncated = false,
  activeMatchIndex,
  onSelectMatch,
  onNextMatch,
  onPrevMatch,
  live,
  settings,
  onSettingsChange,
}: SessionMetaProps) {
  const [showDropdown, setShowDropdown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDialogElement>(null);
  // True while the user walks the result list with the arrow keys: Enter then
  // picks the highlighted result instead of stepping to the next match.
  const pickingRef = useRef(false);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(e.target as Node)
      ) {
        pickingRef.current = false;
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Show the dropdown when the query or its results change and there are
  // matches (state adjusted during render, so no stale frame is committed)
  const [prevMatches, setPrevMatches] = useState(matches);
  const [prevQuery, setPrevQuery] = useState(query);
  if (matches !== prevMatches || query !== prevQuery) {
    setPrevMatches(matches);
    setPrevQuery(query);
    setShowDropdown(matches.length > 0 && query.trim() !== "");
  }

  // Sub-agents and very short sessions have no title of their own
  const title = session.title ?? session.fileName;
  const resume = resumeCommand(session);
  const titleAndCommand = resume ? `${title}, \n${resume}` : title;
  const revealCommand = revealFileCommand(
    session,
    detectPlatform(navigator.userAgent),
  );
  const exportLink = summaryLink(session);
  /** Feedback shown next to the title after an action */
  const [note, setNote] = useState<string | null>(null);
  const noteTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(noteTimerRef.current), []);

  const showNote = (text: string, ms = 2000) => {
    setNote(text);
    clearTimeout(noteTimerRef.current);
    noteTimerRef.current = setTimeout(() => setNote(null), ms);
  };

  const copy = async (text: string, copiedNote: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showNote(copiedNote);
    } catch {
      // void
    }
  };

  // Stepping through matches: get the result list out of the way, it covers
  // the top of the conversation (and with it any match near the start).
  const step = (direction: "prev" | "next") => {
    if (direction === "prev") onPrevMatch();
    else onNextMatch();
    pickingRef.current = false;
    setShowDropdown(false);
  };

  /** Go to a listed result and close the list. */
  const pick = (index: number) => {
    onSelectMatch(index);
    pickingRef.current = false;
    // Back to the input (the row is about to unmount), so Enter keeps
    // stepping. Focus first: focusing reopens the list, closing must win.
    inputRef.current?.focus();
    setShowDropdown(false);
  };

  // ↑/↓ walk the result list, wrapping at the ends. The conversation follows
  // along, so the list doubles as a preview. On a closed list, the first
  // press just opens it.
  const listedCount = Math.min(matches.length, MAX_LISTED);
  const handleArrowKey = (e: React.KeyboardEvent): boolean => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return false;
    if (listedCount === 0) return true;
    e.preventDefault();
    pickingRef.current = true;
    if (!showDropdown) {
      setShowDropdown(true);
    } else {
      const delta = e.key === "ArrowDown" ? 1 : -1;
      onSelectMatch((activeMatchIndex + delta + listedCount) % listedCount);
    }
    return true;
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (handleArrowKey(e)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (showDropdown && pickingRef.current) {
        pick(activeMatchIndex);
      } else {
        step(e.shiftKey ? "prev" : "next");
      }
    }
    if (e.key === "Escape") {
      onQueryChange("");
      inputRef.current?.blur();
    }
  };

  // Keys while focus is on a result row (Enter/Space click the row natively)
  const handleListKeyDown = (e: React.KeyboardEvent) => {
    if (handleArrowKey(e)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      pickingRef.current = false;
      setShowDropdown(false);
      inputRef.current?.focus();
    }
  };

  // Keep the highlighted result visible, and focused if focus is in the list
  const activeRowRef = useCallback((row: HTMLButtonElement | null) => {
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    if (dropdownRef.current?.contains(document.activeElement)) {
      row.focus({ preventScroll: true });
    }
  }, []);

  return (
    <div className="border-b border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
      {/* Top row: back + filename + metadata */}
      <div className="flex items-center gap-4 px-4 py-2.5">
        <button
          onClick={onBack}
          className="rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={() =>
              copy(
                titleAndCommand,
                resume ? "Copied title and command" : "Copied title",
              )
            }
            title={`Click to copy:\n${titleAndCommand}`}
            className="min-w-0 cursor-pointer truncate rounded px-1 text-left text-sm font-medium text-gray-900 transition-colors hover:bg-gray-100 dark:text-gray-100 dark:hover:bg-gray-800"
          >
            {title}
          </button>
          {revealCommand && (
            <button
              type="button"
              onClick={() =>
                copy(revealCommand, "Copied — run it in a terminal")
              }
              aria-label="Copy command to show the session file in its folder"
              title={`Copy command to show the session file in its folder:\n${revealCommand}`}
              className="shrink-0 cursor-pointer rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:text-gray-500 dark:hover:bg-gray-800 dark:hover:text-gray-200"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
            </button>
          )}
          {exportLink && (
            <a
              href={exportLink}
              onClick={() =>
                // The page can't tell whether anything handled the link
                showNote("Opening Claude Code — press Enter there to send", 5000)
              }
              aria-label="Export a summary with Claude Code"
              title="Export a summary with Claude Code: opens a terminal with the prompt filled in (needs Claude Code installed on this computer)"
              className="shrink-0 cursor-pointer rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:text-gray-500 dark:hover:bg-gray-800 dark:hover:text-gray-200"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="8" y1="13" x2="16" y2="13" />
                <line x1="8" y1="17" x2="13" y2="17" />
              </svg>
            </a>
          )}
          {note && (
            <span className="shrink-0 text-xs text-green-600 dark:text-green-400">
              {note}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          {live?.canFollow && (
            <LiveToggle
              following={live.following}
              onToggle={() => live.setFollowing(!live.following)}
              lastModified={live.lastModified}
              error={live.error}
            />
          )}
          {session.isSubAgent && (
            <span
              className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
              title={
                session.agentId ? `agentId: ${session.agentId}` : undefined
              }
            >
              Sub-agent{session.agentId ? ` · ${session.agentId}` : ""}
            </span>
          )}
          {session.model && (
            <span className="rounded-full bg-purple-100 px-2 py-0.5 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400">
              {session.model}
            </span>
          )}
          {session.gitBranch && (
            <span className="rounded-full bg-green-100 px-2 py-0.5 text-green-700 dark:bg-green-900/30 dark:text-green-400">
              {session.gitBranch}
            </span>
          )}
          {session.cwd && (
            <span
              className="hidden max-w-[200px] truncate rounded-full bg-gray-100 px-2 py-0.5 sm:inline dark:bg-gray-800"
              title={session.cwd}
            >
              {session.cwd}
            </span>
          )}
          <span>{session.turnCount} rounds</span>
          <span>
            {formatTokens(session.totalInputTokens)} in /{" "}
            {formatTokens(session.totalOutputTokens)} out
          </span>
          {session.startTime && session.endTime && (
            <span>{formatDuration(session.startTime, session.endTime)}</span>
          )}
        </div>

        <button
          type="button"
          onClick={() => settingsRef.current?.showModal()}
          aria-haspopup="dialog"
          aria-label={
            hidesAnything(settings)
              ? "Settings (some messages are hidden)"
              : "Settings"
          }
          title={
            hidesAnything(settings)
              ? "Settings — some messages are hidden"
              : "Settings"
          }
          className="relative shrink-0 cursor-pointer rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          {hidesAnything(settings) && (
            <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-blue-500 ring-2 ring-white dark:ring-gray-900" />
          )}
        </button>
        <SettingsDrawer
          ref={settingsRef}
          settings={settings}
          onChange={onSettingsChange}
        />
      </div>

      {/* Search row */}
      <div className="relative border-t border-gray-100 px-4 py-2 dark:border-gray-800">
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 text-gray-400 dark:text-gray-500"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              pickingRef.current = false;
              onQueryChange(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-expanded={showDropdown && matches.length > 0}
            aria-controls="search-results"
            aria-activedescendant={
              showDropdown && activeMatchIndex < listedCount
                ? `search-result-${activeMatchIndex}`
                : undefined
            }
            onFocus={() => {
              if (matches.length > 0) setShowDropdown(true);
            }}
            placeholder="Search messages..."
            className="min-w-0 flex-1 bg-transparent text-sm text-gray-900 outline-none placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-500"
          />
          {query && (
            <div className="flex items-center gap-1.5">
              {matches.length > 0 && (
                <>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {activeMatchIndex + 1}/{matches.length}
                    {matchesTruncated && "+"}
                  </span>
                  <button
                    onClick={() => step("prev")}
                    className="rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-300"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="18 15 12 9 6 15" />
                    </svg>
                  </button>
                  <button
                    onClick={() => step("next")}
                    className="rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-300"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>
                </>
              )}
              {matches.length === 0 && (
                <span className="text-xs text-gray-400 dark:text-gray-500">
                  No results
                </span>
              )}
              <button
                onClick={() => onQueryChange("")}
                className="rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-300"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          )}
        </div>

        {/* Search results dropdown */}
        {showDropdown && matches.length > 0 && (
          <div
            ref={dropdownRef}
            id="search-results"
            role="listbox"
            onKeyDown={handleListKeyDown}
            className="absolute left-0 right-0 top-full z-30 max-h-64 overflow-y-auto border-t border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900"
          >
            {matches.slice(0, MAX_LISTED).map((match, i) => (
              <button
                key={i}
                ref={i === activeMatchIndex ? activeRowRef : undefined}
                id={`search-result-${i}`}
                role="option"
                aria-selected={i === activeMatchIndex}
                onClick={() => pick(i)}
                className={`flex w-full scroll-my-1 items-start gap-3 px-4 py-2 text-left transition-colors hover:bg-gray-50 dark:hover:bg-gray-800 ${
                  i === activeMatchIndex ? "bg-blue-50 dark:bg-blue-900/20" : ""
                }`}
              >
                <span
                  className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    match.turn.role === "user"
                      ? "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-400"
                      : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400"
                  }`}
                >
                  {match.label}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs text-gray-700 dark:text-gray-300">
                    {match.snippet.before}
                    <mark className="rounded bg-yellow-200 px-0.5 text-yellow-900 dark:bg-yellow-700/50 dark:text-yellow-200">
                      {match.snippet.match}
                    </mark>
                    {match.snippet.after}
                  </p>
                  <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-600">
                    {formatTimestamp(match.turn.timestamp)}
                  </p>
                </div>
              </button>
            ))}
            {matches.length > MAX_LISTED && (
              <p className="px-4 py-2 text-[11px] text-gray-400 dark:text-gray-500">
                Showing the first {MAX_LISTED} matches. Press Enter to step
                through all of them.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
