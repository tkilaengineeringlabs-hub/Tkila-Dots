import type { SpeciesProps } from '../species/types';
import { nubiVariants } from './catalog';
import { useSurface } from './Surface';
import { Vegetation } from './Vegetation';
import { Atmosphere, HeadFeature } from './Atmosphere';
export function Nubi({
  primary,
  secondary,
  variant = nubiVariants[0],
}: SpeciesProps) {
  const s = useSurface(primary, secondary, variant.material),
    gel = variant.material === 'frost';
  const body = gel
    ? 'M100 45 C66 44 45 67 45 105 C44 127 46 147 54 161 Q49 180 66 183 Q84 187 88 174 Q101 178 115 173 Q120 189 137 183 Q151 181 146 161 C157 137 157 109 151 86 C145 60 125 43 100 45Z'
    : 'M100 42 C65 42 47 69 47 108 C44 130 48 151 57 167 C56 181 64 185 78 181 Q85 179 87 173 Q105 176 119 172 C119 184 131 185 141 180 Q147 175 145 163 C155 144 157 124 154 103 C152 66 130 42 100 42Z';
  return (
    <g data-character="Nubi" data-variant={variant.id}>
      {s.defs}
      <Atmosphere variant={variant} surface={s} />
      <ellipse
        cx="102"
        cy="184"
        rx="57"
        ry="5"
        fill={secondary}
        opacity=".13"
        filter={s.blur}
      />
      <Vegetation variant={variant} surface={s} />
      <HeadFeature variant={variant} surface={s} />
      <g
        fill={s.limb}
        stroke={s.rim}
        strokeOpacity={gel ? 0.7 : 0.2}
        strokeWidth=".6"
      >
        {variant.pose === 'raised' ? (
          <>
            <path d="M57 112 C45 121 28 106 26 94 C24 88 28 85 32 91 C29 79 36 79 40 89 C40 80 48 84 48 94 Q55 93 60 106Z" />
            <path d="M145 111 C158 118 175 104 175 93 Q175 84 169 91 C171 80 163 79 160 88 C157 78 150 83 151 95 Q143 95 142 104Z" />
          </>
        ) : (
          <>
            <path d="M49 112 C32 112 23 139 32 146 C39 152 49 145 53 130Z" />
            {variant.pose === 'wave' ? (
              <path d="M146 105 C156 103 162 85 173 83 C185 80 189 96 180 108 Q163 127 150 124Z" />
            ) : (
              <path d="M149 111 C163 110 177 135 168 145 C160 154 149 140 146 130Z" />
            )}
          </>
        )}
      </g>
      {(gel ||
        variant.material === 'shadow' ||
        variant.material === 'water') && (
        <path
          d={body}
          fill="none"
          stroke={s.rim}
          strokeWidth="3.5"
          opacity=".6"
          filter={s.glow}
        />
      )}
      <path
        d={body}
        fill={s.body}
        stroke={s.rim}
        strokeWidth={gel ? 1.3 : variant.material === 'shadow' ? 1 : 0.6}
        strokeOpacity={gel ? 0.85 : variant.material === 'shadow' ? 0.65 : 0.38}
      />
      {variant.material === 'shadow' && (
        <g>
          <path
            d="M50 95 C50 53 77 42 100 43 C126 43 143 59 150 88"
            fill="none"
            stroke={secondary}
            strokeWidth="3.5"
            filter={s.glow}
            opacity=".6"
          />
          <path
            d="M78 47 Q107 33 131 55"
            fill="none"
            stroke="#FFD1FF"
            strokeWidth="1"
            opacity=".55"
          />
        </g>
      )}
      <clipPath id={s.maskId}>
        <path d={body} />
      </clipPath>
      <g clipPath={`url(#${s.maskId})`}>
        <path
          d="M146 74 C170 124 151 175 113 180"
          fill="none"
          stroke={s.shadow}
          strokeWidth="13"
          opacity=".28"
          filter={s.blur}
        />
        <ellipse cx="70" cy="78" rx="17" ry="29" transform="rotate(25 70 78)" fill={s.shine} filter={s.blur} opacity={gel ? .9 : .46}/>
        <ellipse
          cx="77"
          cy="60"
          rx="8"
          ry="5"
          fill="#fff"
          opacity={gel ? 0.8 : 0.24}
          filter={s.blur}
        />
        <path
          d="M57 84 Q63 60 83 55"
          stroke={variant.material === 'shadow' ? secondary : '#fff'}
          strokeWidth={gel ? 4 : 2.4}
          opacity={gel ? 0.7 : 0.37}
          strokeLinecap="round"
          fill="none"
        />
        {gel && (
          <>
            <path
              d="M54 147 Q69 157 90 148 Q116 160 147 143 L152 178 L53 185Z"
              fill="#BDCEFF"
              opacity=".22"
            />
            <path
              d="M66 166 Q71 170 76 167 M122 172 Q130 176 136 172"
              stroke="#F2FDFF"
              strokeWidth="2.4"
              fill="none"
            />
            {[
              [67, 133],
              [123, 139],
              [86, 156],
              [139, 120],
            ].map(([x, y], i) => (
              <circle
                key={i}
                cx={x}
                cy={y}
                r={(i % 2) + 1}
                fill="#D5F4FF"
                opacity=".6"
              />
            ))}
          </>
        )}
      </g>
    </g>
  );
}
