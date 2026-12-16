// Where the Gist server runs, e.g. https://api.example.com. Same origin in development.
export const SERVER_URL: string = (import.meta.env.VITE_SERVER_URL || location.origin).replace(/\/$/, '');

// Cloudflare's published test site key (always passes) unless a real one is set.
export const TURNSTILE_SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY || '1x00000000000000000000AA';

// TODO: set VITE_CONTACT_EMAIL to the real appeals address before launch.
export const CONTACT_EMAIL: string = import.meta.env.VITE_CONTACT_EMAIL || 'appeals@example.com';
