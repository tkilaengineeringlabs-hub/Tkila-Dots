import type { SpeciesProps } from './types';
import { useMaterial } from './Material';
export function Cat({ primary, secondary }: SpeciesProps) {
  const m = useMaterial(primary, secondary);
  return (
    <g>
      {m.defs}
      <path
        d="M72 150C32 174 20 146 31 127C40 113 50 127 43 135C36 144 49 151 66 139"
        fill="none"
        stroke={m.edge}
        strokeWidth="13"
        strokeLinecap="round"
      />
      <path
        d="M80 112C60 128 58 148 66 166Q74 176 87 173L99 163L112 174Q131 178 140 165C150 143 138 121 121 111Z"
        fill={m.edge}
      />
      <path
        d="M80 132Q74 150 80 174H92L98 141M119 132Q126 151 120 174H107L103 141"
        fill={m.main}
      />
      <ellipse cx="86" cy="175" rx="12" ry="5" fill={m.main} />
      <ellipse cx="115" cy="175" rx="12" ry="5" fill={m.main} />
      <path
        d="M60 70C45 52 42 22 49 15C58 17 75 40 81 52M117 50C124 29 141 13 149 16C157 33 153 55 140 74"
        fill={m.edge}
        stroke={m.light}
        strokeOpacity=".28"
        strokeWidth="1.2"
      />
      <path
        d="M52 28Q63 35 72 55L59 60ZM143 29Q133 40 126 56L142 60Z"
        fill={m.accent}
      />
      <path
        d="M58 77C63 58 83 48 104 48C134 48 149 67 148 89C149 104 135 122 113 124C89 130 63 119 56 106C51 97 54 86 58 77Z"
        fill={m.main}
      />
      <path
        d="M58 83Q75 55 102 57Q130 56 143 78"
        fill="none"
        stroke={secondary}
        strokeOpacity=".28"
        strokeWidth="1.8"
      />
      <path
        d="M74 109Q83 116 94 114M112 114Q129 116 135 106"
        fill="none"
        stroke={m.dark}
        strokeWidth="4"
        opacity=".5"
      />
      <path
        d="M67 103L46 100M69 109L47 113M134 103L153 99M132 110L155 113"
        stroke={m.light}
        strokeOpacity=".35"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <ellipse
        cx="102"
        cy="140"
        rx="9"
        ry="10"
        fill={secondary}
        opacity=".08"
      />
      <path
        d="M98 135Q109 130 110 140Q111 147 103 148Q95 146 96 140"
        fill="none"
        stroke={secondary}
        strokeWidth="2.5"
        opacity=".85"
      />
      <path
        d="M83 171V176M90 171V176M111 171V177M118 171V176"
        stroke={m.dark}
        strokeWidth="1.5"
      />
    </g>
  );
}
