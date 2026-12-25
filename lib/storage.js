import { Redis } from '@upstash/redis';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SENT_KEY = 'petit_planet:sent_codes';
const CACHE_KEY = 'petit_planet:active_cache';
const BUNDLE_CACHE_KEY = 'petit_planet:codes_bundle_cache';
const SCHEDULE_KEY = 'petit_planet:cron_schedule';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 phút
const LOCAL_STORE_PATH = path.resolve(process.cwd(), '.local-storage.json');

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
