import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DotAvatar } from '../src/client/dots/DotAvatar';
import {
  nubiVariants,
  mimoVariants,
  variantAppearance,
} from '../src/client/dots/variants/catalog';
import {
  FamilySelector,
  VariantSelector,
} from '../src/client/dots/variants/VariantSelector';
import { WorkspaceStore } from '../src/server/workspace';
import { workspaceRoutes } from '../src/server/workspace-routes';
import type { Platform } from '../src/server/platform';
import type { VoiceService } from '../src/server/voice';
import {
  DEFAULT_DOT_APPEARANCE,
  dotAppearanceInputSchema,
} from '../src/shared/dot-appearance';
const variants = [...nubiVariants, ...mimoVariants];
it('renders sixteen distinct variants and previews their own defaults independently of custom colors', () => {
  const markup = variants.map((v) =>
    renderToStaticMarkup(
      <DotAvatar appearance={variantAppearance(v.family, v.id)} size={160} />,
    ),
  );
  expect(new Set(markup).size).toBe(16);
  for (const v of variants)
    expect(
      dotAppearanceInputSchema.parse(variantAppearance(v.family, v.id)).variant,
    ).toBe(v.id);
  const original = {
    ...variantAppearance('blob', 'shadow'),
    primaryColor: '#123456',
  };
  const families = renderToStaticMarkup(
    <FamilySelector appearance={original} onSelect={() => {}} />,
  );
  expect(families.match(/class="dot-species-card"/g)).toHaveLength(2);
  expect(families).toContain('>Nubi</strong>');
  expect(families).toContain('>Mimo</strong>');
  const options = renderToStaticMarkup(
    <VariantSelector appearance={original} onSelect={() => {}} />,
  );
  expect(options.match(/class="dot-species-card"/g)).toHaveLength(8);
  expect(options).not.toContain('#123456');
  expect(
    dotAppearanceInputSchema.parse(DEFAULT_DOT_APPEARANCE),
  ).not.toHaveProperty('variant');
});
it('persists variant IDs and customizations through the existing API and SQLite after reopening', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-variants-'));
  const file = join(dir, 'workspace.sqlite');
  let store = new WorkspaceStore(file, 'owner');
  try {
    const app = workspaceRoutes(
      {
        workspace: store,
        setup: () => ({ missing: [] }),
      } as unknown as Platform,
      {} as VoiceService,
    );
    const spaceId = store.spaces()[0].id;
    const saved: {
      id: string;
      appearance: ReturnType<typeof variantAppearance>;
    }[] = [];
    for (const v of variants) {
      const appearance = variantAppearance(v.family, v.id);
      const result = await app.request('/dots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spaceId,
          name: v.name,
          instructions: 'Keep existing behavior.',
          researchAllowed: true,
          memoryAllowed: true,
          appearance,
        }),
      });
      expect(result.status).toBe(201);
      const dot = await result.json();
      const edited = {
        ...appearance,
        primaryColor: '#123456',
        secondaryColor: '#ABCDEF',
        accessory: 'glasses' as const,
      };
      const update = await app.request(`/dots/${dot.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: v.name,
          instructions: 'Keep existing behavior.',
          researchAllowed: true,
          memoryAllowed: true,
          appearance: edited,
        }),
      });
      expect(update.status).toBe(200);
      saved.push({ id: dot.id, appearance: edited });
    }
    store.close();
    store = new WorkspaceStore(file, 'owner');
    for (const dot of saved)
      expect(store.dot(dot.id)?.appearance).toEqual(dot.appearance);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
