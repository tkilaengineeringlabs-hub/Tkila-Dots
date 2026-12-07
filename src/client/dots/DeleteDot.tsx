import { useEffect, useRef, useState } from 'react';
import type { Dot } from '../../shared/types';
import { api } from '../api';
import { t, useLanguage } from '../i18n';
import { DotAvatar } from './DotAvatar';
export function DeleteDot({
  dot,
  onDeleted,
  onClose,
}: {
  dot: Dot;
  onDeleted: () => void;
  onClose: () => void;
}) {
  useLanguage();
  const submitting = useRef(false);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus();
  }, []);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <div
      className="modal-backdrop"
      onClick={(event) => event.stopPropagation()}
    >
      <section
        className="modal dot-delete-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-dot-title"
        aria-describedby="delete-dot-description"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.stopPropagation();
            onClose();
          }
          if (event.key === 'Tab') {
            if (busy) {
              event.preventDefault();
              return;
            }
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                'button:not([disabled])',
              ),
            );
            if (event.shiftKey && document.activeElement === buttons[0]) {
              event.preventDefault();
              buttons.at(-1)?.focus();
            } else if (
              !event.shiftKey &&
              document.activeElement === buttons.at(-1)
            ) {
              event.preventDefault();
              buttons[0]?.focus();
            }
          }
        }}
      >
        <h2 id="delete-dot-title">
          <DotAvatar appearance={dot.appearance} size={40} />
          {t('deleteDot.title', { name: dot.name })}
        </h2>
        <div id="delete-dot-description">
          <p>{t('deleteDot.question')}</p>
          <p>{t('deleteDot.owned')}</p>
          <p>{t('deleteDot.preserved')}</p>
          <p>{t('deleteDot.irreversible')}</p>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button
          autoFocus
          type="button"
          disabled={busy}
          onClick={() => onClose()}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="danger"
          disabled={busy}
          onClick={async () => {
            if (submitting.current) return;
            submitting.current = true;
            setBusy(true);
            setError('');
            try {
              await api(`/dots/${dot.id}`, 'DELETE', {});
              onDeleted();
            } catch (error) {
              setError(
                error instanceof Error ? error.message : t('errors.save'),
              );
              submitting.current = false;
              setBusy(false);
            }
          }}
        >
          {t(busy ? 'deleteDot.deleting' : 'deleteDot.delete')}
        </button>
      </section>
    </div>
  );
}
