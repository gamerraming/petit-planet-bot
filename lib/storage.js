import { Redis } from '@upstash/redis';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SENT_KEY = 'petit_planet:sent_codes';
const CACHE_KEY = 'petit_planet:active_cache';
const BUNDLE_CACHE_KEY = 'petit_planet:codes_bundle_cache';
const SCHEDULE_KEY = 'petit_planet:cron_schedule';
const AI_COOLDOWN_PREFIX = 'petit_planet:ai_cooldown:';
const AI_DAILY_PREFIX = 'petit_planet:ai_daily:';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 phút
const LOCAL_STORE_PATH = path.resolve(process.cwd(), '.local-storage.json');

const memoryCooldowns = new Map();
const memoryDailyCounts = new Map();

let redisClient;

function getRedis() {
  if (redisClient !== undefined) return redisClient;

  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (!url || !token) {
    redisClient = null;
    return null;
  }

  redisClient = new Redis({ url, token });
  return redisClient;
}

async function readLocalStore() {
  try {
    const raw = await readFile(LOCAL_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      sentCodes: Array.isArray(parsed.sentCodes) ? parsed.sentCodes : [],
      activeCache: Array.isArray(parsed.activeCache) ? parsed.activeCache : [],
      bundleCache: parsed.bundleCache || null,
      cronSchedule: parsed.cronSchedule || null
    };
  } catch {
    return { sentCodes: [], activeCache: [], bundleCache: null, cronSchedule: null };
  }
}

