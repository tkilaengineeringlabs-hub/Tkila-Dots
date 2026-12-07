import type { SpeciesProps } from './types';
import { useMaterial } from './Material';
const tufts = [
  ['M52 86Q36 82 39 63Q48 72 61 66Z', 0.5],
  ['M66 60Q59 41 70 32Q71 48 86 49Z', 0.65],
  ['M82 51Q88 21 103 24Q95 36 110 47Z', 0.8],
  ['M111 48Q122 27 130 33Q124 45 141 55Z', 0.7],
  ['M138 63Q155 49 161 60Q147 63 154 83Z', 0.55],
  ['M146 89Q169 85 168 105Q159 99 150 119Z', 0.4],
  ['M150 119Q168 130 158 147Q153 132 135 140Z', 0.4],
  ['M133 143Q143 162 126 168Q129 154 110 150Z', 0.3],
  ['M103 151Q91 174 79 165Q94 159 79 144Z', 0.3],
  ['M72 140Q57 163 45 150Q60 145 52 128Z', 0.4],
  ['M50 119Q30 123 31 103Q39 111 50 92Z', 0.5],
] as const;
export function Fuzz({ primary, secondary, traits }: SpeciesProps) {
  const m = useMaterial(primary, secondary);
  return (
    <g>
      {m.defs}
      {traits.horns && (
        <g>
          <path
            d="M65 63C42 63 34 43 45 25C41 44 56 49 73 46M130 45C148 47 159 38 156 23C168 43 159 62 139 64"
            fill={m.edge}
            stroke={secondary}
            strokeOpacity=".3"
            strokeWidth="1.2"
          />
        </g>
      )}
      <ellipse cx="74" cy="173" rx="16" ry="8" fill={m.edge} />
      <ellipse cx="125" cy="173" rx="16" ry="8" fill={m.edge} />
      <path
        d="M45 91C40 62 66 44 103 44C142 42 162 73 157 114C154 152 134 169 101 166C65 171 42 146 45 91Z"
        fill={m.main}
      />
      {tufts.map(([d, opacity], i) => (
        <path
          key={d}
          d={d}
          fill={i < 5 ? m.main : m.edge}
          opacity={opacity + 0.2}
        />
      ))}
      <path
        d="M59 75Q72 49 91 53M107 53Q127 47 141 67"
        stroke={secondary}
        strokeOpacity=".4"
        strokeWidth="5"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M52 96Q67 75 77 85Q91 69 102 83Q121 67 134 86Q146 79 150 103Q134 117 141 132Q117 151 104 135Q87 154 68 132Q47 126 52 96Z"
        fill={m.shine}
      />
      <path
        d="M59 122Q64 136 75 126Q81 151 96 140Q103 153 115 139Q135 148 140 125"
        fill="none"
        stroke={m.dark}
        strokeOpacity=".35"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M67 69L78 62M120 63L134 73M55 109L63 114M134 116L145 109M80 146L85 151M114 148L119 144"
        stroke={secondary}
        strokeWidth="2"
        strokeOpacity=".48"
        strokeLinecap="round"
      />
      <path
        d="M67 174V177M75 174V178M121 174V178M129 173V177"
        stroke={m.dark}
        strokeWidth="2"
      />
    </g>
  );
}
