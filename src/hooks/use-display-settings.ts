import { useCallback, useState } from "react"
import { parseDisplaySettings, type DisplaySettings } from "@/lib/display-settings"

const STORAGE_KEY = "display-settings"

function load(): DisplaySettings {
  try {
    return parseDisplaySettings(localStorage.getItem(STORAGE_KEY))
  } catch {
    // storage blocked by the browser
    return parseDisplaySettings(null)
  }
}

/** Display settings, remembered in this browser. */
export function useDisplaySettings(): [
  DisplaySettings,
  (settings: DisplaySettings) => void,
] {
  const [settings, setSettings] = useState(load)
  const update = useCallback((next: DisplaySettings) => {
    setSettings(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // storage blocked or full: the setting lasts until the page closes
    }
  }, [])
  return [settings, update]
}
