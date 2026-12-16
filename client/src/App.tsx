import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent } from 'react';
import { MAX_MESSAGE_LENGTH, REPORT_REASONS } from '../../shared/protocol.ts';
import type { ReportReason } from '../../shared/protocol.ts';
import { GistSession } from './session.ts';
import type { ChatLine, SessionState } from './session.ts';

const session = new GistSession();

export function App() {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return state.status === 'idle' ? <Landing /> : <Chat state={state} />;
}

function Landing() {
  return (
    <main className="landing">
      <h1>Gist</h1>
      <p className="pitch">Talk to a random stranger. One tap to meet someone new.</p>
      <ul className="rules">
        <li>Adults 18+ only</li>
        <li>No nudity, harassment, spam or recording others</li>
        <li>Press Report if someone breaks the rules</li>
      </ul>
      <button className="primary" onClick={() => session.start()}>
        Start
      </button>
      <p className="note">Prototype: the age gate and bot check are not built yet.</p>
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
            <button className="primary" onClick={() => session.start()}>
              Reconnect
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
