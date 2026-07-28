import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { assertDevelopmentBuild } from './src/development-build';
import { eligibilityFor, remainingSeconds, roundOutcome } from './src/state/game-state';
import {
  type PlayerClientModel,
  type ReportCategory,
  usePlayerClient,
} from './src/use-player-client';

assertDevelopmentBuild();

type Page = 'account' | 'home' | 'round' | 'safety';

export default function App() {
  return (
    <SafeAreaProvider>
      <PlayerApp />
      <StatusBar style="light" />
    </SafeAreaProvider>
  );
}

function PlayerApp() {
  const client = usePlayerClient();
  const [page, setPage] = useState<Page>('home');

  if (!client.ready) {
    return (
      <SafeAreaView style={styles.loading}>
        <ActivityIndicator color="#9DF79C" size="large" />
        <Text style={styles.muted}>Restoring your secure session…</Text>
      </SafeAreaView>
    );
  }

  if (!client.account) {
    return <AuthScreen client={client} />;
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <AppHeader accountName={client.account.displayName} />
      <MessageBar
        error={client.errorMessage}
        notice={client.notice}
        onDismiss={client.clearMessages}
      />
      {page === 'home' ? <HomeScreen client={client} openPage={setPage} /> : null}
      {page === 'round' ? <RoundScreen client={client} openPage={setPage} /> : null}
      {page === 'safety' ? <SafetyScreen client={client} openPage={setPage} /> : null}
      {page === 'account' ? <AccountScreen client={client} openPage={setPage} /> : null}
      <Navigation current={page} onChange={setPage} />
      {client.busy ? (
        <View accessibilityLabel="Working" style={styles.busyOverlay}>
          <ActivityIndicator color="#08120B" size="large" />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function AppHeader({ accountName }: { readonly accountName: string }) {
  return (
    <View style={styles.header}>
      <View>
        <Text style={styles.wordmark}>ZombIO</Text>
        <Text style={styles.headerCaption}>Server-authoritative play</Text>
      </View>
      <Text numberOfLines={1} style={styles.accountName}>
        {accountName}
      </Text>
    </View>
  );
}

function AuthScreen({ client }: { readonly client: PlayerClientModel }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [eligibilityInputKey, setEligibilityInputKey] = useState(0);
  const [confirmsAdult, setConfirmsAdult] = useState(false);
  const [legalAccepted, setLegalAccepted] = useState(false);
  const [locationAccepted, setLocationAccepted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const verifyDateOfBirth = async (dateOfBirth: string) => {
    setFormError(null);
    try {
      if (!dateOfBirth.trim() || !confirmsAdult) {
        setFormError('Enter your date of birth and attest that you are at least 18.');
        return;
      }
      await client.verifyAdultEligibility(dateOfBirth.trim(), confirmsAdult);
    } finally {
      setEligibilityInputKey((current) => current + 1);
    }
  };

  const submit = async () => {
    setFormError(null);
    if (!email.trim() || !password) {
      setFormError('Enter your email and password.');
      return;
    }
    if (mode === 'register') {
      if (displayName.trim().length < 2 || password.length < 12) {
        setFormError('Use a display name of at least 2 characters and a password of at least 12.');
        return;
      }
      if (!legalAccepted) {
        setFormError('Accept the current terms and privacy policy before creating an account.');
        return;
      }
      if (!client.adultEligibilityReady || !confirmsAdult) {
        setFormError('Verify adult eligibility before creating an account.');
        return;
      }
      await client.register({
        acceptsLegal: legalAccepted,
        acceptsLocation: locationAccepted,
        displayName: displayName.trim(),
        email: email.trim(),
        password,
      });
    } else {
      await client.logIn(email.trim(), password);
    }
  };

  return (
    <SafeAreaView style={styles.authSafeArea}>
      <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
        <Text style={styles.heroMark}>ZombIO</Text>
        <Text style={styles.heroTitle}>Move carefully. Play privately.</Text>
        <Text style={styles.heroBody}>
          Nearby gameplay is decided by the server. The app never shows a player map, exact
          distance, direction, identity, or nearby count.
        </Text>
        <View style={styles.segmented}>
          <Segment selected={mode === 'login'} title="Sign in" onPress={() => setMode('login')} />
          <Segment
            selected={mode === 'register'}
            title="Create account"
            onPress={() => setMode('register')}
          />
        </View>
        {mode === 'register' ? (
          <>
            <Field
              autoCapitalize="words"
              label="Display name"
              onChangeText={setDisplayName}
              value={displayName}
            />
            <View style={styles.switchRow}>
              <View style={styles.flexOne}>
                <Text style={styles.switchTitle}>I attest that I am at least 18</Text>
                <Text style={styles.switchBody}>
                  Your birth date is checked for eligibility and is not retained by the app.
                </Text>
              </View>
              <Switch
                accessibilityLabel="Attest that you are at least 18"
                onValueChange={(value) => {
                  setConfirmsAdult(value);
                  client.clearAdultEligibilityProof();
                  setEligibilityInputKey((current) => current + 1);
                }}
                value={confirmsAdult}
              />
            </View>
            <Field
              autoCapitalize="none"
              key={eligibilityInputKey}
              label="Date of birth"
              onEndEditing={(event) => {
                void verifyDateOfBirth(event.nativeEvent.text);
              }}
              onFocus={client.clearAdultEligibilityProof}
              placeholder="YYYY-MM-DD"
              returnKeyType="done"
              secureTextEntry
            />
            <Text style={styles.switchBody}>
              {client.adultEligibilityReady
                ? 'Eligibility confirmed. The birth date was cleared.'
                : 'Attest first, then enter the date and press Done to verify.'}
            </Text>
          </>
        ) : null}
        <Field
          autoCapitalize="none"
          keyboardType="email-address"
          label="Email"
          onChangeText={setEmail}
          value={email}
        />
        <Field
          autoCapitalize="none"
          label="Password"
          onChangeText={setPassword}
          secureTextEntry
          value={password}
        />
        {mode === 'register' ? (
          <>
            <View style={styles.switchRow}>
              <View style={styles.flexOne}>
                <Text style={styles.switchTitle}>Accept terms and privacy policy</Text>
                <Text style={styles.switchBody}>
                  Versions {client.runtimeConfiguration?.termsVersion ?? 'unavailable'} and{' '}
                  {client.runtimeConfiguration?.privacyVersion ?? 'unavailable'} apply to this
                  pilot. Location consent is separate and optional during account creation.
                  {'\n'}Terms: {client.runtimeConfiguration?.termsUrl ?? 'unavailable'}
                  {'\n'}Privacy: {client.runtimeConfiguration?.privacyUrl ?? 'unavailable'}
                </Text>
              </View>
              <Switch
                accessibilityLabel="Accept terms and privacy policy"
                onValueChange={setLegalAccepted}
                value={legalAccepted}
              />
            </View>
            <Disclosure accepted={locationAccepted} onChange={setLocationAccepted} />
          </>
        ) : null}
        {(formError ?? client.errorMessage) ? (
          <Text accessibilityRole="alert" style={styles.errorText}>
            {formError ?? client.errorMessage}
          </Text>
        ) : null}
        <ActionButton
          disabled={client.busy}
          label={mode === 'login' ? 'Sign in' : 'Create account'}
          onPress={() => void submit()}
        />
      </ScrollView>
      {client.busy ? (
        <View style={styles.busyOverlay}>
          <ActivityIndicator color="#08120B" size="large" />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function HomeScreen({
  client,
  openPage,
}: {
  readonly client: PlayerClientModel;
  readonly openPage: (page: Page) => void;
}) {
  const [inviteId, setInviteId] = useState(client.inviteRoundId ?? '');
  const [disclosureAccepted, setDisclosureAccepted] = useState(false);

  useEffect(() => {
    if (client.inviteRoundId) {
      setInviteId(client.inviteRoundId);
    }
  }, [client.inviteRoundId]);

  const join = async (roundId: string) => {
    if (!disclosureAccepted) {
      return;
    }
    if (!client.locationConsent) {
      const accepted = await client.enableLocationConsent();
      if (!accepted) {
        return;
      }
    }
    if (await client.joinRound(roundId.trim())) {
      openPage('round');
    }
  };

  return (
    <ScreenScroll>
      <Text style={styles.eyebrow}>PLAYER HOME</Text>
      <Text style={styles.screenTitle}>Rounds</Text>
      <Text style={styles.screenIntro}>
        Joining never starts location collection. Open the active round and choose Start tracking
        when you are ready.
      </Text>

      {!client.pushEnabled ? (
        <Card>
          <Text style={styles.cardTitle}>Get gameplay alerts</Text>
          <Text style={styles.cardBody}>
            Notifications can tell you that a round started, a threat may be nearby, or an infection
            needs action. Push payloads contain no location or nearby player identity.
          </Text>
          <SecondaryButton label="Enable game alerts" onPress={() => void client.enableAlerts()} />
        </Card>
      ) : null}

      <Card>
        <Text style={styles.cardTitle}>Join from an invite</Text>
        <Text style={styles.cardBody}>Paste a ZombIO invite link or round ID.</Text>
        <TextInput
          accessibilityLabel="Invite link or round ID"
          autoCapitalize="none"
          onChangeText={setInviteId}
          placeholder="zombio://join/…"
          placeholderTextColor="#718078"
          style={styles.input}
          value={inviteId}
        />
        <Disclosure accepted={disclosureAccepted} compact onChange={setDisclosureAccepted} />
        <ActionButton
          disabled={!disclosureAccepted || inviteId.trim().length === 0}
          label="Join invite"
          onPress={() => void join(inviteId)}
        />
      </Card>

      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>Available rounds</Text>
        <Pressable accessibilityRole="button" onPress={() => void client.refreshRounds()}>
          <Text style={styles.textButton}>Refresh</Text>
        </Pressable>
      </View>
      {client.rounds.length === 0 ? (
        <EmptyState text="No rounds are available yet." />
      ) : (
        client.rounds.map((round) => (
          <Card key={round.id}>
            <View style={styles.sectionRow}>
              <View style={styles.flexOne}>
                <Text style={styles.cardTitle}>{round.name}</Text>
                <Text style={styles.cardMeta}>{round.status.toUpperCase()}</Text>
              </View>
              <StatusPill label={round.status} />
            </View>
            <SecondaryButton
              label="View round"
              onPress={() => {
                void client.openRound(round.id).then(() => openPage('round'));
              }}
            />
            {!round.endedAt && round.status !== 'completed' ? (
              <>
                <Disclosure
                  accepted={disclosureAccepted}
                  compact
                  onChange={setDisclosureAccepted}
                />
                <ActionButton
                  disabled={!disclosureAccepted}
                  label={round.status === 'active' ? 'Join active round' : 'Join round'}
                  onPress={() => void join(round.id)}
                />
              </>
            ) : null}
          </Card>
        ))
      )}
    </ScreenScroll>
  );
}

function RoundScreen({
  client,
  openPage,
}: {
  readonly client: PlayerClientModel;
  readonly openPage: (page: Page) => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    client.setRoundScreenActive(true);
    return () => client.setRoundScreenActive(false);
  }, [client.setRoundScreenActive]);

  const state = client.liveRound.roundState;
  if (!state) {
    return (
      <ScreenScroll>
        <EmptyState text="Open a round from the home screen." />
      </ScreenScroll>
    );
  }

  const eligibility = eligibilityFor(client.liveRound, now);
  const seconds = remainingSeconds(eligibility.countdownEndsAt, now);
  const outcome = roundOutcome(state);
  const finalStandEndsAt =
    state.round.finalStandEndsAt ?? client.liveRound.finalStand?.endsAt ?? null;
  const finalStandSeconds = remainingSeconds(finalStandEndsAt, now);

  return (
    <ScreenScroll>
      <View style={styles.sectionRow}>
        <View style={styles.flexOne}>
          <Text style={styles.eyebrow}>ACTIVE VIEW</Text>
          <Text style={styles.screenTitle}>{state.round.name}</Text>
        </View>
        <ConnectionPill state={client.connectionState} />
      </View>

      {outcome !== 'ongoing' ? <OutcomeCard outcome={outcome} state={state} /> : null}

      {state.round.finalStandStartedAt || client.liveRound.finalStand ? (
        <View style={styles.finalStandCard} testID="final-stand">
          <Text style={styles.roleLabel}>FINAL STAND</Text>
          <Text style={styles.cardTitle}>One survivor remains</Text>
          <Text style={styles.cardBody}>
            The server deadline decides the round. Pending infections keep their full reversal
            window.
          </Text>
          {finalStandSeconds !== null ? <Countdown seconds={finalStandSeconds} /> : null}
        </View>
      ) : null}

      <View style={styles.roleCard} testID="role-card">
        <Text style={styles.roleLabel}>YOUR ROLE</Text>
        <Text style={styles.roleTitle}>{eligibility.role}</Text>
        <Text style={styles.roleBody}>{eligibility.detail}</Text>
        {seconds !== null ? <Countdown seconds={seconds} /> : null}
      </View>

      {client.liveRound.threatNearby ? (
        <View accessibilityRole="alert" style={styles.warningCard} testID="proximity-warning">
          <Text style={styles.warningTitle}>Potential threat nearby</Text>
          <Text style={styles.warningBody}>
            Stay aware and move only when it is safe. ZombIO does not reveal who, where, how far, or
            how many players triggered this warning.
          </Text>
        </View>
      ) : null}

      {eligibility.canReverse ? (
        <ActionButton label="Reverse infection" onPress={() => void client.reverseInfection()} />
      ) : null}
      {eligibility.canInfect ? (
        <ActionButton label="Infect eligible survivor" onPress={() => void client.infect()} />
      ) : null}

      {state.round.status === 'active' && state.self ? (
        client.locationTracking ? (
          <DangerButton label="Stop tracking" onPress={() => void client.stopTracking()} />
        ) : (
          <Card>
            <Text style={styles.cardTitle}>Start or resume this round</Text>
            <Text style={styles.cardBody}>
              Tracking is off. Starting is always a deliberate action; reopening the app, restoring
              permission, or receiving a notification cannot start it.
            </Text>
            <Disclosure
              accepted={client.locationConsent}
              onChange={(accepted) => {
                if (accepted) {
                  void client.enableLocationConsent();
                }
              }}
            />
            <ActionButton
              disabled={!client.locationConsent}
              label="Start / resume tracking"
              onPress={() => void client.startOrResumeTracking()}
            />
          </Card>
        )
      ) : null}

      <Card>
        <Text style={styles.cardTitle}>Location boundary</Text>
        <Text style={styles.cardBody}>
          While tracking is active, the app collects three samples over 10 seconds and sends them in
          sequence. Unsent coordinates stay only in memory and are dropped if an upload fails.
        </Text>
        <Text style={styles.cardMeta}>
          Tracking stops on round end, forfeit, block, logout, account deletion, or consent
          withdrawal.
        </Text>
      </Card>

      <SecondaryButton label="Report or block a player" onPress={() => openPage('safety')} />
      {state.round.status !== 'completed' && state.self ? (
        <DangerButton label="Forfeit & stop location" onPress={() => void client.forfeit()} />
      ) : null}
    </ScreenScroll>
  );
}

function SafetyScreen({
  client,
  openPage,
}: {
  readonly client: PlayerClientModel;
  readonly openPage: (page: Page) => void;
}) {
  const [playerId, setPlayerId] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<ReportCategory>('unsafe_behavior');
  const [block, setBlock] = useState(true);

  const categories: readonly { readonly label: string; readonly value: ReportCategory }[] = [
    { label: 'Unsafe behavior', value: 'unsafe_behavior' },
    { label: 'Harassment', value: 'harassment' },
    { label: 'Cheating', value: 'cheating' },
    { label: 'Name', value: 'inappropriate_name' },
    { label: 'Other', value: 'other' },
  ];

  return (
    <ScreenScroll>
      <Text style={styles.eyebrow}>SAFETY</Text>
      <Text style={styles.screenTitle}>Report or block</Text>
      <Text style={styles.screenIntro}>
        Use a player ID you already received from their profile or support. Nearby alerts never
        reveal a player identity.
      </Text>
      <Field autoCapitalize="none" label="Player ID" onChangeText={setPlayerId} value={playerId} />
      <Text style={styles.fieldLabel}>Category</Text>
      <View style={styles.chipRow}>
        {categories.map((item) => (
          <Pressable
            accessibilityRole="button"
            key={item.value}
            onPress={() => setCategory(item.value)}
            style={[styles.chip, category === item.value && styles.chipSelected]}
          >
            <Text style={[styles.chipText, category === item.value && styles.chipTextSelected]}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.fieldLabel}>What happened?</Text>
      <TextInput
        accessibilityLabel="Report description"
        multiline
        onChangeText={setDescription}
        placeholder="Include what support needs to investigate. Do not add precise location data."
        placeholderTextColor="#718078"
        style={[styles.input, styles.textArea]}
        value={description}
      />
      <View style={styles.switchRow}>
        <View style={styles.flexOne}>
          <Text style={styles.switchTitle}>Block on this device</Text>
          <Text style={styles.switchBody}>
            Blocking also stops current-round location tracking.
          </Text>
        </View>
        <Switch onValueChange={setBlock} value={block} />
      </View>
      <ActionButton
        disabled={playerId.trim().length === 0 || description.trim().length === 0}
        label={block ? 'Send report & block' : 'Send report'}
        onPress={() => {
          void client
            .reportAndBlock(playerId.trim(), category, description.trim(), block)
            .then(() => openPage('home'));
        }}
      />
    </ScreenScroll>
  );
}

function AccountScreen({
  client,
  openPage,
}: {
  readonly client: PlayerClientModel;
  readonly openPage: (page: Page) => void;
}) {
  const [deletionText, setDeletionText] = useState('');
  return (
    <ScreenScroll>
      <Text style={styles.eyebrow}>ACCOUNT</Text>
      <Text style={styles.screenTitle}>{client.account?.displayName}</Text>
      <Text style={styles.screenIntro}>{client.account?.email}</Text>

      <Card>
        <Text style={styles.cardTitle}>Location consent</Text>
        <Text style={styles.cardBody}>
          Consent is currently {client.locationConsent ? 'accepted' : 'withdrawn'}. Permission is
          still requested progressively on the device.
        </Text>
        {client.locationConsent ? (
          <DangerButton
            label="Withdraw consent & stop location"
            onPress={() => void client.withdrawLocationConsent()}
          />
        ) : (
          <ActionButton
            label="Accept location disclosure"
            onPress={() => void client.enableLocationConsent()}
          />
        )}
      </Card>

      {client.runtimeConfiguration ? (
        <Card>
          <Text style={styles.cardTitle}>Pilot policy</Text>
          <Text style={styles.cardBody}>
            Privacy: {client.runtimeConfiguration.privacyUrl}
            {'\n'}Deletion: {client.runtimeConfiguration.deletionUrl}
            {'\n'}Safety: {client.runtimeConfiguration.safetyUrl}
          </Text>
        </Card>
      ) : null}

      <SecondaryButton label="Sign out" onPress={() => void client.logOut()} />

      <View style={styles.dangerZone}>
        <Text style={styles.warningTitle}>Delete account</Text>
        <Text style={styles.cardBody}>
          Type DELETE to request deletion. Tracking stops before the request is sent, and the secure
          session is removed after the server accepts it.
        </Text>
        <TextInput
          accessibilityLabel="Delete account confirmation"
          autoCapitalize="characters"
          onChangeText={setDeletionText}
          placeholder="DELETE"
          placeholderTextColor="#718078"
          style={styles.input}
          value={deletionText}
        />
        <DangerButton
          disabled={deletionText !== 'DELETE'}
          label="Request account deletion"
          onPress={() => {
            void client.deleteAccount().then(() => openPage('home'));
          }}
        />
      </View>
    </ScreenScroll>
  );
}

function Disclosure({
  accepted,
  compact = false,
  onChange,
}: {
  readonly accepted: boolean;
  readonly compact?: boolean;
  readonly onChange: (value: boolean) => void;
}) {
  return (
    <View style={[styles.disclosure, compact && styles.disclosureCompact]}>
      <View style={styles.flexOne}>
        <Text style={styles.disclosureTitle}>Active-round location disclosure</Text>
        <Text style={styles.disclosureBody}>
          ZombIO collects precise location data for nearby-player alerts and infection events while
          you explicitly track an active round, including when the app is closed or not in use.
          Coordinates are sent to ZombIO, deleted when tracking stops, and expire within five
          minutes. Other players do not see them. We do not sell or use this data for advertising or
          analytics. You can stop in the app or in device settings.
        </Text>
      </View>
      <Switch
        accessibilityLabel="Accept location disclosure"
        onValueChange={onChange}
        value={accepted}
      />
    </View>
  );
}

function OutcomeCard({
  outcome,
  state,
}: {
  readonly outcome: ReturnType<typeof roundOutcome>;
  readonly state: NonNullable<PlayerClientModel['liveRound']['roundState']>;
}) {
  const content =
    outcome === 'winner'
      ? {
          title: 'You won the final stand',
          body: 'You remained human through the server deadline.',
        }
      : state.round.winningSide === 'humans'
        ? { title: 'Humans won', body: 'The final survivor held through the server deadline.' }
        : state.round.winningSide === 'zombies'
          ? { title: 'Zombies won', body: 'No human survivor remained when the round ended.' }
          : outcome === 'no-winner'
            ? {
                title: 'Round ended with no winner',
                body: 'The server did not name a winning player.',
              }
            : { title: 'Round complete', body: 'The server recorded the final outcome.' };
  return (
    <View style={styles.outcomeCard} testID="round-outcome">
      <Text style={styles.outcomeTitle}>{content.title}</Text>
      <Text style={styles.outcomeBody}>{content.body}</Text>
    </View>
  );
}

function Countdown({ seconds }: { readonly seconds: number }) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return (
    <View accessibilityLabel={`${seconds} seconds remaining`} style={styles.countdown}>
      <Text style={styles.countdownValue}>
        {minutes}:{remainder.toString().padStart(2, '0')}
      </Text>
      <Text style={styles.countdownLabel}>SERVER DEADLINE</Text>
    </View>
  );
}

function MessageBar({
  error,
  notice,
  onDismiss,
}: {
  readonly error: string | null;
  readonly notice: string | null;
  readonly onDismiss: () => void;
}) {
  if (!error && !notice) {
    return null;
  }
  return (
    <Pressable
      accessibilityHint="Dismiss message"
      accessibilityRole="alert"
      onPress={onDismiss}
      style={[styles.messageBar, error ? styles.messageError : styles.messageNotice]}
    >
      <Text style={styles.messageText}>{error ?? notice}</Text>
    </Pressable>
  );
}

function Navigation({
  current,
  onChange,
}: {
  readonly current: Page;
  readonly onChange: (page: Page) => void;
}) {
  const items: readonly { readonly label: string; readonly page: Page }[] = [
    { label: 'Home', page: 'home' },
    { label: 'Round', page: 'round' },
    { label: 'Safety', page: 'safety' },
    { label: 'Account', page: 'account' },
  ];
  return (
    <View accessibilityRole="tablist" style={styles.navigation}>
      {items.map((item) => (
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: current === item.page }}
          key={item.page}
          onPress={() => onChange(item.page)}
          style={styles.navItem}
        >
          <Text style={[styles.navText, current === item.page && styles.navTextActive]}>
            {item.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function ScreenScroll({ children }: { readonly children: ReactNode }) {
  return (
    <ScrollView contentContainerStyle={styles.screenContent} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

function Card({ children }: { readonly children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

function EmptyState({ text }: { readonly text: string }) {
  return (
    <View style={styles.emptyState}>
      <Text style={styles.cardBody}>{text}</Text>
    </View>
  );
}

function Field({
  label,
  ...props
}: { readonly label: string } & React.ComponentProps<typeof TextInput>) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor="#718078"
        style={styles.input}
        {...props}
      />
    </View>
  );
}

function Segment({
  onPress,
  selected,
  title,
}: {
  readonly onPress: () => void;
  readonly selected: boolean;
  readonly title: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.segment, selected && styles.segmentSelected]}
    >
      <Text style={[styles.segmentText, selected && styles.segmentTextSelected]}>{title}</Text>
    </Pressable>
  );
}

function ActionButton({
  disabled = false,
  label,
  onPress,
}: {
  readonly disabled?: boolean;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        pressed && styles.buttonPressed,
        disabled && styles.buttonDisabled,
      ]}
    >
      <Text style={styles.actionButtonText}>{label}</Text>
    </Pressable>
  );
}

function SecondaryButton({
  label,
  onPress,
}: {
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
    >
      <Text style={styles.secondaryButtonText}>{label}</Text>
    </Pressable>
  );
}

function DangerButton({
  disabled = false,
  label,
  onPress,
}: {
  readonly disabled?: boolean;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.dangerButton, disabled && styles.buttonDisabled]}
    >
      <Text style={styles.dangerButtonText}>{label}</Text>
    </Pressable>
  );
}

function StatusPill({ label }: { readonly label: string }) {
  return (
    <View style={styles.statusPill}>
      <Text style={styles.statusPillText}>{label}</Text>
    </View>
  );
}

function ConnectionPill({ state }: { readonly state: PlayerClientModel['connectionState'] }) {
  return (
    <View style={[styles.connectionPill, state !== 'connected' && styles.connectionPillOffline]}>
      <View style={[styles.connectionDot, state !== 'connected' && styles.connectionDotOffline]} />
      <Text style={styles.connectionText}>{state}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  accountName: { color: '#DCE7DF', fontSize: 14, maxWidth: 130 },
  actionButton: {
    alignItems: 'center',
    backgroundColor: '#9DF79C',
    borderRadius: 12,
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  actionButtonText: { color: '#08120B', fontSize: 16, fontWeight: '800' },
  authContent: { gap: 14, padding: 24, paddingBottom: 64 },
  authSafeArea: { backgroundColor: '#08120B', flex: 1 },
  busyOverlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(157,247,156,0.82)',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  buttonDisabled: { opacity: 0.35 },
  buttonPressed: { opacity: 0.72 },
  card: {
    backgroundColor: '#142219',
    borderColor: '#2A3A30',
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    padding: 16,
  },
  cardBody: { color: '#A9B7AD', fontSize: 14, lineHeight: 21 },
  cardMeta: { color: '#718078', fontSize: 12, letterSpacing: 0.5 },
  cardTitle: { color: '#F4F8F5', fontSize: 17, fontWeight: '700' },
  chip: {
    borderColor: '#3B4C41',
    borderRadius: 99,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipSelected: { backgroundColor: '#9DF79C', borderColor: '#9DF79C' },
  chipText: { color: '#BAC5BD', fontSize: 13 },
  chipTextSelected: { color: '#08120B', fontWeight: '700' },
  connectionDot: { backgroundColor: '#9DF79C', borderRadius: 5, height: 8, width: 8 },
  connectionDotOffline: { backgroundColor: '#FFBD69' },
  connectionPill: {
    alignItems: 'center',
    backgroundColor: '#1B3120',
    borderRadius: 99,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  connectionPillOffline: { backgroundColor: '#332919' },
  connectionText: { color: '#DCE7DF', fontSize: 11, textTransform: 'uppercase' },
  countdown: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#08120B',
    borderRadius: 12,
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  countdownLabel: { color: '#718078', fontSize: 10, letterSpacing: 1.2 },
  countdownValue: {
    color: '#9DF79C',
    fontSize: 34,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
  },
  dangerButton: {
    alignItems: 'center',
    borderColor: '#EF7777',
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 13,
  },
  dangerButtonText: { color: '#FF9B9B', fontSize: 15, fontWeight: '700' },
  dangerZone: {
    borderColor: '#6B3535',
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    marginTop: 12,
    padding: 16,
  },
  disclosure: {
    alignItems: 'center',
    backgroundColor: '#112C20',
    borderColor: '#2C6B48',
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 14,
    padding: 16,
  },
  disclosureBody: { color: '#AEC9B7', fontSize: 13, lineHeight: 19 },
  disclosureCompact: { marginTop: 8, padding: 12 },
  disclosureTitle: { color: '#CFFBD4', fontSize: 14, fontWeight: '700', marginBottom: 4 },
  emptyState: { alignItems: 'center', padding: 32 },
  errorText: { color: '#FF9B9B', fontSize: 14 },
  eyebrow: { color: '#77C983', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  field: { gap: 7 },
  fieldLabel: { color: '#C5D0C8', fontSize: 13, fontWeight: '600', marginTop: 4 },
  finalStandCard: {
    backgroundColor: '#2B3D18',
    borderColor: '#9DBF52',
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
    padding: 18,
  },
  flexOne: { flex: 1 },
  header: {
    alignItems: 'center',
    borderBottomColor: '#233129',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  headerCaption: { color: '#718078', fontSize: 10, letterSpacing: 0.4 },
  heroBody: { color: '#9AACA0', fontSize: 16, lineHeight: 24, marginBottom: 10 },
  heroMark: { color: '#9DF79C', fontSize: 18, fontWeight: '900', letterSpacing: 1.5 },
  heroTitle: { color: '#F4F8F5', fontSize: 36, fontWeight: '800', lineHeight: 41 },
  input: {
    backgroundColor: '#101C14',
    borderColor: '#34463A',
    borderRadius: 12,
    borderWidth: 1,
    color: '#F4F8F5',
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  loading: {
    alignItems: 'center',
    backgroundColor: '#08120B',
    flex: 1,
    gap: 16,
    justifyContent: 'center',
  },
  messageBar: { marginHorizontal: 14, marginTop: 8, padding: 12 },
  messageError: { backgroundColor: '#4B2525' },
  messageNotice: { backgroundColor: '#174025' },
  messageText: { color: '#F4F8F5', fontSize: 13, textAlign: 'center' },
  muted: { color: '#8C9C91', fontSize: 14 },
  navItem: { alignItems: 'center', flex: 1, paddingVertical: 12 },
  navText: { color: '#718078', fontSize: 12, fontWeight: '600' },
  navTextActive: { color: '#9DF79C' },
  navigation: {
    backgroundColor: '#0D1710',
    borderTopColor: '#233129',
    borderTopWidth: 1,
    flexDirection: 'row',
  },
  outcomeBody: { color: '#CBE8CF', fontSize: 14, lineHeight: 21 },
  outcomeCard: { backgroundColor: '#245A33', borderRadius: 16, gap: 6, padding: 18 },
  outcomeTitle: { color: '#F3FFF4', fontSize: 22, fontWeight: '800' },
  roleBody: { color: '#BCD0C1', fontSize: 15, lineHeight: 22 },
  roleCard: { backgroundColor: '#1B4327', borderRadius: 20, gap: 7, padding: 20 },
  roleLabel: { color: '#8FCA98', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  roleTitle: { color: '#F2FFF3', fontSize: 30, fontWeight: '800' },
  safeArea: { backgroundColor: '#08120B', flex: 1 },
  screenContent: { gap: 14, padding: 18, paddingBottom: 32 },
  screenIntro: { color: '#9AACA0', fontSize: 15, lineHeight: 22 },
  screenTitle: { color: '#F4F8F5', fontSize: 28, fontWeight: '800' },
  secondaryButton: {
    alignItems: 'center',
    backgroundColor: '#213128',
    borderRadius: 12,
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 13,
  },
  secondaryButtonText: { color: '#DDE9E0', fontSize: 15, fontWeight: '700' },
  sectionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
  },
  sectionTitle: { color: '#F4F8F5', fontSize: 19, fontWeight: '700' },
  segment: { alignItems: 'center', borderRadius: 9, flex: 1, paddingVertical: 10 },
  segmentSelected: { backgroundColor: '#30473A' },
  segmentText: { color: '#718078', fontSize: 14, fontWeight: '700' },
  segmentTextSelected: { color: '#F4F8F5' },
  segmented: { backgroundColor: '#101C14', borderRadius: 12, flexDirection: 'row', padding: 4 },
  statusPill: {
    backgroundColor: '#24382A',
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  statusPillText: { color: '#A9E5B2', fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  switchBody: { color: '#819087', fontSize: 12, marginTop: 3 },
  switchRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 8 },
  switchTitle: { color: '#E6EEE8', fontSize: 15, fontWeight: '700' },
  textArea: { minHeight: 120, textAlignVertical: 'top' },
  textButton: { color: '#9DF79C', fontSize: 14, fontWeight: '700' },
  warningBody: { color: '#F0D6B5', fontSize: 14, lineHeight: 21 },
  warningCard: {
    backgroundColor: '#46301C',
    borderColor: '#8A5D2E',
    borderRadius: 16,
    borderWidth: 1,
    gap: 6,
    padding: 16,
  },
  warningTitle: { color: '#FFD39B', fontSize: 18, fontWeight: '800' },
  wordmark: { color: '#9DF79C', fontSize: 20, fontWeight: '900', letterSpacing: 1.3 },
});
