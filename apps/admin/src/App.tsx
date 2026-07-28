import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';

import type {
  AddSimulatedParticipantInput,
  AdminApiClient,
  MoveSimulatedParticipantInput,
} from './api';
import {
  formatTimestamp,
  humanizeIdentifier,
  type AdminRound,
  type AdminSession,
  type AuditEvent,
  type GeneralInvite,
  type Incident,
  type RedactedRoundEvent,
  type SimulationState,
} from './domain';

type Page = 'rounds' | 'invites' | 'simulation' | 'incidents' | 'audit';

export interface AppProps {
  readonly api: AdminApiClient;
}

interface WorkspaceData {
  readonly rounds: readonly AdminRound[];
  readonly incidents: readonly Incident[];
  readonly auditEvents: readonly AuditEvent[];
}

const EMPTY_DATA: WorkspaceData = { rounds: [], incidents: [], auditEvents: [] };

export function App({ api }: AppProps) {
  const [session, setSession] = useState<AdminSession | null>(null);

  if (session === null) {
    return <SignIn api={api} onAuthenticated={setSession} />;
  }

  if (session.elevation === undefined) {
    return <ElevationGate api={api} session={session} onElevated={setSession} />;
  }

  return <OperationsWorkspace api={api} session={session} onSignedOut={() => setSession(null)} />;
}

function ElevationGate({
  api,
  session,
  onElevated,
}: {
  readonly api: AdminApiClient;
  readonly onElevated: (session: AdminSession) => void;
  readonly session: AdminSession;
}) {
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [passkeyName, setPasskeyName] = useState('Operations passkey');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function elevate() {
    setBusy(true);
    setError(null);
    try {
      onElevated(await api.elevate(session));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function bootstrap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.registerInitialPasskey(session, passkeyName, bootstrapSecret);
      setBootstrapSecret('');
      onElevated(await api.elevate(session));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="sign-in-shell">
      <section className="sign-in-panel" aria-labelledby="elevation-title">
        <p className="eyebrow">Privileged access</p>
        <h1 id="elevation-title">Verify your passkey</h1>
        <p className="lede">
          Password sign-in created an ordinary session. Round controls require a separate 15-minute
          passkey elevation.
        </p>
        {error === null ? null : <ErrorNotice message={error} />}
        <button
          className="primary-button"
          type="button"
          disabled={busy}
          onClick={() => void elevate()}
        >
          Verify passkey
        </button>
      </section>
      <section className="boundary-panel" aria-labelledby="bootstrap-title">
        <h2 id="bootstrap-title">First passkey only</h2>
        <form className="stacked-form" onSubmit={(event) => void bootstrap(event)}>
          <Field label="Passkey name" htmlFor="passkey-name">
            <input
              id="passkey-name"
              value={passkeyName}
              onChange={(event) => setPasskeyName(event.target.value)}
            />
          </Field>
          <Field label="Single-use bootstrap secret" htmlFor="bootstrap-secret">
            <input
              id="bootstrap-secret"
              type="password"
              value={bootstrapSecret}
              onChange={(event) => setBootstrapSecret(event.target.value)}
            />
          </Field>
          <button type="submit" disabled={busy || bootstrapSecret.length === 0}>
            Register passkey
          </button>
        </form>
      </section>
    </main>
  );
}

interface SignInProps {
  readonly api: AdminApiClient;
  readonly onAuthenticated: (session: AdminSession) => void;
}

function SignIn({ api, onAuthenticated }: SignInProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onAuthenticated(await api.authenticate(email, password));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="sign-in-shell">
      <section className="sign-in-panel" aria-labelledby="sign-in-title">
        <p className="eyebrow">ZombIO operations</p>
        <h1 id="sign-in-title">Administrator sign in</h1>
        <p className="lede">
          This console accepts administrator accounts only. Access and enforcement actions are
          audited by the server.
        </p>
        <form onSubmit={(event) => void submit(event)} className="stacked-form">
          <Field label="Email" htmlFor="admin-email">
            <input
              id="admin-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field label="Password" htmlFor="admin-password">
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          {error === null ? null : <ErrorNotice message={error} />}
          <button className="primary-button" type="submit" disabled={busy}>
            {busy ? 'Checking administrator role…' : 'Sign in'}
          </button>
        </form>
      </section>
      <aside className="boundary-panel" aria-label="Privacy boundary">
        <p className="eyebrow">Operator boundary</p>
        <h2>Player locations stay private.</h2>
        <p>
          The console uses redacted gameplay events and never asks for or displays real-player
          coordinates. Simulation movement uses development-only relative steps.
        </p>
      </aside>
    </main>
  );
}

