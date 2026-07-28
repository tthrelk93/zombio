import { z } from 'zod';

import { OpaqueTokenSchema, TimestampSchema, UuidSchema } from './common';

const WebAuthnOptionsSchema = z.record(z.string(), z.unknown());
const WebAuthnCredentialSchema = z.record(z.string(), z.unknown());

export const AdminPasskeyRegistrationOptionsRequestSchema = z.object({
  bootstrapSecret: OpaqueTokenSchema.optional(),
});

export const AdminPasskeyRegistrationOptionsSchema = z.object({
  challengeId: UuidSchema,
  options: WebAuthnOptionsSchema,
  expiresAt: TimestampSchema,
});

export const AdminPasskeyRegistrationVerificationSchema = z.object({
  challengeId: UuidSchema,
  name: z.string().trim().min(1).max(100),
  credential: WebAuthnCredentialSchema,
});

export const AdminPasskeySchema = z.object({
  id: UuidSchema,
  name: z.string().min(1).max(100),
  createdAt: TimestampSchema,
  lastUsedAt: TimestampSchema.nullable(),
});

export const AdminPasskeyAuthenticationOptionsSchema = z.object({
  challengeId: UuidSchema,
  options: WebAuthnOptionsSchema,
  expiresAt: TimestampSchema,
});

export const AdminPasskeyAuthenticationVerificationSchema = z.object({
  challengeId: UuidSchema,
  credential: WebAuthnCredentialSchema,
});

export const AdminElevationTokenSchema = z
  .object({
    token: OpaqueTokenSchema,
    issuedAt: TimestampSchema,
    expiresAt: TimestampSchema,
    amr: z.tuple([z.literal('pwd'), z.literal('webauthn')]),
  })
  .refine(
    ({ expiresAt, issuedAt }) => Date.parse(expiresAt) - Date.parse(issuedAt) === 15 * 60_000,
    {
      message: 'Admin elevation tokens must expire exactly 15 minutes after issue',
      path: ['expiresAt'],
    },
  );

export type AdminElevationToken = z.infer<typeof AdminElevationTokenSchema>;