async function writeLocalStore(data) {
  await writeFile(LOCAL_STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function assertLocalFallbackAllowed() {
  if (process.env.VERCEL) {
    throw new Error(
      'Chưa cấu hình Redis (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN). Hãy kết nối Upstash Redis trong Vercel Storage.'
    );
  }
}

function isFreshBundle(bundle) {
  return (
    bundle &&
    Array.isArray(bundle.active) &&
    Array.isArray(bundle.all) &&
    typeof bundle.updatedAt === 'number' &&
    Date.now() - bundle.updatedAt < CACHE_TTL_MS
  );
}

export async function getSentCodes() {
  const redis = getRedis();
  if (redis) {
    return await redis.smembers(SENT_KEY);
  }
  assertLocalFallbackAllowed();
  const local = await readLocalStore();
  return local.sentCodes;
}

export async function markCodesAsSent(codeStrings) {
  if (!codeStrings.length) return;
  const redis = getRedis();
  if (redis) {
    await redis.sadd(SENT_KEY, ...codeStrings);
    return;
  }
  assertLocalFallbackAllowed();
  const local = await readLocalStore();
  local.sentCodes = [...new Set([...local.sentCodes, ...codeStrings])];
  await writeLocalStore(local);
}

export async function getCronSchedule() {
  const redis = getRedis();
  if (redis) {
    return (await redis.get(SCHEDULE_KEY)) || null;
  }
  if (process.env.VERCEL) return null;
  const local = await readLocalStore();
  return local.cronSchedule || null;
}

export async function saveCronSchedule(schedule) {
  const redis = getRedis();
  if (redis) {
    if (schedule === null) {
      await redis.del(SCHEDULE_KEY);
    } else {
      await redis.set(SCHEDULE_KEY, schedule);
    }
    return;
  }
  if (process.env.VERCEL) return;
  const local = await readLocalStore();
  local.cronSchedule = schedule;
  await writeLocalStore(local);
}

export async function saveCodesCache({ active, expired = [], all }) {
  const payload = {
    active,
    expired,
    all,
    updatedAt: Date.now()
  };

  const redis = getRedis();
  if (redis) {
    await Promise.all([redis.set(BUNDLE_CACHE_KEY, payload), redis.set(CACHE_KEY, active)]);
    return;
  }
  if (process.env.VERCEL) return;
  const local = await readLocalStore();
  local.bundleCache = payload;
  local.activeCache = active;
  await writeLocalStore(local);
}

export async function getCodesCache({ allowStale = false } = {}) {
  const redis = getRedis();
  let bundle = null;

  if (redis) {
    bundle = await redis.get(BUNDLE_CACHE_KEY);
  } else if (!process.env.VERCEL) {
    const local = await readLocalStore();
    bundle = local.bundleCache;
  }

  if (!bundle || !Array.isArray(bundle.active) || !Array.isArray(bundle.all)) {
    return null;
  }

  if (!allowStale && !isFreshBundle(bundle)) {
    return null;
  }

  return bundle;
}

export async function saveActiveCache(codes) {
  const redis = getRedis();
  if (redis) {
    await redis.set(CACHE_KEY, codes);
    return;
  }
  if (process.env.VERCEL) return;
  const local = await readLocalStore();
  local.activeCache = codes;
  await writeLocalStore(local);
}

export async function getActiveCache() {
  const bundle = await getCodesCache({ allowStale: true });
  if (bundle) return bundle.active;

  const redis = getRedis();
  if (redis) {
    return (await redis.get(CACHE_KEY)) || [];
  }
  if (process.env.VERCEL) return [];
  const local = await readLocalStore();
  return local.activeCache;
}

function getTodayUtcKey() {
  return new Date().toISOString().slice(0, 10);
}

export async function checkAndConsumeAiQuota(
  userId,
  { cooldownSec = 10, dailyLimit = 300 } = {}
) {
  const safeCooldown = Math.max(0, Math.floor(Number(cooldownSec) || 0));
  const safeDailyLimit = Math.max(0, Math.floor(Number(dailyLimit) || 0));
  const todayKey = getTodayUtcKey();
  const redis = getRedis();

  if (redis) {
    if (safeCooldown > 0 && userId) {
      const cooldownKey = `${AI_COOLDOWN_PREFIX}${userId}`;
      const acquired = await redis.set(cooldownKey, '1', { nx: true, ex: safeCooldown });
      if (!acquired) {
        const ttl = await redis.ttl(cooldownKey);
        return {
          allowed: false,
          reason: 'cooldown',
          retryAfterSec: ttl > 0 ? ttl : safeCooldown
        };
      }
    }

    if (safeDailyLimit > 0) {
      const dailyKey = `${AI_DAILY_PREFIX}${todayKey}`;
      const count = await redis.incr(dailyKey);
      if (count === 1) {
        await redis.expire(dailyKey, 26 * 60 * 60);
      }
      if (count > safeDailyLimit) {
        return {
          allowed: false,
          reason: 'daily_limit',
          retryAfterSec: 0
        };
      }
      return {
        allowed: true,
        remainingToday: Math.max(0, safeDailyLimit - count)
      };
    }

    return { allowed: true, remainingToday: null };
  }

  // Fallback in-memory cho máy local / VPS không cấu hình Upstash Redis
  const now = Date.now();
  if (safeCooldown > 0 && userId) {
    const expiresAt = memoryCooldowns.get(userId) || 0;
    if (expiresAt > now) {
      return {
        allowed: false,
        reason: 'cooldown',
        retryAfterSec: Math.max(1, Math.ceil((expiresAt - now) / 1000))
      };
    }
    memoryCooldowns.set(userId, now + safeCooldown * 1000);
  }

  if (safeDailyLimit > 0) {
    // Dọn các ngày cũ để tránh tăng bộ nhớ khi chạy lâu dài
    for (const key of memoryDailyCounts.keys()) {
      if (key !== todayKey) memoryDailyCounts.delete(key);
    }

    const current = memoryDailyCounts.get(todayKey) || 0;
    if (current >= safeDailyLimit) {
      return {
        allowed: false,
        reason: 'daily_limit',
        retryAfterSec: 0
      };
    }
    memoryDailyCounts.set(todayKey, current + 1);
    return {
      allowed: true,
      remainingToday: Math.max(0, safeDailyLimit - (current + 1))
    };
  }

  return { allowed: true, remainingToday: null };
}

export function resetAiQuotaMemoryForTest() {
  memoryCooldowns.clear();
  memoryDailyCounts.clear();
}
