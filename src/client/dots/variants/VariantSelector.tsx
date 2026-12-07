import type { DotAppearance } from '../../../shared/dot-appearance';
import { t } from '../../i18n';
import { DotAvatar } from '../DotAvatar';
import {
  familyVariants,
  variantAppearance,
  type Family,
  type VariantId,
} from './catalog';
export function FamilySelector({
  appearance,
  onSelect,
}: {
  appearance: DotAppearance;
  onSelect: (family: Family) => void;
}) {
  return (
    <div
      className="dot-species-grid dot-family-grid"
      role="group"
      aria-label={t('creator.chooseSpecies')}
    >
      {(['blob', 'sprout'] as const).map((family) => (
        <button
          key={family}
          type="button"
          className="dot-species-card"
          aria-pressed={appearance.species === family}
          onClick={() => onSelect(family)}
        >
          <DotAvatar
            appearance={variantAppearance(family, 'base')}
            size={200}
          />
          <strong>{family === 'blob' ? 'Nubi' : 'Mimo'}</strong>
          <small>{t(`creator.characterRole.${family}`)}</small>
        </button>
      ))}
    </div>
  );
}
export function VariantSelector({
  appearance,
  onSelect,
}: {
  appearance: DotAppearance;
  onSelect: (variant: VariantId) => void;
}) {
  const family = appearance.species === 'sprout' ? 'sprout' : 'blob';
  return (
    <div
      className="dot-species-grid dot-variant-grid"
      role="group"
      aria-label={t('creator.appearance')}
    >
      {familyVariants[family].map((v) => (
        <button
          key={v.id}
          type="button"
          className="dot-species-card"
          aria-pressed={(appearance.variant ?? 'base') === v.id}
          onClick={() => onSelect(v.id)}
        >
          <DotAvatar appearance={variantAppearance(family, v.id)} size={148} />
          <strong>{v.name}</strong>
        </button>
      ))}
    </div>
  );
}
