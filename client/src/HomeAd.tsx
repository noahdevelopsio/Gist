import { useEffect, useRef, useState } from 'react';

const PUBLISHER = 'ca-pub-1525568046096307';
const SLOT = import.meta.env.VITE_ADSENSE_HOME_SLOT?.trim() ?? '8501520434';

declare global {
  interface Window {
    adsbygoogle?: Record<string, unknown>[];
  }
}

let scriptPromise: Promise<void> | undefined;

function loadAdSense(): Promise<void> {
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${PUBLISHER}`;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('AdSense could not load.'));
    };
    document.head.appendChild(script);
  }).catch((error) => {
    scriptPromise = undefined;
    throw error;
  });
  return scriptPromise;
}

/** One manual display ad on the public homepage. */
export function HomeAd() {
  const ad = useRef<HTMLModElement>(null);
  const requested = useRef(false);
  const [failed, setFailed] = useState(false);
  const enabled = import.meta.env.PROD && /^\d+$/.test(SLOT);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    loadAdSense().then(() => {
      if (cancelled || !ad.current || requested.current) return;
      requested.current = true;
      (window.adsbygoogle ??= []).push({});
    }).catch(() => {
      if (!cancelled) setFailed(true);
    });

    return () => { cancelled = true; };
  }, [enabled]);

  if (!enabled || failed) return null;

  return (
    <aside className="home-ad" aria-label="Advertisement">
      <span className="home-ad-label" aria-hidden="true">Advertisement</span>
      <ins ref={ad} className="adsbygoogle" style={{ display: 'block' }}
        data-ad-client={PUBLISHER} data-ad-slot={SLOT}
        data-ad-format="horizontal" data-full-width-responsive="false" />
    </aside>
  );
}
