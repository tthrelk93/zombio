import { TokenSetSchema } from '@zombio/contracts';
import * as SecureStore from 'expo-secure-store';

import { createUuid } from '../ids';

export type TokenSet = ReturnType<(typeof TokenSetSchema)['parse']>;

const TOKENS_KEY = 'zombio.session.tokens.v1';
const DEVICE_ID_KEY = 'zombio.device.id.v1';
const RESUME_TOKEN_PREFIX = 'zombio.websocket.resume.v1.';
const ACCESS_EXPIRY_SKEW_MS = 30_000;

export class SessionStore {
  private cachedTokens: TokenSet | null | undefined;

  async readTokens(): Promise<TokenSet | null> {
    if (this.cachedTokens !== undefined) {
      return this.cachedTokens;
    }

    const encoded = await SecureStore.getItemAsync(TOKENS_KEY);
    if (!encoded) {
      this.cachedTokens = null;
      return null;
    }

    try {
      this.cachedTokens = TokenSetSchema.parse(JSON.parse(encoded));
      return this.cachedTokens;
    } catch {
      await SecureStore.deleteItemAsync(TOKENS_KEY);
      this.cachedTokens = null;
      return null;
    }
  }

  async writeTokens(tokens: TokenSet): Promise<void> {
    const parsed = TokenSetSchema.parse(tokens);
    await SecureStore.setItemAsync(TOKENS_KEY, JSON.stringify(parsed));
    this.cachedTokens = parsed;
  }

  async clear(): Promise<void> {
    await SecureStore.deleteItemAsync(TOKENS_KEY);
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
    const existing = await SecureStore.getItemAsync(DEVICE_ID_KEY);
    if (existing) {
      return existing;
    }
    const created = createUuid();
    await SecureStore.setItemAsync(DEVICE_ID_KEY, created);
    return created;
  }

  async readResumeToken(roundId: string): Promise<string | null> {
    return SecureStore.getItemAsync(`${RESUME_TOKEN_PREFIX}${roundId}`);
  }

  async writeResumeToken(roundId: string, token: string): Promise<void> {
    await SecureStore.setItemAsync(`${RESUME_TOKEN_PREFIX}${roundId}`, token);
  }

  async clearResumeToken(roundId: string): Promise<void> {
    await SecureStore.deleteItemAsync(`${RESUME_TOKEN_PREFIX}${roundId}`);
  }
}

