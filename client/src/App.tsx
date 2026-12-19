import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent } from 'react';
import { MAX_MESSAGE_LENGTH, REPORT_REASONS } from '../../shared/protocol.ts';
import { Admin } from './Admin.tsx';
import { CONTACT_EMAIL } from './config.ts';
import { HomeAd } from './HomeAd.tsx';
import { ageConfirmed, confirmAge, passTimeLeft, verifiedPass } from './identity.ts';
import { Rules, Terms } from './pages.tsx';
import { REASON_LABELS } from './reasons.ts';
import { GistSession } from './session.ts';
import type { BanInfo, ChatLine, SessionState } from './session.ts';
import { Icon, Shell } from './Shell.tsx';
import { Turnstile } from './Turnstile.tsx';
import { useHashRoute } from './useHashRoute.ts';

const session = new GistSession();

export function App() {
  const route = useHashRoute();
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const screen = route === '/terms' || route === '/rules' || route === '/admin'
    ? route
    : state.status === 'idle' ? 'landing' : state.status === 'banned' ? 'banned' : 'chat';
  const lastScreen = useRef(screen);

  useEffect(() => {
    if (screen === lastScreen.current) return;
    lastScreen.current = screen;
    document.getElementById('main-content')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [screen]);

  return (
    <Shell route={route} room={screen === 'chat'}>
      {screen === '/terms' && <Terms />}
      {screen === '/rules' && <Rules />}
      {screen === '/admin' && <Admin />}
      {screen === 'banned' && state.ban && <Banned ban={state.ban} />}
      {screen === 'landing' && <Landing notice={state.notice} />}
      {screen === 'chat' && <Chat state={state} />}
    </Shell>
  );
}

function Landing({ notice }: { notice: string | null }) {
  const [confirmed] = useState(ageConfirmed);
  const [agreed, setAgreed] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  // Already passed the bot check in this tab within the last 30 minutes: skip it.
  const [hasPass, setHasPass] = useState(() => verifiedPass() !== null);
  useEffect(() => {
    if (!hasPass) return;
    const timer = setTimeout(() => setHasPass(false), passTimeLeft());
    return () => clearTimeout(timer);
  }, [hasPass]);
  const verified = hasPass || token !== null;
  const start = (event: FormEvent) => {
    event.preventDefault();
    if (!verified || !(confirmed || agreed)) return;
    // Read once here and sent as-is: the server decides if it's still valid after the camera prompt.
    const pass = token === null ? verifiedPass() : null;
    if (token === null && pass === null) {
      // Timers can lag in a sleeping tab: show the bot check before asking for the camera.
      setHasPass(false);
      return;
    }
    if (!confirmed) confirmAge();
    void session.start(token ? { turnstileToken: token } : { pass: pass! });
  };

  return (
    <main id="main-content" className="landing wrap" tabIndex={-1}>
      <div className="hero">
        <div className="hero-copy" data-enter>
          <h1>Let’s <span>Gist.</span></h1>
          <p className="pitch">Meet one stranger at a time. Use video or text, and choose Next whenever you’re ready to move on.</p>
          <form className="start-form" onSubmit={start}>
            {notice && <p className="notice" role="alert">{notice}</p>}
            {!confirmed && (
              <div className="consent">
                <label className="agree">
                  <input type="checkbox" checked={agreed} required aria-describedby="age-agreement"
                    onChange={(event) => setAgreed(event.target.checked)} />
                  <span>I’m 18 or older</span>
                </label>{' '}
                <span id="age-agreement">
                  and agree to the <a href="#/terms" target="_blank" rel="noreferrer">Terms</a> and{' '}
                  <a href="#/rules" target="_blank" rel="noreferrer">Rules</a>.
                </span>
              </div>
            )}
            {!hasPass && <Turnstile onToken={setToken} />}
            <button className="primary start-button" type="submit" disabled={!verified}>
              <Icon name="video" />
              Start chatting
              <span className="start-arrow"><Icon name="arrow" /></span>
            </button>
            <p className="permission-note">You can still use text if you decline camera or mic access.</p>
          </form>
        </div>
        <aside className="preview" aria-label="Example video chat" data-enter>
          <div className="preview-tiles" aria-hidden="true">
            <span className="preview-label">Example call</span>
            <div className="preview-tile preview-stranger"><span>Stranger</span></div>
            <div className="preview-tile preview-you"><span>You</span></div>
          </div>
          <div className="preview-toolbar" aria-hidden="true">
            <span><Icon name="chat" /> Messages</span>
            <span><Icon name="arrow" /> Next</span>
          </div>
        </aside>
      </div>
      <p className="entry-safety">
        <Icon name="shield" /> Gisty is for adults 18+. <a href="#/rules">Community rules</a>
      </p>
      <HomeAd />
    </main>
  );
}

function Banned({ ban }: { ban: BanInfo }) {
  let length = 'permanently';
  if (ban.underReview) length = 'while a report against you is reviewed';
  else if (ban.until) length = `until ${new Date(ban.until).toLocaleString()}`;

  return (
    <main id="main-content" className="wrap status-page" tabIndex={-1}>
      <span className="guide-icon"><Icon name="shield" /></span>
      <h1>You have been banned</h1>
      <p className="pitch">You cannot use Gisty {length}.</p>
      <p>If you think this is a mistake, email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
      <a className="button" href="#/rules">Read the rules <Icon name="arrow" /></a>
    </main>
  );
}

const roomStatus = {
  idle: 'Ready',
  starting: 'Starting…',
  waiting: 'Finding a match…',
  chatting: 'Matched',
  partner_left: 'Stranger left',
  disconnected: 'Disconnected',
  banned: 'Chat ended',
};

function Chat({ state }: { state: SessionState }) {
  const [reporting, setReporting] = useState(false);
  const [showMessages, setShowMessages] = useState(false);
  const [readThrough, setReadThrough] = useState(0);
  const [fillVideo, setFillVideo] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const reportTrigger = useRef<HTMLButtonElement>(null);
  const messagesTrigger = useRef<HTMLButtonElement>(null);
  const messagesTitle = useRef<HTMLHeadingElement>(null);
  const inChat = state.status === 'chatting';
  const textRoom = (inChat || state.status === 'partner_left' || state.status === 'disconnected') && state.peerTextOnly;
  const messagesOpen = textRoom || showMessages;
  const remoteStream = state.videoFailed ? null : state.remoteStream;
  const hasMicrophone = state.localStream?.getAudioTracks().some((track) => track.readyState === 'live') ?? false;
  const peerCameraOff = inChat && !state.peerCameraOn && !state.peerTextOnly && !state.videoFailed;
  const newestLine = state.lines.at(-1)?.id;
  const unread = messagesOpen ? 0 : state.lines.filter((line) => line.from === 'stranger' && line.id > readThrough).length;

  useEffect(() => {
    if (messagesOpen && newestLine !== undefined) setReadThrough(newestLine);
  }, [messagesOpen, newestLine]);

  useEffect(() => {
    if (!inChat) setReporting(false);
  }, [inChat]);

  useEffect(() => {
    if (reporting && inChat) dialog.current?.showModal();
    else dialog.current?.close();
  }, [reporting, inChat]);

  const next = () => {
    if (state.status === 'disconnected') {
      session.stop();
    } else {
      setShowMessages(false);
      session.next();
    }
  };

  const toggleMessages = () => {
    if (messagesOpen) {
      setShowMessages(false);
      messagesTrigger.current?.focus();
    } else {
      setShowMessages(true);
      requestAnimationFrame(() => messagesTitle.current?.focus({ preventScroll: true }));
    }
  };

  return (
    <main id="main-content" className="chat room-wrap" tabIndex={-1}>
      <h1 className="visually-hidden">Chat room</h1>
      <div className="room-grid" data-messages={messagesOpen} data-text-room={textRoom}>
        <section className="video-stage" aria-label="Video and session controls">
          <div className="videos" data-fill={fillVideo}>
            <VideoTile stream={remoteStream} detail={remoteDetail(state)}
              status={state.status} textRoom={textRoom} videoFailed={state.videoFailed}
              cameraOff={peerCameraOff} reconnectOffer={state.reconnectOffer} />
            {state.localStream && <VideoTile stream={state.localStream} local cameraOff={!state.cameraOn} />}
            {state.notice && <p className="room-notice" role="alert">{state.notice}</p>}
            {(state.localStream || remoteStream) && (
              <div className="video-tools" role="group" aria-label="Video controls">
                {state.localStream && (
                  <>
                    <button className="icon-button media-toggle" type="button" aria-label="Mute microphone"
                      aria-pressed={!state.microphoneOn} disabled={!hasMicrophone}
                      title={hasMicrophone ? (state.microphoneOn ? 'Mute microphone' : 'Unmute microphone') : 'Microphone unavailable'}
                      onClick={() => session.toggleMicrophone()}>
                      <Icon name={state.microphoneOn ? 'mic' : 'micOff'} />
                    </button>
                    <button className="icon-button media-toggle" type="button" aria-label="Turn camera off"
                      aria-pressed={!state.cameraOn} disabled={state.cameraStarting}
                      aria-busy={state.cameraStarting}
                      title={state.cameraStarting ? 'Starting camera…' : state.cameraOn ? 'Turn camera off' : 'Turn camera on'}
                      onClick={() => void session.toggleCamera()}>
                      <Icon name={state.cameraOn ? 'video' : 'videoOff'} />
                    </button>
                  </>
                )}
                {remoteStream && !peerCameraOff && (
                  <button className="icon-button video-fit" type="button" aria-label="Fill video frame"
                    title={fillVideo ? 'Fit video to frame' : 'Fill video frame'} aria-pressed={fillVideo}
                    onClick={() => setFillVideo((fill) => !fill)}>
                    <Icon name={fillVideo ? 'fit' : 'expand'} />
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="controls">
            <button className="primary next-button" onClick={next}
              disabled={state.status === 'starting' || (state.status === 'waiting' && !state.notice)}>
              <Icon name="arrow" /> {state.status === 'disconnected' ? 'Restart' : 'Next'}
            </button>
            {!textRoom && (
              <button className="messages-trigger" ref={messagesTrigger} aria-controls="room-messages"
                aria-expanded={messagesOpen} onClick={toggleMessages}>
                <Icon name="chat" /> Messages
                {unread > 0 && <span className="unread-count">
                  <span className="visually-hidden">Unread messages: </span>{unread > 99 ? '99+' : unread}
                </span>}
              </button>
            )}
            <span className="visually-hidden" role="status">
              {unread > 0 ? `${unread} unread ${unread === 1 ? 'message' : 'messages'}` : ''}
            </span>
            <button className="report-trigger" ref={reportTrigger} onClick={() => setReporting(true)}
              disabled={!inChat} aria-haspopup="dialog"><Icon name="flag" /> Report</button>
            {state.status !== 'disconnected' && (
              <button className="leave-button" onClick={() => session.stop()}><Icon name="stop" /> Leave</button>
            )}
          </div>
        </section>
        <section className="side" id="room-messages" aria-labelledby="chat-title" hidden={!messagesOpen}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !textRoom) {
              event.preventDefault();
              toggleMessages();
            }
          }}>
          <header className="side-header">
            <h2 id="chat-title" ref={messagesTitle} tabIndex={-1}>Messages</h2>
            {!textRoom && (
              <button className="icon-button" aria-label="Close messages" onClick={toggleMessages}>
                <Icon name="close" />
              </button>
            )}
          </header>
          <ChatLog key={`log-${state.matchNumber}`} lines={state.lines} visible={messagesOpen} inChat={inChat} />
          <MessageBox key={`draft-${state.matchNumber}`} disabled={!inChat} />
        </section>
      </div>
      <dialog className="report-dialog" ref={dialog} aria-labelledby="report-title" onClose={() => {
        setReporting(false);
        if (inChat) reportTrigger.current?.focus();
      }}>
        <div className="report-heading">
          <h2 id="report-title">Report this chat</h2>
          <button className="icon-button" onClick={() => setReporting(false)} aria-label="Close report"><Icon name="close" /></button>
        </div>
        <p>Choose a reason to send a report and end the current chat.</p>
        <div className="report-reasons">
          {REPORT_REASONS.map((reason) => (
            <button key={reason} onClick={() => {
              setReporting(false);
              session.report(reason);
            }}>
              {REASON_LABELS[reason]} <Icon name="arrow" />
            </button>
          ))}
        </div>
      </dialog>
    </main>
  );
}

function remoteDetail(state: SessionState): string | undefined {
  switch (state.status) {
    case 'starting':
      return state.localStream || state.textOnly
        ? 'Connecting you to the chat…'
        : 'Check for a camera and microphone prompt from your browser.';
    case 'waiting':
      if (state.cameraOn) return 'Your camera preview is visible only to you while we look.';
      return state.localStream ? 'Your camera is off while we look.' : 'You can use messages when you’re matched.';
    case 'partner_left': return 'Choose Next to meet someone else.';
    case 'disconnected': return 'Restart to connect again.';
    case 'chatting':
      if (state.videoFailed) return 'You can still send messages or choose Next.';
      if (state.peerTextOnly) return 'The stranger’s camera is off.';
      if (!state.peerCameraOn) return 'You can still talk or send messages.';
      return 'Video is connecting. You can send a message while you wait.';
    default: return undefined;
  }
}

function VideoTile({ stream, status, detail, local = false, cameraOff = false, textRoom = false, videoFailed = false, reconnectOffer }: {
  stream: MediaStream | null;
  status?: SessionState['status'];
  detail?: string;
  local?: boolean;
  cameraOff?: boolean;
  textRoom?: boolean;
  videoFailed?: boolean;
  reconnectOffer?: SessionState['reconnectOffer'];
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playBlocked, setPlayBlocked] = useState(false);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let current = true;
    video.srcObject = stream;
    setPlayBlocked(false);
    if (stream && !local) {
      void video.play().catch((error: unknown) => {
        if (current && error instanceof DOMException && error.name === 'NotAllowedError') setPlayBlocked(true);
      });
    }
    return () => { current = false; };
  }, [stream, local]);

  let heading = status ? roomStatus[status] : '';
  if (!local && cameraOff) heading = 'Stranger’s camera is off';
  else if (stream) heading = 'Stranger';
  else if (videoFailed) heading = 'Video connection failed';
  else if (textRoom && status === 'chatting') heading = 'Text chat';
  else if (reconnectOffer) heading = 'No one new yet';

  return (
    <div className={local ? 'tile local-tile' : 'tile remote-tile'} data-camera-off={cameraOff}>
      <video ref={ref} autoPlay playsInline muted={local} hidden={!stream || (local && cameraOff)}
        onPlaying={() => setPlayBlocked(false)} />
      {local && cameraOff && <span className="camera-off-icon"><Icon name="videoOff" /></span>}
      {stream && playBlocked && (
        <button className="primary video-play" onClick={() => {
          void ref.current?.play().catch(() => {});
        }}><Icon name={cameraOff ? 'mic' : 'video'} /> {cameraOff ? 'Play audio' : 'Play video'}</button>
      )}
      {!local && status && (
        <div className={stream && !cameraOff ? 'video-label' : 'video-placeholder'}>
          <div role="status">
            <strong>{heading}</strong>
            {reconnectOffer ? (
              <p>{reconnectOffer.accepted ? 'Waiting for the other person to agree.' : 'Reconnect with someone you recently chatted with?'}</p>
            ) : (!stream || cameraOff) && detail && <p>{detail}</p>}
          </div>
          {reconnectOffer && (
            <div className="reconnect-actions">
              <button className="primary" disabled={reconnectOffer.accepted} onClick={() => session.respondToReconnect(true)}>
                Reconnect
              </button>
              <button onClick={() => session.respondToReconnect(false)}>Keep looking</button>
            </div>
          )}
        </div>
      )}
      {local && <span className="video-label">{cameraOff ? 'Camera off' : 'You'}</span>}
    </div>
  );
}

