# Visual Dot creator

The six-step creator (species → customization → identity → purpose → capabilities → review) and editor use `src/client/dots/DotCreator.tsx`. Both save through the existing POST `/api/dots` and PUT `/api/dots/:id` endpoints. App inserts/replaces the returned Dot immediately and opens it; normal workspace refresh remains in place.

## Stored data and compatibility

`src/shared/dot-appearance.ts` defines the validated appearance: `species`, `primaryColor` (any six-digit hex), nullable `secondaryColor`, `eyes`, `mouth`, nullable `accessory` and nullable `detail`, plus `traits` (antenna/horns/wings booleans). Traits default to enabled for compatibility; species metadata only offers the relevant toggles. SQLite continues to use the existing three nullable TEXT columns, `appearance` and `personality` as JSON, and `purpose` as plain text. No SVG or image data is stored. The existing transactional save includes these fields. Old API requests omit these fields and preserve customization on updates. Previous appearance payloads using `body: classic` and `bodyColor` are still accepted and normalized to Blob and primaryColor. Existing stored JSON is interpreted on read and uses the canonical format on the next save; no new schema migration or data rewrite is required. Old rows and invalid/unknown saved pieces fall back independently to `DEFAULT_DOT_APPEARANCE`; migration never rewrites their instructions, names, permissions or conversations.

Personality stores `{ preset, custom }`; presets generate useful canonical instructions independent of interface language. Purpose is user content (including explicitly selected shortcuts) and never changes with language. Manual instruction editing overrides generated instructions. An appearance-only edit of a legacy Dot preserves its exact instructions and leaves personality/purpose unset.

## Extend assets

`DotAvatar.tsx` renders an original SVG in a square 200×200 viewBox. Eight independent species components live under `species/`: Blob, Cat, Bot, Sprout, Jelly, Fuzz, Star and Dragon. A typed registry defines each face placement and accessory slots: face, head, ears, neck and back. Mouth can have a separate anchor (Dragon uses its muzzle). Features live under `avatar/`: Eyes, Mouths, Details and Accessories. Backpacks render behind the species. Gradients have per-instance React useId IDs, avoiding collisions across avatars. Palette colors are editor shortcuts, not a storage restriction. Face marks choose a contrasting color for dark bodies.

To add a species: extend `speciesIds`, create a component receiving SpeciesProps, register it and its face/slot anchors in `species/index.ts`, and add `creator.species.<id>` translations. The species picker automatically includes it. Every species uses the selected colors, with no species/color association.

To add eyes: add an ID to `eyeIds` in the shared schema, add a small component to `avatar/Eyes.tsx` (or import it from its own file), register it in `eyes`, and add `creator.piece.<id>` translations in EN/ES. The editor automatically offers it.

To add an accessory: similarly extend `accessoryIds`, add/register the renderer and its slot (optionally behind the body) in `avatar/Accessories.tsx`, and add the translation. No database migration is needed. Keep pieces within the viewBox and avoid external assets.

`DotAvatar` exposes `state` with idle/thinking/working/speaking/happy/error/sleeping (plus the previous success alias). The SVG emits `data-state` for future animations. Only subtle idle breathing, occasional blinking and hover motion are implemented; CSS disables them for prefers-reduced-motion. Size is independent of the viewBox; previews do not animate unless requested.

## Real capabilities

Research and memory reuse the actual existing per-Dot flags and remain subject to global settings. Space access and default destination, Learning container and Skill delivery reuse existing configuration. Computer/browser/files/shell have their own per-Dot permissions, provision/lifecycle and owner takeover rules. They remain in the existing Computer panel after creation to preserve those workflows; the creator explicitly explains this. No new tools, runtime settings or model-language instructions were introduced.

## Validation limitations

Automated tests cover API create/edit, invalid appearance rejection, database reopen, legacy migration, older-client updates, canonical personality instructions, all species/accessory combinations, eye and mouth options, unique gradient IDs, language labels and reduced-motion/theme tokens. Static SVG contact sheets were rendered with Quick Look and visually reviewed for silhouettes and accessory placement. The Nubi / Mimo iteration additionally uses isolated headless Chrome validation, described below.

## Base-character art direction

Client-only `defaults.ts` defines Nubi, Luna, Bit, Mimo, Jelly, Kumo, Stella and Rex presets. The species picker renders these presets independently of the currently edited appearance. Choosing a different base loads its palette and expression; selecting the same base while editing preserves the owner's customization. New Dot creation begins with Nubi's preset. Saved appearances and backend defaults are not rewritten.

Each species uses the local `Material.tsx` gradients (radial volume, edge shade, accent and metallic surface) with unique IDs. `Faces.tsx` supplies species-specific interpretations of existing eye/mouth IDs, registered in `species/index.ts`; all other expression choices continue through the common registries. Custom colors remain supported, including the secondary accents. These changes do not modify prompts, tools, agents or server logic.

## Nubi / Mimo variants

Creation now starts with Nubi (`blob`) or Mimo (`sprout`), followed by eight real SVG previews for that family. Other species keep their existing renderers and can still be edited. `appearance.variant` is an optional validated ID; old records omit it and use the family's base geometry without rewriting their colors or customization. The existing JSON persistence handles the extra field; this iteration makes no server-file or SQLite-schema changes.

`dots/variants/catalog.ts` supplies the sixteen palettes, poses, materials, expressions and head-feature IDs. `Nubi.tsx` and `Mimo.tsx` provide separate anatomies; `Vegetation.tsx`, `Atmosphere.tsx` and `Face.tsx` render the variant layers. `Surface.tsx` creates instance-safe gradients/filters and `Layout.ts` supplies feature/accessory anchors. User-selected eye/mouth options continue through the existing registries; the variant's default expression is rendered when its corresponding option is selected. All SVGs use the existing reduced-motion and animation styles.

Validation for this iteration includes sixteen API create/edit/reopen tests in temporary SQLite, old-appearance compatibility, and a headless Chrome click-through of family/variant/color/eyes/mouth/accessory creation and editing. Browser save responses use an isolated fixture to avoid changing the owner's real database; the separate API tests exercise actual SQLite persistence. Desktop/mobile screenshots were visually reviewed against the supplied lineup.
