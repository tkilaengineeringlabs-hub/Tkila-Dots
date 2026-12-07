import type { Dot } from '../../shared/types';
import { t, useLanguage, localizeNotice } from '../i18n';
import { ApprovalCard } from './ApprovalCard';
import { useApprovalRequests } from './useApprovalRequests';
export function ApprovalCenter({
  dots,
  search = '',
  selectedId,
}: {
  dots: Dot[];
  search?: string;
  selectedId?: string;
}) {
  useLanguage();
  const { requests, error, refresh } = useApprovalRequests(
    selectedId ? `/approvals/${selectedId}` : '/approvals',
  );
  const filtered = requests.filter((a) =>
    `${dots.find((d) => d.id === a.dotId)?.name ?? ''} ${a.capability} ${JSON.stringify(a.preview ?? {})}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const active = filtered.filter((a) =>
    ['pending', 'approved', 'executing'].includes(a.status),
  );
  const render = (a: (typeof requests)[number]) => (
    <ApprovalCard
      key={a.id}
      request={a}
      dotName={dots.find((d) => d.id === a.dotId)?.name}
      onChanged={refresh}
    />
  );
  return (
    <section className="approval-center" aria-label={t('approvals.title')}>
      <h3>
        {t('approvals.title')}{' '}
        {active.length > 0 && (
          <span className="work-badge">{active.length}</span>
        )}
      </h3>
      {selectedId && <a href="/approvals">{t('approvals.all')}</a>}
      {error && (
        <p className="error" role="alert">
          {localizeNotice(error)}
        </p>
      )}
      {active.length > 0 ? (
        active.map(render)
      ) : (
        <p className="muted">{t('approvals.nonePending')}</p>
      )}
      {(['completed', 'rejected', 'failed', 'expired'] as const).map(
        (status) => {
          const rows = filtered.filter((a) => a.status === status);
          return rows.length ? (
            <details
              key={status}
              open={
                !!selectedId ||
                rows.some(
                  (a) =>
                    (a.completedAt ??
                      a.failedAt ??
                      a.rejectedAt ??
                      a.expiredAt ??
                      0) >
                    Date.now() - 60_000,
                )
              }
            >
              <summary>
                {t(`approvals.history.${status}`)} · {rows.length}
              </summary>
              {rows.map(render)}
            </details>
          ) : null;
        },
      )}
    </section>
  );
}
