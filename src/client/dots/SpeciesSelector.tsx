import { speciesAppearance } from './defaults';
import {
  speciesIds,
  type DotAppearance,
  type DotSpecies,
} from '../../shared/dot-appearance';
import { t } from '../i18n';
import type { TranslationKey } from '../i18n/en';
import { DotAvatar } from './DotAvatar';
export function SpeciesSelector({
  appearance,
  onSelect,
}: {
  appearance: DotAppearance;
  onSelect: (id: DotSpecies) => void;
}) {
  return (
    <div
      className="dot-species-grid"
      role="group"
      aria-label={t('creator.chooseSpecies')}
    >
      {speciesIds.map((id) => (
        <button
          type="button"
          key={id}
          className="dot-species-card"
          aria-pressed={appearance.species === id}
          onClick={() => onSelect(id)}
        >
          <DotAvatar appearance={speciesAppearance(id)} size={116} />
          <strong>{t(`creator.species.${id}` as TranslationKey)}</strong>
          <small>{t(`creator.characterRole.${id}` as TranslationKey)}</small>
        </button>
      ))}
    </div>
  );
}
