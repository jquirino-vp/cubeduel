import type { Redis } from "ioredis";
import { HIGH_RANK_ELO_THRESHOLD } from "@cubeduel/shared";

export interface QueueEntry {
  userId: string;
  username: string;
  elo: number;
  averageTimeMs: number | null;
  ranked: boolean;
  socketId: string;
  joinedAt: number;
}

export interface QueueStore {
  enqueue(entry: QueueEntry): Promise<void>;
  dequeue(userId: string): Promise<void>;
  getAll(): Promise<QueueEntry[]>;
  get(userId: string): Promise<QueueEntry | null>;
  size(): Promise<number>;
  close(): Promise<void>;
}

export const BASE_ELO_WINDOW = 50;
export const WINDOW_STEP_ELO = 25;
export const WINDOW_STEP_MS = 10_000;

export const BASE_TIME_WINDOW_MS = 3_000;
export const WINDOW_STEP_TIME_MS = 2_000;
export const MAX_TIME_WINDOW_MS = 25_000;

export function isHighRankMatchmaking(elo: number): boolean {
  return elo >= HIGH_RANK_ELO_THRESHOLD;
}

export function getAllowedEloWindow(joinedAt: number, nowMs: number): number {
  const waitMs = Math.max(0, nowMs - joinedAt);
  const steps = Math.floor(waitMs / WINDOW_STEP_MS);
  return BASE_ELO_WINDOW + steps * WINDOW_STEP_ELO;
}

export function getAllowedTimeWindowMs(joinedAt: number, nowMs: number): number {
  const waitMs = Math.max(0, nowMs - joinedAt);
  const steps = Math.floor(waitMs / WINDOW_STEP_MS);
  return Math.min(MAX_TIME_WINDOW_MS, BASE_TIME_WINDOW_MS + steps * WINDOW_STEP_TIME_MS);
}

export function findMatchablePairs(entries: QueueEntry[], nowMs: number): Array<[QueueEntry, QueueEntry]> {
  const sorted = [...entries].sort((a, b) => a.joinedAt - b.joinedAt);
  const used = new Set<string>();
  const pairs: Array<[QueueEntry, QueueEntry]> = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i]!;
    if (used.has(a.userId)) continue;

    const eloWindowA = getAllowedEloWindow(a.joinedAt, nowMs);
    const timeWindowA = getAllowedTimeWindowMs(a.joinedAt, nowMs);
    let bestCandidate: QueueEntry | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = sorted[j]!;
      if (used.has(b.userId)) continue;
      // Separate Ranked and Unranked queues strictly.
      if (a.ranked !== b.ranked) continue;

      const eloDiff = Math.abs(a.elo - b.elo);
      const eloWindowB = getAllowedEloWindow(b.joinedAt, nowMs);
      // Unranked queues allow wider Elo drift because average solve time balances casual duels.
      const effectiveEloWindowA = a.ranked ? eloWindowA : eloWindowA + 300;
      const effectiveEloWindowB = b.ranked ? eloWindowB : eloWindowB + 300;
      if (eloDiff > effectiveEloWindowA || eloDiff > effectiveEloWindowB) {
        continue;
      }

      const highRankEloOnly = isHighRankMatchmaking(a.elo) || isHighRankMatchmaking(b.elo);
      let score: number;

      if (highRankEloOnly) {
        // High-rank competitors (1600+ Elo) match strictly by Elo priority.
        score = eloDiff;
      } else if (a.averageTimeMs !== null && b.averageTimeMs !== null) {
        const timeDiff = Math.abs(a.averageTimeMs - b.averageTimeMs);
        const timeWindowB = getAllowedTimeWindowMs(b.joinedAt, nowMs);
        if (timeDiff > timeWindowA || timeDiff > timeWindowB) {
          continue;
        }
        // Combined normalized distance: 50 Elo weighs roughly equal to 2.0s average speed difference.
        score = eloDiff / BASE_ELO_WINDOW + timeDiff / 2_000;
      } else {
        // Uncalibrated player (no verified solves yet): match within Elo window with mild preference for calibrated pairs.
        score = eloDiff / BASE_ELO_WINDOW + 0.75;
      }

      if (score < bestScore) {
        bestCandidate = b;
        bestScore = score;
      }
    }

    if (bestCandidate) {
      used.add(a.userId);
      used.add(bestCandidate.userId);
      pairs.push([a, bestCandidate]);
    }
  }

  return pairs;
}

const QUEUE_ZSET_KEY = "cubeduel:matchmaking:queue";
const QUEUE_META_PREFIX = "cubeduel:matchmaking:meta:";

export class RedisQueueStore implements QueueStore {
  constructor(private readonly redis: Redis) {}

  async enqueue(entry: QueueEntry): Promise<void> {
    const pipeline = this.redis.pipeline();
    pipeline.zadd(QUEUE_ZSET_KEY, entry.elo, entry.userId);
    pipeline.set(`${QUEUE_META_PREFIX}${entry.userId}`, JSON.stringify(entry), "EX", 3600);
    await pipeline.exec();
  }

  async dequeue(userId: string): Promise<void> {
    const pipeline = this.redis.pipeline();
    pipeline.zrem(QUEUE_ZSET_KEY, userId);
    pipeline.del(`${QUEUE_META_PREFIX}${userId}`);
    await pipeline.exec();
  }

  async get(userId: string): Promise<QueueEntry | null> {
    const raw = await this.redis.get(`${QUEUE_META_PREFIX}${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as QueueEntry;
  }

  async getAll(): Promise<QueueEntry[]> {
    const ids = await this.redis.zrange(QUEUE_ZSET_KEY, 0, -1);
    if (ids.length === 0) return [];
    const keys = ids.map((id) => `${QUEUE_META_PREFIX}${id}`);
    const values = await this.redis.mget(...keys);
    const entries: QueueEntry[] = [];
    for (let i = 0; i < ids.length; i += 1) {
      const raw = values[i];
      if (raw) {
        entries.push(JSON.parse(raw) as QueueEntry);
      } else {
        await this.redis.zrem(QUEUE_ZSET_KEY, ids[i]!);
      }
    }
    return entries;
  }

  async size(): Promise<number> {
    return this.redis.zcard(QUEUE_ZSET_KEY);
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

export class InMemoryQueueStore implements QueueStore {
  private readonly map = new Map<string, QueueEntry>();

  async enqueue(entry: QueueEntry): Promise<void> {
    this.map.set(entry.userId, { ...entry });
  }

  async dequeue(userId: string): Promise<void> {
    this.map.delete(userId);
  }

  async get(userId: string): Promise<QueueEntry | null> {
    const entry = this.map.get(userId);
    return entry ? { ...entry } : null;
  }

  async getAll(): Promise<QueueEntry[]> {
    return [...this.map.values()].map((e) => ({ ...e }));
  }

  async size(): Promise<number> {
    return this.map.size;
  }

  async close(): Promise<void> {}
}
