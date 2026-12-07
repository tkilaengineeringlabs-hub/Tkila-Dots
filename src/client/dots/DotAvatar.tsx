import { useId, type CSSProperties } from 'react';
import {
  normalizeAppearance,
  type DotAppearance,
} from '../../shared/dot-appearance';
import { species } from './species';
import { characterVariant } from './variants/catalog';
import { VariantEyes, VariantMouth } from './variants/Face';
import { variantLayout } from './variants/Layout';
import { placement } from './species/types';
import { eyes } from './avatar/Eyes';
import { mouths } from './avatar/Mouths';
import { accessories } from './avatar/Accessories';
import { details } from './avatar/Details';
export type DotAvatarState =
  | 'waiting'
  | 'idle'
  | 'thinking'
  | 'working'
  | 'speaking'
  | 'happy'
  | 'error'
  | 'sleeping'
  | 'success';
function mix(color: string, target: number, amount: number) {
  return (
    '#' +
    [1, 3, 5]
      .map((i) =>
        Math.round(
          parseInt(color.slice(i, i + 2), 16) * (1 - amount) + target * amount,
        )
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
export function DotAvatar({
  appearance,
  size = 120,
  animated = false,
  state = 'idle',
  label,
}: {
  appearance?: DotAppearance;
  size?: number | string;
  animated?: boolean;
  state?: DotAvatarState;
  label?: string;
}) {
  const a = normalizeAppearance(appearance),
    definition = species[a.species];
  const variant = characterVariant(a);
  const layout = variant ? variantLayout(variant, definition) : definition;
  const familyFace = layout.face;
  const familyAnchors = layout.anchors;
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const paintId = `dot-paint-${id}`,
    eyeId = `dot-eye-${id}`;
  const bright = [1, 3, 5].map((i) =>
    parseInt(a.primaryColor.slice(i, i + 2), 16),
  );
  const faceColor =
    definition.screen ||
    bright[0] * 0.2126 + bright[1] * 0.7152 + bright[2] * 0.0722 < 95
      ? '#f6f4ff'
      : '#25213a';
  const Body = definition.render,
    Eyes = definition.eyeOverrides?.[a.eyes] ?? eyes[a.eyes],
    Mouth = definition.mouthOverrides?.[a.mouth] ?? mouths[a.mouth];
  const Detail = a.detail ? details[a.detail] : null;
  const accessory = a.accessory ? accessories[a.accessory] : null;
  const Accessory = accessory?.render;
  const props = {
    variant,
    primary: a.primaryColor,
    traits: a.traits,
    paint: `url(#${paintId})`,
    shade: mix(a.primaryColor, 0, 0.38),
    highlight: mix(a.primaryColor, 255, 0.75),
    secondary: a.secondaryColor ?? mix(a.primaryColor, 255, 0.45),
  };
  const renderAccessory = () =>
    Accessory && accessory ? (
      <g
        data-accessory={a.accessory}
        transform={placement(familyAnchors[accessory.slot])}
      >
        <Accessory />
      </g>
    ) : null;
  return (
    <svg
      viewBox="0 0 200 200"
      width={size}
      height={size}
      className={`dot-avatar ${animated ? 'animated' : ''}`}
      data-state={state}
      data-species={a.species}
      data-variant={variant?.id}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={!label}
      style={
        {
          '--dot-face-color': faceColor,
          '--dot-eye-paint': `url(#${eyeId})`,
          '--dot-secondary': props.secondary,
        } as CSSProperties
      }
    >
      <defs>
        <linearGradient id={paintId} x1=".2" y1="0" x2=".8" y2="1">
          <stop offset="0" stopColor={mix(a.primaryColor, 255, 0.28)} />
          <stop offset=".48" stopColor={a.primaryColor} />
          <stop offset="1" stopColor={mix(a.primaryColor, 0, 0.2)} />
        </linearGradient>
        <radialGradient id={eyeId} cx=".35" cy=".25" r=".8">
          <stop stopColor={definition.screen ? '#DAFFFF' : '#665267'} />
          <stop
            offset=".5"
            stopColor={definition.screen ? '#71EDFA' : '#272031'}
          />
          <stop
            offset="1"
            stopColor={definition.screen ? '#36B6D0' : '#151421'}
          />
        </radialGradient>
      </defs>
      <ellipse
        cx="100"
        cy="180"
        rx="47"
        ry="5"
        fill="currentColor"
        opacity=".08"
      />
      {['thinking', 'working', 'waiting', 'success', 'error'].includes(
        state,
      ) && (
        <g
          className="dot-state-indicator"
          transform="translate(168 35)"
          aria-hidden="true"
        >
          <circle
            r="10"
            fill="var(--surface)"
            stroke="currentColor"
            strokeWidth="1"
            opacity=".9"
          />
          {state === 'thinking' ? (
            <g className="dot-state-orbit">
              <circle cx="0" cy="-10" r="2.5" fill="currentColor" />
            </g>
          ) : state === 'working' ? (
            <path
              className="dot-state-orbit"
              d="M0-6 A6 6 0 1 1-6 0"
              stroke="currentColor"
              strokeWidth="2"
              fill="none"
            />
          ) : state === 'success' ? (
            <path
              d="M-5 0 L-1 4 L5-4"
              stroke="currentColor"
              strokeWidth="1.8"
              fill="none"
              strokeLinecap="round"
            />
          ) : (
            <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M0-4 V1" />
              <path d="M0 5h.01" />
            </g>
          )}
        </g>
      )}
      <g className="dot-avatar-body">
        {accessory?.behind && renderAccessory()}
        <Body {...props} />
        <g transform={placement(familyFace)} data-layer="face">
          {Detail && <Detail />}
          <g className="dot-avatar-eyes">
            {variant && a.eyes === variant.eyes ? (
              <VariantEyes variant={variant} />
            ) : (
              <Eyes />
            )}
          </g>
        </g>
        <g
          transform={placement(
            variant ? familyFace : (definition.mouth ?? definition.face),
          )}
        >
          {variant && a.mouth === variant.mouth ? (
            <VariantMouth variant={variant} />
          ) : (
            <Mouth />
          )}
        </g>
        {!accessory?.behind && renderAccessory()}
      </g>
    </svg>
  );
}
