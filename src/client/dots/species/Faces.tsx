/** Species interpretations of existing eye/mouth IDs, not new appearance fields. */
export function FelineEyes() {
  return (
    <g>
      {[76, 124].map((x) => (
        <g key={x}>
          <path
            d={`M${x - 12} 94Q${x} 83 ${x + 12} 91Q${x + 4} 105 ${x - 8} 101Z`}
            fill="var(--dot-secondary)"
          />
          <ellipse cx={x + 1} cy="95" rx="2.4" ry="8" fill="#181321" />
          <path
            d={`M${x - 9} 94Q${x} 87 ${x + 9} 91`}
            fill="none"
            stroke="#fff"
            strokeOpacity=".4"
            strokeWidth="1.5"
          />
        </g>
      ))}
    </g>
  );
}
export function FelineRelaxed() {
  return (
    <g
      stroke="var(--dot-secondary)"
      strokeWidth="3.5"
      strokeLinecap="round"
      fill="none"
    >
      <path d="M65 96Q76 88 87 94M113 94Q124 88 135 96" />
    </g>
  );
}
export function ScreenFocused() {
  return (
    <g fill="var(--dot-secondary)">
      <path d="M66 85L85 88V102H70Q65 98 66 85M115 88L134 85Q136 99 130 102H115Z" />
      <path
        d="M69 88L82 90M118 90L131 88"
        stroke="#fff"
        strokeOpacity=".7"
        strokeWidth="2"
      />
    </g>
  );
}
export function CuriousEyes() {
  return (
    <g>
      {[76, 124].map((x, i) => (
        <g key={x}>
          <ellipse
            cx={x}
            cy={i ? 92 : 95}
            rx={i ? 10 : 9}
            ry={i ? 13 : 11}
            fill="var(--dot-eye-paint)"
          />
          <ellipse cx={x - 3} cy={i ? 87 : 91} rx="3" ry="3.5" fill="#fff" />
        </g>
      ))}
      <path
        d="M116 75Q126 70 134 76"
        stroke="var(--dot-face-color)"
        strokeWidth="2.3"
        strokeLinecap="round"
        fill="none"
      />
    </g>
  );
}
export function GelEyes() {
  return (
    <g>
      {[76, 124].map((x, i) => (
        <g key={x}>
          <ellipse
            cx={x}
            cy={i ? 91 : 96}
            rx="11"
            ry="14"
            fill="var(--dot-eye-paint)"
          />
          <ellipse cx={x - 3} cy={i ? 86 : 91} rx="3.4" ry="4" fill="#fff" />
          <circle
            cx={x + 4}
            cy={i ? 97 : 102}
            r="2"
            fill="var(--dot-secondary)"
            opacity=".8"
          />
        </g>
      ))}
    </g>
  );
}
export function WildEyes() {
  return (
    <g>
      {[76, 124].map((x, i) => (
        <g key={x}>
          <ellipse cx={x} cy="96" rx="10" ry="12" fill="var(--dot-eye-paint)" />
          <path
            d={
              i ? 'M113 89L135 82L135 91L113 96Z' : 'M65 82L87 89L87 96L65 91Z'
            }
            fill="var(--dot-secondary)"
          />
          <circle cx={x + 1} cy="98" r="2.5" fill="#fff" />
        </g>
      ))}
    </g>
  );
}
export function DeterminedEyes() {
  return (
    <g>
      <path
        d="M64 88L88 94Q85 107 72 104Q65 101 64 88M113 94L137 88Q136 102 129 104Q116 107 113 94"
        fill="#FFE7AE"
      />
      <path
        d="M78 94V102M124 94V102"
        stroke="#262022"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M62 84L89 92M112 92L139 84"
        stroke="var(--dot-face-color)"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
    </g>
  );
}
export function FelineMouth() {
  return (
    <g
      fill="none"
      stroke="var(--dot-secondary)"
      strokeWidth="2.3"
      strokeLinecap="round"
    >
      <path d="M97 117L101 120L105 117M101 120Q101 128 91 126M101 120Q104 128 114 122" />
    </g>
  );
}
export function ScreenMouth() {
  return (
    <path
      d="M92 125H108"
      stroke="var(--dot-secondary)"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
  );
}
export function WildSmirk() {
  return (
    <g>
      <path
        d="M86 121Q103 134 118 116Q113 135 100 135Q91 135 86 121Z"
        fill="#24152F"
      />
      <path d="M109 122L112 130L116 120" fill="#FFF4E4" />
    </g>
  );
}
export function DragonMouth() {
  return (
    <g>
      <path
        d="M82 123Q102 127 121 119"
        stroke="var(--dot-face-color)"
        strokeWidth="3.4"
        fill="none"
        strokeLinecap="round"
      />
      <path d="M113 124L116 129L120 122" fill="#FFF0C9" />
    </g>
  );
}

export function PlantMouth() {
  return (
    <path
      d="M88 122Q98 129 108 122Q111 120 113 121"
      stroke="var(--dot-face-color)"
      strokeWidth="3"
      strokeLinecap="round"
      fill="none"
    />
  );
}
