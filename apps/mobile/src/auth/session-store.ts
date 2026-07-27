import { TokenSetSchema } from '@zombio/contracts';

import { createUuid } from '../ids';
import type { SecureStoragePort } from '../platform/ports';

export type TokenSet = ReturnType<(typeof TokenSetSchema)['parse']>;

const TOKENS_KEY = 'zombio.session.tokens.v1';
const DEVICE_ID_KEY = 'zombio.device.id.v1';
const RESUME_TOKEN_PREFIX = 'zombio.websocket.resume.v1.';
const ACCESS_EXPIRY_SKEW_MS = 30_000;

export class SessionStore {
  private cachedTokens: TokenSet | null | undefined;

  constructor(private readonly storage: SecureStoragePort) {}

  async readTokens(): Promise<TokenSet | null> {
    if (this.cachedTokens !== undefined) {
      return this.cachedTokens;
    }

    const encoded = await this.storage.getItem(TOKENS_KEY);
    if (!encoded) {
      this.cachedTokens = null;
      return null;
    }

    try {
      this.cachedTokens = TokenSetSchema.parse(JSON.parse(encoded));
      return this.cachedTokens;
    } catch {
      await this.storage.removeItem(TOKENS_KEY);
      this.cachedTokens = null;
      return null;
    }
  }

  async writeTokens(tokens: TokenSet): Promise<void> {
    const parsed = TokenSetSchema.parse(tokens);
    await this.storage.setItem(TOKENS_KEY, JSON.stringify(parsed));
    this.cachedTokens = parsed;
  }

  async clear(): Promise<void> {
    await this.storage.removeItem(TOKENS_KEY);
    this.cachedTokens = null;
  }

  async accessToken(): Promise<string | null> {
    return (await this.readTokens())?.accessToken ?? null;
  }

  async hasFreshAccessToken(now = Date.now()): Promise<boolean> {
    const tokens = await this.readTokens();
    if (!tokens) {
      return false;
    }
    return Date.parse(tokens.accessExpiresAt) - ACCESS_EXPIRY_SKEW_MS > now;
  }

  async deviceId(): Promise<string> {
    const existing = await this.storage.getItem(DEVICE_ID_KEY);
    if (existing) {
      return existing;
    }
    const created = createUuid();
    await this.storage.setItem(DEVICE_ID_KEY, created);
    return created;
  }

  async readResumeToken(roundId: string): Promise<string | null> {
    return this.storage.getItem(`${RESUME_TOKEN_PREFIX}${roundId}`);
  }

  async writeResumeToken(roundId: string, token: string): Promise<void> {
    await this.storage.setItem(`${RESUME_TOKEN_PREFIX}${roundId}`, token);
  }

  async clearResumeToken(roundId: string): Promise<void> {
    await this.storage.removeItem(`${RESUME_TOKEN_PREFIX}${roundId}`);
  }
}
