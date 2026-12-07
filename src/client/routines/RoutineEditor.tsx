import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Dot } from '../../shared/types';
import type {
  DotRoutine,
  RoutineOccurrence,
  RoutineSchedule,
} from '../../shared/routines';
import { api } from '../api';
import { t, useLanguage, formatDate, localizeNotice } from '../i18n';
function dateInZone(zone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
export function RoutineEditor({
  dot,
  routine,
  onClose,
  onSaved,
}: {
  dot: Dot;
  routine?: DotRoutine;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  useLanguage();
  const zone =
    routine?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [timezone, setTimezone] = useState(zone),
    [name, setName] = useState(routine?.name ?? ''),
    [objective, setObjective] = useState(routine?.objective ?? ''),
    [context, setContext] = useState(routine?.context ?? ''),
    [schedule, setSchedule] = useState<RoutineSchedule>(
      routine?.schedule ?? {
        kind: 'once',
        time: '09:00',
        startDate: dateInZone(zone),
        everyDays: 1,
        weekdays: [1],
      },
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [occurrences, setOccurrences] = useState<RoutineOccurrence[]>([]);
  const root = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => previous?.focus();
  }, []);
  useEffect(() => {
    if (!routine) return;
    const controller = new AbortController();
    api<{ occurrences: RoutineOccurrence[] }>(
      `/routines/${routine.id}`,
      'GET',
      undefined,
      controller.signal,
    )
      .then((data) => setOccurrences(data.occurrences))
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [routine]);
  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={root}
        className="dialog routine-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="routine-heading"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) onClose();
          if (event.key === 'Tab') {
            const focusable = [
              ...(root.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),summary',
              ) ?? []),
            ];
            const first = focusable[0],
              last = focusable.at(-1);
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <button
          className="dialog-close"
          disabled={busy}
          onClick={onClose}
          aria-label={t('common.cancel')}
        >
          <X size={18} />
        </button>
        <h2 id="routine-heading">
          {t(routine ? 'routines.edit' : 'routines.scheduleDot', {
            name: dot.name,
          })}
        </h2>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError('');
            try {
              await api(
                routine
                  ? `/routines/${routine.id}`
                  : `/dots/${dot.id}/routines`,
                routine ? 'PUT' : 'POST',
                {
                  name: name.trim() || objective.split('\n')[0].slice(0, 120),
                  objective,
                  context,
                  timezone,
                  schedule,
                },
              );
              await onSaved();
              onClose();
            } catch (error) {
              setError(
                error instanceof Error ? error.message : t('errors.save'),
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {t('routines.objective', { name: dot.name })}
            <textarea
              ref={input}
              required
              minLength={3}
              maxLength={4000}
              rows={4}
              value={objective}
              onChange={(event) => setObjective(event.target.value)}
            />
          </label>
          <label>
            {t('routines.name')}
            <input
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('routines.nameOptional')}
            />
          </label>
          <h3>{t('routines.when')}</h3>
          <div className="routine-kinds">
            {(['once', 'daily', 'weekly', 'interval', 'custom'] as const).map(
              (kind) => (
                <button
                  type="button"
                  key={kind}
                  aria-pressed={kind === schedule.kind}
                  onClick={() => setSchedule({ ...schedule, kind })}
                >
                  {t(`routines.kind.${kind}`)}
                </button>
              ),
            )}
          </div>
          <div className="routine-time-fields">
            <label>
              {t(
                schedule.kind === 'once'
                  ? 'routines.date'
                  : 'routines.startDate',
              )}
              <input
                type="date"
                required
                value={schedule.startDate}
                onChange={(event) =>
                  setSchedule({ ...schedule, startDate: event.target.value })
                }
              />
            </label>
            <label>
              {t('routines.time')}
              <input
                type="time"
                required
                value={schedule.time}
                onChange={(event) =>
                  setSchedule({ ...schedule, time: event.target.value })
                }
              />
            </label>
          </div>
          {(schedule.kind === 'interval' || schedule.kind === 'custom') && (
            <label>
              {t('routines.everyDays')}
              <input
                type="number"
                min={1}
                max={365}
                required
                value={schedule.everyDays}
                onChange={(event) =>
                  setSchedule({
                    ...schedule,
                    everyDays: Number(event.target.value),
                  })
                }
              />
            </label>
          )}
          {(schedule.kind === 'weekly' || schedule.kind === 'custom') && (
            <div>
              <p>{t('routines.weekdays')}</p>
              <div className="routine-weekdays">
                {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={schedule.weekdays.includes(day)}
                    onClick={() =>
                      setSchedule({
                        ...schedule,
                        weekdays: schedule.weekdays.includes(day)
                          ? schedule.weekdays.filter((value) => value !== day)
                          : [...schedule.weekdays, day],
                      })
                    }
                  >
                    {formatDate(Date.UTC(2026, 0, 4 + day), {
                      weekday: 'short',
                      timeZone: 'UTC',
                    })}
                  </button>
                ))}
              </div>
              {schedule.kind === 'custom' && (
                <p className="muted">{t('routines.customHint')}</p>
              )}
            </div>
          )}
          <label>
            {t('routines.timezone')}
            <input
              required
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              list="routine-zones"
            />
            <datalist id="routine-zones">
              {[
                zone,
                'America/Mexico_City',
                'Europe/Madrid',
                'America/New_York',
                'UTC',
              ]
                .filter((z, i, list) => list.indexOf(z) === i)
                .map((z) => (
                  <option key={z} value={z} />
                ))}
            </datalist>
          </label>
          <details>
            <summary>{t('dotTasks.context')}</summary>
            <textarea
              rows={3}
              maxLength={6000}
              value={context}
              onChange={(event) => setContext(event.target.value)}
            />
          </details>
          <p className="muted">{t('routines.backgroundHint')}</p>
          {routine?.lastError && (
            <p className="error">{localizeNotice(routine.lastError)}</p>
          )}
          {occurrences.length > 0 && (
            <details>
              <summary>{t('dotTasks.activity')}</summary>
              {occurrences.map((occurrence) => (
                <p key={occurrence.id} className="muted">
                  {formatDate(occurrence.scheduledFor, {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}{' '}
                  · {t(`routines.occurrence.${occurrence.status}`)}
                  {occurrence.error && (
                    <> — {localizeNotice(occurrence.error)}</>
                  )}
                </p>
              ))}
            </details>
          )}
          {error && (
            <p role="alert" className="error">
              {localizeNotice(error)}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" disabled={busy} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button className="primary" disabled={busy}>
              {t(
                busy
                  ? 'common.saving'
                  : routine
                    ? 'common.save'
                    : 'routines.create',
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
