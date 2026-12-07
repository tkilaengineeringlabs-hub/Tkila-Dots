import { RunActivity } from '../agent-runs/RunActivity';
import { ApprovalCenter } from '../approvals/ApprovalCenter';
import { useState } from 'react';
import type { Dot, State, Task } from '../../shared/types';
import type { DotRoutine } from '../../shared/routines';
import { api } from '../api';
import { t, useLanguage, formatDate, localizeNotice } from '../i18n';
import { TaskRow } from '../TaskPresentation';
import { RoutineList } from './RoutineList';
export function WorkActivity({
  state,
  dots,
  search,
  onEdit,
  onTask,
  onChanged,
  onConnector,
  onConversation,
}: {
  state: State;
  dots: Dot[];
  search: string;
  onEdit: (routine: DotRoutine) => void;
  onTask: (id: string) => void;
  onChanged: () => Promise<void> | void;
  onConversation?: (dotId: string, threadId: string) => void;
  onConnector?: (dotId: string, approvalId: string) => void;
}) {
  useLanguage();
  const [error, setError] = useState('');
  const tasks = state.tasks.filter((task) =>
    task.prompt.toLowerCase().includes(search.toLowerCase()),
  );
  const needs = (task: Task) =>
    task.phase === 'waiting_approval' ||
    task.status === 'failed' ||
    task.status === 'paused';
  const groups = [
    { key: 'attention', rows: tasks.filter(needs) },
    {
      key: 'now',
      rows: tasks.filter(
        (task) => !needs(task) && ['queued', 'running'].includes(task.status),
      ),
    },
    {
      key: 'recent',
      rows: tasks.filter(
        (task) =>
          !needs(task) &&
          ['completed', 'cancelled'].includes(task.status) &&
          !(task.kind === 'scheduled' && task.nextRunAt),
      ),
    },
  ] as const;
  const unread = (state.notifications ?? []).filter((n) => !n.readAt).length;
  return (
    <div className="work-activity">
      <RunActivity
        runs={(state.agentRuns ?? []).filter((r) =>
          r.objective.toLowerCase().includes(search.toLowerCase()),
        )}
        dots={dots}
        onTask={onTask}
        onConversation={onConversation}
        onChanged={onChanged}
      />
      <ApprovalCenter
        dots={dots}
        search={search}
        selectedId={
          /^\/approvals\/([^/]+)$/.exec(window.location.pathname)?.[1]
        }
      />
      {error && (
        <p role="alert" className="error">
          {localizeNotice(error)}
        </p>
      )}
      {(state.notifications?.length ?? 0) > 0 && (
        <details className="work-notifications">
          <summary>
            {t('routines.notifications')}
            {unread > 0 && <span className="work-badge">{unread}</span>}
          </summary>
          {state.notifications!.map((notification) => {
            const dot = dots.find((dot) => dot.id === notification.dotId);
            return (
              <div
                key={notification.id}
                className={
                  notification.readAt ? 'notification read' : 'notification'
                }
              >
                <button
                  onClick={async () => {
                    setError('');
                    try {
                      await api(
                        `/notifications/${notification.id}/read`,
                        'POST',
                        {},
                      );
                      await onChanged();
                      if (notification.approvalId) {
                        window.location.assign(
                          `/approvals/${notification.approvalId}`,
                        );
                      } else if (notification.taskId)
                        onTask(notification.taskId);
                      else {
                        const routine = state.routines?.find(
                          (r) => r.id === notification.routineId,
                        );
                        if (routine) onEdit(routine);
                      }
                    } catch (error) {
                      setError(
                        error instanceof Error
                          ? error.message
                          : t('errors.save'),
                      );
                    }
                  }}
                >
                  {t(`routines.notification.${notification.kind}`, {
                    name: dot?.name ?? t('navigation.dots'),
                  })}
                  <small>
                    {formatDate(notification.createdAt, {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </small>
                </button>
              </div>
            );
          })}
        </details>
      )}
      {(state.connectorExecutions?.length ?? 0) > 0 && (
        <details>
          <summary>{t('connectors.audit')}</summary>
          {state
            .connectorExecutions!.filter(
              (e) =>
                dots
                  .find((d) => d.id === e.dotId)
                  ?.name.toLowerCase()
                  .includes(search.toLowerCase()) ||
                e.capability.toLowerCase().includes(search.toLowerCase()),
            )
            .slice(0, 30)
            .map((e) => (
              <div className="ability-row" key={e.id}>
                <div>
                  <strong>{dots.find((d) => d.id === e.dotId)?.name}</strong>
                  <p>
                    {t(
                      `connectors.cap.${e.capability}` as Parameters<
                        typeof t
                      >[0],
                    )}{' '}
                    · {t(`connectors.execution.${e.status}`)}
                  </p>
                  <small>
                    {formatDate(e.startedAt, {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </small>
                </div>
                {!e.taskId &&
                  e.approvalId &&
                  e.status === 'waiting_approval' &&
                  onConnector && (
                    <button onClick={() => onConnector(e.dotId, e.approvalId!)}>
                      {t('connectors.reviewAction')}
                    </button>
                  )}
                {e.taskId && (
                  <button onClick={() => onTask(e.taskId!)}>
                    {t('routines.lastTask')}
                  </button>
                )}
              </div>
            ))}
        </details>
      )}
      {groups.slice(0, 2).map(
        (group) =>
          group.rows.length > 0 && (
            <section key={group.key}>
              <h3>{t(`routines.${group.key}`)}</h3>
              <div className="task-list">
                {group.rows.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    dot={dots.find((dot) => dot.id === task.dotId)}
                    onClick={() => onTask(task.id)}
                  />
                ))}
              </div>
            </section>
          ),
      )}
      <RoutineList
        tasks={tasks}
        routines={(state.routines ?? []).filter(
          (r) =>
            r.name.toLowerCase().includes(search.toLowerCase()) ||
            r.objective.toLowerCase().includes(search.toLowerCase()),
        )}
        dots={dots}
        onEdit={onEdit}
        onTask={onTask}
        onChanged={onChanged}
      />
      {tasks
        .filter(
          (task) =>
            task.kind === 'scheduled' &&
            task.status === 'completed' &&
            task.nextRunAt,
        )
        .map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            dot={dots.find((dot) => dot.id === task.dotId)}
            onClick={() => onTask(task.id)}
          />
        ))}
      {groups[2].rows.length > 0 && (
        <section>
          <h3>{t('routines.recent')}</h3>
          <div className="task-list">
            {groups[2].rows.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                dot={dots.find((dot) => dot.id === task.dotId)}
                onClick={() => onTask(task.id)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
