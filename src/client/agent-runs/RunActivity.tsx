import { useEffect, useState } from 'react';
import type { AgentRun, AgentRunStep } from '../../shared/agent-runs';
import type { Dot } from '../../shared/types';
import { api } from '../api';
import { t, useLanguage, localizeNotice } from '../i18n';
import { RunTimeline } from './RunTimeline';
import './runs.css';
interface Navigation {
  onTask?: (id: string) => void;
  onConversation?: (dotId: string, threadId: string) => void;
  onChanged?: () => void | Promise<void>;
}
function RunRow({
  run,
  dot,
  onTask,
  onConversation,
  onChanged,
}: { run: AgentRun; dot?: Dot } & Navigation) {
  const [open, setOpen] = useState(false),
    [steps, setSteps] = useState<AgentRunStep[]>([]),
    [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const load = () =>
      void api<{ steps: AgentRunStep[] }>(
        `/agent-runs/${run.id}`,
        'GET',
        undefined,
        controller.signal,
      )
        .then((d) => setSteps(d.steps))
        .catch(() => {
          if (!controller.signal.aborted) setError(t('errors.connection'));
        });
    load();
    const timer = setInterval(load, 3000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [open, run.id]);
  async function action(name: 'cancel' | 'retry' | 'resume') {
    try {
      await api(`/agent-runs/${run.id}/${name}`, 'POST', {});
      setError('');
      await onChanged?.();
    } catch (e) {
      setError(
        e instanceof Error ? localizeNotice(e.message) : t('errors.save'),
      );
    }
  }
  return (
    <article className="agent-run-row">
      <button
        className="agent-run-toggle"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <strong>{dot?.name ?? t('navigation.dots')}</strong>
        <span>{run.objective}</span>
        <small>
          {t(`agentRuns.status.${run.status}`)} ·{' '}
          {t(`approvals.origin.${run.sourceType}`)}
        </small>
      </button>
      <small>
        {t('agentRuns.started')}:{' '}
        {run.startedAt ? new Date(run.startedAt).toLocaleString() : '—'} ·{' '}
        {t('agentRuns.updated')}: {new Date(run.updatedAt).toLocaleString()}
      </small>
      {open && (
        <>
          <RunTimeline steps={steps} />
          {run.error && (
            <p className="error">
              {t(`agentRuns.error.${run.error}` as Parameters<typeof t>[0])}
            </p>
          )}
          {run.result && <div className="agent-run-result">{run.result}</div>}
          {[
            'queued',
            'running',
            'waiting_approval',
            'waiting_tool',
            'recovery_required',
          ].includes(run.status) && (
            <button onClick={() => void action('cancel')}>
              {t('common.cancel')}
            </button>
          )}
          {run.status === 'recovery_required' && (
            <button onClick={() => void action('resume')}>
              {t('agentRuns.resume')}
            </button>
          )}
          {run.status === 'failed' &&
            run.error !== 'uncertain_effect' &&
            !run.waitingApprovalId && (
              <button onClick={() => void action('retry')}>
                {t('common.retry')}
              </button>
            )}
          {run.taskId && onTask && (
            <button onClick={() => onTask(run.taskId!)}>
              {t('agentRuns.openTask')}
            </button>
          )}
          {onConversation && !run.taskId && (
            <button onClick={() => onConversation(run.dotId, run.threadId)}>
              {t('agentRuns.openConversation')}
            </button>
          )}
          {run.waitingApprovalId && (
            <a href={`/approvals/${run.waitingApprovalId}`}>
              {t('approvals.open')}
            </a>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </article>
  );
}
export function RunActivity({
  runs,
  dots,
  ...navigation
}: { runs: AgentRun[]; dots: Dot[] } & Navigation) {
  useLanguage();
  if (!runs.length) return null;
  return (
    <section className="agent-run-activity">
      <h3>{t('agentRuns.title')}</h3>
      {runs.map((run) => (
        <RunRow
          {...navigation}
          key={run.id}
          run={run}
          dot={dots.find((d) => d.id === run.dotId)}
        />
      ))}
    </section>
  );
}
