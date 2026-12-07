import { species } from './species';
import {
  accessoryIds,
  detailIds,
  eyeIds,
  mouthIds,
  type DotAppearance,
} from '../../shared/dot-appearance';
import { t } from '../i18n';
import type { TranslationKey } from '../i18n/en';
import { DotAvatar } from './DotAvatar';
const colors = [
  '#FF842E',
  '#479BF8',
  '#77BE3F',
  '#8850CB',
  '#E98AB8',
  '#D94B39',
  '#F8CA3F',
  '#292632',
  '#E7E8EF',
];
const categories = [
  { key: 'eyes', ids: eyeIds },
  { key: 'mouth', ids: mouthIds },
  { key: 'accessory', ids: [null, ...accessoryIds] },
  { key: 'detail', ids: [null, ...detailIds] },
] as const;
export function AppearanceEditor({
  appearance,
  onChange,
}: {
  appearance: DotAppearance;
  onChange: (value: DotAppearance) => void;
}) {
  return (
    <div className="appearance-editor">
      <section className="dot-picker">
        <h4>{t('creator.bodyColor')}</h4>
        <div
          className="dot-options"
          role="group"
          aria-label={t('creator.bodyColor')}
        >
          {colors.map((color, i) => (
            <button
              type="button"
              className="color-option"
              key={color}
              aria-pressed={
                appearance.primaryColor.toLowerCase() === color.toLowerCase()
              }
              aria-label={t(`creator.color${i}` as TranslationKey)}
              title={t(`creator.color${i}` as TranslationKey)}
              onClick={() => onChange({ ...appearance, primaryColor: color })}
            >
              <span style={{ backgroundColor: color }} />
            </button>
          ))}
        </div>
        <div className="dot-color-fields">
          <label className="dot-custom-color">
            {t('creator.customColor')}
            <input
              type="color"
              value={appearance.primaryColor}
              onChange={(e) =>
                onChange({ ...appearance, primaryColor: e.target.value })
              }
            />
          </label>
          <label className="dot-custom-color">
            {t('creator.secondaryColor')}
            <input
              type="color"
              value={appearance.secondaryColor ?? '#E5DDF4'}
              onChange={(e) =>
                onChange({ ...appearance, secondaryColor: e.target.value })
              }
            />
          </label>
          {appearance.secondaryColor && (
            <button
              type="button"
              className="text-button"
              onClick={() => onChange({ ...appearance, secondaryColor: null })}
            >
              {t('creator.autoColor')}
            </button>
          )}
        </div>
      </section>
      {categories.map(({ key, ids }) => (
        <section className="dot-picker" key={key}>
          <h4>{t(`creator.${key}` as TranslationKey)}</h4>
          <div
            className="dot-options"
            role="group"
            aria-label={t(`creator.${key}` as TranslationKey)}
          >
            {ids.map((id) => (
              <button
                type="button"
                key={id ?? 'none'}
                className="piece-option"
                aria-pressed={appearance[key] === id}
                aria-label={t(
                  `creator.piece.${id ?? 'none'}` as TranslationKey,
                )}
                title={t(`creator.piece.${id ?? 'none'}` as TranslationKey)}
                onClick={() => onChange({ ...appearance, [key]: id })}
              >
                <DotAvatar
                  appearance={{
                    ...appearance,
                    [key]: id,
                    ...(key === 'eyes' || key === 'mouth'
                      ? { accessory: null }
                      : {}),
                  }}
                  size={62}
                />
              </button>
            ))}
          </div>
        </section>
      ))}
      {!!species[appearance.species].traits?.length && (
        <section className="dot-picker">
          <h4>{t('creator.anatomy')}</h4>
          <div className="dot-options">
            {species[appearance.species].traits?.map((id) => (
              <button
                type="button"
                className="piece-option dot-trait-option"
                key={id}
                aria-pressed={appearance.traits[id]}
                aria-label={t(`creator.trait.${id}` as TranslationKey)}
                onClick={() =>
                  onChange({
                    ...appearance,
                    traits: {
                      ...appearance.traits,
                      [id]: !appearance.traits[id],
                    },
                  })
                }
              >
                <DotAvatar
                  appearance={{
                    ...appearance,
                    traits: { ...appearance.traits, [id]: true },
                  }}
                  size={62}
                />
                <small>{t(`creator.trait.${id}` as TranslationKey)}</small>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
