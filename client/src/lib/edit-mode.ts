import { useSyncExternalStore } from "react";

/** Edit mode lasts for this browser tab, so it carries across pages and reloads. */
const KEY = "tacw-editing";
const EVENT = "tacw-editing";
const isOn = () => sessionStorage.getItem(KEY) === "1";

export function startEditing() {
  sessionStorage.setItem(KEY, "1");
  window.dispatchEvent(new Event(EVENT));
}
export function stopEditing() {
  sessionStorage.removeItem(KEY);
  window.dispatchEvent(new Event(EVENT));
}
export const useEditing = () =>
  useSyncExternalStore((changed) => {
    window.addEventListener(EVENT, changed);
    return () => window.removeEventListener(EVENT, changed);
  }, isOn);
