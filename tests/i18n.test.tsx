import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatTranscript } from '../src/client/ChatTranscript';
import { blocks } from '../src/client/editor/slash-commands';
import { en } from '../src/client/i18n/en';
import { es } from '../src/client/i18n/es';
import {
  detectLanguage,
  getLanguage,
  localizeNotice,
  setLanguage,
  subscribeLanguage,
  t,
} from '../src/client/i18n';

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
});
it('uses a valid saved preference before the browser language', () => {
  expect(detectLanguage('en', 'es-MX')).toBe('en');
  expect(detectLanguage('es', 'en-US')).toBe('es');
  expect(detectLanguage(null, 'es-MX')).toBe('es');
  expect(detectLanguage(null, 'ES-es')).toBe('es');
  expect(detectLanguage(null, 'fr-FR')).toBe('en');
  expect(detectLanguage('invalid', 'es')).toBe('es');
});
it('persists changes, updates the document language, and notifies mounted consumers', () => {
  const setItem = vi.fn();
  const document = { documentElement: { lang: 'en' } };
  vi.stubGlobal('localStorage', { setItem });
  vi.stubGlobal('document', document);
  const notify = vi.fn();
  const unsubscribe = subscribeLanguage(notify);
  setLanguage('es');
  expect(setItem).toHaveBeenCalledWith('tkila-language', 'es');
  expect(document.documentElement.lang).toBe('es');
  expect(getLanguage()).toBe('es');
  expect(t('navigation.newChat')).toBe('Nuevo chat');
  expect(notify).toHaveBeenCalledTimes(1);
  unsubscribe();
  setLanguage('en');
  expect(notify).toHaveBeenCalledTimes(1);
});
it('keeps language switching usable when storage is disabled', () => {
  vi.stubGlobal('localStorage', {
    setItem: () => {
      throw new Error('Storage disabled');
    },
  });
  expect(() => setLanguage('es')).not.toThrow();
  expect(t('common.save')).toBe('Guardar');
});
it('keeps every translation and interpolation consistent between catalogs', () => {
  expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    expect(es[key].trim(), key).not.toBe('');
    const tokens = (text: string) =>
      [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();
    expect(tokens(es[key]), key).toEqual(tokens(en[key]));
  }
});
it('updates editor commands and existing notices without rewriting drafts', () => {
  setLanguage('en');
  const notice = t('editor.conflict');
  expect(blocks[0].title).toBe('Text');
  setLanguage('es');
  expect(blocks[0].title).toBe('Texto');
  expect(blocks[1].title).toBe('Encabezado 1');
  expect(localizeNotice(notice)).toBe(es['editor.conflict']);
  expect(t('chat.placeholder', { name: 'My custom Dot' })).toBe(
    'Escribe a My custom Dot…',
  );
});
it('preserves user and model messages while translating call receipts', () => {
  const props = {
    messages: [
      {
        id: 'user',
        role: 'user' as const,
        content: 'Please keep this in English.',
      },
      {
        id: 'assistant',
        role: 'assistant' as const,
        content: 'Claro, este contenido permanece intacto.',
      },
    ],
    calls: [
      {
        id: 'call',
        threadId: 'thread',
        startedAt: 0,
        endedAt: 2000,
        status: 'ended' as const,
        transcript: '',
        error: null,
      },
    ],
  };
  setLanguage('es');
  const spanish = renderToStaticMarkup(<ChatTranscript {...props} />);
  expect(spanish).toContain('Llamada finalizada');
  setLanguage('en');
  const english = renderToStaticMarkup(<ChatTranscript {...props} />);
  expect(english).toContain('Call ended');
  for (const output of [spanish, english]) {
    expect(output).toContain(props.messages[0].content);
    expect(output).toContain(props.messages[1].content);
  }
});
it('restores the persisted language on application startup instead of the browser default', async () => {
  vi.stubGlobal('localStorage', { getItem: () => 'es', setItem: vi.fn() });
  vi.stubGlobal('navigator', { language: 'en-US' });
  const document = { documentElement: { lang: 'en' } };
  vi.stubGlobal('document', document);
  vi.resetModules();
  const restored = await import('../src/client/i18n');
  expect(restored.getLanguage()).toBe('es');
  expect(document.documentElement.lang).toBe('es');
  expect(restored.t('common.save')).toBe('Guardar');
});

it('purpose presets provide useful descriptions in both languages, distinct from skill names', () => {
  for (const catalog of [en, es]) {
    for (const preset of [
      'assistant',
      'coding',
      'research',
      'writing',
      'business',
      'organization',
    ] as const) {
      const description = catalog[`creator.purposeDescription.${preset}`];
      expect(description).not.toBe(catalog[`creator.purpose.${preset}`]);
      expect(description.length).toBeGreaterThan(40);
      expect(description.length).toBeLessThan(1500);
    }
  }
});
