import type { SpeciesProps } from './types';
import { useMaterial } from './Material';
export function Star({ primary, secondary }: SpeciesProps) {
  const m = useMaterial(primary, secondary);
  return (
    <g>
      {m.defs}
      <path
        d="M88 38C95 16 106 15 114 38L127 71L161 76C188 79 190 91 170 106L144 126L149 157C153 185 142 190 122 174L100 158L74 177C53 192 43 184 49 158L55 126L30 105C9 88 15 78 42 76L74 71Z"
        fill={m.main}
        stroke={secondary}
        strokeWidth="1"
        strokeOpacity=".4"
      />
      <path
        d="M92 43Q100 23 107 43L119 77Q149 79 165 84C129 83 95 98 68 119Q53 108 34 90L83 82Z"
        fill={m.shine}
      />
      <path
        d="M100 39L110 65M39 85L65 83"
        stroke={secondary}
        strokeWidth="5"
        strokeOpacity=".65"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M57 153Q52 173 64 168M131 157Q143 171 140 158"
        stroke={m.dark}
        strokeOpacity=".23"
        strokeWidth="5"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M140 93l2 4 4 2-4 2-2 4-2-4-4-2 4-2Z"
        fill={secondary}
        opacity=".55"
      />
      <ellipse cx="74" cy="132" rx="10" ry="5" fill={secondary} opacity=".18" />
    </g>
  );
}
