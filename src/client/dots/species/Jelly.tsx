import type { SpeciesProps } from './types';
import { useMaterial } from './Material';
export function Jelly({ primary, secondary }: SpeciesProps) {
  const m = useMaterial(primary, secondary);
  return (
    <g>
      {m.defs}
      <path
        d="M54 110C35 129 28 150 40 155C55 159 66 143 71 128C60 148 64 173 78 176C94 174 88 151 87 135C87 145 89 166 99 167C113 167 113 141 109 131C116 144 124 174 139 167C151 161 143 145 137 129C148 139 159 151 169 143C181 132 149 110 143 109Z"
        fill={m.main}
        fillOpacity=".72"
        stroke={secondary}
        strokeOpacity=".48"
        strokeWidth="1.4"
      />
      <path
        d="M44 101C44 65 64 35 94 31C127 25 152 48 159 87C166 112 151 129 133 125C120 137 106 124 97 129C83 134 75 128 64 126C48 130 39 116 44 101Z"
        fill={m.main}
        fillOpacity=".78"
        stroke={secondary}
        strokeOpacity=".65"
        strokeWidth="1.5"
      />
      <path
        d="M48 92C55 52 81 35 106 40C129 40 150 67 151 87C128 66 84 61 48 92Z"
        fill={m.shine}
      />
      <path
        d="M55 82Q64 48 90 43"
        stroke={secondary}
        strokeWidth="6"
        opacity=".62"
        fill="none"
        strokeLinecap="round"
      />
      <ellipse cx="134" cy="63" rx="5" ry="8" fill="#fff" opacity=".45" />
      <path
        d="M77 133Q70 156 78 171M115 136Q124 159 117 173M147 136L153 149"
        fill="none"
        stroke={secondary}
        strokeWidth="4"
        strokeOpacity=".32"
        strokeLinecap="round"
      />
      <ellipse
        cx="102"
        cy="121"
        rx="34"
        ry="9"
        fill={secondary}
        opacity=".12"
      />
      <circle cx="57" cy="109" r="3" fill="#fff" opacity=".6" />
      <circle cx="144" cy="106" r="2" fill="#fff" opacity=".5" />
      <circle cx="86" cy="158" r="2" fill={secondary} opacity=".55" />
    </g>
  );
}
