import { useEffect, useState } from 'react';
import { api } from '../api';
import { t, useLanguage } from '../i18n';
import type { TranslationKey } from '../i18n/en';
import {
  defaultProjectPolicies,
  projectOperations,
  type ProjectGrant,
  type ProjectPolicy,
} from '../../shared/developer';
export function Projects({ dotId }: { dotId: string }) {
  useLanguage();
  const [projects, setProjects] = useState<ProjectGrant[]>([]);
  const [adding, setAdding] = useState(false),
    [name, setName] = useState(''),
    [rootPath, setRootPath] = useState('');
  const [executionMode, setExecutionMode] = useState<
    'DOCKER_SANDBOX' | 'LOCAL_AUTHORIZED'
  >('DOCKER_SANDBOX');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api<ProjectGrant[]>(
      `/dots/${dotId}/projects`,
      'GET',
      undefined,
      controller.signal,
    )
      .then(setProjects)
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [dotId]);
  async function mutate(path: string, method: string, body: unknown) {
    setBusy(true);
    setError('');
    try {
      await api(path, method, body);
      setProjects(await api<ProjectGrant[]>(`/dots/${dotId}/projects`));
      setAdding(false);
      setName('');
      setRootPath('');
    } catch (error) {
      setError(error instanceof Error ? error.message : t('errors.save'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h3>{t('developer.projects')}</h3>
      <p className="muted">{t('developer.authorization')}</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!projects.length && (
        <p className="muted">{t('creator.developerNeedsProject')}</p>
      )}
      {projects.map((project) => (
        <article key={project.id} className="developer-project">
          <strong>{project.name}</strong>
          <p>
            <code>{project.rootPath}</code> · {project.executionMode} ·{' '}
            {t('developer.connected')}
          </p>
          <details>
            <summary>{t('developer.policies')}</summary>
            {projectOperations.map((operation) => (
              <label className="ability-row" key={operation}>
                {t(`developer.operation.${operation}` as TranslationKey)}
                <select
                  aria-label={t(
                    `developer.operation.${operation}` as TranslationKey,
                  )}
                  value={project.policies[operation]}
                  disabled={busy}
                  onChange={(event) =>
                    void mutate(
                      `/dots/${dotId}/projects/${project.id}`,
                      'PUT',
                      {
                        ...project.policies,
                        [operation]: event.target.value as ProjectPolicy,
                      },
                    )
                  }
                >
                  {['AUTO', 'APPROVAL_REQUIRED', 'DENY'].map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </details>
          <button
            disabled={busy}
            onClick={() =>
              void mutate(`/dots/${dotId}/projects/${project.id}`, 'DELETE', {})
            }
          >
            {t('developer.revoke')}
          </button>
        </article>
      ))}
      {adding ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void mutate(`/dots/${dotId}/projects`, 'POST', {
              name,
              rootPath,
              policies: defaultProjectPolicies,
              executionMode,
            });
          }}
        >
          <label>
            {t('common.name')}
            <input
              value={name}
              maxLength={80}
              required
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            {t('developer.directory')}
            <input
              value={rootPath}
              required
              placeholder="~/Desktop/Tkila-Dots"
              onChange={(event) => setRootPath(event.target.value)}
            />
          </label>
          <label>
            Execution mode
            <select
              value={executionMode}
              onChange={(event) =>
                setExecutionMode(event.target.value as typeof executionMode)
              }
            >
              <option value="DOCKER_SANDBOX">Docker sandbox</option>
              <option value="LOCAL_AUTHORIZED">
                Local authorized (runs scripts on this computer)
              </option>
            </select>
          </label>
          <p>{t('developer.confirmAccess')}</p>
          <button disabled={busy} type="submit">
            {t('developer.authorize')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setAdding(false)}
          >
            {t('common.cancel')}
          </button>
        </form>
      ) : (
        <button onClick={() => setAdding(true)}>
          + {t('developer.authorize')}
        </button>
      )}
    </section>
  );
}
