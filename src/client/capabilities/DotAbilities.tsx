import { Projects } from '../developer/Projects';
import { ConnectorPanel } from '../connectors/ConnectorPanel';
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Dot } from '../../shared/types';
import {
  skillCatalog,
  toolIds,
  type DotCapabilities,
  type DotTool,
  type KnowledgeDocument,
} from '../../shared/dot-capabilities';
import { api } from '../api';
import { t, useLanguage, formatDate, localizeNotice } from '../i18n';
interface Response {
  configuration: DotCapabilities;
  documents: KnowledgeDocument[];
  availability: Record<DotTool, boolean>;
}
export function DotAbilities({
  dot,
  onConfigure,
}: {
  dot: Dot;
  onConfigure: () => void;
}) {
  useLanguage();
  const [data, setData] = useState<Response>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<Response>(
      `/dots/${dot.id}/capabilities`,
      'GET',
      undefined,
      controller.signal,
    )
      .then(setData)
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [dot.id, dot.researchAllowed]);
  async function save(configuration: DotCapabilities) {
    setBusy(true);
    setError('');
    try {
      await api(`/dots/${dot.id}/capabilities`, 'PUT', configuration);
      setData((current) => (current ? { ...current, configuration } : current));
    } catch (error) {
      setError(error instanceof Error ? error.message : t('errors.save'));
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File) {
    if (file.size > 180000 || !/\.(txt|md)$/i.test(file.name)) {
      setError(t('abilities.formats'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const bytes = await file.arrayBuffer();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      await api(`/dots/${dot.id}/knowledge`, 'POST', { name: file.name, text });
      setData(await api<Response>(`/dots/${dot.id}/capabilities`));
    } catch (error) {
      setError(error instanceof Error ? error.message : t('errors.save'));
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return (
      <section className="dot-abilities">
        <p>{error ? localizeNotice(error) : t('abilities.loading')}</p>
      </section>
    );
  const configuration = data.configuration;
  return (
    <section className="dot-abilities">
      <h2>{dot.name}</h2>
      <button
        disabled={busy}
        onClick={async () => {
          try {
            setData(await api<Response>(`/dots/${dot.id}/capabilities`));
            setError('');
          } catch (error) {
            setError(error instanceof Error ? error.message : t('errors.save'));
          }
        }}
      >
        {t('common.refresh')}
      </button>
      <p className="muted">{t('abilities.intro')}</p>
      {error && (
        <p className="error" role="alert">
          {localizeNotice(error)}
        </p>
      )}
      <section>
        <h3>{t('abilities.skills')}</h3>
        {skillCatalog.map((skill) => {
          const installed = configuration.skills.includes(skill.id);
          const missing = skill.requiredTools.filter(
            (tool) =>
              !configuration.tools.includes(tool) || !data.availability[tool],
          );
          return (
            <article className="ability-row" key={skill.id}>
              <div>
                <strong>{t(`abilities.skill.${skill.id}`)}</strong>
                <p className="muted">
                  {t(`abilities.description.${skill.id}`)}
                </p>
                {installed &&
                  missing.map((tool) => (
                    <p key={tool} className="ability-dependency">
                      {t('abilities.requires', {
                        skill: t(`abilities.skill.${skill.id}`),
                        tool: t(`abilities.tool.${tool}`),
                      })}{' '}
                      {!configuration.tools.includes(tool) && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            void save({
                              ...configuration,
                              tools: [...configuration.tools, tool],
                            })
                          }
                        >
                          {t('abilities.enable')}
                        </button>
                      )}
                      {!data.availability[tool] && (
                        <button onClick={onConfigure}>
                          {t('navigation.settings')}
                        </button>
                      )}
                    </p>
                  ))}
              </div>
              <button
                disabled={busy}
                aria-pressed={installed}
                onClick={() =>
                  void save({
                    ...configuration,
                    skills: installed
                      ? configuration.skills.filter((id) => id !== skill.id)
                      : [...configuration.skills, skill.id],
                  })
                }
              >
                {t(installed ? 'abilities.uninstall' : 'abilities.install')}
              </button>
            </article>
          );
        })}
      </section>
      {configuration.skills.includes('programming') && (
        <Projects dotId={dot.id} />
      )}
      <section>
        <h3>{t('abilities.knowledge')}</h3>
        <p className="muted">{t('abilities.formats')}</p>
        {data.documents.map((doc) => (
          <article className="ability-row" key={doc.id}>
            <div>
              <strong>{doc.name}</strong>
              <p className="muted">
                {doc.type.toUpperCase()} · {t(`abilities.state.${doc.status}`)}{' '}
                · {Math.ceil(doc.size / 1024)} KB ·{' '}
                {formatDate(doc.createdAt, {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </p>
              {doc.error && (
                <p className="error">{localizeNotice(doc.error)}</p>
              )}
            </div>
            <button
              disabled={busy}
              aria-label={t('abilities.delete', { name: doc.name })}
              onClick={async () => {
                setBusy(true);
                try {
                  await api(
                    `/dots/${dot.id}/knowledge/${doc.id}`,
                    'DELETE',
                    {},
                  );
                  setData(await api<Response>(`/dots/${dot.id}/capabilities`));
                } catch (error) {
                  setError(
                    error instanceof Error ? error.message : t('errors.save'),
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Trash2 size={15} />
            </button>
          </article>
        ))}
        <label className="ability-upload">
          <Plus size={14} />
          {t(busy ? 'abilities.processing' : 'abilities.addKnowledge')}
          <input
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void upload(file);
            }}
          />
        </label>
      </section>
      <section>
        <h3>{t('abilities.connections')}</h3>
        <p className="muted">{t('abilities.permissionsNote')}</p>
        {toolIds.map((tool) => (
          <article className="ability-row" key={tool}>
            <div>
              <strong>{t(`abilities.tool.${tool}`)}</strong>
              <p className="muted">
                {t(
                  data.availability[tool]
                    ? 'abilities.available'
                    : 'abilities.notConfigured',
                )}
              </p>
              {['spaces_write', 'computer_write', 'computer_execute'].includes(
                tool,
              ) && (
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={configuration.approvalTools.includes(tool)}
                    onChange={(event) =>
                      void save({
                        ...configuration,
                        approvalTools: event.target.checked
                          ? [...configuration.approvalTools, tool]
                          : configuration.approvalTools.filter(
                              (id) => id !== tool,
                            ),
                      })
                    }
                  />
                  {t('abilities.approval')}
                </label>
              )}
            </div>
            <button
              disabled={busy}
              aria-pressed={configuration.tools.includes(tool)}
              onClick={() =>
                void save({
                  ...configuration,
                  tools: configuration.tools.includes(tool)
                    ? configuration.tools.filter((id) => id !== tool)
                    : [...configuration.tools, tool],
                })
              }
            >
              {t(
                configuration.tools.includes(tool)
                  ? 'abilities.disable'
                  : 'abilities.enable',
              )}
            </button>
          </article>
        ))}
        <ConnectorPanel dotId={dot.id} skills={configuration.skills} />
      </section>
    </section>
  );
}
