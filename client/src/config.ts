// Cloudflare's published test site key (always passes) unless a real one is set.
export const TURNSTILE_SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY || '1x00000000000000000000AA';

// TODO: set VITE_CONTACT_EMAIL to the real appeals address before launch.
export const CONTACT_EMAIL: string = import.meta.env.VITE_CONTACT_EMAIL || 'appeals@example.com';
