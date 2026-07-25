import { LOCATION_POLICY } from './policy';

export type LocationComplianceEvent =
  | { readonly type: 'location_warning'; readonly stage: 'one_minute' | 'four_minutes' }
  | { readonly type: 'location_forfeit' };

export interface LocationComplianceState {
  readonly lastEligibleSampleAt: Date;
  readonly emitted: readonly ('one_minute' | 'four_minutes' | 'forfeit')[];
}

export function dueLocationComplianceEvents(
  state: LocationComplianceState,
  now: Date,
): readonly LocationComplianceEvent[] {
  const elapsedMs = now.getTime() - state.lastEligibleSampleAt.getTime();
  if (elapsedMs < 0) {
    return [];
  }
  const emitted = new Set(state.emitted);
  const events: LocationComplianceEvent[] = [];
  if (elapsedMs >= LOCATION_POLICY.firstLocationWarningMs && !emitted.has('one_minute')) {
    events.push({ type: 'location_warning', stage: 'one_minute' });
  }
  if (elapsedMs >= LOCATION_POLICY.finalLocationWarningMs && !emitted.has('four_minutes')) {
    events.push({ type: 'location_warning', stage: 'four_minutes' });
  }
  if (elapsedMs >= LOCATION_POLICY.locationForfeitMs && !emitted.has('forfeit')) {
    events.push({ type: 'location_forfeit' });
  }
  return events;
}

export interface ExpiringClaimClient {
  set(
    key: string,
    value: string,
    options: { readonly NX: true; readonly PX: number },
  ): Promise<string | null>;
}

export class RedisAlertThrottle {
  constructor(
    private readonly client: ExpiringClaimClient,
    private readonly prefix = 'zombio:alert-throttle:v1',
  ) {}

  async claim(scope: string, ttlMs = LOCATION_POLICY.nearbyAlertThrottleMs): Promise<boolean> {
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > LOCATION_POLICY.transientTtlMs) {
      throw new RangeError('Alert throttle TTL is outside the transient boundary');
    }
    const result = await this.client.set(`${this.prefix}:${encodeURIComponent(scope)}`, '1', {
      NX: true,
      PX: ttlMs,
    });
    return result === 'OK';
  }
}
