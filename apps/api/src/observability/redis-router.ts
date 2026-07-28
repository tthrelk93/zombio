import { createServer, type Server, type Socket } from 'node:net';

import { createClient } from 'redis';

type RedisRole = 'location' | 'runtime';
type UpstreamClient = ReturnType<typeof createClient>;

const LOCATION_PREFIXES = ['zombio:location:v1:', 'zombio:alert-throttle:v1:'];
const RUNTIME_PREFIXES = ['zombio:game-runtime:v1:'];

function keyRole(key: string): RedisRole {
  if (LOCATION_PREFIXES.some((prefix) => key.startsWith(prefix))) return 'location';
  if (RUNTIME_PREFIXES.some((prefix) => key.startsWith(prefix))) return 'runtime';
  throw new Error('Redis key is outside the production allowlist');
}

function oneRole(keys: readonly string[]): RedisRole {
  if (keys.length === 0) throw new Error('A routed Redis command must contain a key');
  const roles = new Set(keys.map(keyRole));
  if (roles.size !== 1)
    throw new Error('A Redis command cannot cross the location/runtime boundary');
  return [...roles][0] as RedisRole;
}

export function redisRoleForCommand(arguments_: readonly string[]): RedisRole | 'both' | 'local' {
  const command = arguments_[0]?.toUpperCase();
  switch (command) {
    case 'CLIENT':
    case 'QUIT':
      return 'local';
    case 'PING':
      return 'both';
    case 'GET':
    case 'PTTL':
    case 'PEXPIRE':
    case 'SET':
      return oneRole(arguments_.slice(1, 2));
    case 'DEL':
      return oneRole(arguments_.slice(1));
    case 'SCAN': {
      const matchIndex = arguments_.findIndex((value) => value.toUpperCase() === 'MATCH');
      const pattern = matchIndex === -1 ? undefined : arguments_[matchIndex + 1];
      if (pattern === undefined) throw new Error('Production SCAN requires an allowlisted MATCH');
      return keyRole(pattern.replace(/\*+$/u, ''));
    }
    case 'EVAL': {
      const keyCount = Number(arguments_[2]);
      if (!Number.isSafeInteger(keyCount) || keyCount < 1) {
        throw new Error('Production EVAL requires one or more keys');
      }
      return oneRole(arguments_.slice(3, 3 + keyCount));
    }
    case 'ZADD':
      return oneRole(arguments_.slice(1, 2));
    default:
      throw new Error('Redis command is outside the production allowlist');
  }
}

interface ParsedFrame {
  readonly arguments: string[];
  readonly length: number;
}

function lineEnd(buffer: Buffer, offset: number): number {
  return buffer.indexOf('\r\n', offset, 'utf8');
}

function parseFrame(buffer: Buffer): ParsedFrame | undefined {
  if (buffer.length === 0) return undefined;
  if (buffer[0] !== 42) throw new Error('Only RESP array commands are accepted');
  const countEnd = lineEnd(buffer, 1);
  if (countEnd === -1) return undefined;
  const count = Number(buffer.subarray(1, countEnd).toString('ascii'));
  if (!Number.isSafeInteger(count) || count < 1 || count > 32) {
    throw new Error('RESP command element count is invalid');
  }
  let offset = countEnd + 2;
  const arguments_: string[] = [];
  for (let index = 0; index < count; index += 1) {
    if (offset >= buffer.length) return undefined;
    if (buffer[offset] !== 36) throw new Error('Only RESP bulk-string arguments are accepted');
    const sizeEnd = lineEnd(buffer, offset + 1);
    if (sizeEnd === -1) return undefined;
    const size = Number(buffer.subarray(offset + 1, sizeEnd).toString('ascii'));
    if (!Number.isSafeInteger(size) || size < 0 || size > 1_048_576) {
      throw new Error('RESP argument size is invalid');
    }
    const valueStart = sizeEnd + 2;
    const valueEnd = valueStart + size;
    if (valueEnd + 2 > buffer.length) return undefined;
    if (buffer[valueEnd] !== 13 || buffer[valueEnd + 1] !== 10) {
      throw new Error('RESP bulk string is not terminated');
    }
    arguments_.push(buffer.subarray(valueStart, valueEnd).toString('utf8'));
    offset = valueEnd + 2;
  }
  return { arguments: arguments_, length: offset };
}

