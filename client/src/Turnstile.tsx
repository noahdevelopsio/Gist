import { useEffect, useRef, useState } from 'react';
import { TURNSTILE_SITE_KEY } from './config.ts';
import { getTheme } from './theme.ts';

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    const fail = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error('Could not load the bot check.'));
    };
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : fail());
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return scriptPromise;
}

// Start downloading as soon as the app loads, not when the form appears.
loadTurnstile().catch(() => {});

/** Cloudflare's bot check. Calls onToken with a fresh token, or null when it expires or fails. */
export function Turnstile({ onToken }: { onToken: (token: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  const [status, setStatus] = useState<'checking' | 'interactive' | 'ready' | 'failed'>('checking');
  const [attempt, setAttempt] = useState(0);
  callback.current = onToken;

  useEffect(() => {
    let widgetId: string | null = null;
    let cancelled = false;
    const update = (token: string | null, failed = false) => {
      if (cancelled) return;
      callback.current(token);
      setStatus(token ? 'ready' : failed ? 'failed' : 'checking');
    };
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !ref.current) return;
        widgetId = turnstile.render(ref.current, {
          sitekey: TURNSTILE_SITE_KEY,
          appearance: 'interaction-only',
          size: 'flexible',
          theme: getTheme(),
          callback: (token: string) => update(token),
          'before-interactive-callback': () => !cancelled && setStatus('interactive'),
          'after-interactive-callback': () => !cancelled && setStatus((s) => (s === 'interactive' ? 'checking' : s)),
          'expired-callback': () => update(null),
          'error-callback': () => update(null, true),
        });
      })
      .catch(() => update(null, true));
    return () => {
      cancelled = true;
      if (widgetId) window.turnstile?.remove(widgetId);
    };
  }, [attempt]);

  return (
    <div className="turnstile">
      <div ref={ref} className="turnstile-widget" />
      {(status === 'checking' || status === 'failed') && (
        <span className="verification-status" role="status">
          {status === 'checking'
            ? 'Checking that you’re human…'
            : 'Verification didn’t finish. Check your connection, or turn off VPN or ad blockers, then try again.'}
        </span>
      )}
      {status === 'failed' && (
        <button type="button" onClick={() => {
          setStatus('checking');
          setAttempt((current) => current + 1);
        }}>Try again</button>
      )}
    </div>
  );
}
