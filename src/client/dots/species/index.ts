import {
  PlantMouth,
  FelineEyes,
  FelineRelaxed,
  ScreenFocused,
  CuriousEyes,
  GelEyes,
  WildEyes,
  DeterminedEyes,
  FelineMouth,
  ScreenMouth,
  WildSmirk,
  DragonMouth,
} from './Faces';
import type { DotSpecies } from '../../../shared/dot-appearance';
import type { Anchor, SpeciesDefinition } from './types';
import { Blob } from './Blob';
import { Cat } from './Cat';
import { Bot } from './Bot';
import { Sprout } from './Sprout';
import { Jelly } from './Jelly';
import { Fuzz } from './Fuzz';
import { Star } from './Star';
import { Dragon } from './Dragon';
const at = (x: number, y: number, scaleX = 1, scaleY = scaleX): Anchor => ({
  x,
  y,
  scaleX,
  scaleY,
});
/** Feature geometry is expressed in canonical coordinates around (100,100). */
export const species: Record<DotSpecies, SpeciesDefinition> = {
  blob: {
    render: Blob,
    face: at(100, 95, 0.85),
    anchors: {
      face: at(100, 95, 0.85),
      head: at(100, 76, 0.88),
      ears: at(100, 92, 0.99),
      neck: at(100, 129, 0.88),
      back: at(100, 116, 0.96),
    },
  },
  cat: {
    render: Cat,
    eyeOverrides: {
      normal: FelineEyes,
      happy: FelineRelaxed,
      sleepy: FelineRelaxed,
      focused: FelineEyes,
    },
    mouthOverrides: { smile: FelineMouth },
    face: at(102, 87, 0.83),
    anchors: {
      face: at(100, 89, 0.8),
      head: at(100, 89, 0.91),
      ears: at(100, 90, 0.89, 0.71),
      neck: at(100, 136, 0.66),
      back: at(100, 132, 0.64),
    },
  },
  bot: {
    render: Bot,
    eyeOverrides: { focused: ScreenFocused },
    mouthOverrides: { neutral: ScreenMouth },
    traits: ['antenna'],
    screen: true,
    face: at(101, 77, 0.73),
    anchors: {
      face: at(100, 76, 0.72),
      head: at(100, 75, 1.02),
      ears: at(100, 86, 1.1, 0.73),
      neck: at(100, 130, 0.66),
      back: at(100, 134, 0.65),
    },
  },
  sprout: {
    render: Sprout,
    mouthOverrides: { cute: PlantMouth },
    eyeOverrides: { normal: CuriousEyes },
    face: at(100, 99, 0.85),
    anchors: {
      face: at(100, 99, 0.87),
      head: at(100, 83, 0.85),
      ears: at(100, 100, 0.98, 0.94),
      neck: at(100, 143, 0.9),
      back: at(100, 127, 0.88),
    },
  },
  jelly: {
    render: Jelly,
    eyeOverrides: { normal: GelEyes },
    face: at(100, 95, 0.83),
    anchors: {
      face: at(100, 95, 0.85),
      head: at(100, 75, 0.94),
      ears: at(100, 94, 1, 0.88),
      neck: at(100, 136, 0.92),
      back: at(100, 112, 0.94),
    },
  },
  fuzz: {
    render: Fuzz,
    eyeOverrides: { focused: WildEyes, normal: WildEyes },
    mouthOverrides: { smile: WildSmirk },
    traits: ['horns'],
    face: at(100, 99, 0.86),
    anchors: {
      face: at(100, 99, 0.87),
      head: at(100, 81, 0.94),
      ears: at(100, 104, 1.1, 0.9),
      neck: at(100, 153, 0.95),
      back: at(100, 132, 1),
    },
  },
  star: {
    render: Star,
    face: at(100, 108, 0.74),
    anchors: {
      face: at(100, 108, 0.75),
      head: at(100, 79, 0.72),
      ears: at(100, 112, 1.28, 0.62),
      neck: at(100, 144, 0.81),
      back: at(100, 118, 0.9),
    },
  },
  dragon: {
    render: Dragon,
    eyeOverrides: { focused: DeterminedEyes, normal: DeterminedEyes },
    mouthOverrides: { neutral: DragonMouth },
    traits: ['horns', 'wings'],
    mouth: at(102, 101, 0.82),
    face: at(102, 77, 0.85),
    anchors: {
      face: at(102, 77, 0.85),
      head: at(102, 72, 0.92),
      ears: at(100, 90, 0.91, 0.74),
      neck: at(101, 139, 0.71),
      back: at(101, 139, 0.65),
    },
  },
};
