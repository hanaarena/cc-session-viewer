import { useId, type Ref } from "react";
import type { DisplaySettings } from "@/lib/display-settings";

interface SettingsDrawerProps {
  /** Open it with `showModal()` */
  ref: Ref<HTMLDialogElement>;
  settings: DisplaySettings;
  onChange: (settings: DisplaySettings) => void;
}

/** Settings panel that slides in from the right. Changes apply immediately. */
export function SettingsDrawer({ ref, settings, onChange }: SettingsDrawerProps) {
  const titleId = useId();

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClick={(e) => {
        // The content fills the dialog, so this is a click on the backdrop
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-80 max-w-[85vw] translate-x-full border-l border-gray-200 bg-white text-gray-900 shadow-xl transition-[translate,display,overlay] transition-discrete duration-200 backdrop:bg-black/20 open:translate-x-0 motion-reduce:transition-none dark:border-gray-800 dark:bg-gray-900 dark:text-gray-100 dark:backdrop:bg-black/50 starting:open:translate-x-full"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3 dark:border-gray-800">
          <h2 id={titleId} className="text-sm font-medium">
            Settings
          </h2>
          <button
            type="button"
            onClick={(e) => e.currentTarget.closest("dialog")?.close()}
            aria-label="Close settings"
            title="Close"
            className="cursor-pointer rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:text-gray-500 dark:hover:bg-gray-800 dark:hover:text-gray-200"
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
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Messages
          </h3>
          <div className="space-y-4">
            <SettingSwitch
              label="Hide progress messages"
              description="Notes the AI writes between tool calls. The tool calls stay."
              // Progress notes aren't final answers, so the other one covers it
              checked={settings.hideProgress || settings.aiResponsesOnly}
              disabled={settings.aiResponsesOnly}
              onChange={(hideProgress) => onChange({ ...settings, hideProgress })}
            />
            <SettingSwitch
              label="AI responses only"
              description="Final answers only: no user messages, commands, progress, thinking or tool calls."
              checked={settings.aiResponsesOnly}
              onChange={(aiResponsesOnly) =>
                onChange({ ...settings, aiResponsesOnly })
              }
            />
          </div>
        </div>
      </div>
    </dialog>
  );
}

function SettingSwitch({
  label,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const descriptionId = useId();

  return (
    <label
      className={`flex items-start justify-between gap-4 ${
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
      }`}
    >
      <span className="min-w-0">
        <span className="block text-sm">{label}</span>
        <span
          id={descriptionId}
          className="mt-0.5 block text-xs leading-relaxed text-gray-500 dark:text-gray-400"
        >
          {description}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        aria-describedby={descriptionId}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="relative mt-0.5 h-5 w-9 shrink-0 cursor-[inherit] appearance-none rounded-full bg-gray-300 transition-colors before:absolute before:top-0.5 before:left-0.5 before:h-4 before:w-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-blue-600 checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-gray-700 dark:checked:bg-blue-500"
      />
    </label>
  );
}
