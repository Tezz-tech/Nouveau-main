import { useTheme } from '../../store/theme.js';
import { Sun, Moon } from './icons.jsx';

/**
 * Both icons are rendered and CSS shows the right one, so the prerendered HTML is identical for
 * every visitor (the saved theme is only known in the browser). The label is static for the same reason.
 */
export default function ThemeToggle() {
  const toggle = useTheme((s) => s.toggle);
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label="Toggle light or dark theme"
      className="inline-flex h-11 w-11 items-center justify-center rounded-md text-ink-400 transition duration-fast hover:bg-navy-800 hover:text-ink-100"
    >
      <Sun size={18} className="[html[data-theme='light']_&]:hidden" />
      <Moon size={18} className="hidden [html[data-theme='light']_&]:block" />
    </button>
  );
}
