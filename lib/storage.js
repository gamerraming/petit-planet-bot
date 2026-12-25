import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();
const SENT_KEY = 'petit_planet:sent_codes';
const CACHE_KEY = 'petit_planet:active_cache';

export async function getSentCodes() {
  return await redis.smembers(SENT_KEY);
}

export async function markCodesAsSent(codeStrings) {
  if (!codeStrings.length) return;
  await redis.sadd(SENT_KEY, ...codeStrings);
}

export async function saveActiveCache(codes) {
  await redis.set(CACHE_KEY, codes);
}

export async function getActiveCache() {
  return (await redis.get(CACHE_KEY)) || [];
}
