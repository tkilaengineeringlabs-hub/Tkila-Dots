import type { CharacterVariant } from './catalog';
import type { Surface } from './Surface';
export function Atmosphere({
  variant: v,
  surface: s,
}: {
  variant: CharacterVariant;
  surface: Surface;
}) {
  if (!v.particles) return null;
  const points = [
    [31, 59, 5],
    [41, 32, 3],
    [25, 91, 2.4],
    [167, 102, 4],
    [174, 74, 2.5],
    [36, 147, 2],
    [160, 154, 3],
  ];
  return (
    <g>
      {points.map(([x, y, r], i) =>
        v.particles === 'leaves' ? (
          <path
            key={i}
            d={`M${x - r} ${y + r} Q${x - r * 2} ${y - r * 1.2} ${x + r * 2} ${y - r * 2} Q${x + r * 2.4} ${y + r * 2} ${x - r} ${y + r}Z`}
            fill={s.head}
            opacity=".8"
          />
        ) : v.particles === 'petals' ? (
          <path
            key={i}
            d={`M${x} ${y + r} C${x - r * 3} ${y} ${x - r} ${y - r * 3} ${x} ${y - r} C${x + r * 3} ${y - r * 2} ${x + r * 3} ${y + r} ${x} ${y + r}Z`}
            fill={v.secondary}
            stroke="#FFD4E4"
            strokeWidth=".5"
          />
        ) : (
          <g key={i} filter={s.glow}>
            <circle
              cx={x}
              cy={y}
              r={r}
              fill={v.particles === 'bubbles' ? s.body : s.head}
              stroke={s.rim}
              strokeWidth=".8"
            />
            <path
              d={`M${x - r * 0.55} ${y - r * 0.2} q0-${r * 0.6} ${r * 0.6}-${r * 0.55}`}
              stroke="#fff"
              opacity=".8"
              strokeWidth=".8"
              fill="none"
            />
            {v.particles === 'stars' && (
              <path
                d={`M${x + 4} ${y + 7}h3m-1.5-1.5v3`}
                stroke="#DCC5FF"
                strokeWidth=".6"
              />
            )}
          </g>
        ),
      )}
    </g>
  );
}
export function HeadFeature({
  variant: v,
  surface: s,
}: {
  variant: CharacterVariant;
  surface: Surface;
}) {
  if (v.head === 'fire')
    return (
      <g>
        <path
          d="M89 51 C66 39 79 16 96 7 C86 25 104 26 104 18 C120 34 115 48 105 54Z"
          fill="#FF7C30"
          stroke="#FFE69C"
          strokeWidth="1"
        />
        <path
          d="M94 50 C84 39 92 31 92 25 C99 34 103 38 107 33 C112 44 106 52 99 53Z"
          fill="#FFDA68"
        />
        <path d="M96 49 Q94 42 99 38 Q105 48 101 52" fill="#FFF1AF" />
      </g>
    );
  if (v.head === 'heart')
    return (
      <path
        d="M159 43 C143 32 141 19 149 17 C155 14 159 21 160 24 C165 15 176 19 175 27 C174 34 166 40 159 43Z"
        fill={s.head}
        stroke="#FFD5E3"
        strokeWidth=".8"
      />
    );
  if (v.head === 'clouds')
    return (
      <g fill="#EFFAFF" stroke="#C9EBFF" strokeWidth=".6">
        <path d="M77 50 C67 48 70 39 76 38 C74 26 88 23 94 31 C101 23 114 28 113 37 C124 36 131 49 122 52Z" />
        <path d="M39 37 C31 34 34 26 40 27 C39 16 54 16 55 26 C65 25 66 36 58 37Z" />
        <path d="M151 101 C139 99 143 90 149 91 C148 79 162 77 165 88 C177 85 181 102 169 103Z" />
        <path d="M20 102 C14 96 20 89 25 91 C25 84 35 84 36 92 C46 91 46 102 37 104Z" />
        <path d="M153 48 Q149 42 155 40 Q160 43 161 48Z M176 60 Q173 55 178 55 L181 60Z" />
      </g>
    );
  if (v.head === 'flower')
    return (
      <g transform="translate(100 73) scale(1.12)">
        {[-65, -28, 12, 53, 95, 139].map((angle) => (
          <path
            key={angle}
            transform={`rotate(${angle})`}
            d="M0 6 C-24 0-23-33-10-35 C5-37 15-7 0 6Z"
            fill={s.head}
            stroke="#FFD1E6"
            strokeWidth=".8"
          />
        ))}
        <path
          d="M-23 8 Q-10-7 5 7 Q23 1 25 12 Q4 26-23 8Z"
          fill="#F65FA5"
          stroke="#FFB5D6"
          strokeWidth=".6"
        />
        {[
          [-7, -2],
          [-3, -7],
          [2, -9],
          [7, -5],
          [10, 0],
          [1, 1],
        ].map(([x, y], i) => (
          <path
            key={i}
            d={`M${x} 5 Q${x - 3} ${y - 7} ${x} ${y - 7} Q${x + 3} ${y - 6} ${x + 2} 5`}
            fill="#FFE278"
            stroke="#F6C54B"
            strokeWidth=".5"
          />
        ))}
      </g>
    );
  return null;
}
