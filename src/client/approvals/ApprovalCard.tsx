import { useState } from 'react';
import type { ApprovalRequest } from '../../shared/connectors';
import { formatDate, localizeNotice, t, useLanguage } from '../i18n';
import { ActionPreview } from '../connectors/ActionPreview';
export function ApprovalCard({
  request,
  dotName,
  onChanged,
  receipt = false,
}: {
  request: ApprovalRequest;
  dotName?: string;
  onChanged?: () => Promise<void> | void;
  receipt?: boolean;
}) {
  useLanguage();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const pending = request.status === 'pending';
  const symbols = {
    pending: '○',
    approved: '◌',
    executing: '◌',
    completed: '✓',
    failed: '✕',
    rejected: '—',
    expired: '⌛',
  };
  async function decide(decision: 'approve' | 'reject') {
    setBusy(true);
    setError('');
    try {
      const { api } = await import('../api');
      await api(`/approvals/${request.id}/${decision}`, 'POST', {});
      await onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.save'));
      await onChanged?.();
    } finally {
      setBusy(false);
    }
  }
  const service = request.capability.startsWith('calendar.')
    ? 'Google Calendar'
    : request.capability.startsWith('gmail.')
      ? 'Gmail'
      : (request.connectorId ?? 'Google');
  return (
    <article
      className={`approval-card connector-approval approval-${request.status}`}
      data-approval-id={request.id}
      role={receipt ? 'status' : undefined}
    >
      <header>
        <strong>
          {symbols[request.status]}{' '}
          {request.status === 'completed' && !request.confirmation
            ? t('approvals.evidenceUnavailable')
            : t(`approvals.status.${request.status}`)}
        </strong>
        {dotName && <span>{dotName}</span>}
      </header>
      <p>
        {service} ·{' '}
        {t(`connectors.cap.${request.capability}` as Parameters<typeof t>[0])}
      </p>
      {!receipt && (
        <p className="muted">
          {t(
            `approvals.origin.${request.routineId ? 'routine' : request.taskId ? 'task' : 'chat'}`,
          )}{' '}
          ·{' '}
          {formatDate(request.createdAt, {
            dateStyle: 'short',
            timeStyle: 'short',
          })}
        </p>
      )}
      <p className="muted">{request.accountName}</p>
      {!receipt && <p>{t(`routines.effect.${request.effect}`)}</p>}
      {request.status === 'completed' && request.confirmation ? (
        <>
          <p>{t('approvals.providerConfirmed', { provider: service })}</p>
          <ActionPreview
            preview={{
              before: request.confirmation.before,
              after: request.confirmation.after,
            }}
          />
          <details>
            <summary>{t('approvals.evidence')}</summary>
            <pre>{JSON.stringify(request.confirmation.evidence, null, 2)}</pre>
          </details>
        </>
      ) : (
        <ActionPreview preview={request.preview} />
      )}
      {request.errorSummary && (
        <p className="error">{localizeNotice(request.errorSummary)}</p>
      )}
      {pending && request.expiresAt && (
        <p className="muted">
          {t('connectors.expires', {
            date: formatDate(request.expiresAt, {
              dateStyle: 'short',
              timeStyle: 'short',
            }),
          })}
        </p>
      )}
      {pending && (
        <div className="approval-actions">
          <button disabled={busy} onClick={() => void decide('reject')}>
            {t('dotTasks.reject')}
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void decide('approve')}
          >
            {t('approvals.approve')}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {localizeNotice(error)}
        </p>
      )}
      {!receipt && (
        <details>
          <summary>{t('approvals.timeline')}</summary>
          {request.transitions?.map((step) => (
            <p key={step.status}>
              {t(`approvals.status.${step.status}`)} ·{' '}
              {formatDate(step.at, { dateStyle: 'short', timeStyle: 'short' })}
            </p>
          ))}
        </details>
      )}
      {!receipt && (
        <a href={`/approvals/${request.id}`}>{t('approvals.open')}</a>
      )}
    </article>
  );
}
