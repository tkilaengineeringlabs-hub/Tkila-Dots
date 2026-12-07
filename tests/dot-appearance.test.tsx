import { createElement } from 'react';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_DOT_APPEARANCE,
  normalizeAppearance,
  dotAppearanceSchema,
  buildDotInstructions,
  eyeIds,
  accessoryIds,
  speciesIds,
  mouthIds,
  dotAppearanceInputSchema,
  DEFAULT_DOT_TRAITS,
} from '../src/shared/dot-appearance';
import { WorkspaceStore } from '../src/server/workspace';
import { workspaceRoutes } from '../src/server/workspace-routes';
import type { Platform } from '../src/server/platform';
import type { VoiceService } from '../src/server/voice';
import { DotAvatar } from '../src/client/dots/DotAvatar';
import { AppearanceEditor } from '../src/client/dots/AppearanceEditor';
import { species } from '../src/client/dots/species';
import { SpeciesSelector } from '../src/client/dots/SpeciesSelector';
import { setLanguage } from '../src/client/i18n';
afterEach(() => setLanguage('en'));
it('falls back per piece, accepts arbitrary hex colors and rejects injected colors', () => {
  expect(normalizeAppearance()).toEqual(DEFAULT_DOT_APPEARANCE);
  expect(
    normalizeAppearance({ eyes: 'unknown', primaryColor: '#123abc' }),
  ).toEqual({ ...DEFAULT_DOT_APPEARANCE, primaryColor: '#123abc' });
  expect(
    dotAppearanceSchema.safeParse({
      ...DEFAULT_DOT_APPEARANCE,
      primaryColor: 'url(https://example.com)',
    }).success,
  ).toBe(false);
});
it('persists creation and editing through existing API, reloads and preserves old requests', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-avatar-'));
  const path = join(dir, 'workspace.sqlite');
  let store = new WorkspaceStore(path, 'owner');
  try {
    const platform = {
      workspace: store,
      setup: () => ({ missing: [] }),
    } as unknown as Platform;
    const app = workspaceRoutes(platform, {} as VoiceService);
    const spaceId = store.spaces()[0].id;
    const appearance = {
      ...DEFAULT_DOT_APPEARANCE,
      species: 'dragon',
      traits: { antenna: false, horns: false, wings: true },
      secondaryColor: '#DACB9C',
      primaryColor: '#519BE9',
      eyes: 'happy',
      mouth: 'happy',
      accessory: 'glasses',
      detail: 'freckles',
    };
    const personality = { preset: 'curious', custom: '' } as const;
    const instructions = buildDotInstructions(
      personality,
      'Research astronomy',
    );
    const request = {
      spaceId,
      name: 'Orbit',
      instructions,
      researchAllowed: true,
      memoryAllowed: false,
      appearance,
      personality,
      purpose: 'Research astronomy',
    };
    const created = await app.request('/dots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    expect(created.status).toBe(201);
    const dot = await created.json();
    store.bindThread('kept-thread', dot.id, 'Keep user content');
    const edited = await app.request(`/dots/${dot.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...request,
        appearance: { ...appearance, accessory: 'cap' },
        name: 'Orbit 2',
      }),
    });
    expect(edited.status).toBe(200);
    // Clients predating appearance must not reset customization.
    const oldUpdate = await app.request(`/dots/${dot.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Orbit 3',
        instructions,
        researchAllowed: false,
        memoryAllowed: true,
      }),
    });
    expect(oldUpdate.status).toBe(200);
    const invalid = await app.request('/dots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...request,
        appearance: { ...appearance, eyes: 'invalid' },
      }),
    });
    expect(invalid.status).toBe(400);
    store.close();
    store = new WorkspaceStore(path, 'owner');
    expect(store.dot(dot.id)).toMatchObject({
      name: 'Orbit 3',
      appearance: { ...appearance, accessory: 'cap' },
      personality,
      purpose: 'Research astronomy',
      instructions,
      researchAllowed: false,
      memoryAllowed: true,
    });
    expect(store.requireThread('kept-thread').title).toBe('Keep user content');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it('safely migrates legacy rows and keeps instructions and ownership untouched', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-legacy-'));
  const path = join(dir, 'workspace.sqlite');
  try {
    const legacy = new DatabaseSync(path);
    legacy.exec(
      "CREATE TABLE spaces(id TEXT PRIMARY KEY,name TEXT,description TEXT,createdAt INTEGER); CREATE TABLE dots(id TEXT PRIMARY KEY,spaceId TEXT,name TEXT,instructions TEXT,researchAllowed INTEGER,memoryAllowed INTEGER,createdAt INTEGER); INSERT INTO spaces VALUES('s','User space','',1); INSERT INTO dots VALUES('d','s','Old Dot','User instructions exactly',1,0,1);",
    );
    legacy.close();
    const store = new WorkspaceStore(path, 'owner');
    expect(store.dot('d')).toMatchObject({
      appearance: DEFAULT_DOT_APPEARANCE,
      name: 'Old Dot',
      instructions: 'User instructions exactly',
      spaceIds: ['s'],
    });
    store.close();
    const reopened = new WorkspaceStore(path, 'owner');
    expect(reopened.dot('d')?.appearance).toEqual(DEFAULT_DOT_APPEARANCE);
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('renders every modular piece at different sizes and localizes controls without altering avatar data', () => {
  for (const eyes of eyeIds)
    for (const accessory of [null, ...accessoryIds]) {
      const markup = renderToStaticMarkup(
        <DotAvatar
          appearance={{ ...DEFAULT_DOT_APPEARANCE, eyes, accessory }}
          size={30}
          animated
          label="Orbit"
        />,
      );
      expect(markup).toContain('viewBox="0 0 200 200"');
      expect(markup).toContain('aria-label="Orbit"');
      expect(markup).not.toContain('<img');
    }
  setLanguage('es');
  const es = renderToStaticMarkup(
    <AppearanceEditor
      appearance={{ ...DEFAULT_DOT_APPEARANCE }}
      onChange={() => {}}
    />,
  );
  expect(es).toContain('Accesorios');
  setLanguage('en');
  const en = renderToStaticMarkup(
    <AppearanceEditor
      appearance={{ ...DEFAULT_DOT_APPEARANCE }}
      onChange={() => {}}
    />,
  );
  expect(en).toContain('Accessories');
  const css = readFileSync('src/client/dots/dots.css', 'utf8');
  expect(css).toContain('prefers-reduced-motion');
  expect(css).toContain('var(--surface)');
});
it('personality presets produce useful instructions independently of UI language', () => {
  const personality = { preset: 'professional', custom: '' } as const;
  setLanguage('es');
  const es = buildDotInstructions(personality, 'Help with English writing');
  setLanguage('en');
  expect(buildDotInstructions(personality, 'Help with English writing')).toBe(
    es,
  );
  expect(es).toContain('Distinguish facts');
  expect(
    buildDotInstructions(
      { preset: 'custom', custom: 'Ask one question at a time' },
      'Coach me',
    ),
  ).toContain('Ask one question at a time');
});

it('accepts legacy appearance payloads and preserves each selected piece', () => {
  const legacy = {
    body: 'classic',
    bodyColor: '#123456',
    eyes: 'sleepy',
    mouth: 'neutral',
    accessory: 'glasses',
    detail: 'freckles',
  };
  expect(dotAppearanceInputSchema.parse(legacy)).toEqual({
    species: 'blob',
    traits: DEFAULT_DOT_TRAITS,
    primaryColor: '#123456',
    secondaryColor: null,
    eyes: 'sleepy',
    mouth: 'neutral',
    accessory: 'glasses',
    detail: 'freckles',
  });
  expect(normalizeAppearance({ ...legacy, species: 'unknown' }).species).toBe(
    'blob',
  );
});
it('renders all species and accessories using distinct silhouettes and species anchors', () => {
  const silhouettes = speciesIds.map((id) =>
    renderToStaticMarkup(
      createElement(species[id].render, {
        traits: DEFAULT_DOT_TRAITS,
        primary: '#000000',
        paint: '#000',
        shade: '#000',
        highlight: '#000',
        secondary: '#000',
      }),
    ),
  );
  expect(new Set(silhouettes).size).toBe(8);
  expect(species.cat.anchors.ears).not.toEqual(species.star.anchors.ears);
  for (const speciesId of speciesIds) {
    for (const accessory of [null, ...accessoryIds]) {
      const appearance = {
        ...DEFAULT_DOT_APPEARANCE,
        species: speciesId,
        accessory,
        primaryColor: '#FFFFFF',
      };
      const markup = renderToStaticMarkup(
        <DotAvatar appearance={appearance} size={24} />,
      );
      expect(markup).toContain(`data-species="${speciesId}"`);
      expect(markup).not.toContain('NaN');
      expect(markup).not.toContain('undefined');
    }
    for (const mouth of mouthIds)
      expect(
        renderToStaticMarkup(
          <DotAvatar
            appearance={{
              ...DEFAULT_DOT_APPEARANCE,
              species: speciesId,
              mouth,
            }}
            size={240}
          />,
        ),
      ).toContain('<svg');
  }
});
it('uses unique gradient IDs for multiple avatars and provides all species cards', () => {
  const markup = renderToStaticMarkup(
    <>
      <DotAvatar />
      <DotAvatar />
    </>,
  );
  const ids = [...markup.matchAll(/id="([^"]+)"/g)].map((match) => match[1]);
  expect(new Set(ids).size).toBe(ids.length);
  setLanguage('es');
  const cards = renderToStaticMarkup(
    <SpeciesSelector
      appearance={{ ...DEFAULT_DOT_APPEARANCE }}
      onSelect={() => {}}
    />,
  );
  expect(cards).toContain('Elige tu Dot');
  expect((cards.match(/class="dot-species-card"/g) ?? []).length).toBe(8);
});
it('reads previously persisted classic customization without rewriting database JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-old-appearance-'));
  const path = join(dir, 'workspace.sqlite');
  const appearance = {
    body: 'classic',
    bodyColor: '#C18EFF',
    eyes: 'happy',
    mouth: 'surprised',
    accessory: 'headphones',
    detail: 'cheeks',
  };
  try {
    const db = new DatabaseSync(path);
    db.exec(
      "CREATE TABLE spaces(id TEXT PRIMARY KEY,name TEXT,description TEXT,createdAt INTEGER); CREATE TABLE dots(id TEXT PRIMARY KEY,spaceId TEXT,name TEXT,instructions TEXT,researchAllowed INTEGER,memoryAllowed INTEGER,createdAt INTEGER,appearance TEXT); INSERT INTO spaces VALUES('s','User space','',1);",
    );
    db.prepare('INSERT INTO dots VALUES(?,?,?,?,?,?,?,?)').run(
      'd',
      's',
      'Legacy',
      'Preserve exactly',
      1,
      1,
      1,
      JSON.stringify(appearance),
    );
    db.close();
    const store = new WorkspaceStore(path, 'owner');
    expect(store.dot('d')).toMatchObject({
      instructions: 'Preserve exactly',
      appearance: {
        species: 'blob',
        primaryColor: '#C18EFF',
        eyes: 'happy',
        mouth: 'surprised',
        accessory: 'headphones',
        detail: 'cheeks',
      },
    });
    store.close();
    const check = new DatabaseSync(path);
    expect(
      JSON.parse(
        String(
          check.prepare('SELECT appearance FROM dots WHERE id=?').get('d')
            ?.appearance,
        ),
      ),
    ).toEqual(appearance);
    check.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('allows optional anatomical features without changing other appearance selections', () => {
  for (const id of ['bot', 'fuzz', 'dragon'] as const) {
    const enabled = renderToStaticMarkup(
      <DotAvatar appearance={{ ...DEFAULT_DOT_APPEARANCE, species: id }} />,
    );
    const disabled = renderToStaticMarkup(
      <DotAvatar
        appearance={{
          ...DEFAULT_DOT_APPEARANCE,
          species: id,
          traits: { antenna: false, horns: false, wings: false },
        }}
      />,
    );
    expect(enabled).not.toBe(disabled);
    expect(
      normalizeAppearance({
        ...DEFAULT_DOT_APPEARANCE,
        species: id,
        traits: { antenna: false, horns: false, wings: false },
      }).primaryColor,
    ).toBe(DEFAULT_DOT_APPEARANCE.primaryColor);
  }
});
it('shows independent named art presets even when the edited Dot has a custom color', async () => {
  const { speciesAppearance } = await import('../src/client/dots/defaults');
  const colors = [
    '#FF842E',
    '#292632',
    '#E7E8EF',
    '#77BE3F',
    '#479BF8',
    '#8850CB',
    '#F8CA3F',
    '#D94B39',
  ];
  expect(speciesIds.map((id) => speciesAppearance(id).primaryColor)).toEqual(
    colors,
  );
  expect(speciesAppearance('cat').secondaryColor).toBe('#A255FF');
  expect(speciesAppearance('bot').secondaryColor).toBe('#44E5FF');
  expect(speciesAppearance('dragon').eyes).toBe('focused');
  const original = { ...DEFAULT_DOT_APPEARANCE, primaryColor: '#123456' };
  const markup = renderToStaticMarkup(
    <SpeciesSelector appearance={original} onSelect={() => {}} />,
  );
  for (const name of [
    'Nubi',
    'Luna',
    'Bit',
    'Mimo',
    'Jelly',
    'Kumo',
    'Stella',
    'Rex',
  ])
    expect(markup).toContain(`>${name}</strong>`);
  expect(markup).not.toContain('#123456');
  expect(original.primaryColor).toBe('#123456');
});
