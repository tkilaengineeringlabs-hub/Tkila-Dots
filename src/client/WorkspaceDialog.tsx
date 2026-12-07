import { localizeNotice, localizedStatus, t, useLanguage } from './i18n';
import { LanguageSelector } from './i18n/LanguageSelector';
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Dot, Memory, State, WorkspaceState } from '../shared/types';
export type Dialog =
  | { type: 'space' }
  | { type: 'dot'; dot?: Dot; spaceId: string }
  | { type: 'settings' }
  | { type: 'memory'; memory?: Memory }
  | { type: 'schedule'; threadId: string };
export function WorkspaceDialog({
  dialog,
  state,
  workspace,
  onClose,
  mutate,
}: {
  dialog: Exclude<Dialog, { type: 'dot' }>;
  state: State;
  workspace: WorkspaceState;
  onClose: () => void;
  mutate: (path: string, method: string, body?: unknown) => Promise<boolean>;
}) {
  useLanguage();
  const [name, setName] = useState('');
  const [text, setText] = useState(
    dialog.type === 'memory' ? (dialog.memory?.text ?? '') : '',
  );
  const [research, setResearch] = useState(state.settings.researchAllowed);
  const [memory, setMemory] = useState(state.settings.memoryAllowed);
  const [interval, setInterval] = useState('86400');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const container = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    container.current
      ?.querySelector<HTMLElement>('input,textarea,select')
      ?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const items = [
          ...(container.current?.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input,textarea,select,a[href]',
          ) ?? []),
        ];
        if (event.shiftKey && document.activeElement === items[0]) {
          event.preventDefault();
          items.at(-1)?.focus();
        } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
          event.preventDefault();
          items[0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, []);
  const title =
    dialog.type === 'space'
      ? t('settings.spaceTitle')
      : dialog.type === 'settings'
        ? t('settings.title')
        : dialog.type === 'memory'
          ? t('settings.memoryTitle')
          : t('settings.scheduleTitle');
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        ref={container}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="modal-close icon-button"
          aria-label={t('settings.close')}
          onClick={onClose}
        >
          <X size={18} />
        </button>
        <span className="eyebrow">{t('settings.template')}</span>
        <h2 id="dialog-title">{title}</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            let path = '',
              method = 'POST',
              body: unknown;
            if (dialog.type === 'space') {
              path = '/spaces';
              body = { name, description: text };
            }
            if (dialog.type === 'settings') {
              path = '/settings';
              method = 'PATCH';
              body = { researchAllowed: research, memoryAllowed: memory };
            }
            if (dialog.type === 'memory') {
              path = dialog.memory
                ? `/memories/${dialog.memory.id}`
                : '/memories';
              method = dialog.memory ? 'PUT' : 'POST';
              body = { text };
            }
            if (dialog.type === 'schedule') {
              path = '/tasks';
              body = {
                prompt: text,
                threadId: dialog.threadId,
                intervalSeconds: Number(interval),
              };
            }
            if (await mutate(path, method, body)) onClose();
            else setError(t('settings.saveError'));
            setBusy(false);
          }}
        >
          {dialog.type === 'space' && (
            <>
              <label className="field-label" htmlFor="entity-name">
                {t('common.name')}
              </label>
              <input
                id="entity-name"
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </>
          )}
          {dialog.type !== 'settings' && (
            <>
              <label className="field-label" htmlFor="entity-text">
                {dialog.type === 'space'
                  ? t('settings.spaceDescription')
                  : dialog.type === 'memory'
                    ? t('settings.memoryContext')
                    : t('settings.taskPrompt')}
              </label>
              <textarea
                id="entity-text"
                rows={4}
                maxLength={dialog.type === 'schedule' ? 4000 : 2000}
                required={dialog.type !== 'space'}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </>
          )}

          {dialog.type === 'settings' && (
            <>
              <label className="permission-row">
                <input
                  type="checkbox"
                  checked={research}
                  onChange={(e) => setResearch(e.target.checked)}
                />
                <span>
                  <strong>{t('settings.research')}</strong>
                  <small>{t('settings.researchHelp')}</small>
                </span>
              </label>
              <label className="permission-row">
                <input
                  type="checkbox"
                  checked={memory}
                  onChange={(e) => setMemory(e.target.checked)}
                />
                <span>
                  <strong>{t('settings.memory')}</strong>
                  <small>{t('settings.memoryHelp')}</small>
                </span>
              </label>
            </>
          )}

          {dialog.type === 'schedule' && (
            <>
              <label className="field-label" htmlFor="schedule-interval">
                {t('settings.repeat')}
              </label>
              <select
                id="schedule-interval"
                value={interval}
                onChange={(e) => setInterval(e.target.value)}
              >
                <option value="60">{t('settings.everyMinute')}</option>
                <option value="3600">{t('settings.everyHour')}</option>
                <option value="86400">{t('settings.everyDay')}</option>
                <option value="604800">{t('settings.everyWeek')}</option>
              </select>
              <p className="muted">{t('settings.scheduleHelp')}</p>
            </>
          )}
          {dialog.type === 'settings' && (
            <div className="config-note">
              <LanguageSelector />
              <strong>{t('settings.service')}</strong>
              <p>
                {workspace.setup.missing.length
                  ? t('settings.missingServices', {
                      services: workspace.setup.missing.join(', '),
                    })
                  : t('settings.textReady')}
              </p>
              <p>
                Slack: {localizedStatus(workspace.setup.slack)}
                {t('settings.voiceLabel')}{' '}
                {workspace.setup.voice
                  ? t('settings.configured')
                  : t('settings.voiceMissing')}
                .
              </p>
              <a
                href="https://github.com/CopilotKit/OpenDots/blob/main/docs/SETUP.md"
                target="_blank"
                rel="noreferrer"
              >
                {t('settings.guide')}
              </a>
            </div>
          )}
          {dialog.type === 'memory' && (
            <p className="muted">{t('settings.memoriesHelp')}</p>
          )}
          {error && (
            <p className="chat-error" role="alert">
              {localizeNotice(error)}
            </p>
          )}
          <button className="primary full" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </form>
      </section>
    </div>
  );
}
