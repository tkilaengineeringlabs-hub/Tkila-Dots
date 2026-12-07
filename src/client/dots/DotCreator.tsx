import type { DotCapabilities } from '../../shared/dot-capabilities';
import { Projects } from '../developer/Projects';
import { variantAppearance } from './variants/catalog';
import { FamilySelector, VariantSelector } from './variants/VariantSelector';
import type { TranslationKey } from '../i18n/en';
import { useEffect, useRef, useState } from 'react';
import { X, ArrowLeft, ArrowRight, Check } from 'lucide-react';
import type { Dot, WorkspaceState } from '../../shared/types';
import {
  buildDotInstructions,
  normalizeAppearance,
  personalityIds,
  type DotPersonality,
} from '../../shared/dot-appearance';
import { localizeNotice, t, useLanguage } from '../i18n';
import { api } from '../api';
import { DotAvatar } from './DotAvatar';
import { AppearanceEditor } from './AppearanceEditor';
const familySteps = [
  'species',
  'variant',
  'appearance',
  'identity',
  'purpose',
  'capabilities',
  'review',
] as const;
const purposes = [
  'assistant',
  'coding',
  'research',
  'writing',
  'business',
  'organization',
] as const;
export function DotCreator({
  dot,
  spaceId,
  workspace,
  onClose,
  onSaved,
}: {
  dot?: Dot;
  spaceId: string;
  workspace: WorkspaceState;
  onClose: () => void;
  onSaved: (dot: Dot) => void;
}) {
  useLanguage();
  const otherFamily =
    dot &&
    dot.appearance &&
    !['blob', 'sprout'].includes(dot.appearance.species);
  const steps = otherFamily
    ? familySteps.filter((s) => s !== 'species' && s !== 'variant')
    : familySteps;
  const [step, setStep] = useState(0);
  const [appearance, setAppearance] = useState(() =>
    dot
      ? normalizeAppearance(dot.appearance)
      : variantAppearance('blob', 'base'),
  );
  const [name, setName] = useState(dot?.name ?? '');
  const [personality, setPersonality] = useState<DotPersonality>(
    dot?.personality ?? { preset: 'friendly', custom: '' },
  );
  const [developer, setDeveloper] = useState(false);
  const [skillChanged, setSkillChanged] = useState(false);
  const [skillsLoaded, setSkillsLoaded] = useState(!dot);
  useEffect(() => {
    if (!dot) return;
    const controller = new AbortController();
    api<{ configuration: DotCapabilities }>(
      `/dots/${dot.id}/capabilities`,
      'GET',
      undefined,
      controller.signal,
    )
      .then(({ configuration }) => {
        setDeveloper(configuration.skills.includes('programming'));
        setSkillsLoaded(true);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [dot]);
  const [purpose, setPurpose] = useState(dot?.purpose ?? '');
  const [purposeChanged, setPurposeChanged] = useState(false);
  const [instructions, setInstructions] = useState(dot?.instructions ?? '');
  const [identityChanged, setIdentityChanged] = useState(false);
  const [instructionsEdited, setInstructionsEdited] = useState(false);
  const [research, setResearch] = useState(dot?.researchAllowed ?? true);
  const [memory, setMemory] = useState(dot?.memoryAllowed ?? true);
  const [spaceIds, setSpaceIds] = useState(dot?.spaceIds ?? [spaceId]);
  const [defaultSpace, setDefaultSpace] = useState(dot?.spaceId ?? spaceId);
  const [learning, setLearning] = useState(dot?.learningContainerId ?? '');
  const [skills, setSkills] = useState(dot?.skillDeliveryEnabled ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const container = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const finalInstructions =
    instructionsEdited || (dot && !identityChanged)
      ? instructions
      : buildDotInstructions(personality, purpose);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    container.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) closeRef.current();
      if (event.key !== 'Tab') return;
      const items = [
        ...(container.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),input:not([disabled]),textarea,select,summary,a[href]',
        ) ?? []),
      ];
      const visible = items.filter((item) => item.getClientRects().length);
      if (
        event.shiftKey &&
        (document.activeElement === visible[0] ||
          document.activeElement === container.current)
      ) {
        event.preventDefault();
        visible.at(-1)?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === visible.at(-1) ||
          document.activeElement === container.current)
      ) {
        event.preventDefault();
        visible[0]?.focus();
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, []);
  useEffect(() => {
    container.current
      ?.querySelector<HTMLElement>('.dot-step-content, .dot-species-step')
      ?.focus();
  }, [step]);
  const stage = steps[step];
  const valid =
    stage === 'identity'
      ? !!name.trim() &&
        (personality.preset !== 'custom' || !!personality.custom.trim())
      : stage === 'purpose'
        ? (!!purpose.trim() || !!dot) &&
          finalInstructions.trim().length >= 3 &&
          finalInstructions.length <= 2000
        : stage === 'capabilities'
          ? spaceIds.includes(defaultSpace) &&
            (!learning || /^[a-z0-9]+(-[a-z0-9]+)*$/.test(learning))
          : true;
  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const saved = await api<Dot>(
        dot ? `/dots/${dot.id}` : '/dots',
        dot ? 'PUT' : 'POST',
        {
          ...(skillChanged ? { skillChanges: { programming: developer } } : {}),
          name: name.trim(),
          instructions: finalInstructions,
          appearance,
          ...(dot && !dot.personality && !identityChanged
            ? {}
            : { personality }),
          ...(dot && !dot.purpose && !purposeChanged ? {} : { purpose }),
          researchAllowed: research,
          memoryAllowed: memory,
          spaceId: defaultSpace,
          spaceIds,
          learningContainerId: learning.trim() || null,
          skillDeliveryEnabled: skills,
        },
      );
      onSaved(saved);
    } catch (e) {
      setError(
        localizeNotice(
          e instanceof Error ? e.message : t('settings.saveError'),
        ),
      );
      setBusy(false);
    }
  }
  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <section
        className={`modal dot-creator ${stage === 'species' || stage === 'variant' ? 'choosing-species' : stage === 'appearance' ? 'customizing-species' : ''}`}
        ref={container}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dot-creator-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2 id="dot-creator-title">
            {t(dot ? 'settings.editDotTitle' : 'settings.newDotTitle')}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label={t('common.dismiss')}
          >
            <X size={18} />
          </button>
        </header>
        <ol className="dot-steps" aria-label={t('creator.progress')}>
          {steps.map((s, i) => (
            <li key={s} aria-current={i === step ? 'step' : undefined}>
              <span>{i < step ? <Check size={12} /> : i + 1}</span>
              <small>
                {s === 'variant'
                  ? appearance.species === 'sprout'
                    ? 'Mimo'
                    : 'Nubi'
                  : t(`creator.${s}` as TranslationKey)}
              </small>
            </li>
          ))}
        </ol>
        {stage === 'species' || stage === 'variant' ? (
          <div className="dot-species-step" tabIndex={-1}>
            <h3>
              {stage === 'species'
                ? t('creator.chooseSpecies')
                : appearance.species === 'sprout'
                  ? 'Mimo'
                  : 'Nubi'}
            </h3>
            {stage === 'species' && (
              <p className="muted">{t('creator.chooseSpeciesHelp')}</p>
            )}
            {stage === 'species' ? (
              <FamilySelector
                appearance={appearance}
                onSelect={(family) => {
                  setAppearance(
                    family === appearance.species
                      ? appearance
                      : variantAppearance(family, 'base'),
                  );
                  setStep(step + 1);
                }}
              />
            ) : (
              <VariantSelector
                appearance={appearance}
                onSelect={(variant) => {
                  if (variant !== (appearance.variant ?? 'base'))
                    setAppearance(
                      variantAppearance(
                        appearance.species === 'sprout' ? 'sprout' : 'blob',
                        variant,
                      ),
                    );
                  setStep(step + 1);
                }}
              />
            )}
          </div>
        ) : (
          <div className="dot-creator-content">
            <div className="dot-preview">
              <DotAvatar
                appearance={appearance}
                size={240}
                animated
                label={name.trim() || t('creator.preview')}
              />
              {name.trim() && <strong>{name}</strong>}
            </div>
            <div className="dot-step-content" key={step} tabIndex={-1}>
              {stage === 'appearance' && (
                <>
                  <h3>{t('creator.appearancePrompt')}</h3>
                  <AppearanceEditor
                    appearance={appearance}
                    onChange={setAppearance}
                  />
                </>
              )}
              {stage === 'identity' && (
                <>
                  <label className="field-label" htmlFor="dot-name">
                    {t('creator.name')}
                  </label>
                  <input
                    id="dot-name"
                    value={name}
                    maxLength={40}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('creator.namePlaceholder')}
                  />
                  <h3>{t('creator.personality')}</h3>
                  <div className="dot-presets">
                    {personalityIds.map((p) => (
                      <button
                        type="button"
                        key={p}
                        aria-pressed={personality.preset === p}
                        onClick={() => {
                          setPersonality({ ...personality, preset: p });
                          setIdentityChanged(true);
                        }}
                      >
                        {t(`creator.personality.${p}` as TranslationKey)}
                      </button>
                    ))}
                  </div>
                  {personality.preset === 'custom' && (
                    <textarea
                      aria-label={t('creator.customPersonality')}
                      placeholder={t('creator.customPersonality')}
                      maxLength={500}
                      value={personality.custom}
                      onChange={(e) => {
                        setPersonality({
                          ...personality,
                          custom: e.target.value,
                        });
                        setIdentityChanged(true);
                      }}
                    />
                  )}
                </>
              )}
              {stage === 'purpose' && (
                <>
                  <label className="field-label" htmlFor="dot-purpose">
                    {t('creator.purposePrompt')}
                  </label>
                  <textarea
                    id="dot-purpose"
                    value={purpose}
                    maxLength={1500}
                    rows={4}
                    placeholder={t('creator.purposePlaceholder')}
                    onChange={(e) => {
                      setPurpose(e.target.value);
                      setPurposeChanged(true);
                    }}
                  />
                  <div className="dot-presets">
                    {purposes.map((p) => (
                      <button
                        type="button"
                        key={p}
                        disabled={!skillsLoaded}
                        aria-pressed={
                          purpose ===
                          t(`creator.purposeDescription.${p}` as TranslationKey)
                        }
                        onClick={() => {
                          setPurpose(
                            t(
                              `creator.purposeDescription.${p}` as TranslationKey,
                            ),
                          );
                          if (p === 'coding') {
                            setDeveloper(true);
                            setSkillChanged(true);
                          }
                          setPurposeChanged(true);
                        }}
                      >
                        {t(`creator.purpose.${p}` as TranslationKey)}
                      </button>
                    ))}
                  </div>
                  {developer && (
                    <p className="muted" role="status">
                      <strong>✓ {t('creator.developerSelected')}</strong>
                      <br />
                      {t('creator.developerSummary')}
                    </p>
                  )}
                  <details className="dot-advanced">
                    <summary>{t('settings.instructions')}</summary>
                    <p className="muted">{t('creator.instructionsHelp')}</p>
                    <textarea
                      aria-label={t('settings.instructions')}
                      value={finalInstructions}
                      maxLength={2000}
                      rows={5}
                      onChange={(e) => {
                        setInstructions(e.target.value);
                        setInstructionsEdited(true);
                      }}
                    />
                    <small>{finalInstructions.length}/2000</small>
                  </details>
                </>
              )}
              {stage === 'capabilities' && (
                <>
                  <h3>{t('creator.capabilitiesPrompt')}</h3>
                  <label className="permission-row">
                    <input
                      type="checkbox"
                      checked={developer}
                      disabled={!skillsLoaded}
                      onChange={(e) => {
                        setDeveloper(e.target.checked);
                        setSkillChanged(true);
                      }}
                    />
                    <span>
                      <strong>{t('creator.purpose.coding')}</strong>
                      <small>{t('creator.developerCapabilities')}</small>
                    </span>
                  </label>
                  {developer &&
                    (dot ? (
                      <Projects dotId={dot.id} />
                    ) : (
                      <section>
                        <h3>{t('developer.projects')}</h3>
                        <p className="muted">
                          {t('creator.developerNeedsProject')}
                        </p>
                        <button type="button" disabled>
                          + {t('developer.authorize')}
                        </button>
                        <p className="muted">
                          {t('creator.authorizeAfterCreate')}
                        </p>
                      </section>
                    ))}
                  <label className="permission-row">
                    <input
                      type="checkbox"
                      checked={research}
                      onChange={(e) => setResearch(e.target.checked)}
                    />
                    <span>
                      <strong>{t('settings.research')}</strong>
                      <small>{t('settings.researchHelp')}</small>
                    </span>
                  </label>
                  <label className="permission-row">
                    <input
                      type="checkbox"
                      checked={memory}
                      onChange={(e) => setMemory(e.target.checked)}
                    />
                    <span>
                      <strong>{t('settings.memory')}</strong>
                      <small>{t('settings.memoryHelp')}</small>
                    </span>
                  </label>
                  <p className="muted">{t('creator.computerHelp')}</p>
                  <details className="dot-advanced">
                    <summary>{t('settings.spaceAccess')}</summary>
                    <p className="muted">{t('settings.spaceAccessHelp')}</p>
                    {workspace.spaces.map((space) => (
                      <label className="permission-row" key={space.id}>
                        <input
                          type="checkbox"
                          checked={spaceIds.includes(space.id)}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...spaceIds, space.id]
                              : spaceIds.filter((id) => id !== space.id);
                            setSpaceIds(next);
                            if (!next.includes(defaultSpace))
                              setDefaultSpace(next[0] ?? '');
                          }}
                        />
                        <span>{space.name}</span>
                      </label>
                    ))}
                    <label className="field-label" htmlFor="dot-default-space">
                      {t('settings.defaultSpace')}
                    </label>
                    <select
                      id="dot-default-space"
                      value={defaultSpace}
                      onChange={(e) => setDefaultSpace(e.target.value)}
                    >
                      <option value="" disabled>
                        {t('settings.chooseSpace')}
                      </option>
                      {workspace.spaces
                        .filter((s) => spaceIds.includes(s.id))
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </details>
                  <details className="dot-advanced">
                    <summary>{t('settings.learning')}</summary>
                    <label className="field-label" htmlFor="dot-learning">
                      {t('settings.learningContainer')}
                    </label>
                    <input
                      id="dot-learning"
                      value={learning}
                      maxLength={64}
                      onChange={(e) => {
                        setLearning(e.target.value);
                        if (!e.target.value.trim()) setSkills(false);
                      }}
                    />
                    <p className="muted">{t('settings.learningHelp')}</p>
                    <label className="permission-row">
                      <input
                        type="checkbox"
                        checked={skills}
                        disabled={!learning.trim()}
                        onChange={(e) => setSkills(e.target.checked)}
                      />
                      <span>
                        <strong>{t('settings.skills')}</strong>
                        <small>{t('settings.skillsHelp')}</small>
                      </span>
                    </label>
                  </details>
                </>
              )}
              {stage === 'review' && (
                <div className="dot-review">
                  <h3>{name}</h3>
                  <dl>
                    <dt>{t('creator.personality')}</dt>
                    <dd>
                      {personality.preset === 'custom'
                        ? personality.custom
                        : dot && !dot.personality && !identityChanged
                          ? t('creator.existingPersonality')
                          : t(
                              `creator.personality.${personality.preset}` as TranslationKey,
                            )}
                    </dd>
                    <dt>{t('creator.purpose')}</dt>
                    <dd>{purpose || finalInstructions}</dd>
                    <dt>{t('creator.capabilities')}</dt>
                    <dd>
                      {[
                        research && t('settings.research'),
                        memory && t('settings.memory'),
                        skills && t('settings.skills'),
                      ]
                        .filter(Boolean)
                        .join(' · ') || t('creator.piece.none')}
                    </dd>
                  </dl>
                </div>
              )}
            </div>
          </div>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            disabled={busy}
            onClick={() => (step ? setStep(step - 1) : onClose())}
          >
            <ArrowLeft size={14} />
            {t(step ? 'creator.back' : 'common.cancel')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !valid || !skillsLoaded}
            onClick={() =>
              step === steps.length - 1 ? void save() : setStep(step + 1)
            }
          >
            {busy
              ? t('common.saving')
              : step === steps.length - 1
                ? t(dot ? 'creator.saveChanges' : 'creator.create')
                : t('creator.next')}
            {step < steps.length - 1 && <ArrowRight size={14} />}
          </button>
        </footer>
      </section>
    </div>
  );
}
