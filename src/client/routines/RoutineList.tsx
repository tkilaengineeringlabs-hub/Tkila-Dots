import { taskAvatarState } from '../tasks/state';
import { useState } from 'react';
import { CalendarClock, Plus } from 'lucide-react';
import type { Dot, Task } from '../../shared/types';
import type { DotRoutine } from '../../shared/routines';
import { api } from '../api';
import { t, useLanguage, formatDate, localizeNotice } from '../i18n';
import { DotAvatar } from '../dots/DotAvatar';
export function scheduleLabel(routine: DotRoutine) {
  const s = routine.schedule;
  const days = s.weekdays
    .map((day) =>
      formatDate(Date.UTC(2026, 0, 4 + day), {
        weekday: 'short',
        timeZone: 'UTC',
      }),
    )
    .join(', ');
  return `${s.kind === 'weekly' ? days : s.kind === 'interval' || s.kind === 'custom' ? t('routines.intervalLabel', { count: s.everyDays }) : s.kind === 'once' ? s.startDate : t('routines.kind.daily')}${s.kind === 'custom' && days ? ' · ' + days : ''} · ${s.time} · ${routine.timezone}`;
}
export function RoutineList({
  routines,
  dots,
  onCreate,
  onEdit,
  onTask,
  onChanged,
  tasks = [],
}: {
  routines: DotRoutine[];
  dots: Dot[];
  onCreate?: () => void;
  onEdit: (routine: DotRoutine) => void;
  onTask: (taskId: string) => void;
  onChanged: () => Promise<void> | void;
  tasks?: Task[];
}) {
  useLanguage();
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  async function change(
    routine: DotRoutine,
    action: 'run' | 'toggle' | 'delete',
  ) {
    if (busy) return;
    setBusy(routine.id);
    setError('');
    try {
      if (action === 'run') {
        const task = await api<Task>(`/routines/${routine.id}/run`, 'POST', {});
        await onChanged();
        onTask(task.id);
      } else {
        await api(
          action === 'toggle'
            ? `/routines/${routine.id}/enabled`
            : `/routines/${routine.id}`,
          action === 'toggle' ? 'POST' : 'DELETE',
          action === 'toggle' ? { enabled: !routine.enabled } : {},
        );
        await onChanged();
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : t('errors.save'));
    } finally {
      setBusy('');
    }
  }
  return (
    <section className="routine-list">
      <header>
        <h3>
          <CalendarClock size={15} />
          {t('routines.scheduled')}
        </h3>
        {onCreate && (
          <button onClick={onCreate}>
            <Plus size={14} />
            {t('routines.schedule')}
          </button>
        )}
      </header>
      {error && (
        <p role="alert" className="error">
          {localizeNotice(error)}
        </p>
      )}
      {routines.map((routine) => {
        const dot = dots.find((dot) => dot.id === routine.dotId);
        const task = tasks.find((task) => task.id === routine.lastTaskId);
        const avatarState =
          task &&
          (task.status === 'running' ||
            task.status === 'paused' ||
            task.status === 'failed' ||
            Date.now() - task.updatedAt < 15000)
            ? taskAvatarState(task)
            : 'idle';
        return (
          <article key={routine.id} className="routine-row">
            {dot && (
              <DotAvatar
                appearance={dot.appearance}
                size={40}
                state={avatarState}
              />
            )}
            <div>
              <button className="routine-title" onClick={() => onEdit(routine)}>
                {routine.name}
              </button>
              {dot && <small>{dot.name}</small>}
              <p className="muted">{scheduleLabel(routine)}</p>
              <p className="muted">
                {!routine.enabled
                  ? t(
                      routine.nextRunAt === null &&
                        routine.schedule.kind === 'once'
                        ? 'routines.finished'
                        : 'routines.paused',
                    )
                  : routine.nextRunAt
                    ? t('routines.next', {
                        date: formatDate(routine.nextRunAt, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        }),
                      })
                    : t('routines.dispatchPending')}
              </p>
              {routine.lastError && (
                <p className="error">{localizeNotice(routine.lastError)}</p>
              )}
              <div className="routine-controls">
                <button
                  disabled={!!busy}
                  onClick={() => void change(routine, 'run')}
                >
                  {t('routines.runNow')}
                </button>
                <button onClick={() => onEdit(routine)}>
                  {t('routines.editAction')}
                </button>
                <button
                  disabled={
                    !!busy ||
                    (!routine.enabled &&
                      routine.nextRunAt === null &&
                      routine.schedule.kind === 'once')
                  }
                  title={
                    !routine.enabled &&
                    routine.nextRunAt === null &&
                    routine.schedule.kind === 'once'
                      ? t('routines.future')
                      : undefined
                  }
                  onClick={() => void change(routine, 'toggle')}
                >
                  {t(routine.enabled ? 'routines.pause' : 'routines.resume')}
                </button>
                {routine.lastTaskId && (
                  <button onClick={() => onTask(routine.lastTaskId!)}>
                    {t('routines.lastTask')}
                  </button>
                )}
                <button
                  disabled={!!busy}
                  onClick={() => void change(routine, 'delete')}
                >
                  {t('routines.delete')}
                </button>
              </div>
            </div>
          </article>
        );
      })}
      {!routines.length && <p className="muted">{t('routines.empty')}</p>}
    </section>
  );
}
