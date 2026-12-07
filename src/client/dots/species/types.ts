import type { CharacterVariant } from '../variants/catalog';
import type { DotAppearance, DotTrait } from '../../../shared/dot-appearance';
import type { ComponentType } from 'react';
export interface SpeciesProps {
  variant?: CharacterVariant;
  primary: string;
  traits: Record<DotTrait, boolean>;
  paint: string;
  shade: string;
  highlight: string;
  secondary: string;
}
export interface Anchor {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}
export type AccessorySlot = 'face' | 'head' | 'ears' | 'neck' | 'back';
export interface SpeciesDefinition {
  render: ComponentType<SpeciesProps>;
  eyeOverrides?: Partial<Record<DotAppearance['eyes'], ComponentType>>;
  mouthOverrides?: Partial<Record<DotAppearance['mouth'], ComponentType>>;
  face: Anchor;
  mouth?: Anchor;
  screen?: boolean;
  traits?: readonly DotTrait[];
  anchors: Record<AccessorySlot, Anchor>;
}
export function placement(a: Anchor) {
  return `translate(${a.x} ${a.y}) scale(${a.scaleX} ${a.scaleY}) translate(-100 -100)`;
}
