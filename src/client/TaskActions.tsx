import { t, useLanguage } from './i18n';
import { Clock3, Pause, Play, Square } from 'lucide-react';
import type { Action, Settings, Task } from '../shared/types';
export function TaskActions({
  task,
  busy,
  settings,
  onAction,
  onSchedule,
}: {
  task: Task;
  busy: boolean;
  settings: Settings;
  onAction: (action: Action) => void;
  onSchedule: () => void;
}) {
  useLanguage();
  const waiting = task.phase === 'waiting_approval';
  const active = task.status === 'running' || task.status === 'queued';
  if (task.kind === 'dot') {
    return (
      <div className="task-controls">
        {(active || task.status === 'paused') && !waiting && (
          <button disabled={busy} onClick={() => onAction('cancel')}>
            <Square size={12} />
            {t('common.cancel')}
          </button>
        )}
        {(task.status === 'failed' ||
          (task.status === 'paused' && !waiting)) && (
          <button
            disabled={busy || settings.paused}
            onClick={() => onAction('run')}
          >
            <Play size={14} />
            {t(task.status === 'failed' ? 'tasks.retry' : 'tasks.resume')}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="task-controls">
      {active ? (
        <button disabled={busy} onClick={() => onAction('pause')}>
          <Pause size={14} />
          {t('tasks.pause')}
        </button>
      ) : !waiting ? (
        <button
          disabled={busy || settings.paused || !settings.researchAllowed}
          onClick={() => onAction('run')}
        >
          <Play size={14} />
          {task.status === 'failed'
            ? t('tasks.retry')
            : task.status === 'paused'
              ? t('tasks.resume')
              : t('tasks.runAgain')}
        </button>
      ) : null}
      {task.status === 'completed' && !!task.intervalSeconds && (
        <button disabled={busy} onClick={() => onAction('pause')}>
          <Pause size={14} />
          {t('tasks.pauseSchedule')}
        </button>
      )}
      {
        <button onClick={onSchedule}>
          <Clock3 size={14} />
          {task.intervalSeconds
            ? t('tasks.editSchedule')
            : t('tasks.setSchedule')}
        </button>
      }
      {task.status !== 'cancelled' && (
        <button
          disabled={busy}
          className="quiet-button"
          onClick={() => onAction('cancel')}
        >
          <Square size={12} />
          {t('common.cancel')}
        </button>
      )}
    </div>
  );
}