interface OperationsWorkspaceProps {
  readonly api: AdminApiClient;
  readonly session: AdminSession;
  readonly onSignedOut: () => void;
}

function OperationsWorkspace({ api, session, onSignedOut }: OperationsWorkspaceProps) {
  const [page, setPage] = useState<Page>('rounds');
  const [data, setData] = useState<WorkspaceData>(EMPTY_DATA);
  const [selectedRoundId, setSelectedRoundId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedRound = useMemo(
    () => data.rounds.find((round) => round.id === selectedRoundId) ?? data.rounds[0] ?? null,
    [data.rounds, selectedRoundId],
  );

  async function loadWorkspace() {
    setLoading(true);
    setError(null);
    try {
      const [rounds, incidents, auditEvents] = await Promise.all([
        api.listRounds(session),
        api.listIncidents(session),
        api.listAuditEvents(session),
      ]);
      setData({ rounds, incidents, auditEvents });
      setSelectedRoundId((current) => current || rounds[0]?.id || '');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadWorkspace();
  }, []);

  async function signOut() {
    setError(null);
    try {
      await api.signOut(session);
    } catch (caught) {
      setError(errorMessage(caught));
      return;
    }
    onSignedOut();
  }

  const visiblePages: readonly { readonly id: Page; readonly label: string }[] = [
    { id: 'rounds', label: 'Rounds' },
    { id: 'invites', label: 'Invites' },
    ...(api.isDevelopmentEnabled() ? ([{ id: 'simulation', label: 'Simulation' }] as const) : []),
    { id: 'incidents', label: 'Incidents' },
    { id: 'audit', label: 'Audit' },
  ];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">ZombIO operations</p>
          <h1>Round control</h1>
        </div>
        <div className="operator">
          <span className="status-dot" aria-hidden="true" />
          <span>
            <strong>{session.administrator.displayName}</strong>
            <small>Administrator</small>
          </span>
          <button className="text-button" type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>

      <nav className="section-tabs" aria-label="Operations sections">
        {visiblePages.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === page ? 'active' : ''}
            aria-current={item.id === page ? 'page' : undefined}
            onClick={() => {
              setPage(item.id);
              setError(null);
              setNotice(null);
            }}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <main className="workspace">
        {error === null ? null : <ErrorNotice message={error} />}
        {notice === null ? null : <Notice message={notice} />}
        {loading ? (
          <LoadingState />
        ) : (
          <>
            {page === 'rounds' && (
              <RoundsPage
                api={api}
                session={session}
                rounds={data.rounds}
                selectedRound={selectedRound}
                onSelectRound={setSelectedRoundId}
                onError={setError}
              />
            )}
            {page === 'invites' && (
              <InvitesPage
                api={api}
                session={session}
                rounds={data.rounds}
                selectedRound={selectedRound}
                onSelectRound={setSelectedRoundId}
                onError={setError}
                onNotice={setNotice}
              />
            )}
            {page === 'simulation' && api.isDevelopmentEnabled() && (
              <SimulationPage
                api={api}
                session={session}
                rounds={data.rounds}
                selectedRound={selectedRound}
                onSelectRound={setSelectedRoundId}
                onError={setError}
                onNotice={setNotice}
              />
            )}
            {page === 'incidents' && (
              <IncidentsPage
                api={api}
                session={session}
                incidents={data.incidents}
                onError={setError}
                onNotice={setNotice}
                onRefresh={() => void loadWorkspace()}
              />
            )}
            {page === 'audit' && <AuditPage events={data.auditEvents} />}
          </>
        )}
      </main>
    </div>
  );
}

interface RoundContextProps {
  readonly rounds: readonly AdminRound[];
  readonly selectedRound: AdminRound | null;
  readonly onSelectRound: (roundId: string) => void;
}

