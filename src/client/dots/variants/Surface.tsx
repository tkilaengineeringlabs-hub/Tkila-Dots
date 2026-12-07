import { useId } from 'react';
import { blend } from '../species/Material';
import type { CharacterVariant } from './catalog';
export function useSurface(
  primary: string,
  secondary: string,
  material: CharacterVariant['material'],
) {
  const id = 'character-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const url = (suffix: string) => `url(#${id}-${suffix})`;
  const translucent = material === 'frost' || material === 'water';
  const dark = material === 'shadow';
  return {
    body: url('body'),
    limb: url('limb'),
    head: url('leaf'),
    shine: url('shine'),
    rim: dark
      ? secondary
      : translucent
        ? blend(secondary, 255, 0.6)
        : blend(primary, 255, 0.35),
    shadow: blend(primary, 0, 0.55),
    blur: url('blur'),
    glow: url('glow'),
    eye: url('eye'),
    maskId: id + '-clip',
    defs: (
      <defs>
        <radialGradient id={id + '-body'} cx=".31" cy=".22" r=".82">
          <stop
            stopColor={
              dark
                ? blend(primary, 255, 0.08)
                : blend(primary, 255, translucent ? 0.85 : 0.47)
            }
          />
          <stop
            offset=".22"
            stopColor={
              dark
                ? blend(primary, 255, 0.03)
                : blend(primary, 255, translucent ? 0.4 : 0.13)
            }
          />
          <stop offset=".5" stopColor={primary} />
          <stop
            offset=".82"
            stopColor={blend(primary, 0, dark ? 0.55 : 0.15)}
          />
          <stop
            offset="1"
            stopColor={blend(
              primary,
              0,
              dark ? 0.8 : translucent ? 0.19 : 0.35,
            )}
          />
        </radialGradient>
        <radialGradient id={id + '-limb'} cx=".27" cy=".19" r=".92">
          <stop stopColor={blend(primary, 255, 0.38)} />
          <stop offset=".42" stopColor={primary} />
          <stop offset="1" stopColor={blend(primary, 0, 0.48)} />
        </radialGradient>
        <linearGradient id={id + '-leaf'} x1="0" y1="0" x2=".7" y2="1">
          <stop stopColor={blend(secondary, 255, 0.44)} />
          <stop offset=".4" stopColor={secondary} />
          <stop offset="1" stopColor={blend(secondary, 0, 0.5)} />
        </linearGradient>
        <radialGradient id={id + '-shine'} cx=".15" cy=".08" r=".95">
          <stop stopColor={dark ? secondary : '#fff'} stopOpacity=".8" />
          <stop
            offset=".3"
            stopColor={dark ? secondary : '#fff'}
            stopOpacity=".28"
          />
          <stop offset=".7" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id + '-eye'} cx=".29" cy=".22" r=".8">
          <stop stopColor="#493B35" />
          <stop offset=".3" stopColor="#181014" />
          <stop offset="1" stopColor="#030307" />
        </radialGradient>
        <filter id={id + '-blur'} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <filter id={id + '-glow'} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="2" />
          <feMerge>
            <feMergeNode />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
    ),
  };
}
export type Surface = ReturnType<typeof useSurface>;
