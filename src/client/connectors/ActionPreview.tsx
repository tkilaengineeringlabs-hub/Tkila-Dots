import type { ActionPreview as Preview } from '../../shared/connectors';
import { t, useLanguage } from '../i18n';
export function ActionPreview({
  preview,
  accountName,
}: {
  preview?: Preview;
  accountName?: string;
}) {
  const language = useLanguage();
  function render(key: string, value: unknown, zone?: string) {
    if (
      value === undefined ||
      value === '' ||
      (Array.isArray(value) && !value.length)
    )
      return null;
    let text = Array.isArray(value) ? value.join(', ') : String(value);
    if ((key === 'start' || key === 'end') && !Number.isNaN(Date.parse(text))) {
      try {
        text = new Intl.DateTimeFormat(language, {
          dateStyle: 'medium',
          ...(text.includes('T')
            ? { timeStyle: 'short' }
            : { timeZone: 'UTC' }),
          ...(zone ? { timeZone: zone } : {}),
        }).format(new Date(text));
      } catch {
        /* Keep explicit provider timestamp. */
      }
    }
    return (
      <div key={key}>
        <dt>{t(`connectors.field.${key}` as Parameters<typeof t>[0])}</dt>
        <dd>{text}</dd>
      </div>
    );
  }
  return (
    <div className="connector-preview">
      {accountName && <p className="muted">Google · {accountName}</p>}
      {(['before', 'after'] as const).map(
        (side) =>
          preview?.[side] && (
            <section key={side}>
              <strong>{t(`connectors.${side}`)}</strong>
              <dl>
                {Object.entries(preview[side]!).map(([key, value]) =>
                  render(
                    key,
                    value,
                    typeof preview[side]!.timeZone === 'string'
                      ? (preview[side]!.timeZone as string)
                      : undefined,
                  ),
                )}
              </dl>
            </section>
          ),
      )}
    </div>
  );
}
