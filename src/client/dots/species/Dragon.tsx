import type { SpeciesProps } from './types';
import { useMaterial } from './Material';
export function Dragon({ primary, secondary, traits }: SpeciesProps) {
  const m = useMaterial(primary, secondary);
  return (
    <g>
      {m.defs}
      <path
        d="M131 143C156 160 175 147 171 121L179 109C194 136 176 174 146 172L125 161Z"
        fill={m.edge}
      />
      <path
        d="M170 126L164 117L174 111L178 122M159 153L161 140L171 147"
        fill={m.accent}
      />
      {traits.wings && (
        <g>
          <path
            d="M72 115C47 88 29 96 30 126Q39 116 46 126Q45 140 53 145Q54 130 71 135M131 114C151 85 177 96 171 127Q163 115 157 126Q158 138 150 145Q146 128 132 135"
            fill={m.edge}
            stroke={primary}
            strokeWidth="2"
          />
          <path
            d="M68 118L44 108L53 134M136 119L158 106L151 132"
            stroke={secondary}
            strokeOpacity=".5"
            strokeWidth="2"
            fill="none"
          />
        </g>
      )}
      <path
        d="M83 108C67 123 62 145 66 163Q76 176 92 164L101 153L113 166Q130 177 143 162Q144 140 128 115Z"
        fill={m.main}
      />
      <path
        d="M81 163Q62 160 60 172Q62 181 81 181L95 175M123 164Q142 162 149 173Q146 183 126 180L112 175"
        fill={m.edge}
      />
      <path
        d="M83 124Q101 112 121 125L125 151Q113 168 100 166Q83 164 78 149Z"
        fill={m.accent}
      />
      <path
        d="M84 133Q101 139 120 132M82 145Q104 152 123 143M89 156Q102 160 115 154"
        stroke={m.dark}
        strokeWidth="2"
        strokeOpacity=".28"
        fill="none"
      />
      <path
        d="M75 121Q56 128 58 145Q66 157 75 145L83 129M131 121Q147 126 147 139Q145 153 135 146L124 130"
        fill={m.main}
      />
      {traits.horns && (
        <g>
          <path
            d="M69 54Q47 43 59 18Q60 37 81 42M125 43Q147 36 145 17Q159 36 139 57"
            fill={m.accent}
            stroke={m.dark}
            strokeOpacity=".25"
            strokeWidth="1"
          />
        </g>
      )}
      <path
        d="M59 69C60 49 77 38 98 38C124 36 144 50 147 71L148 91Q137 106 128 109L82 116Q63 109 56 94Z"
        fill={m.main}
      />
      <path
        d="M69 100C72 88 93 87 112 90C128 91 143 99 141 114C138 129 118 133 96 129C72 128 61 116 69 100Z"
        fill={m.main}
      />
      <path
        d="M74 104Q103 96 134 107"
        stroke={secondary}
        strokeWidth="3"
        strokeOpacity=".18"
        fill="none"
      />
      <ellipse cx="88" cy="103" rx="3" ry="2" fill={m.dark} />
      <ellipse cx="120" cy="104" rx="3" ry="2" fill={m.dark} />
      <path
        d="M69 62Q79 46 96 47"
        stroke={m.light}
        strokeWidth="4"
        strokeOpacity=".5"
        fill="none"
        strokeLinecap="round"
      />
      <path d="M103 39L105 30L113 38M129 50L138 44L139 55" fill={m.accent} />
      <path
        d="M65 173L69 179L73 173M77 175L82 180L86 174M128 174L132 180L136 174M139 172L143 178L145 172"
        fill={m.accent}
      />
      <path
        d="M135 89l5 3-4 4M62 83l6 2-3 5M131 144l6 3-4 5M71 151l5 2-2 5"
        stroke={m.dark}
        strokeOpacity=".28"
        strokeWidth="1.5"
        fill="none"
      />
    </g>
  );
}
