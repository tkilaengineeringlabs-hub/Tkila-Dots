import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Dot, Task, Settings } from '../../shared/types';
import { DotAvatar } from '../dots/DotAvatar';
import { api } from '../api';
import { t, useLanguage, localizeNotice } from '../i18n';
export function TaskComposer({
  dot,
  settings,
  onClose,
  onCreated,
}: {
  dot: Dot;
  settings: Settings;
  onClose: () => void;
  onCreated: (task: Task) => void;
}) {
  useLanguage();
  const [objective, setObjective] = useState(''),
    [context, setContext] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector('textarea')?.focus();
    return () => previous?.focus();
  }, []);
  async function start() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const task = await api<Task>(`/dots/${dot.id}/tasks`, 'POST', {
        objective,
        context,
      });
      onCreated(task);
    } catch (e) {
      setError(
        localizeNotice(
          e instanceof Error ? e.message : t('dotTasks.startError'),
        ),
      );
      setBusy(false);
    }
  }
  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <section
        ref={root}
        className="modal dot-task-composer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-composer-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) onClose();
          if (e.key === 'Tab') {
            const items = [
              ...root.current!.querySelectorAll<HTMLElement>(
                'button:not([disabled]),textarea,summary',
              ),
            ].filter((el) => el.getClientRects().length);
            if (e.shiftKey && document.activeElement === items[0]) {
              e.preventDefault();
              items.at(-1)?.focus();
            } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
              e.preventDefault();
              items[0]?.focus();
            }
          }
        }}
      >
        <button
          className="icon-button task-composer-close"
          aria-label={t('common.dismiss')}
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
        <DotAvatar appearance={dot.appearance} size={112} animated />
        <h2 id="task-composer-title">
          {t('dotTasks.question', { name: dot.name })}
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <textarea
            aria-label={t('dotTasks.objective')}
            placeholder={t('dotTasks.placeholder')}
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            rows={5}
            maxLength={4000}
            required
            minLength={3}
            disabled={busy}
          />
          <details>
            <summary>{t('dotTasks.context')}</summary>
            <textarea
              aria-label={t('dotTasks.context')}
              value={context}
              onChange={(e) => setContext(e.target.value)}
              rows={3}
              maxLength={6000}
              disabled={busy}
            />
          </details>
          <p className="muted task-permissions">
            {t('dotTasks.permissions')} ·{' '}
            {[
              dot.researchAllowed &&
                settings.researchAllowed &&
                t('settings.research'),
              dot.memoryAllowed &&
                settings.memoryAllowed &&
                t('settings.memory'),
              t('navigation.spaces'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <footer>
            <button type="button" disabled={busy} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              className="primary"
              disabled={busy || settings.paused || objective.trim().length < 3}
            >
              {t(busy ? 'dotTasks.starting' : 'dotTasks.start')}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
