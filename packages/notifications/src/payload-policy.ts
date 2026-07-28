import { OfficePilotPushPayloadSchema, type OfficePilotPushPayload } from '@zombio/contracts';

import type { PrivacySafeProviderData, PushDestination, PushMessage } from './types';

export const GENERIC_PUSH_TITLE = 'Zombio update';
export const GENERIC_PUSH_BODY = 'Open Zombio for the latest game update.';

const FORBIDDEN_FACT_KEY =
  /^(?:lat(?:itude)?|lon(?:gitude)?|coordinates?|geohash|location(?:Sample)?|distance(?:Meters)?|accuracy|speed|bearing|heading|altitude|nearbyPlayer(?:Id|Name)?|playerName|displayName)$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNoForbiddenFacts(value: unknown, path = 'payload'): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoForbiddenFacts(item, `${path}[${index}]`));
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_FACT_KEY.test(key)) {
      throw new PushPayloadPolicyError(`${path}.${key} is forbidden in push payloads`);
    }
    assertNoForbiddenFacts(child, `${path}.${key}`);
  }
}

function hasSameShape(input: unknown, parsed: unknown): boolean {
  if (Array.isArray(input) || Array.isArray(parsed)) {
    return (
      Array.isArray(input) &&
      Array.isArray(parsed) &&
      input.length === parsed.length &&
      input.every((item, index) => hasSameShape(item, parsed[index]))
    );
  }
  if (isRecord(input) || isRecord(parsed)) {
    if (!isRecord(input) || !isRecord(parsed)) {
      return false;
    }
    const inputKeys = Object.keys(input).sort();
    const parsedKeys = Object.keys(parsed).sort();
    return (
      inputKeys.length === parsedKeys.length &&
      inputKeys.every(
        (key, index) => key === parsedKeys[index] && hasSameShape(input[key], parsed[key]),
      )
    );
  }
  return Object.is(input, parsed);
}

export class PushPayloadPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PushPayloadPolicyError';
  }
}

export function parsePrivacySafePushPayload(input: unknown): OfficePilotPushPayload {
  assertNoForbiddenFacts(input);
  const result = OfficePilotPushPayloadSchema.safeParse(input);
  if (!result.success) {
    throw new PushPayloadPolicyError(
      'Push payload does not match the shared notification contract',
    );
  }
  if (!hasSameShape(input, result.data)) {
    throw new PushPayloadPolicyError('Push payload contains fields outside the shared contract');
  }
  return result.data;
}

export function toPrivacySafeProviderData(
  payload: OfficePilotPushPayload,
): PrivacySafeProviderData {
  const parsed = parsePrivacySafePushPayload(payload);
  const base = {
    notificationId: parsed.notificationId,
    roundId: parsed.roundId,
  } as const;
  if ('infectionAttemptId' in parsed) {
    return Object.freeze({ ...base, infectionAttemptId: parsed.infectionAttemptId });
  }
  return Object.freeze(base);
}

export function createPushMessage(input: {
  readonly destination: PushDestination;
  readonly payload: unknown;
  readonly expiresAt: Date;
}): PushMessage {
  const payload = parsePrivacySafePushPayload(input.payload);
  const message: PushMessage = {
    destination: input.destination,
    payload,
    title: GENERIC_PUSH_TITLE,
    body: GENERIC_PUSH_BODY,
    expiresAt: input.expiresAt,
  };
  assertPrivacySafePushMessage(message);
  return message;
}

export function assertPrivacySafePushMessage(message: PushMessage): void {
  parsePrivacySafePushPayload(message.payload);
  if (message.title !== GENERIC_PUSH_TITLE || message.body !== GENERIC_PUSH_BODY) {
    throw new PushPayloadPolicyError('Push notification copy must use the generic copy policy');
  }
  if (!(message.expiresAt instanceof Date) || !Number.isFinite(message.expiresAt.getTime())) {
    throw new PushPayloadPolicyError('Push expiration must be a valid instant');
  }
  if (message.destination.token.length === 0 || message.destination.deviceId.length === 0) {
    throw new PushPayloadPolicyError('Push destination must contain an opaque token and device ID');
  }
}
