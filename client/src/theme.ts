export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'gist.theme';
const THEME_COLORS: Record<Theme, string> = { light: '#faf7f0', dark: '#171513' };
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function saved(): Theme | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
  listeners.forEach((listener) => listener());
}

export function getTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function toggleTheme(): void {
  const next: Theme = getTheme() === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  apply(next);
}

// Follow the system setting until the user picks a theme.
apply(saved() ?? (darkQuery.matches ? 'dark' : 'light'));
darkQuery.addEventListener('change', (event) => {
  if (!saved()) apply(event.matches ? 'dark' : 'light');
});
