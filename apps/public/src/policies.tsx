import type { ReactNode } from 'react';

export function PolicyPage(props: {
  readonly children: ReactNode;
  readonly effectiveDate?: string;
  readonly title: string;
}): ReactNode {
  return (
    <article className="policy-card">
      <h1>{props.title}</h1>
      {props.effectiveDate === undefined ? null : (
        <p className="effective-date">Effective {props.effectiveDate}</p>
      )}
      {props.children}
    </article>
  );
}

export function PrivacyPage(): ReactNode {
  return (
    <PolicyPage effectiveDate="July 28, 2026" title="Privacy notice">
      <p>
        ZombIO is an invitation-only workplace pilot for adults in the United States. The pilot
        operator uses account, device, game, safety, and short-lived location data to provide the
        game and protect participants. We do not sell personal data or use it for advertising,
        behavioral analytics, or employee evaluation.
      </p>
      <h2>Data we use</h2>
      <p>
        We use your email address, password hash, display name, adult-eligibility decision, consent
        records, device registration, game events, and any safety report you submit. Precise
        location is optional until you choose to join a location-based round.
      </p>
      <h2>Location boundary</h2>
      <p>
        During an active round, accepted coordinates are held only in transient Redis storage and
        expire after two minutes. They are deleted sooner when tracking stops, you leave, sign out,
        withdraw location consent, or request deletion. Coordinates do not enter the durable game
        database, notifications, support tools, or analytics systems.
      </p>
      <h2>Retention and choices</h2>
      <p>
        Security audit metadata is deleted after 30 days. Other records follow the periods stated in
        the retention policy, including up to 400 days for game events and two years for safety
        reports. You can withdraw location consent without losing account access, privacy controls,
        reporting, support, or deletion. Current terms and privacy acceptance remain required to use
        the account.
      </p>
      <h2>Contact</h2>
      <p>
        Privacy questions: <a href="mailto:privacy@zombio.app">privacy@zombio.app</a>. Support:{' '}
        <a href="mailto:support@zombio.app">support@zombio.app</a>.
      </p>
    </PolicyPage>
  );
}

export function ProcessorsPage(): ReactNode {
  return (
    <PolicyPage effectiveDate="July 28, 2026" title="Service providers and processors">
      <p>ZombIO uses the following providers only to operate the private pilot:</p>
      <ul>
        <li>Fly.io for application hosting in Oregon, United States.</li>
        <li>Managed PostgreSQL and Redis services in Oregon for durable and transient storage.</li>
        <li>Resend for account and deletion-verification email.</li>
        <li>Apple Push Notification service and Firebase Cloud Messaging for generic alerts.</li>
      </ul>
      <p>
        These providers receive only the data needed for their service. ZombIO approves no
        advertising, attribution, session replay, behavioral analytics, or data-broker provider.
        Questions about provider changes can be sent to{' '}
        <a href="mailto:privacy@zombio.app">privacy@zombio.app</a>.
      </p>
    </PolicyPage>
  );
}

export function SupportPage(): ReactNode {
  return (
    <PolicyPage title="Support">
      <p>
        For account access, consent, gameplay, or deletion help, email{' '}
        <a href="mailto:support@zombio.app">support@zombio.app</a>. Include an opaque request or
        deletion case ID when you have one.
      </p>
      <p>
        Do not email passwords, verification links, precise locations, government identification,
        push tokens, or private report details. Safety concerns belong in the in-app report flow or
        at <a href="mailto:safety@zombio.app">safety@zombio.app</a>.
      </p>
    </PolicyPage>
  );
}

export function SafetyPage(): ReactNode {
  return (
    <PolicyPage title="Safety and conduct">
      <p>
        Participation requires consent, respect for physical boundaries, and compliance with the
        host workplace's safety rules. Stop immediately when a participant asks, when the app ends a
        round, or when conditions are unsafe. Never trespass, run into traffic, enter restricted
        work areas, or use play to pressure a coworker.
      </p>
      <p>
        Use the in-app report and block controls for participant conduct. For an urgent physical
        danger, contact local emergency services first. For pilot safety follow-up, email{' '}
        <a href="mailto:safety@zombio.app">safety@zombio.app</a>.
      </p>
    </PolicyPage>
  );
}

export function WorkplacePage(): ReactNode {
  return (
    <PolicyPage title="Voluntary workplace participation">
      <p>
        ZombIO is a voluntary social pilot. Joining, declining, stopping, reporting, or deleting an
        account must not affect employment, assignments, schedules, performance reviews, access to
        workplace resources, or relationships with managers and coworkers.
      </p>
      <p>
        Managers may invite people but may not require participation, request location access, view
        participant coordinates, or retaliate against someone who declines. Participants can leave a
        round or withdraw location consent at any time. Report workplace pressure to your normal
        workplace channel and to <a href="mailto:safety@zombio.app">safety@zombio.app</a>.
      </p>
    </PolicyPage>
  );
}

export function TermsPage(): ReactNode {
  return (
    <PolicyPage effectiveDate="July 28, 2026" title="Pilot terms">
      <p>
        You must be at least 18, hold an invitation to the United States workplace pilot, follow the
        safety rules, and use only your own account and device. The pilot may be paused or ended to
        address safety, security, privacy, or operational problems.
      </p>
      <p>
        These pilot terms do not alter employment rights or obligations. Participation is voluntary
        and location consent is a separate choice made only for location-based rounds.
      </p>
    </PolicyPage>
  );
}
