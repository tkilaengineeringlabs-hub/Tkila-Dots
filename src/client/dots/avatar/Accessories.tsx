import type { ComponentType } from 'react';
import type { DotAppearance } from '../../../shared/dot-appearance';
import type { AccessorySlot } from '../species/types';
function Glasses() {
  return (
    <g fill="none" stroke="#EDE1D6" strokeWidth="4">
      <rect
        x="59"
        y="80"
        width="34"
        height="28"
        rx="10"
        fill="#fff"
        fillOpacity=".06"
      />
      <rect
        x="107"
        y="80"
        width="34"
        height="28"
        rx="10"
        fill="#fff"
        fillOpacity=".06"
      />
      <path
        d="M93 91Q100 86 107 91M49 87L59 91M141 91L151 87"
        stroke="#8C768D"
        strokeWidth="3"
      />
    </g>
  );
}
function Headphones() {
  return (
    <g>
      <path
        d="M44 102V75C44 15 156 15 156 75V102"
        stroke="#34364F"
        strokeWidth="9"
        fill="none"
      />
      <path
        d="M48 73C48 23 152 23 152 73"
        stroke="#AAA4C7"
        strokeWidth="3"
        fill="none"
      />
      <rect
        x="35"
        y="85"
        width="17"
        height="34"
        rx="8"
        fill="#5F6088"
        stroke="#262A40"
        strokeWidth="2"
      />
      <rect
        x="148"
        y="85"
        width="17"
        height="34"
        rx="8"
        fill="#5F6088"
        stroke="#262A40"
        strokeWidth="2"
      />
      <path
        d="M40 93V109M160 93V109"
        stroke="#D6CAD8"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </g>
  );
}
function Cap() {
  return (
    <g>
      <path d="M53 59Q58 23 100 23Q138 23 148 59Z" fill="#6574DB" />
      <path d="M100 27V51" stroke="#ADB7FB" strokeWidth="2" />
      <path
        d="M51 58Q104 47 156 57Q174 66 156 69Q100 59 49 65Z"
        fill="#444FAD"
      />
      <path
        d="M63 46Q72 31 89 30"
        stroke="#fff"
        opacity=".25"
        strokeWidth="4"
        fill="none"
        strokeLinecap="round"
      />
    </g>
  );
}
function WizardHat() {
  return (
    <g>
      <path
        d="M68 66L94 22Q111 14 136 27Q116 25 112 41L135 67Z"
        fill="#7053AB"
      />
      <path d="M69 61L130 61L135 69H64Z" fill="#E2A25A" />
      <ellipse cx="100" cy="70" rx="49" ry="9" fill="#483573" />
      <path d="M97 37l3 5 6 1-5 4 1 6-5-3-5 3 1-6-5-4 6-1Z" fill="#ECCE7B" />
    </g>
  );
}
function Crown() {
  return (
    <g>
      <path
        d="M63 52L79 65L99 43L121 65L138 52L130 84Q101 90 71 84Z"
        fill="#EDC866"
        stroke="#B78642"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M75 78H126"
        stroke="#FFF0AF"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle cx="101" cy="70" r="4" fill="#9F75CE" />
    </g>
  );
}
function Scarf() {
  return (
    <g>
      <path d="M125 96L138 143L120 147L107 105Z" fill="#B65D72" />
      <path d="M64 90Q100 111 137 90L138 106Q99 127 61 105Z" fill="#DD8293" />
      <path
        d="M70 99Q100 114 130 101"
        stroke="#F2B0BB"
        strokeWidth="3"
        fill="none"
      />
      <path
        d="M122 137L133 133M124 144L136 140"
        stroke="#F2B0BB"
        strokeWidth="2"
      />
    </g>
  );
}
function Backpack() {
  return (
    <g>
      <path
        d="M130 75Q130 63 144 63Q158 63 158 76"
        stroke="#806C85"
        strokeWidth="5"
        fill="none"
      />
      <rect
        x="124"
        y="76"
        width="43"
        height="65"
        rx="13"
        fill="#514C73"
        stroke="#302C4B"
        strokeWidth="2"
      />
      <rect x="130" y="106" width="31" height="23" rx="6" fill="#746792" />
      <path d="M133 97H159" stroke="#BCA5C6" strokeWidth="3" />
      <rect x="142" y="111" width="7" height="7" rx="2" fill="#D6B578" />
      <path
        d="M126 86Q114 99 122 124"
        stroke="#8F819F"
        strokeWidth="5"
        fill="none"
      />
    </g>
  );
}
function Leaf() {
  return (
    <g>
      <path
        d="M100 69Q107 50 118 34"
        stroke="#4C8E6D"
        strokeWidth="4"
        fill="none"
      />
      <path d="M108 48Q108 19 139 24Q136 54 108 48Z" fill="#85C893" />
      <path d="M130 30L109 48" stroke="#D0E6A0" strokeWidth="2" />
      <path d="M104 58Q86 58 86 40Q103 37 107 52" fill="#60A883" />
    </g>
  );
}
function Visor() {
  return (
    <g>
      <path
        d="M54 80Q100 72 146 80L146 107Q100 119 54 107Z"
        fill="#253D52"
        stroke="#A9BFCE"
        strokeWidth="3"
      />
      <path
        d="M62 86Q102 79 136 87L136 101Q101 109 62 101Z"
        fill="#80D9E1"
        fillOpacity=".28"
      />
      <path
        d="M68 88L82 85M114 85L121 84"
        stroke="#D8FFFF"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </g>
  );
}
interface AccessoryDefinition {
  render: ComponentType;
  slot: AccessorySlot;
  behind?: boolean;
}
export const accessories: Record<
  NonNullable<DotAppearance['accessory']>,
  AccessoryDefinition
> = {
  glasses: { render: Glasses, slot: 'face' },
  headphones: { render: Headphones, slot: 'ears' },
  cap: { render: Cap, slot: 'head' },
  'wizard-hat': { render: WizardHat, slot: 'head' },
  crown: { render: Crown, slot: 'head' },
  scarf: { render: Scarf, slot: 'neck' },
  backpack: { render: Backpack, slot: 'back', behind: true },
  leaf: { render: Leaf, slot: 'head' },
  visor: { render: Visor, slot: 'face' },
};
