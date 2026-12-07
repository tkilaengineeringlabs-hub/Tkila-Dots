import { useSyncExternalStore } from 'react';
import { en, type TranslationKey } from './en';
import { es } from './es';

export type Language = 'es' | 'en';
export const languageStorageKey = 'tkila-language';
const catalogs: Record<Language, Record<TranslationKey, string>> = { en, es };
const listeners = new Set<() => void>();
export function detectLanguage(
  saved: string | null,
  browserLanguage: string,
): Language {
  if (saved === 'es' || saved === 'en') return saved;
  return browserLanguage.toLowerCase().startsWith('es') ? 'es' : 'en';
}
function initialLanguage(): Language {
  let saved: string | null = null;
  try {
    saved = globalThis.localStorage?.getItem(languageStorageKey) ?? null;
  } catch {
    /* Storage may be disabled. */
  }
  return detectLanguage(
    saved,
    typeof navigator === 'undefined' ? 'en' : navigator.language,
  );
}
let language = initialLanguage();
function updateDocument() {
  if (typeof document !== 'undefined') document.documentElement.lang = language;
}
updateDocument();
export function getLanguage(): Language {
  return language;
}
export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function setLanguage(next: Language) {
  if (!Object.hasOwn(catalogs, next)) return;
  try {
    globalThis.localStorage?.setItem(languageStorageKey, next);
  } catch {
    /* Keep the UI usable without storage. */
  }
  language = next;
  updateDocument();
  listeners.forEach((listener) => listener());
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== languageStorageKey) return;
    language = detectLanguage(event.newValue, navigator.language);
    updateDocument();
    listeners.forEach((listener) => listener());
  });
}
export function useLanguage() {
  return useSyncExternalStore(
    subscribeLanguage,
    getLanguage,
    () => 'en' as Language,
  );
}
export function t(
  key: TranslationKey,
  values: Record<string, string | number> = {},
): string {
  return catalogs[language][key].replace(
    /\{\{(\w+)\}\}/g,
    (match, name: string) => String(values[name] ?? match),
  );
}
// Stored UI notices can outlive a language switch. Only known application text
// is localized here; arbitrary user/model content must never pass through this.
export function localizeNotice(message: string | undefined | null): string {
  if (!message) return '';
  const authorization = message.match(/^Authorize ([a-z_]+): (.+)$/s);
  if (authorization)
    return t('abilities.authorize', {
      tool: authorization[1],
      input: authorization[2],
    });
  const googleFailure = message.match(
    /^Google request failed \(HTTP (\d+)\)\.$/,
  );
  if (googleFailure)
    return t('approvals.error.http', { status: googleFailure[1] });
  const request = message.match(/^Request failed \((\d+)\)\.$/);
  if (request) return t('errors.requestFailed', { status: request[1] });
  const repeat = message.match(
    /^Repeats every ([\d.]+) minutes after a successful run\.$/,
  );
  if (repeat) return t('activity.repeat', { count: repeat[1] });
  for (const key of Object.keys(en) as TranslationKey[]) {
    if (en[key] === message || es[key] === message) return t(key);
  }
  return message;
}
export function formatDate(
  value: number,
  options?: Intl.DateTimeFormatOptions,
) {
  return new Intl.DateTimeFormat(language, options).format(value);
}

/** Translate protocol enums only at the display boundary. */
export function localizedStatus(value: string): string {
  const key = `status.${value}` as TranslationKey;
  return key in en ? t(key) : value.replaceAll('_', ' ');
}
const computerActions: Record<string, TranslationKey> = {
  navigate: 'computer.opening',
  snapshot: 'computer.inspecting',
  read: 'computer.readingPage',
  screenshot: 'computer.viewing',
  click: 'computer.clicking',
  type: 'computer.typing',
  key: 'computer.usingKeyboard',
  scroll: 'computer.scrolling',
  files_write: 'computer.savingFile',
  files_read: 'computer.readingFile',
  files_list: 'computer.listingFiles',
  exec: 'computer.runningCommand',
  human_click: 'computer.click',
  human_type: 'computer.type',
  human_key: 'computer.pressKey',
  human_scroll: 'computer.scrolling',
  start: 'computer.actionStart',
  stop: 'computer.actionStop',
  permissions: 'computer.actionPermissions',
  take_control: 'computer.actionTakeControl',
  return_control: 'computer.returnControl',
  take: 'computer.actionTakeControl',
  release: 'computer.returnControl',
};
export function computerActionLabel(action: string): string {
  const key = computerActions[action];
  return key ? t(key) : action.replaceAll('_', ' ');
}
