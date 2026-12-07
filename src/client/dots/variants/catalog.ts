import type { DotAppearance } from '../../../shared/dot-appearance';
export type Family = 'blob' | 'sprout';
export type VariantId = NonNullable<DotAppearance['variant']>;
export type HeadFeature =
  | 'none'
  | 'fire'
  | 'mint'
  | 'clouds'
  | 'heart'
  | 'leaves'
  | 'sprouts'
  | 'forest'
  | 'flower'
  | 'moss'
  | 'aqua'
  | 'autumn'
  | 'twilight';
export interface CharacterVariant {
  id: VariantId;
  family: Family;
  name: string;
  primary: string;
  secondary: string;
  material: 'soft' | 'frost' | 'shadow' | 'water' | 'moss' | 'magic';
  head: HeadFeature;
  pose: 'wave' | 'raised' | 'relaxed';
  eyes: DotAppearance['eyes'];
  mouth: DotAppearance['mouth'];
  face:
    | 'glossy'
    | 'winkLeft'
    | 'winkRight'
    | 'closed'
    | 'forest'
    | 'shadow'
    | 'shades'
    | 'sleeping';
  cheeks?: string;
  particles?: 'orbs' | 'bubbles' | 'petals' | 'leaves' | 'stars';
}
export const nubiVariants: readonly CharacterVariant[] = [
  {
    id: 'base',
    family: 'blob',
    name: 'Nubi',
    primary: '#FF7327',
    secondary: '#FFC36B',
    material: 'soft',
    head: 'none',
    pose: 'wave',
    eyes: 'normal',
    mouth: 'happy',
    face: 'glossy',
  },
  {
    id: 'frost',
    family: 'blob',
    name: 'Nubi Frost',
    primary: '#95DFFF',
    secondary: '#E5FBFF',
    material: 'frost',
    head: 'none',
    pose: 'relaxed',
    eyes: 'cute',
    mouth: 'cute',
    face: 'winkLeft',
    cheeks: '#C595EF',
  },
  {
    id: 'ember',
    family: 'blob',
    name: 'Nubi Ember',
    primary: '#FF3828',
    secondary: '#FFD46B',
    material: 'soft',
    head: 'fire',
    pose: 'raised',
    eyes: 'happy',
    mouth: 'happy',
    face: 'closed',
  },
  {
    id: 'shadow',
    family: 'blob',
    name: 'Nubi Shadow',
    primary: '#170F26',
    secondary: '#A735FF',
    material: 'shadow',
    head: 'none',
    pose: 'relaxed',
    eyes: 'happy',
    mouth: 'cute',
    face: 'shadow',
    cheeks: '#75209B',
    particles: 'orbs',
  },
  {
    id: 'mint',
    family: 'blob',
    name: 'Nubi Mint',
    primary: '#48D0AC',
    secondary: '#9AE977',
    material: 'soft',
    head: 'mint',
    pose: 'relaxed',
    eyes: 'normal',
    mouth: 'cute',
    face: 'glossy',
    cheeks: '#78ACA0',
  },
  {
    id: 'sky',
    family: 'blob',
    name: 'Nubi Sky',
    primary: '#2CB8FF',
    secondary: '#B8EEFF',
    material: 'water',
    head: 'clouds',
    pose: 'relaxed',
    eyes: 'normal',
    mouth: 'happy',
    face: 'glossy',
    cheeks: '#7699FF',
  },
  {
    id: 'rose',
    family: 'blob',
    name: 'Nubi Rose',
    primary: '#F878AB',
    secondary: '#FFD5DB',
    material: 'soft',
    head: 'heart',
    pose: 'wave',
    eyes: 'normal',
    mouth: 'smile',
    face: 'winkRight',
    cheeks: '#EB4D88',
  },
  {
    id: 'lemon',
    family: 'blob',
    name: 'Nubi Lemon',
    primary: '#FFC135',
    secondary: '#FFEBA0',
    material: 'soft',
    head: 'none',
    pose: 'wave',
    eyes: 'normal',
    mouth: 'smile',
    face: 'shades',
  },
];
export const mimoVariants: readonly CharacterVariant[] = [
  {
    id: 'base',
    family: 'sprout',
    name: 'Mimo',
    primary: '#69CB36',
    secondary: '#A2EA53',
    material: 'soft',
    head: 'leaves',
    pose: 'relaxed',
    eyes: 'normal',
    mouth: 'cute',
    face: 'glossy',
    cheeks: '#79AE55',
  },
  {
    id: 'sprout',
    family: 'sprout',
    name: 'Mimo Sprout',
    primary: '#B4E644',
    secondary: '#DEEE64',
    material: 'soft',
    head: 'sprouts',
    pose: 'relaxed',
    eyes: 'happy',
    mouth: 'happy',
    face: 'closed',
    cheeks: '#BDBD57',
  },
  {
    id: 'forest',
    family: 'sprout',
    name: 'Mimo Forest',
    primary: '#248940',
    secondary: '#5FA63A',
    material: 'soft',
    head: 'forest',
    pose: 'relaxed',
    eyes: 'focused',
    mouth: 'happy',
    face: 'forest',
    cheeks: '#467D2B',
    particles: 'leaves',
  },
  {
    id: 'bloom',
    family: 'sprout',
    name: 'Mimo Bloom',
    primary: '#FFE5DD',
    secondary: '#FA84BB',
    material: 'soft',
    head: 'flower',
    pose: 'relaxed',
    eyes: 'cute',
    mouth: 'happy',
    face: 'winkLeft',
    cheeks: '#F693B5',
    particles: 'petals',
  },
  {
    id: 'moss',
    family: 'sprout',
    name: 'Mimo Moss',
    primary: '#86A32C',
    secondary: '#B5BF36',
    material: 'moss',
    head: 'moss',
    pose: 'relaxed',
    eyes: 'normal',
    mouth: 'cute',
    face: 'glossy',
    cheeks: '#98A040',
    particles: 'leaves',
  },
  {
    id: 'aqua',
    family: 'sprout',
    name: 'Mimo Aqua',
    primary: '#22BBDC',
    secondary: '#8EEFFF',
    material: 'water',
    head: 'aqua',
    pose: 'relaxed',
    eyes: 'normal',
    mouth: 'cute',
    face: 'glossy',
    cheeks: '#82B8E9',
    particles: 'bubbles',
  },
  {
    id: 'autumn',
    family: 'sprout',
    name: 'Mimo Autumn',
    primary: '#FFA63C',
    secondary: '#F14E22',
    material: 'soft',
    head: 'autumn',
    pose: 'relaxed',
    eyes: 'happy',
    mouth: 'cute',
    face: 'closed',
    cheeks: '#EBA04B',
    particles: 'leaves',
  },
  {
    id: 'twilight',
    family: 'sprout',
    name: 'Mimo Twilight',
    primary: '#9F65DA',
    secondary: '#9D82FF',
    material: 'magic',
    head: 'twilight',
    pose: 'relaxed',
    eyes: 'sleepy',
    mouth: 'cute',
    face: 'sleeping',
    particles: 'stars',
  },
];
export const familyVariants = { blob: nubiVariants, sprout: mimoVariants };
export function characterVariant(
  appearance: Pick<DotAppearance, 'species' | 'variant'>,
): CharacterVariant | undefined {
  if (appearance.species !== 'blob' && appearance.species !== 'sprout')
    return undefined;
  return (
    familyVariants[appearance.species].find(
      (v) => v.id === appearance.variant,
    ) ?? familyVariants[appearance.species][0]
  );
}
export function variantAppearance(
  family: Family,
  id: VariantId,
): DotAppearance {
  const v =
    familyVariants[family].find((v) => v.id === id) ??
    familyVariants[family][0];
  return {
    species: family,
    variant: v.id,
    primaryColor: v.primary,
    secondaryColor: v.secondary,
    eyes: v.eyes,
    mouth: v.mouth,
    accessory: null,
    detail: null,
    traits: { antenna: true, horns: true, wings: true },
  };
}
