import { localizedStatus, useLanguage } from './i18n';
import type { DotAppearance } from '../shared/dot-appearance';
import { DotAvatar } from './dots/DotAvatar';
export function Mascot({
  state = 'idle',
  small = false,
  name = 'Dot',
  decorative = false,
  appearance,
}: {
  state?: string;
  small?: boolean;
  identity?: string;
  name?: string;
  decorative?: boolean;
  appearance?: DotAppearance;
}) {
  useLanguage();
  return (
    <span className={`mascot ${state} ${small ? 'small' : ''}`}>
      <DotAvatar
        appearance={appearance}
        size="100%"
        animated={!small && state !== 'paused'}
        label={decorative ? undefined : `${name}: ${localizedStatus(state)}`}
        state={
          state === 'waiting_approval' || state === 'waiting'
            ? 'waiting'
            : state === 'completed' || state === 'success'
              ? 'success'
              : state === 'failed' || state === 'error'
                ? 'error'
                : state === 'thinking'
                  ? 'thinking'
                  : state === 'working'
                    ? 'working'
                    : 'idle'
        }
      />
    </span>
  );
}
