import { Algorithm, hash, verify } from '@node-rs/argon2';

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(passwordHash: string, password: string): Promise<boolean>;
}

export interface Argon2idPasswordOptions {
  readonly memoryCostKiB?: number;
  readonly timeCost?: number;
  readonly parallelism?: number;
  readonly outputLength?: number;
}

export class Argon2idPasswordHasher implements PasswordHasher {
  private readonly memoryCost: number;
  private readonly outputLen: number;
  private readonly parallelism: number;
  private readonly timeCost: number;

  constructor(options: Argon2idPasswordOptions = {}) {
    this.memoryCost = options.memoryCostKiB ?? 65_536;
    this.timeCost = options.timeCost ?? 3;
    this.parallelism = options.parallelism ?? 1;
    this.outputLen = options.outputLength ?? 32;
  }

  hash(password: string): Promise<string> {
    return hash(password, {
      algorithm: Algorithm.Argon2id,
      memoryCost: this.memoryCost,
      outputLen: this.outputLen,
      parallelism: this.parallelism,
      timeCost: this.timeCost,
    });
  }

  verify(passwordHash: string, password: string): Promise<boolean> {
    return verify(passwordHash, password);
  }
}
