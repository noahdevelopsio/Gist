import type { ReactNode } from 'react';
import { CONTACT_EMAIL } from './config.ts';
import { Icon } from './Shell.tsx';

// TODO: have a lawyer review this text before public launch.

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main id="main-content" className="page document wrap" tabIndex={-1}>
      <header>
        <a href="#/" className="back"><Icon name="back" /> Back to Gisty</a>
        <h1>{title}</h1>
      </header>
      <div className="document-body">{children}</div>
      <p className="contact">
        Questions, appeals or takedown requests: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>
    </main>
  );
}

export function Rules() {
  return (
    <Page title="Rules">
      <p>Gisty works only if people feel safe. Break these rules and you will be banned.</p>
      <ol>
        <li>
          <strong>Adults only.</strong> You must be 18 or older. If you meet someone who seems younger, end the chat
          and report them as "Looks under 18".
        </li>
        <li>
          <strong>No nudity or sexual content.</strong> Keep your clothes on and your camera pointed at your face.
        </li>
        <li>
          <strong>No harassment.</strong> No threats, hate, bullying or pressuring anyone to do anything.
        </li>
        <li>
          <strong>No recording.</strong> Do not record, screenshot or share anyone's video or messages.
        </li>
        <li>
          <strong>No spam.</strong> No ads, links to sell things, scams or bots.
        </li>
        <li>
          <strong>Nothing illegal.</strong>
        </li>
      </ol>
      <h2>How reports work</h2>
      <p>
        Press Report and pick a reason. The chat ends straight away. A person reviews reports every day. If three
        different people report the same user within 24 hours, that user is banned for 24 hours automatically. A user
        reported as a minor by two different people is suspended until we review the reports.
      </p>
    </Page>
  );
}

export function Terms() {
  return (
    <Page title="Terms of service">
      <h2>Who can use Gisty</h2>
      <p>
        Gisty is for adults aged 18 or over. By using it you confirm you are 18 or older and agree to these terms and
        to the <a href="#/rules">Rules</a>. Gisty is not available in some countries, including the United Kingdom.
      </p>

      <h2>What Gisty is</h2>
      <p>
        Gisty connects you with a random stranger for a video and text chat. We do not check who people are. Be
        careful what you share: never give out your full name, address, passwords or money.
      </p>

      <h2>What we keep</h2>
      <ul>
        <li>
          <strong>Video and audio are never stored.</strong> They usually go directly between you and the other person.
          If your network blocks a direct connection, they pass, encrypted, through a Cloudflare relay that does not
          record them.
        </li>
        <li>
          Text messages pass through our server but are not stored, unless the chat is reported. Then we keep the
          last 20 messages of that chat with the report.
        </li>
        <li>
          Reports (who reported whom, the reason, the time and those messages) are kept for 30 days, then deleted.
        </li>
        <li>
          To enforce bans we use your IP address and a random ID stored in your browser. A ban record is kept for as
          long as the ban lasts.
        </li>
        <li>
          To measure site activity, we keep hourly chat and connection totals, plus a hashed browser ID and approximate
          country for verified chat visitors. These activity records expire after 30 days.
        </li>
      </ul>

      <h2>Ads</h2>
      <p>
        The home page may show one ad from Google AdSense. Ads are never shown during a chat. Google and its partners
        use cookies and similar technology to show ads, including ads based on your earlier visits to this and other
        sites. Read <a href="https://policies.google.com/technologies/ads" target="_blank" rel="noreferrer">how Google
        uses data from ads</a>, or turn off personalised ads in{' '}
        <a href="https://adssettings.google.com" target="_blank" rel="noreferrer">Google’s ad settings</a>.
      </p>

      <h2>Bans</h2>
      <p>
        We can ban anyone who breaks the rules, for 24 hours, 7 days or permanently, without warning. If you think a
        ban is a mistake, email us.
      </p>

      <h2>Serious harm</h2>
      <p>
        We report child sexual abuse material and credible threats of violence to the authorities, and share the
        report records we hold with them when the law requires it.
      </p>

      <h2>No guarantees</h2>
      <p>
        Gisty is provided as it is. We cannot control what other users say or show, and we are not responsible for
        it. We may change or stop the service, or change these terms, at any time.
      </p>
    </Page>
  );
}
