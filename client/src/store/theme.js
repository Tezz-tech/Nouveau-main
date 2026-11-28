import { create } from 'zustand';

const KEY = 'nv-theme';

function read() {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch {
    /* storage blocked: fall through to default */
  }
  return 'dark';
}

function apply(theme) {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#050B1A' : '#FBF8F1');
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* ignore */
  }
}

/** Theme is dark by default; the saved choice wins. Charts subscribe so they can recolour. */
export const useTheme = create((set, get) => ({
  theme: read(),
  setTheme: (theme) => {
    apply(theme);
    set({ theme });
  },
  toggle: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),
}));
