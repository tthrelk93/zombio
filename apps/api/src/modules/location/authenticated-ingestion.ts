import type { Platform } from '@zombio/contracts';
import type {
  LocationIngestionService,
  LocationClock,
  LocationSource,
  RawLocationSample,
} from '@zombio/location';

export type AuthenticatedLocationPrincipal =
  | {
      readonly kind: 'player';
      readonly accountId: string;
      readonly playerId: string;
      readonly platform: Platform;
    }
  | { readonly kind: 'simulation'; readonly serviceId: string };

export interface LocationSubmissionBody {
  readonly capturedAt: string;
  readonly sequence: number;
  readonly latitudeDegrees: number;
  readonly longitudeDegrees: number;
  readonly horizontalAccuracyMeters: number;
  readonly speedMetersPerSecond: number | null;
  readonly isBackground: boolean;
}

export interface LocationSubmission {
  readonly principal: AuthenticatedLocationPrincipal;
  readonly roundId: string;
  readonly subjectPlayerId: string;
  readonly source: LocationSource;
  readonly platform?: Platform;
  readonly body: LocationSubmissionBody;
}

export interface LocationSubmissionReceipt {
  readonly accepted: true;
  readonly sequence: number;
  readonly transientExpiresAt: string;
}

export interface LocationAccessPort {
  deleteTransientLocation(roundId: string, playerId: string): Promise<void>;
  isActiveParticipant(roundId: string, playerId: string): Promise<boolean>;
  maySimulate(serviceId: string, roundId: string): Promise<boolean>;
}

export class LocationAccessError extends Error {
  constructor(readonly code: 'AUTH_REQUIRED' | 'PARTICIPANT_NOT_FOUND') {
    super(code === 'AUTH_REQUIRED' ? 'Location authentication required' : 'Location access denied');
    this.name = 'LocationAccessError';
  }
}

export class AuthenticatedLocationIngestionService {
  constructor(
    private readonly ingestion: LocationIngestionService,
    private readonly access: LocationAccessPort,
    private readonly clock: LocationClock,
  ) {}

  async submit(submission: LocationSubmission): Promise<LocationSubmissionReceipt> {
    const { principal, source, subjectPlayerId, roundId } = submission;
    let platform: Platform;
    if (source === 'device_gps') {
      if (principal.kind !== 'player' || principal.playerId !== subjectPlayerId) {
        throw new LocationAccessError('AUTH_REQUIRED');
      }
      platform = principal.platform;
    } else {
      if (
        principal.kind !== 'simulation' ||
        !(await this.access.maySimulate(principal.serviceId, roundId))
      ) {
        throw new LocationAccessError('AUTH_REQUIRED');
      }
      platform = submission.platform ?? 'ios';
    }
    if (!(await this.access.isActiveParticipant(roundId, subjectPlayerId))) {
      throw new LocationAccessError('PARTICIPANT_NOT_FOUND');
    }

    const sample: RawLocationSample = {
      playerId: subjectPlayerId,
      roundId,
      platform,
      source,
      capturedAt: new Date(submission.body.capturedAt),
      receivedAt: this.clock.now(),
      sequence: submission.body.sequence,
      latitudeDegrees: submission.body.latitudeDegrees,
      longitudeDegrees: submission.body.longitudeDegrees,
      horizontalAccuracyMeters: submission.body.horizontalAccuracyMeters,
      speedMetersPerSecond: submission.body.speedMetersPerSecond,
      isBackground: submission.body.isBackground,
    };
    const receipt = await this.ingestion.ingest(sample);
    if (!(await this.access.isActiveParticipant(roundId, subjectPlayerId))) {
      await this.access.deleteTransientLocation(roundId, subjectPlayerId);
      throw new LocationAccessError('PARTICIPANT_NOT_FOUND');
    }
    return {
      accepted: true,
      sequence: receipt.sequence,
      transientExpiresAt: receipt.transientExpiresAt.toISOString(),
    };
  }
}
