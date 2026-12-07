import {
  skillConnectorRecommendations,
  type SkillId,
} from '../../shared/dot-capabilities';
import { useCallback, useEffect, useState } from 'react';
import { Link2, Mail, CalendarDays, FolderOpen } from 'lucide-react';
import type { ConnectorHub, DotToolPermission } from '../../shared/connectors';
import { ApprovalCard } from '../approvals/ApprovalCard';
import { api } from '../api';
import { t, useLanguage, localizeNotice, formatDate } from '../i18n';
export function ConnectorPanel({
  dotId,
  compact = false,
  skills = [],
  threadId,
}: {
  dotId: string;
  compact?: boolean;
  skills?: SkillId[];
  threadId?: string;
}) {
  useLanguage();
  const [hub, setHub] = useState<ConnectorHub>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const refresh = useCallback(
    () => api<ConnectorHub>(`/dots/${dotId}/connectors`).then(setHub),
    [dotId],
  );
  useEffect(() => {
    if (
      new URLSearchParams(window.location.search).get('connection') === 'failed'
    )
      setError(t('connectors.oauthFailed'));
    let mounted = true;
    const load = () =>
      api<ConnectorHub>(`/dots/${dotId}/connectors`)
        .then((data) => {
          if (mounted) setHub(data);
        })
        .catch((e) => {
          if (mounted) setError(e.message);
        });
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [dotId]);
  async function mutate(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      const data = await action();
      if (
        data &&
        typeof data === 'object' &&
        'revoked' in data &&
        !(data as { revoked: boolean }).revoked
      )
        setError(t('connectors.revocationFailed'));
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.save'));
    } finally {
      setBusy(false);
    }
  }
  async function connect() {
    setBusy(true);
    try {
      const data = await api<{ url: string }>(
        '/connectors/google/start',
        'POST',
        {},
      );
      window.location.assign(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.save'));
      setBusy(false);
    }
  }
  if (!hub)
    return compact ? null : (
      <p className="muted">
        {error ? localizeNotice(error) : t('abilities.loading')}
      </p>
    );
  const google = hub.providers.find((p) => p.id === 'google')!;
  function permission(
    accountId: string,
    capability: string,
  ): DotToolPermission {
    return (
      hub!.permissions.find(
        (p) => p.capability === capability && p.accountId === accountId,
      ) ?? {
        dotId,
        connectorId: 'google',
        accountId,
        capability,
        enabled: false,
        approvalMode:
          google.capabilities.find((c) => c.id === capability)?.effect ===
          'read'
            ? 'never'
            : 'always',
      }
    );
  }
  const approvals = (
    <>
      {hub.approvals
        .filter(
          (a) =>
            ['pending', 'approved', 'executing'].includes(a.status) &&
            (!compact || (!a.taskId && a.threadId === threadId)),
        )
        .map((a) => (
          <ApprovalCard key={a.id} request={a} onChanged={refresh} />
        ))}
      {!compact &&
        hub.approvals.some(
          (a) => !['pending', 'approved', 'executing'].includes(a.status),
        ) && (
          <details>
            <summary>{t('approvals.historyTitle')}</summary>
            {hub.approvals
              .filter(
                (a) => !['pending', 'approved', 'executing'].includes(a.status),
              )
              .slice(0, 10)
              .map((a) => (
                <ApprovalCard key={a.id} request={a} onChanged={refresh} />
              ))}
          </details>
        )}
    </>
  );
  if (compact)
    return (
      <>
        {approvals}
        {error && (
          <p className="error" role="alert">
            {localizeNotice(error)}
          </p>
        )}
      </>
    );
  return (
    <section className="connector-panel">
      <h4>
        <Link2 size={15} />
        {t('connectors.accounts')}
      </h4>
      <p className="muted">{t('connectors.separation')}</p>
      {error && (
        <p className="error" role="alert">
          {localizeNotice(error)}
        </p>
      )}
      {skills.map((skill) => {
        const missing = (skillConnectorRecommendations[skill] ?? []).filter(
          (cap) => {
            const p = hub.permissions.find(
              (p) => p.capability === cap && p.enabled,
            );
            const account = hub.accounts.find((a) => a.id === p?.accountId);
            const def = google.capabilities.find((c) => c.id === cap);
            return (
              !account ||
              account.status !== 'CONNECTED' ||
              !def?.scopes.some((s) => account.scopes.includes(s))
            );
          },
        );
        return missing.length ? (
          <p className="muted" key={skill}>
            {t(`abilities.skill.${skill}`)} ·{' '}
            {t('connectors.recommended', {
              tools: missing
                .map((cap) =>
                  t(`connectors.cap.${cap}` as Parameters<typeof t>[0]),
                )
                .join(', '),
            })}
          </p>
        ) : null;
      })}
      {google.status === 'NOT_CONFIGURED' && (
        <p className="muted">{t('connectors.notConfigured')}</p>
      )}
      {hub.accounts
        .filter((a) => a.provider === 'google')
        .map((account) => (
          <article className="connector-account" key={account.id}>
            <div className="ability-row">
              <div>
                <strong>Google</strong>
                <p className="muted">
                  {account.displayName} ·{' '}
                  {t(
                    account.status === 'CONNECTED'
                      ? 'connectors.connected'
                      : 'connectors.reauth',
                  )}
                </p>
              </div>
              <div>
                <button
                  disabled={busy || google.status !== 'AVAILABLE'}
                  onClick={() => void connect()}
                >
                  {t(
                    account.status === 'CONNECTED'
                      ? 'connectors.manage'
                      : 'connectors.reconnect',
                  )}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void mutate(() =>
                      api(`/connectors/accounts/${account.id}`, 'DELETE', {}),
                    )
                  }
                >
                  {t('connectors.disconnect')}
                </button>
              </div>
            </div>
            {(['gmail', 'calendar', 'drive'] as const).map((group) => (
              <div className="connector-permissions" key={group}>
                <h4>
                  {group === 'gmail' ? (
                    <Mail size={14} />
                  ) : group === 'calendar' ? (
                    <CalendarDays size={14} />
                  ) : (
                    <FolderOpen size={14} />
                  )}{' '}
                  {t(`connectors.group.${group}`)}
                </h4>
                {google.capabilities
                  .filter((c) => c.id.startsWith(group + '.'))
                  .map((cap) => {
                    const p = permission(account.id, cap.id),
                      scope = cap.scopes.some((s) =>
                        account.scopes.includes(s),
                      );
                    const save = (
                      enabled: boolean,
                      approvalMode = p.approvalMode,
                    ) =>
                      mutate(() =>
                        api(`/dots/${dotId}/connectors/permissions`, 'PUT', {
                          accountId: account.id,
                          capability: cap.id,
                          enabled,
                          approvalMode,
                        }),
                      );
                    return (
                      <article className="ability-row" key={cap.id}>
                        <div>
                          <label>
                            <input
                              type="checkbox"
                              checked={p.enabled}
                              disabled={
                                busy ||
                                !scope ||
                                account.status !== 'CONNECTED' ||
                                google.status !== 'AVAILABLE'
                              }
                              onChange={(e) => void save(e.target.checked)}
                            />
                            {t(
                              `connectors.cap.${cap.id}` as Parameters<
                                typeof t
                              >[0],
                            )}
                          </label>
                          {!scope && (
                            <p className="muted">
                              {t('connectors.scopeMissing')}
                            </p>
                          )}
                          {cap.requiresApproval && (
                            <p className="muted">
                              {t('connectors.requiredApproval')}
                            </p>
                          )}
                          {p.enabled && !cap.requiresApproval && (
                            <div className="connector-policy">
                              <span>{t('connectors.approval')}</span>
                              {(['never', 'sensitive', 'always'] as const).map(
                                (mode) => (
                                  <button
                                    key={mode}
                                    disabled={busy}
                                    aria-pressed={p.approvalMode === mode}
                                    onClick={() => void save(true, mode)}
                                  >
                                    {t(`connectors.mode.${mode}`)}
                                  </button>
                                ),
                              )}
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
              </div>
            ))}
          </article>
        ))}
      {!hub.accounts.some((a) => a.provider === 'google') && (
        <article className="ability-row">
          <div>
            <strong>Google</strong>
            <p className="muted">Gmail · Calendar · Drive</p>
          </div>
          <button
            disabled={busy || google.status !== 'AVAILABLE'}
            onClick={() => void connect()}
          >
            {t('connectors.connectGoogle')}
          </button>
        </article>
      )}
      {hub.providers
        .filter((p) => p.status === 'COMING_SOON')
        .map((p) => (
          <article className="ability-row" key={p.id}>
            <strong>{p.name}</strong>
            <span className="muted">{t('connectors.comingSoon')}</span>
          </article>
        ))}
      {approvals}
      {hub.executions.length > 0 && (
        <details>
          <summary>{t('connectors.audit')}</summary>
          {hub.executions.slice(0, 10).map((e) => (
            <p className="muted" key={e.id}>
              {t(`connectors.cap.${e.capability}` as Parameters<typeof t>[0])} ·{' '}
              {t(`connectors.execution.${e.status}`)} ·{' '}
              {formatDate(e.startedAt, {
                dateStyle: 'short',
                timeStyle: 'short',
              })}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
