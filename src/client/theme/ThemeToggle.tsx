import { Moon, Sun } from 'lucide-react';
import { t, useLanguage } from '../i18n';
import { setTheme, useTheme } from './index';

export function ThemeToggle() {
  const theme = useTheme();
  useLanguage();
  const label = t(
    theme === 'light' ? 'theme.switchToDark' : 'theme.switchToLight',
  );
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={label}
      onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
    >
      {theme === 'light' ? (
        <Moon size={17} aria-hidden="true" />
      ) : (
        <Sun size={17} aria-hidden="true" />
      )}
      <span className="theme-tooltip" role="tooltip">
        {label}
      </span>
    </button>
  );
}
