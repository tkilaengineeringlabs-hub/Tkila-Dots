import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';
export const themeStorageKey = 'tkila-theme';
const listeners = new Set<() => void>();
const systemTheme =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : undefined;
let followsSystem = true;
export function detectTheme(saved: string | null, prefersDark: boolean): Theme {
  return saved === 'light' || saved === 'dark'
    ? saved
    : prefersDark
      ? 'dark'
      : 'light';
}
function initialTheme(): Theme {
  let saved: string | null = null;
  try {
    saved = globalThis.localStorage?.getItem(themeStorageKey) ?? null;
  } catch {
    /* Storage may be disabled. */
  }
  followsSystem = saved !== 'light' && saved !== 'dark';
  return detectTheme(saved, systemTheme?.matches ?? false);
}
let theme = initialTheme();
function applyTheme() {
  if (typeof document !== 'undefined')
    document.documentElement.dataset.theme = theme;
}
applyTheme();
function notify() {
  applyTheme();
  listeners.forEach((listener) => listener());
}
export function getTheme(): Theme {
  return theme;
}
export function setTheme(next: Theme) {
  if (next !== 'light' && next !== 'dark') return;
  followsSystem = false;
  try {
    globalThis.localStorage?.setItem(themeStorageKey, next);
  } catch {
    /* Keep switching usable without storage. */
  }
  theme = next;
  notify();
}
export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useTheme() {
  return useSyncExternalStore(subscribeTheme, getTheme, getTheme);
}
systemTheme?.addEventListener('change', (event) => {
  if (!followsSystem) return;
  theme = detectTheme(null, event.matches);
  notify();
});
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== themeStorageKey && event.key !== null) return;
    let saved: string | null = event.newValue;
    if (event.key === null) saved = null;
    followsSystem = saved !== 'light' && saved !== 'dark';
    theme = detectTheme(saved, systemTheme?.matches ?? false);
    notify();
  });
}
