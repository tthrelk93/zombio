import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

const FORMAT_VERSION = 1;
const NONCE_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HEADER_BYTES = 1 + NONCE_BYTES + AUTH_TAG_BYTES;

export interface ProtectedPushToken {
  readonly ciphertext: Uint8Array;
  readonly hash: Uint8Array;
}

export interface PushTokenProtector {
  protect(token: string): ProtectedPushToken;
  unprotect(ciphertext: Uint8Array): string;
}

export class AesGcmPushTokenProtector implements PushTokenProtector {
  private readonly key: Buffer;

  constructor(key: Uint8Array) {
    if (key.byteLength !== 32) {
      throw new RangeError('Push token encryption key must be exactly 32 bytes');
    }
    this.key = Buffer.from(key);
  }

  protect(token: string): ProtectedPushToken {
    if (token.length === 0) {
      throw new TypeError('Push token cannot be empty');
    }
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const ciphertext = Buffer.concat([
      Buffer.from([FORMAT_VERSION]),
      nonce,
      authTag,
      encrypted,
    ]);
    const hash = createHash('sha256').update(token, 'utf8').digest();
    return { ciphertext: new Uint8Array(ciphertext), hash: new Uint8Array(hash) };
  }

  unprotect(ciphertext: Uint8Array): string {
    const encoded = Buffer.from(ciphertext);
    if (encoded.byteLength <= HEADER_BYTES || encoded[0] !== FORMAT_VERSION) {
      throw new TypeError('Push token ciphertext has an unsupported format');
    }
    const nonce = encoded.subarray(1, 1 + NONCE_BYTES);
    const authTag = encoded.subarray(1 + NONCE_BYTES, HEADER_BYTES);
    const encrypted = encoded.subarray(HEADER_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  }
}
