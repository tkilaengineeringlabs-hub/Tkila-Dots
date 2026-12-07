import {
  DEFAULT_DOT_APPEARANCE,
  type DotAppearance,
  type DotSpecies,
} from '../../shared/dot-appearance';
/** Base-character art presets; never applied to already saved appearances on read. */
const presets: Record<DotSpecies, Partial<DotAppearance>> = {
  blob: {
    primaryColor: '#FF842E',
    secondaryColor: '#FFBA67',
    eyes: 'normal',
    mouth: 'happy',
  },
  cat: {
    primaryColor: '#292632',
    secondaryColor: '#A255FF',
    eyes: 'normal',
    mouth: 'smile',
  },
  bot: {
    primaryColor: '#E7E8EF',
    secondaryColor: '#44E5FF',
    eyes: 'focused',
    mouth: 'neutral',
  },
  sprout: {
    primaryColor: '#77BE3F',
    secondaryColor: '#B1E45B',
    eyes: 'normal',
    mouth: 'cute',
  },
  jelly: {
    primaryColor: '#479BF8',
    secondaryColor: '#A2F1FF',
    eyes: 'normal',
    mouth: 'surprised',
  },
  fuzz: {
    primaryColor: '#8850CB',
    secondaryColor: '#CF8DFF',
    eyes: 'focused',
    mouth: 'smile',
  },
  star: {
    primaryColor: '#F8CA3F',
    secondaryColor: '#FFF29B',
    eyes: 'happy',
    mouth: 'happy',
  },
  dragon: {
    primaryColor: '#D94B39',
    secondaryColor: '#F3B65C',
    eyes: 'focused',
    mouth: 'neutral',
  },
};
export function speciesAppearance(id: DotSpecies): DotAppearance {
  return {
    ...DEFAULT_DOT_APPEARANCE,
    ...presets[id],
    species: id,
    traits: { ...DEFAULT_DOT_APPEARANCE.traits },
    accessory: null,
    detail: null,
  };
}
