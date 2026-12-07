import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import type { Dot } from '../../shared/types';
import { t, useLanguage } from '../i18n';

export function DotMenu({
  dot,
  onEdit,
  onDelete,
}: {
  dot: Dot;
  onEdit: () => void;
  onDelete: () => void;
}) {
  useLanguage();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  function close(restore = false) {
    setPosition(undefined);
    if (restore) trigger.current?.focus();
  }
  useEffect(() => {
    if (!position) return;
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const outside = (event: PointerEvent) => {
      if (
        !menu.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        setPosition(undefined);
    };
    const reposition = () => setPosition(undefined);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [position]);
  return (
    <>
      <button
        ref={trigger}
        className="icon-button dot-settings"
        aria-label={t('dots.menu', { name: dot.name })}
        aria-haspopup="menu"
        aria-expanded={!!position}
        aria-controls={position ? id : undefined}
        onClick={(event) => {
          event.stopPropagation();
          if (position) {
            close();
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setPosition({
            left: Math.max(
              8,
              Math.min(rect.right - 192, window.innerWidth - 200),
            ),
            top: Math.max(
              8,
              Math.min(rect.bottom + 4, window.innerHeight - 108),
            ),
          });
        }}
      >
        <MoreHorizontal size={15} />
      </button>
      {position &&
        createPortal(
          <div
            id={id}
            ref={menu}
            role="menu"
            aria-label={t('dots.menu', { name: dot.name })}
            className="dot-context-menu"
            style={position}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                close(true);
              }
              if (event.key === 'Tab') close();
              if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const items = [
                  ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                    'button',
                  ),
                ];
                const current = items.indexOf(
                  document.activeElement as HTMLButtonElement,
                );
                const next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? items.length - 1
                      : (current +
                          (event.key === 'ArrowUp' ? -1 : 1) +
                          items.length) %
                        items.length;
                items[next]?.focus();
              }
            }}
          >
            <button
              role="menuitem"
              onClick={() => {
                close(true);
                onEdit();
              }}
            >
              <Pencil size={15} />
              {t('dots.editDot')}
            </button>
            <div role="separator" />
            <button
              role="menuitem"
              className="destructive"
              onClick={() => {
                close(true);
                onDelete();
              }}
            >
              <Trash2 size={15} />
              {t('deleteDot.delete')}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
