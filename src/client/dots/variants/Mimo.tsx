import type { SpeciesProps } from '../species/types';
import { mimoVariants } from './catalog';
import { useSurface } from './Surface';
import { Vegetation, MossCap } from './Vegetation';
import { Atmosphere, HeadFeature } from './Atmosphere';
export function Mimo({
  primary,
  secondary,
  variant = mimoVariants[0],
}: SpeciesProps) {
  const s = useSurface(primary, secondary, variant.material),
    short = variant.id === 'sprout' || variant.id === 'bloom',
    top = variant.id === 'bloom' ? 88 : short ? 94 : 80;
  const body = `M100 ${top} C69 ${top - 1} 49 ${top + 19} 48 125 C44 146 48 165 58 172 Q55 185 72 185 Q86 184 87 176 Q102 180 117 175 Q119 187 135 184 Q147 183 145 170 C157 152 157 130 151 112 C143 ${top + 9} 125 ${top - 1} 100 ${top}Z`;
  return (
    <g data-character="Mimo" data-variant={variant.id}>
      {s.defs}
      <Atmosphere variant={variant} surface={s} />
      <ellipse
        cx="102"
        cy="185"
        rx="57"
        ry="5"
        fill={secondary}
        opacity=".13"
        filter={s.blur}
      />
      <Vegetation variant={variant} surface={s} />
      {variant.id === 'forest' && (
        <g fill={s.head}>
          <path d="M147 153 Q170 146 160 135 Q151 141 147 153 M149 167 Q170 165 163 157 Q149 156 149 167 M55 172 Q36 167 43 160 Q53 157 55 172Z" />
        </g>
      )}
      <g fill={s.limb} stroke={s.rim} strokeOpacity=".25" strokeWidth=".6">
        <path d="M52 116 C39 114 24 130 27 143 C30 158 44 150 53 133Z" />
        <path d="M148 116 C163 115 174 130 171 140 C168 152 157 147 148 134Z" />
      </g>
      {(variant.material === 'water' || variant.material === 'magic') && (
        <path
          d={body}
          fill="none"
          stroke={s.rim}
          strokeWidth="3.8"
          opacity=".6"
          filter={s.glow}
        />
      )}
      <path
        d={body}
        fill={s.body}
        stroke={s.rim}
        strokeWidth={variant.material === 'water' ? 1.2 : 0.6}
        strokeOpacity=".5"
      />
      <clipPath id={s.maskId}>
        <path d={body} />
      </clipPath>
      <g clipPath={`url(#${s.maskId})`}>
        <path
          d="M144 108 C164 157 138 177 111 182"
          fill="none"
          stroke={s.shadow}
          strokeWidth="12"
          filter={s.blur}
          opacity=".25"
        />
        <ellipse
          cx="72"
          cy={top + 23}
          rx="18"
          ry="22"
          transform={`rotate(25 72 ${top + 23})`}
          fill={s.shine}
          filter={s.blur}
          opacity=".55"
        />
        <ellipse
          cx="73"
          cy={top + 18}
          rx="7"
          ry="4"
          fill="#fff"
          opacity={variant.material === 'water' ? 0.65 : 0.28}
          filter={s.blur}
        />
        <path
          d={`M58 ${top + 25} Q65 ${top + 10} 83 ${top + 8}`}
          stroke="#fff"
          strokeWidth="2.5"
          strokeLinecap="round"
          opacity=".4"
          fill="none"
        />
        {variant.id === 'moss' || variant.id === 'forest'
          ? Array.from({ length: 18 }, (_, i) => (
              <path
                key={i}
                d={`M${59 + ((i * 23) % 81)} ${132 + ((i * 17) % 32)}q-2-3 1-4q4 0 1 4`}
                fill={s.shadow}
                opacity=".38"
              />
            ))
          : null}
        {variant.material === 'water' && (
          <>
            <path
              d="M54 157 Q82 166 108 158 Q137 166 149 151"
              fill="none"
              stroke="#BFFAFF"
              strokeWidth="2"
              opacity=".5"
            />
            {[64, 79, 117, 136].map((x, i) => (
              <circle
                key={i}
                cx={x}
                cy={148 + (i % 3) * 9}
                r="1.2"
                fill="#C0FAFF"
                opacity=".5"
              />
            ))}
          </>
        )}
        {variant.id === 'twilight' &&
          Array.from({ length: 25 }, (_, i) => (
            <circle
              key={i}
              cx={60 + ((i * 17) % 80)}
              cy={140 + ((i * 23) % 33)}
              r={i % 3 === 0 ? 0.7 : 0.35}
              fill="#DBBDFF"
              opacity=".5"
            />
          ))}
      </g>
      {variant.head === 'moss' && <MossCap surface={s} />}
      <HeadFeature variant={variant} surface={s} />
    </g>
  );
}
