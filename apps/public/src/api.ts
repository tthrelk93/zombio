import {
  PublicDeletionCompletionSchema,
  PublicDeletionRequestReceiptSchema,
  REST_ROUTES,
} from '@zombio/contracts';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/u, '');

function apiUrl(path: string): string {
  return API_BASE_URL === undefined ? path : `${API_BASE_URL}${path}`;
}

export async function requestPublicDeletion(email: string): Promise<void> {
  const response = await fetch(apiUrl(REST_ROUTES.requestPublicDeletion.path), {
    body: JSON.stringify({ email }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
  if (!response.ok) throw new Error('The deletion request could not be submitted');
  PublicDeletionRequestReceiptSchema.parse(await response.json());
}

export async function verifyPublicDeletion(
  token: string,
): Promise<{ readonly requestedAt: string }> {
  const response = await fetch(apiUrl(REST_ROUTES.verifyPublicDeletion.path), {
    body: JSON.stringify({ confirmation: 'DELETE', token }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
  if (!response.ok) throw new Error('The verification link is invalid or expired');
  return PublicDeletionCompletionSchema.parse(await response.json());
}

export function tokenFromFragment(fragment: string): string | null {
  const normalized = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  const token = new URLSearchParams(normalized).get('token');
  return token === null || token.length === 0 ? null : token;
}
