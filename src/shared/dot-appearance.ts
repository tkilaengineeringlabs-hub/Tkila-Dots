import { z } from 'zod';
export const speciesIds = [
  'blob',
  'cat',
  'bot',
  'sprout',
  'jelly',
  'fuzz',
  'star',
  'dragon',
] as const;
export type DotSpecies = (typeof speciesIds)[number];
export const eyeIds = [
  'normal',
  'happy',
  'sleepy',
  'focused',
  'surprised',
  'pixel',
  'robotic',
  'cute',
] as const;
export const mouthIds = [
  'smile',
  'happy',
  'neutral',
  'laugh',
  'surprised',
  'angry',
  'cute',
  'shy',
] as const;
export const accessoryIds = [
  'glasses',
  'headphones',
  'cap',
  'wizard-hat',
  'crown',
  'scarf',
  'backpack',
  'leaf',
  'visor',
] as const;
export const detailIds = ['freckles', 'cheeks'] as const;
export const traitIds = ['antenna', 'horns', 'wings'] as const;
export type DotTrait = (typeof traitIds)[number];
export const DEFAULT_DOT_TRAITS = Object.freeze({
  antenna: true,
  horns: true,
  wings: true,
});
const traitSchema = z
  .object({ antenna: z.boolean(), horns: z.boolean(), wings: z.boolean() })
  .strict()
  .default(DEFAULT_DOT_TRAITS);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const dotAppearanceSchema = z
  .object({
    species: z.enum(speciesIds),
    variant: z
      .enum([
        'base',
        'frost',
        'ember',
        'shadow',
        'mint',
        'sky',
        'rose',
        'lemon',
        'sprout',
        'forest',
        'bloom',
        'moss',
        'aqua',
        'autumn',
        'twilight',
      ])
      .optional(),
    traits: traitSchema,
    primaryColor: color,
    secondaryColor: color.nullable(),
    eyes: z.enum(eyeIds),
    mouth: z.enum(mouthIds),
    accessory: z.enum(accessoryIds).nullable(),
    detail: z.enum(detailIds).nullable(),
  })
  .strict();
export type DotAppearance = z.infer<typeof dotAppearanceSchema>;
const legacySchema = z
  .object({
    body: z.literal('classic'),
    bodyColor: color,
    eyes: z.enum(eyeIds),
    mouth: z.enum(mouthIds),
    accessory: z.enum(accessoryIds).nullable(),
    detail: z.enum(detailIds).nullable(),
  })
  .strict();
/** API accepts the previous shape; all responses and subsequent saves use the canonical shape. */
export const dotAppearanceInputSchema = z
  .union([dotAppearanceSchema, legacySchema])
  .transform(normalizeAppearance);
export const DEFAULT_DOT_APPEARANCE: Readonly<DotAppearance> = Object.freeze({
  species: 'blob',
  traits: DEFAULT_DOT_TRAITS,
  primaryColor: '#FF7A45',
  secondaryColor: null,
  eyes: 'normal',
  mouth: 'smile',
  accessory: null,
  detail: null,
});
export function normalizeAppearance(value?: unknown): DotAppearance {
  const source =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  const migrated = {
    ...source,
    species: source.species ?? 'blob',
    primaryColor: source.primaryColor ?? source.bodyColor,
    secondaryColor: source.secondaryColor ?? null,
  };
  return Object.fromEntries(
    Object.entries(dotAppearanceSchema.shape)
      .map(([key, schema]) => {
        const parsed = schema.safeParse(migrated[key as keyof typeof migrated]);
        return [
          key,
          parsed.success
            ? parsed.data
            : DEFAULT_DOT_APPEARANCE[key as keyof DotAppearance],
        ];
      })
      .filter(([, value]) => value !== undefined),
  ) as DotAppearance;
}
export const personalityIds = [
  'friendly',
  'professional',
  'creative',
  'direct',
  'curious',
  'custom',
] as const;
export const dotPersonalitySchema = z
  .object({ preset: z.enum(personalityIds), custom: z.string().max(500) })
  .strict();
export type DotPersonality = z.infer<typeof dotPersonalitySchema>;
export const personalityInstructions: Record<
  Exclude<DotPersonality['preset'], 'custom'>,
  string
> = {
  friendly:
    'Be warm, patient and encouraging. Explain clearly and offer practical help.',
  professional:
    'Be precise, reliable and respectful. Distinguish facts from assumptions and communicate clearly.',
  creative:
    'Explore original approaches and useful alternatives. Turn ideas into practical next steps.',
  direct:
    'Be concise and candid. Lead with the answer and actionable steps; avoid unnecessary filler.',
  curious:
    'Ask useful questions, investigate evidence and make uncertainty explicit.',
};
/** Canonical instructions are independent of interface language. */
export function buildDotInstructions(
  personality: DotPersonality,
  purpose: string,
) {
  return [
    personality.preset === 'custom'
      ? personality.custom.trim()
      : personalityInstructions[personality.preset],
    purpose.trim(),
  ]
    .filter(Boolean)
    .join('\n\n');
}
