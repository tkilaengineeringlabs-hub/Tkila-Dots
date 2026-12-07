import type { AgentRunStep } from '../../shared/agent-runs';
import { t, useLanguage, formatDate } from '../i18n';
export function RunTimeline({ steps }: { steps: AgentRunStep[] }) {
  useLanguage();
  return (
    <ol className="agent-run-timeline">
      {steps.map((step) => (
        <li key={step.id}>
          <time>{formatDate(step.startedAt, { timeStyle: 'short' })}</time>
          <span>
            {step.target && <code>{step.target} · </code>}
            {step.exitCode != null && <span>exitCode {step.exitCode} · </span>}
            {step.tool?.startsWith('project_')
              ? t(`developer.activity.${step.tool}` as Parameters<typeof t>[0])
              : (step.tool ??
                t(`agentRuns.step.${step.summary}` as Parameters<typeof t>[0]))}
            {step.summary.startsWith('validation_') &&
              ` · ${t(`agentRuns.step.${step.summary}` as Parameters<typeof t>[0])}`}
          </span>
          <small>
            {t(
              `agentRuns.stepStatus.${step.status}` as Parameters<typeof t>[0],
            )}
            {step.count != null
              ? ` · ${t('agentRuns.items', { count: step.count })}`
              : ''}
          </small>
        </li>
      ))}
    </ol>
  );
}
