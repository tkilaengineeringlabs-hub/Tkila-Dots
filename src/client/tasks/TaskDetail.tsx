import { RunTimeline } from '../agent-runs/RunTimeline';
import '../agent-runs/runs.css';
import { ActionPreview } from '../connectors/ActionPreview';
import { useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Detail, Dot, Settings, Action } from '../../shared/types';
import { DotAvatar } from '../dots/DotAvatar';
import { TaskActions } from '../TaskActions';
import { Status } from '../TaskPresentation';
import { t, useLanguage, formatDate, localizeNotice } from '../i18n';
import { taskAvatarState } from './state';
import { taskTitle } from './groups';
export function TaskDetail({
  detail,
  dot,
  settings,
  busy,
  onAction,
  onSchedule,
  onApprove,
  onReject,
  onChat,
}: {
  detail: Detail;
  dot?: Dot;
  settings: Settings;
  busy: boolean;
  onAction: (action: Action) => void;
  onSchedule: () => void;
  onApprove: () => void;
  onReject: () => void;
  onChat: () => void;
}) {
  useLanguage();
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    root.current?.scrollIntoView({ block: 'nearest' });
  }, [detail.task.id]);
  const task = detail.task,
    resultRun = detail.runs.find((r) => r.result),
    latestRun = detail.runs[0];
  const canChat =
    !!task.threadId &&
    task.status === 'completed' &&
    latestRun?.status === 'completed' &&
    !!latestRun.result;
  return (
    <section className="task-detail-card dot-task-detail" ref={root}>
      <header>
        {dot && (
          <DotAvatar
            appearance={dot.appearance}
            size={96}
            state={taskAvatarState(task)}
            animated
          />
        )}
        <div>
          {dot && <span className="muted">{dot.name}</span>}
          <h2>{taskTitle(task)}</h2>
          <Status task={task} />
        </div>
      </header>
      <p className="muted">
        {formatDate(task.createdAt, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })}
      </p>
      {task.routineId && <p className="muted">{t('routines.fromRoutine')}</p>}
      <section className="task-objective">
        <h3>{t('dotTasks.objective')}</h3>
        <p className="task-user-text">{task.prompt}</p>
      </section>
      <section className="task-progress">
        <h3>{t('dotTasks.progress')}</h3>
        <Status task={task} />
        {latestRun?.startedAt && (
          <p className="muted">
            {t('dotTasks.started', {
              date: formatDate(latestRun.startedAt, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
            })}
          </p>
        )}
        <p className="muted">{t('dotTasks.progressKnown')}</p>
      </section>
      {task.context && (
        <details>
          <summary>{t('dotTasks.context')}</summary>
          <p className="task-user-text">{task.context}</p>
        </details>
      )}
      <TaskActions
        task={task}
        settings={settings}
        busy={busy}
        onAction={onAction}
        onSchedule={onSchedule}
      />
      {task.phase === 'waiting_approval' && (
        <div className="task-approval">
          <h3>{t('dotTasks.needsApproval')}</h3>
          <p className="task-user-text">
            {task.approvalAction?.connectorApprovalId
              ? t('connectors.review')
              : localizeNotice(task.approval)}
          </p>
          {task.approvalAction && (
            <div>
              <p>
                {t('routines.approvalTool', { tool: task.approvalAction.tool })}
              </p>
              <p>{t(`routines.effect.${task.approvalAction.effect}`)}</p>
              {task.approvalAction.preview ? (
                <ActionPreview
                  preview={task.approvalAction.preview}
                  accountName={task.approvalAction.accountName}
                />
              ) : (
                <pre>{JSON.stringify(task.approvalAction.input, null, 2)}</pre>
              )}
            </div>
          )}
          <button
            className="primary"
            disabled={busy || settings.paused}
            onClick={onApprove}
          >
            {t('dotTasks.approve')}
          </button>
          <button disabled={busy} onClick={onReject}>
            {t('dotTasks.reject')}
          </button>
        </div>
      )}
      {task.error && <p className="chat-error">{localizeNotice(task.error)}</p>}
      {resultRun?.result && (
        <div className="task-result">
          <h3>
            {t(
              resultRun.id === latestRun?.id
                ? 'dotTasks.result'
                : 'dotTasks.previousResult',
            )}
          </h3>
          {resultRun.result.sample && (
            <p className="muted">{t('results.sampleLabel')}</p>
          )}
          <ReactMarkdown>{resultRun.result.text}</ReactMarkdown>
          {resultRun.result.sources.map((source) => (
            <a
              key={source.url}
              href={source.url}
              target="_blank"
              rel="noreferrer"
            >
              {source.title}
            </a>
          ))}
          {resultRun.finishedAt && (
            <p className="muted">
              {t('dotTasks.finished', {
                date: formatDate(resultRun.finishedAt, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
              })}
            </p>
          )}
        </div>
      )}
      {canChat && (
        <button disabled={busy} onClick={onChat}>
          {t('dotTasks.continueChat')}
        </button>
      )}
      <section className="task-events">
        <h3>{t('dotTasks.activity')}</h3>
        {detail.agentSteps?.length ? (
          <RunTimeline steps={detail.agentSteps} />
        ) : (
          detail.events.map((event) => (
            <p className="muted" key={event.id}>
              <time>
                {formatDate(event.createdAt, {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </time>
              {' — '}
              {event.text.startsWith('Knowledge: ')
                ? t('abilities.usedKnowledge', {
                    sources: event.text.slice(11),
                  })
                : event.text.startsWith('Tool: ')
                  ? t('dotTasks.tool', { name: event.text.slice(6) })
                  : localizeNotice(event.text)}
            </p>
          ))
        )}
        <small>
          {t(
            detail.runs.length === 1
              ? 'tasks.runCount_one'
              : 'tasks.runCount_other',
            { count: detail.runs.length },
          )}
        </small>
        {latestRun?.startedAt && (
          <p className="muted">
            {t('dotTasks.started', {
              date: formatDate(latestRun.startedAt, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
            })}
          </p>
        )}
      </section>
    </section>
  );
}
