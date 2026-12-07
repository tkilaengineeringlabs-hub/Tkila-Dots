import type { Surface } from './Surface';
import type { CharacterVariant } from './catalog';
/** Curved blade, midrib and branching veins share a single coordinate system. */
function Leaf({
  transform,
  surface,
  luminous = false,
}: {
  transform: string;
  surface: Surface;
  luminous?: boolean;
}) {
  return (
    <g transform={transform}>
      <path
        d="M0 0 C-30-7-37-28-36-43 C-12-44 10-22 0 0Z"
        fill={surface.head}
        stroke={surface.rim}
        strokeWidth={luminous ? 1.2 : 0.45}
        strokeOpacity={luminous ? 0.9 : 0.4}
      />
      <path
        d="M0 0 Q-14-22-34-40 M-11-17 L-27-17 M-17-25 L-31-26 M-7-10 L-9-29 M-14-21 L-19-37"
        fill="none"
        stroke={luminous ? '#E1FBFF' : surface.rim}
        strokeWidth=".75"
        opacity={luminous ? 0.8 : 0.45}
      />
    </g>
  );
}
export function Vegetation({
  variant,
  surface,
}: {
  variant: CharacterVariant;
  surface: Surface;
}) {
  const head = variant.head;
  const luminous = head === 'aqua' || head === 'twilight';
  const leaves = (positions: string[]) =>
    positions.map((transform, i) => (
      <Leaf
        key={i}
        transform={transform}
        surface={surface}
        luminous={luminous}
      />
    ));
  if (head === 'mint')
    return (
      <g transform="translate(0 8)">
        <path
          d="M100 47 Q103 29 107 23"
          fill="none"
          stroke={surface.head}
          strokeWidth="3"
        />
        {leaves([
          'translate(101 37) scale(.55) rotate(-7)',
          'translate(103 35) scale(-.52 .64) rotate(4)',
        ])}
      </g>
    );
  if (head === 'leaves')
    return (
      <g>
        <path
          d="M99 84 Q96 60 103 47"
          fill="none"
          stroke={surface.head}
          strokeWidth="3"
        />
        {leaves([
          'translate(99 70) rotate(-12)',
          'translate(100 66) scale(-1 1.08) rotate(-4)',
        ])}
      </g>
    );
  if (head === 'sprouts')
    return (
      <g>
        <path
          d="M100 97 Q100 67 96 57 M100 88 Q82 72 69 68 M101 88 Q116 67 132 62"
          fill="none"
          stroke={surface.head}
          strokeWidth="2.4"
        />
        {leaves([
          'translate(95 77) scale(.65) rotate(-8)',
          'translate(101 77) scale(-.63 .68) rotate(-4)',
          'translate(83 85) scale(.51) rotate(-54)',
          'translate(112 85) scale(-.5 .51) rotate(-45)',
        ])}
        <path
          d="M69 55 Q65 51 64 55 M133 59 Q140 56 139 60"
          stroke="#EEF085"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    );
  if (head === 'forest')
    return (
      <g>
        <path
          d="M99 83 L100 41 M98 76 L79 51 M103 76 L125 48"
          stroke={surface.head}
          strokeWidth="3"
          fill="none"
        />
        {leaves([
          'translate(100 62) rotate(35) scale(.99 1.16)',
          'translate(97 71) rotate(-39) scale(1.06 .93)',
          'translate(105 69) scale(-1.03 .93) rotate(-43)',
          'translate(91 86) rotate(-66) scale(.78 .62)',
          'translate(118 87) scale(-.58 .49) rotate(-76)',
        ])}
      </g>
    );
  if (head === 'aqua' || head === 'twilight')
    return (
      <g filter={surface.glow}>
        <path
          d="M100 84 Q104 61 108 48 M100 76 Q86 63 80 53"
          stroke={surface.rim}
          strokeWidth="2"
          fill="none"
        />
        {leaves([
          'translate(96 74) rotate(-5) scale(.96 .93)',
          'translate(103 73) scale(-1.1 1.22) rotate(12)',
        ])}
      </g>
    );
  if (head === 'autumn')
    return (
      <g>
        <path
          d="M100 89 Q100 62 92 49 M100 79 L121 53"
          stroke={surface.head}
          strokeWidth="2.8"
          fill="none"
        />
        {leaves([
          'translate(99 77) rotate(14) scale(.9 1.16)',
          'translate(103 82) scale(-.92 .92) rotate(-27)',
          'translate(91 86) rotate(-65) scale(.79 .62)',
        ])}
        <path
          d="M59 77 Q72 60 91 73 Q84 88 59 77Z"
          fill="#D54422"
          stroke="#F7A141"
          strokeWidth=".6"
        />
      </g>
    );
  if (head === 'moss')
    return (
      <g>
        <path d="M98 92 L101 57" stroke={surface.head} strokeWidth="3" />
        {leaves([
          'translate(96 79) rotate(-39) scale(.94 .82)',
          'translate(100 76) scale(-1 .99) rotate(6)',
        ])}
      </g>
    );
  return null;
}
export function MossCap({ surface }: { surface: Surface }) {
  return (
    <g>
      <path
        d="M49 111 Q50 86 64 83 Q74 70 91 75 Q106 65 117 78 Q144 79 153 111 Q143 114 132 103 Q121 110 111 99 Q99 109 88 98 Q73 113 62 105 Q55 115 49 111Z"
        fill={surface.head}
      />
      {Array.from({ length: 130 }, (_, i) => {
        const x = 51 + ((i * 19.3) % 99),
          y = 86 + ((i * 11.7) % 27) - Math.sin(((x - 51) / 99) * Math.PI) * 14;
        const r = 1.5 + (i % 3) * 0.4;
        return (
          <g key={i}>
            <path
              d={`M${x - r} ${y + 3} q-${r} -3 0 -5 q${r} -2 ${r * 2} 0 q${r} 2 0 4 l-${r} 2Z`}
              fill={
                i % 4 === 0
                  ? '#C1CD40'
                  : i % 4 === 1
                    ? '#607A20'
                    : i % 4 === 2
                      ? '#A7B636'
                      : '#82992A'
              }
              stroke="#526B1C"
              strokeWidth=".25"
            />
            <path
              d={`M${x} ${y}q0 -2 1 -2`}
              stroke="#D8DA68"
              strokeWidth=".4"
              opacity=".6"
            />
          </g>
        );
      })}
    </g>
  );
}
