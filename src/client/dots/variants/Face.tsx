import { useId } from 'react';
import type { CharacterVariant } from './catalog';
export function VariantEyes({ variant: v }: { variant: CharacterVariant }) {
  const id = 'character-eye-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const glossy = (x: number) => (
    <g>
      <ellipse cx={x} cy="94" rx="7.8" ry="9.5" fill={`url(#${id})`} />
      <ellipse cx={x - 2.2} cy="89.8" rx="2.2" ry="2.5" fill="#fff" />
      <circle cx={x + 3} cy="97.4" r=".8" fill="#F6D7C5" opacity=".6" />
    </g>
  );
  const closed = (x: number, down = false) => (
    <path
      d={
        down
          ? `M${x - 7} 92 Q${x} 101 ${x + 7} 92`
          : `M${x - 7} 96 Q${x} 84 ${x + 7} 96`
      }
      stroke={v.face === 'shadow' ? '#DE9FFF' : '#170D17'}
      strokeWidth="3.2"
      strokeLinecap="round"
      fill="none"
    />
  );
  return (
    <g>
      <defs>
        <radialGradient id={id} cx=".32" cy=".2" r=".8">
          <stop stopColor="#655047" />
          <stop offset=".3" stopColor="#231821" />
          <stop offset="1" stopColor="#02030A" />
        </radialGradient>
        <filter id={id + '-glow'} x="-60%" y="-100%" width="220%" height="300%">
          <feGaussianBlur stdDeviation="1.4" />
          <feMerge>
            <feMergeNode />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {v.cheeks && (
        <g fill={v.cheeks} opacity=".6">
          <ellipse cx="70" cy="111" rx="6" ry="4" />
          <ellipse cx="130" cy="111" rx="6" ry="4" />
        </g>
      )}
      {v.face === 'shadow' ? (
        <g filter={`url(#${id}-glow)`}>
          {closed(80)}
          {closed(120)}
          <path
            d="M96 92 Q100 86 106 91"
            stroke="#DA85FF"
            strokeWidth="3"
            fill="none"
          />
          <ellipse cx="73" cy="112" rx="6" ry="4" fill="#751FAB" />
          <ellipse cx="130" cy="112" rx="5" ry="4" fill="#751FAB" />
        </g>
      ) : v.face === 'shades' ? (
        <g>
          <path
            d="M44 92 L61 90 M94 92 Q100 88 106 92 M139 91 L151 88"
            stroke="#452018"
            strokeWidth="3.4"
            fill="none"
          />
          {[79, 121].map((x) => (
            <g key={x}>
              <circle
                cx={x}
                cy="94"
                r="15"
                fill="#3F2316"
                stroke="#9C601D"
                strokeWidth="2"
              />
              <circle cx={x} cy="94" r="11.5" fill={`url(#${id})`} />
              <path
                d={`M${x - 7} 91 Q${x - 6} 85 ${x - 1} 84`}
                stroke="#AF7847"
                strokeWidth="2"
                opacity=".6"
                fill="none"
              />
            </g>
          ))}
        </g>
      ) : (
        <>
          {v.face === 'closed' || v.face === 'sleeping' || v.face === 'winkLeft'
            ? closed(80, v.face === 'sleeping')
            : glossy(80)}
          {v.face === 'closed' ||
          v.face === 'sleeping' ||
          v.face === 'winkRight'
            ? closed(120, v.face === 'sleeping')
            : glossy(120)}
          {v.face === 'forest' && (
            <g stroke="#143718" strokeWidth="3.6" strokeLinecap="round">
              <path d="M71 81 L82 85 M116 85 L127 81" />
            </g>
          )}
        </>
      )}
    </g>
  );
}
export function VariantMouth({ variant: v }: { variant: CharacterVariant }) {
  if (v.face === 'shadow')
    return (
      <g>
        <path
          d="M93 116 Q100 123 107 116 Q107 125 100 125 Q93 124 93 116Z"
          fill="#21092E"
          stroke="#A635F8"
          strokeWidth="1"
        />
        <path
          d="M97 123 Q101 120 105 123"
          stroke="#D17BFF"
          strokeWidth="1.5"
          fill="none"
        />
      </g>
    );
  if (v.mouth === 'happy')
    return (
      <g>
        <path
          d="M91 116 Q100 120 109 116 C111 133 89 133 91 116Z"
          fill="#2A0D17"
        />
        <path d="M94 125 Q101 119 107 125 Q103 132 97 129Z" fill="#F15563" />
      </g>
    );
  if (v.mouth === 'cute')
    return (
      <path
        d="M93 119 Q96 124 100 120 Q104 124 108 118"
        stroke="#1F1519"
        strokeWidth="2.5"
        fill="none"
        strokeLinecap="round"
      />
    );
  return (
    <path
      d="M94 119 Q100 125 106 119"
      stroke="#24101B"
      strokeWidth="2.5"
      fill="none"
      strokeLinecap="round"
    />
  );
}
