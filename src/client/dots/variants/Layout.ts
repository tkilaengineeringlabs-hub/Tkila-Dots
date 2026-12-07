import type { SpeciesDefinition, Anchor } from '../species/types';
import type { CharacterVariant, Family, VariantId } from './catalog';
const anchor = (
  x: number,
  y: number,
  scaleX = 0.91,
  scaleY = scaleX,
): Anchor => ({ x, y, scaleX, scaleY });
const families: Record<
  Family,
  { faceY: number; headY: number; neckY: number }
> = {
  blob: { faceY: 100, headY: 82, neckY: 142 },
  sprout: { faceY: 123, headY: 108, neckY: 157 },
};
const overrides: Partial<
  Record<VariantId, Partial<(typeof families)['blob']>>
> = { sprout: { faceY: 130, headY: 120 }, bloom: { faceY: 130, headY: 120 } };
/** Feature anchors follow each family/variant rather than the shared feature geometry. */
export function variantLayout(
  v: CharacterVariant,
  definition: SpeciesDefinition,
) {
  const layout = { ...families[v.family], ...overrides[v.id] },
    face = anchor(100, layout.faceY);
  return {
    face,
    anchors: {
      ...definition.anchors,
      face,
      head: anchor(100, layout.headY),
      ears: anchor(100, layout.faceY, 1.02, 0.94),
      neck: anchor(100, layout.neckY, 0.88),
    },
  };
}
