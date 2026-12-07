import type { SpeciesProps } from './types';
import { useMaterial } from './Material';
export function Bot({ primary, secondary, traits }: SpeciesProps) {
  const m = useMaterial(primary, secondary);
  return (
    <g>
      {m.defs}
      {traits.antenna && (
        <g>
          <path
            d="M98 39L99 21Q100 14 108 13"
            stroke={m.dark}
            strokeWidth="4"
            fill="none"
          />
          <circle cx="109" cy="12" r="8" fill={secondary} opacity=".16" />
          <circle cx="109" cy="12" r="5" fill={m.accent} />
          <circle cx="107" cy="10" r="2" fill="#fff" opacity=".8" />
        </g>
      )}
      <rect x="73" y="113" width="55" height="39" rx="14" fill={m.metal} />
      <path
        d="M78 148L73 165Q74 174 86 174H93L97 150M110 150L111 172H125Q139 167 132 156L126 148"
        fill={m.edge}
      />
      <rect x="71" y="164" width="24" height="13" rx="6" fill={m.metal} />
      <rect x="111" y="164" width="26" height="13" rx="6" fill={m.metal} />
      <circle cx="69" cy="128" r="8" fill={m.dark} />
      <circle cx="134" cy="128" r="8" fill={m.dark} />
      <path
        d="M68 125L55 136L53 150M133 126L147 139L146 150"
        stroke={m.metal}
        strokeWidth="12"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx="54" cy="138" r="5" fill={m.edge} />
      <circle cx="146" cy="139" r="5" fill={m.edge} />
      <path
        d="M48 148Q37 155 47 165M151 149Q164 155 154 165"
        stroke={m.metal}
        strokeWidth="7"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M43 77C43 47 64 32 102 32C141 32 161 49 160 78L157 98C151 119 132 124 101 122C68 124 47 114 44 97Z"
        fill={m.metal}
        stroke={m.light}
        strokeWidth="1.5"
      />
      <path
        d="M54 76C55 56 71 47 102 47C132 47 148 58 148 78V93C147 106 129 112 101 111C74 112 57 105 55 92Z"
        fill="#0A1723"
        stroke="#506172"
        strokeWidth="2"
      />
      <path
        d="M64 65Q80 51 109 54"
        stroke="#D9F7FF"
        strokeWidth="3"
        strokeOpacity=".2"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M58 94Q77 110 137 97"
        stroke={secondary}
        strokeOpacity=".12"
        strokeWidth="2"
        fill="none"
      />
      <circle cx="101" cy="138" r="5" fill={m.accent} />
      <path d="M84 151H118" stroke={m.dark} strokeWidth="2" opacity=".3" />
      <path
        d="M76 171H90M116 171H131"
        stroke={secondary}
        strokeWidth="2"
        opacity=".6"
      />
    </g>
  );
}
