import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { Detail, Dot, Settings, Conversation } from '../../shared/types';
import { api } from '../api';
import { t, useLanguage, localizeNotice } from '../i18n';
import { TaskDetail } from './TaskDetail';
export function TaskView({
  taskId,
  dot,
  settings,
  onBack,
  onChat,
  onChanged,
}: {
  taskId: string;
  dot?: Dot;
  settings: Settings;
  onBack: () => void;
  onChat: (chat: Conversation) => Promise<void> | void;
  onChanged: () => Promise<void> | void;
}) {
  useLanguage();
  const [detail, setDetail] = useState<Detail>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setDetail(undefined);
    setError('');
    const load = () =>
      void api<Detail>(`/tasks/${taskId}`, 'GET', undefined, controller.signal)
        .then(setDetail)
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        });
    load();
    const timer = setInterval(load, 2000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [taskId]);
  async function change(path: string, body: unknown = {}) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(path, 'POST', body);
      setDetail(await api<Detail>(`/tasks/${taskId}`));
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.save'));
    } finally {
      setBusy(false);
    }
  }
  async function chat() {
    if (busy) return;
    setBusy(true);
    try {
      await onChat(
        await api<Conversation>(`/tasks/${taskId}/chat`, 'POST', {}),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.save'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="task-own-view">
      <button className="text-button" onClick={onBack}>
        <ArrowLeft size={14} />
        {t('dotTasks.backTasks')}
      </button>
      {error && (
        <p role="alert" className="error">
          {localizeNotice(error)}
        </p>
      )}
      {detail ? (
        <TaskDetail
          detail={detail}
          dot={dot}
          settings={settings}
          busy={busy}
          onAction={(action) =>
            void change(`/tasks/${taskId}/actions`, { action })
          }
          onApprove={() => void change(`/tasks/${taskId}/approve`)}
          onReject={() => void change(`/tasks/${taskId}/reject`)}
          onChat={() => void chat()}
          onSchedule={async () => {
            const raw = window.prompt(
              t('tasks.intervalPrompt'),
              String((detail.task.intervalSeconds ?? 0) / 60),
            );
            if (raw === null) return;
            const minutes = Number(raw);
            if (!Number.isFinite(minutes) || minutes < 0) {
              setError(t('tasks.invalidInterval'));
              return;
            }
            setBusy(true);
            try {
              await api(`/tasks/${taskId}/schedule`, 'PUT', {
                intervalSeconds: minutes ? Math.round(minutes * 60) : null,
              });
              setDetail(await api<Detail>(`/tasks/${taskId}`));
              await onChanged();
            } catch (e) {
              setError(e instanceof Error ? e.message : t('errors.save'));
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : (
        <p className="muted">{t('dotTasks.loading')}</p>
      )}
    </section>
  );
}
