import { defineConfig, loadEnv } from 'vite';
import type { HtmlTagDescriptor, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Link previews need absolute URLs, so these tags are added only when VITE_SITE_URL is set.
function socialTags(siteUrl: string): Plugin {
  return {
    name: 'gist-social-tags',
    transformIndexHtml(): HtmlTagDescriptor[] {
      if (!siteUrl) return [];
      const meta = (property: string, content: string): HtmlTagDescriptor =>
        ({ tag: 'meta', attrs: { property, content }, injectTo: 'head' });
      return [
        meta('og:url', `${siteUrl}/`),
        meta('og:image', `${siteUrl}/og-image.jpg`),
        meta('og:image:width', '1200'),
        meta('og:image:height', '630'),
        meta('og:image:alt', 'Two people smiling in a video chat'),
      ];
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    plugins: [react(), socialTags((env.VITE_SITE_URL ?? '').replace(/\/$/, ''))],
    server: {
      port: 5173,
      proxy: {
        '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
        '/api': { target: 'http://127.0.0.1:8787' },
      },
    },
  };
});
