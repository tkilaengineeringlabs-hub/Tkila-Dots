import { formatDate, t, useLanguage } from './i18n';
import {
  CheckCheck,
  ChevronRight,
  LoaderCircle,
  MessageCircle,
} from 'lucide-react';
import { DotAvatar } from './dots/DotAvatar';
import { taskAvatarState } from './tasks/state';
import { taskTitle } from './tasks/groups';
import type { Dot, Task } from '../shared/types';
import { Mascot } from './Mascot';
export const relative = (value: number) => {
  const minutes = Math.floor((Date.now() - value) / 60000);
  return minutes < 1
    ? t('time.justNow')
    : minutes < 60
      ? t('time.minutesAgo', { count: minutes })
      : minutes < 1440
        ? t('time.hoursAgo', { count: Math.floor(minutes / 60) })
        : formatDate(value);
};
export const statusLabel = (task: Task) =>
  task.phase === 'recovery_required'
    ? t('dotTasks.phase.recovery_required')
    : task.kind === 'dot' &&
        !['cancelled', 'paused'].includes(task.status) &&
        task.phase
      ? t(`dotTasks.phase.${task.phase}`)
      : task.phase === 'waiting_approval'
        ? t('dotTasks.needsApproval')
        : task.status === 'completed' && task.nextRunAt
          ? t('tasks.scheduled')
          : t(`status.${task.status}`);
export function Status({ task }: { task: Task }) {
  useLanguage();
  return (
    <span className={`status ${task.status}`}>
      <span />
      {statusLabel(task)}
    </span>
  );
}

export function TaskRow({
  task,
  onClick,
  dot,
}: {
  task: Task;
  dot?: Dot;
  onClick: () => void;
}) {
  useLanguage();
  return (
    <button className="task-row" onClick={onClick}>
      <span className="task-row-icon">
        {dot ? (
          <DotAvatar
            appearance={dot.appearance}
            size={40}
            state={taskAvatarState(task)}
            animated={task.status === 'running'}
          />
        ) : task.status === 'completed' ? (
          <CheckCheck size={19} />
        ) : task.status === 'running' ? (
          <LoaderCircle className="spin" size={19} />
        ) : (
          <MessageCircle size={19} />
        )}
      </span>
      <div>
        <strong>{taskTitle(task)}</strong>
        {dot && <small className="task-dot-name">{dot.name}</small>}
        <span>
          {task.intervalSeconds
            ? t(
                task.intervalSeconds < 3600
                  ? 'tasks.repeatMinutes'
                  : 'tasks.repeatHours',
                {
                  count:
                    task.intervalSeconds < 3600
                      ? task.intervalSeconds / 60
                      : task.intervalSeconds / 3600,
                },
              )
            : ''}
          {formatDate(task.updatedAt, {
            dateStyle: 'short',
            timeStyle: 'short',
          })}
          {task.phase === 'waiting_approval' && (
            <small>{t('dotTasks.needsApproval')}</small>
          )}
          {task.kind === 'dot' && task.status === 'completed' && (
            <small>{t('dotTasks.viewResult')}</small>
          )}
        </span>
      </div>
      <Status task={task} />
      <ChevronRight size={16} />
    </button>
  );
}
export function Empty({ title, text }: { title: string; text: string }) {
  useLanguage();
  return (
    <div className="large-empty">
      <Mascot />
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}
