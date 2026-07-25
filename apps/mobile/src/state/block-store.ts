import AsyncStorage from '@react-native-async-storage/async-storage';
import { UuidSchema } from '@zombio/contracts';

const BLOCKED_PLAYERS_KEY = 'zombio.blocked-players.v1';

export class BlockStore {
  async list(): Promise<readonly string[]> {
    const encoded = await AsyncStorage.getItem(BLOCKED_PLAYERS_KEY);
    if (!encoded) {
      return [];
    }
    try {
      const parsed: unknown = JSON.parse(encoded);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed.flatMap((value) => {
        const playerId = UuidSchema.safeParse(value);
        return playerId.success ? [playerId.data] : [];
      });
    } catch {
      return [];
    }
  }

  async block(playerId: string): Promise<void> {
    const parsed = UuidSchema.parse(playerId);
    const blocked = new Set(await this.list());
    blocked.add(parsed);
    await AsyncStorage.setItem(BLOCKED_PLAYERS_KEY, JSON.stringify([...blocked]));
  }
}