function ChatLog({ lines, visible, inChat }: { lines: ChatLine[]; visible: boolean; inChat: boolean }) {
  const log = useRef<HTMLDivElement>(null);
  const nearEnd = useRef(true);

  useEffect(() => {
    if (lines.length === 0) nearEnd.current = true;
    if (visible && log.current && nearEnd.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lines, visible]);

  return (
    <div className="log" ref={log} role="log" aria-label="Chat messages" tabIndex={0}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        nearEnd.current = scrollHeight - scrollTop - clientHeight < 40;
      }}>
      {lines.length === 0 && <p className="empty-chat">
        {inChat ? 'Say hi to start the conversation.' : 'You can send messages once you’re matched.'}
      </p>}
      {lines.map((line) => (
        <p key={line.id} className={`line ${line.from}`}>
          {line.from !== 'system' && <strong>{line.from === 'me' ? 'You' : 'Stranger'}</strong>}
          {line.text}
        </p>
      ))}
    </div>
  );
}

function MessageBox({ disabled }: { disabled: boolean }) {
  const [text, setText] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || !text.trim()) return;
    session.sendText(text);
    setText('');
  };

  return (
    <form className="message-box" onSubmit={submit}>
      <input value={text} onChange={(event) => setText(event.target.value)}
        maxLength={MAX_MESSAGE_LENGTH} placeholder="Type a message…" disabled={disabled} aria-label="Message" />
      <button className="primary icon-button" type="submit" disabled={disabled || !text.trim()} aria-label="Send message">
        <Icon name="send" />
      </button>
    </form>
  );
}