function RoundPicker({ rounds, selectedRound, onSelectRound }: RoundContextProps) {
  if (rounds.length === 0) {
    return <EmptyState title="No rounds" detail="No rounds are available to this administrator." />;
  }
  return (
    <label className="round-picker">
      <span>Round</span>
      <select
        value={selectedRound?.id ?? ''}
        onChange={(event) => onSelectRound(event.target.value)}
      >
        {rounds.map((round) => (
          <option key={round.id} value={round.id}>
            {round.name} · {round.environment}
          </option>
        ))}
      </select>
    </label>
  );
}

interface RoundsPageProps extends RoundContextProps {
  readonly api: AdminApiClient;
  readonly session: AdminSession;
  readonly onError: (message: string | null) => void;
}

function RoundsPage({
  api,
  session,
  rounds,
  selectedRound,
  onSelectRound,
  onError,
}: RoundsPageProps) {
  const [events, setEvents] = useState<readonly RedactedRoundEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);

  useEffect(() => {
    if (selectedRound === null) {
      setEvents([]);
      return;
    }
    setLoadingEvents(true);
    api
      .listRedactedEvents(session, selectedRound.id)
      .then(setEvents)
      .catch((caught: unknown) => onError(errorMessage(caught)))
      .finally(() => setLoadingEvents(false));
  }, [selectedRound?.id]);

  return (
    <section aria-labelledby="rounds-heading">
      <PageHeading
        eyebrow="Live operations"
        title="Rounds"
        detail="Counts, lifecycle state, and privacy-redacted gameplay events."
        action={
          <RoundPicker
            rounds={rounds}
            selectedRound={selectedRound}
            onSelectRound={onSelectRound}
          />
        }
      />
      {selectedRound === null ? null : (
        <>
          <div className="metrics-grid">
            <Metric label="Status" value={humanizeIdentifier(selectedRound.status)} />
            <Metric label="Participants" value={String(selectedRound.participantCount)} />
            <Metric label="Survivors" value={String(selectedRound.survivorCount)} />
            <Metric label="Zombies" value={String(selectedRound.zombieCount)} />
            <Metric label="Event revision" value={String(selectedRound.eventRevision)} />
            <Metric label="Starts" value={formatTimestamp(selectedRound.startsAt)} />
          </div>
          {selectedRound.simulatedParticipantCount > 0 ? (
            <div className="simulation-warning">
              <span className="simulated-badge">SIMULATED</span>
              {selectedRound.simulatedParticipantCount} development participant
              {selectedRound.simulatedParticipantCount === 1 ? '' : 's'} in this round
            </div>
          ) : null}
          <section className="card" aria-labelledby="events-heading">
            <div className="card-heading">
              <div>
                <p className="eyebrow">Server history</p>
                <h2 id="events-heading">Redacted events</h2>
              </div>
              <span className="privacy-chip">Coordinates excluded</span>
            </div>
            {loadingEvents ? (
              <p className="muted">Loading event history…</p>
            ) : events.length === 0 ? (
              <EmptyState title="No events" detail="This round has no visible event history." />
            ) : (
              <ol className="event-list">
                {events.map((event) => (
                  <li key={event.id}>
                    <time dateTime={event.occurredAt}>{formatTimestamp(event.occurredAt)}</time>
                    <span className="event-revision">#{event.revision}</span>
                    <div>
                      <strong>{humanizeIdentifier(event.category)}</strong>
                      <p>{event.summary}</p>
                      <small>
                        {[event.actorLabel, event.subjectLabel].filter(Boolean).join(' → ') ||
                          'System event'}
                      </small>
                    </div>
                    <span className="redacted-label">Location redacted</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}
    </section>
  );
}

interface InvitesPageProps extends RoundContextProps {
  readonly api: AdminApiClient;
  readonly session: AdminSession;
  readonly onError: (message: string | null) => void;
  readonly onNotice: (message: string | null) => void;
}

function InvitesPage({
  api,
  session,
  rounds,
  selectedRound,
  onSelectRound,
  onError,
  onNotice,
}: InvitesPageProps) {
  const [invites, setInvites] = useState<readonly GeneralInvite[]>([]);
  const [expiresAt, setExpiresAt] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [revocationReason, setRevocationReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadInvites() {
    if (selectedRound === null) {
      setInvites([]);
      return;
    }
    try {
      setInvites(await api.listGeneralInvites(session, selectedRound.id));
    } catch (caught) {
      onError(errorMessage(caught));
    }
  }

  useEffect(() => {
    void loadInvites();
  }, [selectedRound?.id]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedRound === null) return;
    setBusy(true);
    onError(null);
    const input = {
      expiresAt: new Date(expiresAt).toISOString(),
      idempotencyKey: crypto.randomUUID(),
      maximumUses: maxUses === '' ? 1 : Number(maxUses),
    };
    try {
      const created = await api.createGeneralInvite(session, selectedRound.id, input);
      onNotice(`Invite created. Copy this URL now: ${created.shareUrl}`);
      await loadInvites();
    } catch (caught) {
      onError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(inviteId: string) {
    if (selectedRound === null) return;
    setBusy(true);
    onError(null);
    try {
      await api.revokeGeneralInvite(session, selectedRound.id, inviteId, revocationReason);
      onNotice('Invite revoked and audit reason recorded.');
      setRevocationReason('');
      await loadInvites();
    } catch (caught) {
      onError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="invites-heading">
      <PageHeading
        eyebrow="Admission control"
        title="Invites"
        detail="Issue bounded round invites and revoke them with an audit reason."
        action={
          <RoundPicker
            rounds={rounds}
            selectedRound={selectedRound}
            onSelectRound={onSelectRound}
          />
        }
      />
      {selectedRound === null ? null : (
        <div className="split-layout">
          <section className="card" aria-labelledby="active-invites-heading">
            <div className="card-heading">
              <h2 id="active-invites-heading">Issued invites</h2>
              <span className="count-chip">{invites.length}</span>
            </div>
            {invites.length === 0 ? (
              <EmptyState title="No invites" detail="Create the first invite for this round." />
            ) : (
              <ul className="record-list">
                {invites.map((invite) => (
                  <li key={invite.id}>
                    <div>
                      <strong>General invitation</strong>
                      <small>
                        {invite.useCount}/{invite.maximumUses} uses · expires{' '}
                        {formatTimestamp(invite.expiresAt)}
                      </small>
                    </div>
                    {invite.revokedAt === null ? (
                      <button
                        className="danger-button"
                        type="button"
                        disabled={busy}
                        onClick={() => void revoke(invite.id)}
                      >
                        Revoke
                      </button>
                    ) : (
                      <span className="muted">Revoked</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Field label="Reason required for revocation" htmlFor="invite-reason">
              <textarea
                id="invite-reason"
                value={revocationReason}
                onChange={(event) => setRevocationReason(event.target.value)}
                placeholder="Why should this invite stop working?"
                maxLength={1_000}
              />
            </Field>
          </section>
          <section className="card" aria-labelledby="create-invite-heading">
            <div className="card-heading">
              <h2 id="create-invite-heading">Create invite</h2>
            </div>
            <form className="stacked-form" onSubmit={(event) => void create(event)}>
              <Field label="Expires" htmlFor="invite-expiry">
                <input
                  id="invite-expiry"
                  type="datetime-local"
                  required
                  value={expiresAt}
                  onChange={(event) => setExpiresAt(event.target.value)}
                />
              </Field>
              <Field label="Maximum uses" htmlFor="invite-max-uses">
                <input
                  id="invite-max-uses"
                  type="number"
                  min="1"
                  max="25"
                  step="1"
                  value={maxUses}
                  onChange={(event) => setMaxUses(event.target.value)}
                />
              </Field>
              <button className="primary-button" type="submit" disabled={busy}>
                Create invite
              </button>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}

interface SimulationPageProps extends RoundContextProps {
  readonly api: AdminApiClient;
  readonly session: AdminSession;
  readonly onError: (message: string | null) => void;
  readonly onNotice: (message: string | null) => void;
}

function SimulationPage({
  api,
  session,
  rounds,
  selectedRound,
  onSelectRound,
  onError,
  onNotice,
}: SimulationPageProps) {
  const developmentRounds = rounds.filter((round) => round.environment === 'development');
  const activeRound = selectedRound?.environment === 'development' ? selectedRound : null;
  const [simulation, setSimulation] = useState<SimulationState | null>(null);
  const [seed, setSeedInput] = useState('');
  const [displayName, setDisplayName] = useState('Sim player');
  const [zone, setZone] = useState('test-zone-a');
  const [initialState, setInitialState] = useState<'survivor' | 'zombie_active'>('survivor');
  const [direction, setDirection] = useState<MoveSimulatedParticipantInput['direction']>('north');
  const [stepMeters, setStepMeters] = useState('9');
  const [movementReason, setMovementReason] = useState('Deterministic scenario step');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    if (activeRound === null) {
      setSimulation(null);
      return;
    }
    try {
      const next = await api.getSimulation(session, activeRound);
      setSimulation(next);
      setSeedInput(String(next.seed));
    } catch (caught) {
      onError(errorMessage(caught));
    }
  }

  useEffect(() => {
    void refresh();
  }, [activeRound?.id]);

  async function run(action: () => Promise<SimulationState | void>, success: string) {
    setBusy(true);
    onError(null);
    try {
      const next = await action();
      if (next !== undefined) setSimulation(next);
      onNotice(success);
    } catch (caught) {
      onError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  function setDeterministicSeed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeRound === null) return;
    void run(() => api.setSeed(session, activeRound, Number(seed)), 'Deterministic seed updated.');
  }

  function addParticipant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeRound === null) return;
    const input: AddSimulatedParticipantInput = { displayName, initialState, zone };
    void run(async () => {
      await api.addSimulatedParticipant(session, activeRound, input);
      await refresh();
    }, 'Simulated participant added and visibly labeled.');
  }

  function moveParticipant(participantId: string) {
    if (activeRound === null) return;
    const input: MoveSimulatedParticipantInput = {
      direction,
      stepMeters: Number(stepMeters),
      auditReason: movementReason,
    };
    void run(async () => {
      await api.moveSimulatedParticipant(session, activeRound, participantId, input);
      await refresh();
    }, 'Simulated movement applied.');
  }

  return (
    <section aria-labelledby="simulation-heading">
      <PageHeading
        eyebrow="Explicit development environment"
        title="Deterministic simulation"
        detail="These controls are compiled out of production access and accept development rounds only."
        action={
          <RoundPicker
            rounds={developmentRounds}
            selectedRound={activeRound}
            onSelectRound={onSelectRound}
          />
        }
      />
      <div className="development-banner" role="status">
        <span>DEV ONLY</span>
        Relative movement only. Real-player coordinates are never requested or displayed.
      </div>
      {activeRound === null || simulation === null ? (
        <EmptyState
          title="Choose a development round"
          detail="Simulation cannot be attached to production or otherwise non-development rounds."
        />
      ) : (
        <>
          <div className="metrics-grid compact">
            <Metric label="Server clock" value={formatTimestamp(simulation.now)} />
            <Metric label="Seed" value={String(simulation.seed)} />
            <Metric label="Simulated players" value={String(simulation.participants.length)} />
          </div>
          <div className="simulation-controls">
            <section className="card" aria-labelledby="clock-heading">
              <div className="card-heading">
                <h2 id="clock-heading">Clock</h2>
              </div>
              <div className="button-row">
                {[
                  ['+60 seconds', 60_000],
                  ['+30 minutes', 1_800_000],
                  ['+1 hour', 3_600_000],
                ].map(([label, milliseconds]) => (
                  <button
                    className="secondary-button"
                    type="button"
                    key={label}
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => api.advanceClock(session, activeRound, Number(milliseconds)),
                        `Clock advanced ${String(label).slice(1)}.`,
                      )
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
            <section className="card" aria-labelledby="seed-heading">
              <div className="card-heading">
                <h2 id="seed-heading">Seed</h2>
              </div>
              <form className="inline-form" onSubmit={setDeterministicSeed}>
                <input
                  aria-label="Deterministic seed"
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={seed}
                  onChange={(event) => setSeedInput(event.target.value)}
                />
                <button className="secondary-button" type="submit" disabled={busy}>
                  Apply seed
                </button>
              </form>
            </section>
          </div>
          <div className="split-layout simulation-layout">
            <section className="card" aria-labelledby="sim-players-heading">
              <div className="card-heading">
                <h2 id="sim-players-heading">Simulated participants</h2>
                <span className="simulated-badge">SIMULATED</span>
              </div>
              {simulation.participants.length === 0 ? (
                <EmptyState title="No simulated players" detail="Add one to exercise the round." />
              ) : (
                <ul className="record-list simulated-list">
                  {simulation.participants.map((participant) => (
                    <li key={participant.id}>
                      <div>
                        <span className="simulated-badge">SIMULATED</span>
                        <strong>{participant.displayName}</strong>
                        <small>
                          {humanizeIdentifier(participant.state)} · zone {participant.zone}
                        </small>
                      </div>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={busy}
                        onClick={() => moveParticipant(participant.id)}
                      >
                        Apply move
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="movement-fields">
                <Field label="Relative direction" htmlFor="movement-direction">
                  <select
                    id="movement-direction"
                    value={direction}
                    onChange={(event) =>
                      setDirection(event.target.value as MoveSimulatedParticipantInput['direction'])
                    }
                  >
                    <option value="north">North</option>
                    <option value="south">South</option>
                    <option value="east">East</option>
                    <option value="west">West</option>
                    <option value="stay">Stay</option>
                  </select>
                </Field>
                <Field label="Step (meters)" htmlFor="movement-step">
                  <input
                    id="movement-step"
                    type="number"
                    min="0"
                    max="1000"
                    step="1"
                    value={stepMeters}
                    onChange={(event) => setStepMeters(event.target.value)}
                  />
                </Field>
              </div>
              <Field label="Audit reason for movement" htmlFor="movement-reason">
                <textarea
                  id="movement-reason"
                  required
                  maxLength={1_000}
                  value={movementReason}
                  onChange={(event) => setMovementReason(event.target.value)}
                />
              </Field>
            </section>
            <section className="card" aria-labelledby="add-sim-heading">
              <div className="card-heading">
                <h2 id="add-sim-heading">Add participant</h2>
              </div>
              <form className="stacked-form" onSubmit={addParticipant}>
                <Field label="Display name" htmlFor="sim-display-name">
                  <input
                    id="sim-display-name"
                    required
                    maxLength={40}
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                  />
                </Field>
                <Field label="Development zone" htmlFor="sim-zone">
                  <input
                    id="sim-zone"
                    required
                    maxLength={100}
                    value={zone}
                    onChange={(event) => setZone(event.target.value)}
                  />
                </Field>
                <Field label="Initial state" htmlFor="sim-state">
                  <select
                    id="sim-state"
                    value={initialState}
                    onChange={(event) =>
                      setInitialState(
                        event.target.value as AddSimulatedParticipantInput['initialState'],
                      )
                    }
                  >
                    <option value="survivor">Survivor</option>
                    <option value="zombie_active">Active zombie</option>
                  </select>
                </Field>
                <button className="primary-button" type="submit" disabled={busy}>
                  Add simulated participant
                </button>
              </form>
            </section>
          </div>
        </>
      )}
    </section>
  );
}

interface IncidentsPageProps {
  readonly api: AdminApiClient;
  readonly session: AdminSession;
  readonly incidents: readonly Incident[];
  readonly onError: (message: string | null) => void;
  readonly onNotice: (message: string | null) => void;
  readonly onRefresh: () => void;
}

function IncidentsPage({
  api,
  session,
  incidents,
  onError,
  onNotice,
  onRefresh,
}: IncidentsPageProps) {
  const [selectedId, setSelectedId] = useState(incidents[0]?.id ?? '');
  const [auditReason, setAuditReason] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = incidents.find((incident) => incident.id === selectedId) ?? incidents[0] ?? null;

  async function enforce(action: 'suspend' | 'forfeit' | 'dismiss') {
    if (selected === null) return;
    setBusy(true);
    onError(null);
    try {
      if (action === 'suspend') {
        await api.suspendPlayer(session, selected.reportedPlayerId, auditReason);
      } else if (action === 'forfeit') {
        if (selected.roundId === null)
          throw new Error('This incident is not associated with a round.');
        await api.forfeitPlayer(session, selected.roundId, selected.reportedPlayerId, auditReason);
      } else {
        await api.dismissIncident(session, selected.reportedPlayerId, selected.id, auditReason);
      }
      onNotice(`${humanizeIdentifier(action)} action accepted and audited.`);
      setAuditReason('');
      onRefresh();
    } catch (caught) {
      onError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="incidents-heading">
      <PageHeading
        eyebrow="Safety operations"
        title="Incident review"
        detail="Review player reports and apply scoped enforcement with a mandatory audit reason."
      />
      {incidents.length === 0 ? (
        <EmptyState title="No incidents" detail="There are no reports in the current queue." />
      ) : (
        <div className="incident-layout">
          <ol className="incident-queue" aria-label="Incident queue">
            {incidents.map((incident) => (
              <li key={incident.id}>
                <button
                  type="button"
                  className={selected?.id === incident.id ? 'selected' : ''}
                  onClick={() => setSelectedId(incident.id)}
                >
                  <span className={`status-badge ${incident.status}`}>{incident.status}</span>
                  <strong>{humanizeIdentifier(incident.category)}</strong>
                  <span>{incident.reportedLabel}</span>
                  <small>{formatTimestamp(incident.createdAt)}</small>
                </button>
              </li>
            ))}
          </ol>
          {selected === null ? null : (
            <article className="card incident-detail">
              <div className="card-heading">
                <div>
                  <p className="eyebrow">Report {selected.id.slice(0, 8)}</p>
                  <h2>{humanizeIdentifier(selected.category)}</h2>
                </div>
                <span className={`status-badge ${selected.status}`}>{selected.status}</span>
              </div>
              <dl className="detail-grid">
                <div>
                  <dt>Reporter</dt>
                  <dd>{selected.reporterLabel}</dd>
                </div>
                <div>
                  <dt>Reported player</dt>
                  <dd>{selected.reportedLabel}</dd>
                </div>
                <div>
                  <dt>Round</dt>
                  <dd>{selected.roundId === null ? 'No round attached' : selected.roundId}</dd>
                </div>
              </dl>
              <div className="report-copy">
                <strong>Report</strong>
                <p>{selected.description}</p>
                <small>Coordinate-like text is redacted before display.</small>
              </div>
              <Field label="Audit reason (required)" htmlFor="enforcement-reason">
                <textarea
                  id="enforcement-reason"
                  required
                  maxLength={1_000}
                  value={auditReason}
                  onChange={(event) => setAuditReason(event.target.value)}
                  placeholder="State the evidence and reason for this action."
                />
              </Field>
              <div className="button-row enforcement-buttons">
                <button
                  className="danger-button"
                  type="button"
                  disabled={busy}
                  onClick={() => void enforce('suspend')}
                >
                  Suspend account
                </button>
                <button
                  className="danger-button"
                  type="button"
                  disabled={busy || selected.roundId === null}
                  onClick={() => void enforce('forfeit')}
                >
                  Forfeit from round
                </button>
                <button
                  className="secondary-button"
                  type="button"
                  disabled={busy}
                  onClick={() => void enforce('dismiss')}
                >
                  Dismiss report
                </button>
              </div>
            </article>
          )}
        </div>
      )}
    </section>
  );
}

function AuditPage({ events }: { readonly events: readonly AuditEvent[] }) {
  return (
    <section aria-labelledby="audit-heading">
      <PageHeading
        eyebrow="Accountability"
        title="Audit trail"
        detail="Accepted, rejected, and failed operator actions from the append-only server audit."
      />
      <section className="card">
        {events.length === 0 ? (
          <EmptyState
            title="No audit events"
            detail="No events are visible to this administrator."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Subject</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <td>{formatTimestamp(event.occurredAt)}</td>
                    <td>{event.actorType}</td>
                    <td>{humanizeIdentifier(event.action)}</td>
                    <td>{humanizeIdentifier(event.subjectType)}</td>
                    <td>
                      <span className={`outcome ${event.outcome}`}>{event.outcome}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}

function PageHeading({
  eyebrow,
  title,
  detail,
  action,
}: {
  readonly eyebrow: string;
  readonly title: string;
  readonly detail: string;
  readonly action?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h2>{title}</h2>
        <p>{detail}</p>
      </div>
      {action}
    </header>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  readonly label: string;
  readonly htmlFor: string;
  readonly children: ReactNode;
}) {
  return (
    <label className="field" htmlFor={htmlFor}>
      <span>{label}</span>
      {children}
    </label>
  );
}

function Metric({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function EmptyState({ title, detail }: { readonly title: string; readonly detail: string }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="loading-state" role="status">
      <span aria-hidden="true" />
      Loading administrator workspace…
    </div>
  );
}

function ErrorNotice({ message }: { readonly message: string }) {
  return (
    <div className="notice error-notice" role="alert">
      <strong>Action failed</strong>
      <span>{message}</span>
    </div>
  );
}

function Notice({ message }: { readonly message: string }) {
  return (
    <div className="notice success-notice" role="status">
      {message}
    </div>
  );
}

function errorMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message : 'An unexpected error occurred.';
}
