import { Languages } from 'lucide-react';
import { setLanguage, t, useLanguage } from './index';

export function LanguageSelector({ compact = false }: { compact?: boolean }) {
  const language = useLanguage();
  return (
    <div
      className={`language-setting ${compact ? 'compact' : ''}`}
      role="group"
      aria-label={t('settings.language')}
    >
      <Languages size={17} aria-hidden="true" />
      <button
        type="button"
        lang="en"
        aria-label="English"
        aria-pressed={language === 'en'}
        onClick={() => setLanguage('en')}
      >
        EN
      </button>
      <span className="language-separator" aria-hidden="true">
        |
      </span>
      <button
        type="button"
        lang="es"
        aria-label="Español"
        aria-pressed={language === 'es'}
        onClick={() => setLanguage('es')}
      >
        ES
      </button>
    </div>
  );
}
