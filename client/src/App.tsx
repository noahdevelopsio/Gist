import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent } from 'react';
import { MAX_MESSAGE_LENGTH, REPORT_REASONS } from '../../shared/protocol.ts';
import type { ReportReason } from '../../shared/protocol.ts';
import { Admin } from './Admin.tsx';
import { CONTACT_EMAIL } from './config.ts';
import { ageConfirmed, confirmAge } from './identity.ts';
import { Rules, Terms } from './pages.tsx';
import { GistSession } from './session.ts';
import type { BanInfo, ChatLine, SessionState } from './session.ts';
import { Turnstile } from './Turnstile.tsx';
import { useHashRoute } from './useHashRoute.ts';

const session = new GistSession();

export function App() {
  const route = useHashRoute();
  const state = useSyncExternalStore(session.subscribe, session.getState);

  if (route === '/terms') return <Terms />;
  if (route === '/rules') return <Rules />;
  if (route === '/admin') return <Admin />;
  if (state.status === 'banned' && state.ban) return <Banned ban={state.ban} />;
  return state.status === 'idle' ? <Landing notice={state.notice} /> : <Chat state={state} />;
}

function Landing({ notice }: { notice: string | null }) {
  const [confirmed] = useState(ageConfirmed);
  const [agreed, setAgreed] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const ready = token !== null && (confirmed || agreed);

  const start = () => {
    if (!token) return;
    if (!confirmed) confirmAge();
    session.start(token);
  };

  return (
    <main className="landing">
      <h1>Gist</h1>
      <p className="pitch">Talk to a random stranger. One tap to meet someone new.</p>
      <ul className="rules">
        <li>Adults 18+ only</li>
        <li>No nudity, harassment, spam or recording others</li>
        <li>Press Report if someone breaks the rules</li>
      </ul>

      {notice && <p className="notice">{notice}</p>}

      {!confirmed && (
        <label className="agree">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>
            I agree to the{' '}
            <a href="#/terms" target="_blank" rel="noreferrer">
              Terms
            </a>{' '}
            and{' '}
            <a href="#/rules" target="_blank" rel="noreferrer">
              Rules
            </a>
          </span>
        </label>
      )}

      <Turnstile onToken={setToken} />

      <button className="primary" onClick={start} disabled={!ready}>
        {token === null ? 'Checking you are human…' : confirmed ? 'Start' : 'I am 18 or older, Start'}
      </button>

      <footer className="links">
        <a href="#/terms">Terms</a>
        <a href="#/rules">Rules</a>
        <a href={`mailto:${CONTACT_EMAIL}`}>Contact</a>
      </footer>
    </main>
  );
}

function Banned({ ban }: { ban: BanInfo }) {
  let length = 'permanently';
  if (ban.underReview) length = 'while a report against you is reviewed';
  else if (ban.until) length = `until ${new Date(ban.until).toLocaleString()}`;

  return (
    <main className="landing">
      <h1>You have been banned</h1>
      <p className="pitch">You cannot use Gist {length}.</p>
      <p>
        If you think this is a mistake, email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
      <p className="links">
        <a href="#/rules">Read the rules</a>
      </p>
    </main>
  );
}

function Chat({ state }: { state: SessionState }) {
  const [reporting, setReporting] = useState(false);
  const inChat = state.status === 'chatting';

  const report = (reason: ReportReason) => {
    setReporting(false);
    session.report(reason);
  };

  return (
    <main className="chat">
      <section className="videos">
        <VideoTile stream={state.remoteStream} label={remoteLabel(state)} />
        <VideoTile stream={state.localStream} label={state.textOnly ? 'No camera' : 'You'} muted mirrored />
      </section>

      <section className="side">
        <ChatLog lines={state.lines} />
        <MessageBox disabled={!inChat} />
        <div className="controls">
          {state.status === 'disconnected' ? (
            <button className="primary" onClick={() => session.stop()}>
              Back to start
            </button>
          ) : (
            <button className="primary" onClick={() => session.next()} disabled={state.status === 'starting'}>
              Next
            </button>
          )}
          <button onClick={() => session.stop()}>Stop</button>
          <button className="danger" onClick={() => setReporting((r) => !r)} disabled={!inChat}>
            Report
          </button>
        </div>
        {reporting && inChat && (
          <div className="report-menu" role="menu">
            <span>Why are you reporting?</span>
            {REPORT_REASONS.map((reason) => (
              <button key={reason} onClick={() => report(reason)}>
                {reason}
              </button>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

function remoteLabel(state: SessionState): string {
  switch (state.status) {
    case 'starting':
      return 'Starting…';
    case 'waiting':
      return 'Looking for someone…';
    case 'partner_left':
      return 'Stranger has left. Press Next.';
    case 'disconnected':
      return 'Disconnected';
    case 'chatting':
      if (state.peerTextOnly) return 'Stranger (no camera)';
      return state.remoteStream ? 'Stranger' : 'Connecting video…';
    default:
      return '';
  }
}

function VideoTile({
  stream,
  label,
  muted = false,
  mirrored = false,
}: {
  stream: MediaStream | null;
  label: string;
  muted?: boolean;
  mirrored?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);

  return (
    <div className="tile">
      <video ref={ref} autoPlay playsInline muted={muted} className={mirrored ? 'mirrored' : ''} hidden={!stream} />
      <span className="label">{label}</span>
    </div>
  );
}

function ChatLog({ lines }: { lines: ChatLine[] }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [lines]);

  return (
    <div className="log" aria-live="polite">
      {lines.map((line) => (
        <p key={line.id} className={`line ${line.from}`}>
          {line.from === 'me' && <strong>You: </strong>}
          {line.from === 'stranger' && <strong>Stranger: </strong>}
          {line.text}
        </p>
      ))}
      <div ref={end} />
    </div>
  );
}

function MessageBox({ disabled }: { disabled: boolean }) {
  const [text, setText] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    session.sendText(text);
    setText('');
  };

  return (
    <form className="message-box" onSubmit={submit}>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={MAX_MESSAGE_LENGTH}
        placeholder={disabled ? 'Waiting for a stranger…' : 'Type a message'}
        disabled={disabled}
        aria-label="Message"
      />
      <button type="submit" disabled={disabled || !text.trim()}>
        Send
      </button>
    </form>
  );
}