function bulk(value: string | Buffer): Buffer {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return Buffer.concat([Buffer.from(`$${bytes.length}\r\n`), bytes, Buffer.from('\r\n')]);
}

function response(value: unknown): Buffer {
  if (value === null || value === undefined) return Buffer.from('$-1\r\n');
  if (typeof value === 'number') return Buffer.from(`:${value}\r\n`);
  if (typeof value === 'bigint') return Buffer.from(`:${value.toString()}\r\n`);
  if (typeof value === 'string' || Buffer.isBuffer(value)) return bulk(value);
  if (Array.isArray(value)) {
    return Buffer.concat([Buffer.from(`*${value.length}\r\n`), ...value.map(response)]);
  }
  throw new Error('Redis response type is outside the production allowlist');
}

export class SplitRedisRouter {
  private readonly location: UpstreamClient;
  private readonly runtime: UpstreamClient;
  private readonly sockets = new Set<Socket>();
  private server: Server | undefined;
  private localUrl: string | undefined;

  constructor(locationUrl: string, runtimeUrl: string) {
    this.location = createClient({ url: locationUrl });
    this.runtime = createClient({ url: runtimeUrl });
  }

  async start(): Promise<string> {
    if (this.server !== undefined) throw new Error('The Redis router is already running');
    await this.location.connect();
    try {
      await this.runtime.connect();
    } catch (error) {
      await this.location.quit().catch(() => undefined);
      throw error;
    }

    this.server = createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      this.server?.once('error', reject);
      this.server?.listen(0, '127.0.0.1', () => resolve());
    });
    const address = this.server.address();
    if (address === null || typeof address === 'string')
      throw new Error('Redis router address failed');
    this.localUrl = `redis://127.0.0.1:${address.port}`;
    return this.localUrl;
  }

  private accept(socket: Socket): void {
    this.sockets.add(socket);
    let pending = Buffer.alloc(0);
    let replies = Promise.resolve();
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      try {
        while (pending.length > 0) {
          const frame = parseFrame(pending);
          if (frame === undefined) break;
          pending = pending.subarray(frame.length);
          replies = replies.then(async () => {
            try {
              socket.write(await this.dispatch(frame.arguments));
            } catch {
              socket.write('-ERR upstream command failed\r\n');
            }
          });
        }
      } catch {
        socket.end('-ERR invalid command\r\n');
      }
    });
    socket.once('close', () => this.sockets.delete(socket));
    socket.once('error', () => socket.destroy());
  }

  private async dispatch(arguments_: readonly string[]): Promise<Buffer> {
    const role = redisRoleForCommand(arguments_);
    const command = arguments_[0]?.toUpperCase();
    if (role === 'local') {
      if (command === 'QUIT') return Buffer.from('+OK\r\n');
      return Buffer.from('+OK\r\n');
    }
    if (role === 'both') {
      await Promise.all([this.location.ping(), this.runtime.ping()]);
      return Buffer.from('+PONG\r\n');
    }
    const client = role === 'location' ? this.location : this.runtime;
    return response(await client.sendCommand([...arguments_]));
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    if (this.server !== undefined) {
      await new Promise<void>((resolve) => this.server?.close(() => resolve()));
      this.server = undefined;
    }
    await Promise.all([
      this.location.isOpen ? this.location.quit() : Promise.resolve(),
      this.runtime.isOpen ? this.runtime.quit() : Promise.resolve(),
    ]);
  }
}
