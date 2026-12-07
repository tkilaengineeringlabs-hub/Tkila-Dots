import { useId } from 'react';
export function blend(color: string, target: number, amount: number) {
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
/** Local gradients keep each material dimensional and safe for multiple SVG instances. */
export function useMaterial(primary: string, secondary: string) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const key = `surface-${id}`;
  const url = (part: string) => `url(#${key}-${part})`;
  return {
    main: url('main'),
    edge: url('edge'),
    accent: url('accent'),
    metal: url('metal'),
    shine: url('shine'),
    dark: blend(primary, 0, 0.57),
    light: blend(primary, 255, 0.55),
    defs: (
      <defs>
        <radialGradient id={`${key}-main`} cx=".32" cy=".23" r=".8">
          <stop stopColor={blend(primary, 255, 0.46)} />
          <stop offset=".38" stopColor={primary} />
          <stop offset=".78" stopColor={blend(primary, 0, 0.22)} />
          <stop offset="1" stopColor={blend(primary, 0, 0.5)} />
        </radialGradient>
        <linearGradient id={`${key}-edge`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor={blend(primary, 255, 0.18)} />
          <stop offset=".5" stopColor={blend(primary, 0, 0.25)} />
          <stop offset="1" stopColor={blend(primary, 0, 0.65)} />
        </linearGradient>
        <radialGradient id={`${key}-accent`} cx=".3" cy=".2" r=".9">
          <stop stopColor={blend(secondary, 255, 0.5)} />
          <stop offset=".5" stopColor={secondary} />
          <stop offset="1" stopColor={blend(secondary, 0, 0.42)} />
        </radialGradient>
        <linearGradient id={`${key}-metal`} x1="0" y1="0" x2=".8" y2="1">
          <stop stopColor={blend(primary, 255, 0.65)} />
          <stop offset=".28" stopColor={primary} />
          <stop offset=".54" stopColor={blend(primary, 255, 0.32)} />
          <stop offset="1" stopColor={blend(primary, 0, 0.35)} />
        </linearGradient>
        <radialGradient id={`${key}-shine`} cx=".25" cy=".15" r=".85">
          <stop stopColor="#fff" stopOpacity=".48" />
          <stop offset=".4" stopColor="#fff" stopOpacity=".07" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
    ),
  };
}
