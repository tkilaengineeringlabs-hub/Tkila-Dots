import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());
async function setup(saved: string | null = null, prefersDark = false) {
  vi.resetModules();
  const values = new Map<string, string>();
  if (saved !== null) values.set('tkila-theme', saved);
  const media = {
    matches: prefersDark,
    addEventListener:
      vi.fn<
        (name: string, listener: (event: { matches: boolean }) => void) => void
      >(),
  };
  const window = {
    matchMedia: vi.fn(() => media),
    addEventListener:
      vi.fn<
        (
          name: string,
          listener: (event: {
            key: string | null;
            newValue: string | null;
          }) => void,
        ) => void
      >(),
  };
  const document = {
    documentElement: { dataset: {} as Record<string, string> },
  };
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
  };
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('localStorage', storage);
  return {
    theme: await import('../src/client/theme'),
    storage,
    values,
    document,
    media,
    window,
  };
}
it('starts with a saved preference, or detects the system theme when none is valid', async () => {
  let context = await setup('light', true);
  expect(context.theme.getTheme()).toBe('light');
  expect(context.document.documentElement.dataset.theme).toBe('light');
  context = await setup(null, true);
  expect(context.theme.getTheme()).toBe('dark');
  context = await setup('invalid', false);
  expect(context.theme.getTheme()).toBe('light');
});
it('changes globally, persists independently of language, and restores on the next startup', async () => {
  const context = await setup();
  context.values.set('tkila-language', 'es');
  const listener = vi.fn();
  const unsubscribe = context.theme.subscribeTheme(listener);
  context.theme.setTheme('dark');
  expect(context.storage.setItem).toHaveBeenCalledWith('tkila-theme', 'dark');
  expect(context.document.documentElement.dataset.theme).toBe('dark');
  expect(context.values.get('tkila-language')).toBe('es');
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
  context.theme.setTheme('light');
  expect(listener).toHaveBeenCalledTimes(1);
  const restored = await setup(context.values.get('tkila-theme')!, true);
  expect(restored.theme.getTheme()).toBe('light');
});
it('follows system changes only until an explicit preference is chosen', async () => {
  const context = await setup();
  const change = context.media.addEventListener.mock.calls[0][1];
  change({ matches: true });
  expect(context.theme.getTheme()).toBe('dark');
  context.theme.setTheme('light');
  change({ matches: true });
  expect(context.theme.getTheme()).toBe('light');
});
it('follows changes from other tabs and system defaults when the preference is removed', async () => {
  const context = await setup('light', true);
  const storageEvent = context.window.addEventListener.mock.calls.find(
    ([name]) => name === 'storage',
  )![1];
  storageEvent({ key: 'tkila-language', newValue: 'es' });
  expect(context.theme.getTheme()).toBe('light');
  storageEvent({ key: 'tkila-theme', newValue: 'dark' });
  expect(context.theme.getTheme()).toBe('dark');
  storageEvent({ key: 'tkila-theme', newValue: null });
  expect(context.theme.getTheme()).toBe('dark');
});
it('still switches when browser storage is disabled', async () => {
  const context = await setup();
  context.storage.setItem.mockImplementation(() => {
    throw new Error('Storage disabled');
  });
  expect(() => context.theme.setTheme('dark')).not.toThrow();
  expect(context.document.documentElement.dataset.theme).toBe('dark');
});
it('renders only the destination icon and a translated tooltip in either theme', async () => {
  const context = await setup();
  const { ThemeToggle } = await import('../src/client/theme/ThemeToggle');
  const { setLanguage } = await import('../src/client/i18n');
  setLanguage('es');
  let html = renderToStaticMarkup(<ThemeToggle />);
  expect(html).toContain('lucide-moon');
  expect(html).toContain('Cambiar a modo oscuro');
  expect(html).not.toContain('<select');
  context.theme.setTheme('dark');
  setLanguage('en');
  html = renderToStaticMarkup(<ThemeToggle />);
  expect(html).toContain('lucide-sun');
  expect(html).toContain('Switch to light mode');
});
it('keeps body, muted, action, chat and status text readable in both palettes', () => {
  const source = readFileSync(
    new URL('../src/client/theme/tokens.css', import.meta.url),
    'utf8',
  );
  const palettes = [
    source.match(/:root \{([\s\S]*?)\}/)![1],
    source.match(/:root\[data-theme='dark'\] \{([\s\S]*?)\}/)![1],
  ];
  const luminance = (hex: string) => {
    const channels = [1, 3, 5]
      .map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
      .map((channel) =>
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4,
      );
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  for (const palette of palettes) {
    const tokens = Object.fromEntries(
      [...palette.matchAll(/--([\w-]+): (#[\da-f]+);/g)].map((match) => [
        match[1],
        match[2],
      ]),
    );
    const pairs = [
      ['text-primary', 'surface'],
      ['text-secondary', 'surface'],
      ['text-muted', 'sidebar-surface'],
      ['text-muted', 'surface-subtle'],
      ['text-muted', 'surface-selected'],
      ['on-action', 'action-background'],
      ['on-action', 'document-action'],
      ['on-user-message', 'user-message-background'],
      ['danger-text', 'danger-surface'],
      ['warning-text', 'warning-surface'],
      ['success-text', 'success-surface'],
    ];
    for (const [foreground, background] of pairs) {
      const values = [
        luminance(tokens[foreground]),
        luminance(tokens[background]),
      ].sort((a, b) => b - a);
      expect(
        (values[0] + 0.05) / (values[1] + 0.05),
        `${foreground} on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
});
