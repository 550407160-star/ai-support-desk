// 缓存适配层：配置 REDIS_URL 时用 ioredis，否则自动降级为内存实现（接口一致）
import Redis from 'ioredis';

function createMemoryCache() {
  const agents = new Map();   // name -> { name, joinedAt, handled }
  const buckets = new Map();  // rate limit window
  return {
    driver: 'memory',
    async joinAgent(name) {
      if (!agents.has(name)) agents.set(name, { name, joinedAt: Date.now(), handled: 0 });
      return [...agents.values()];
    },
    async leaveAgent(name) {
      agents.delete(name);
      return [...agents.values()];
    },
    async listAgents() {
      return [...agents.values()];
    },
    async leastLoadedAgent() {
      const list = [...agents.values()].sort((a, b) => a.handled - b.handled || a.joinedAt - b.joinedAt);
      return list[0] || null;
    },
    async incrementHandled(name) {
      if (agents.has(name)) agents.get(name).handled += 1;
    },
    async rateLimit(key, limit = 30, windowMs = 10000) {
      const now = Date.now();
      const cur = buckets.get(key);
      if (!cur || now > cur.resetAt) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (cur.count >= limit) return false;
      cur.count += 1;
      return true;
    },
  };
}

function createRedisCache(url) {
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  const KEY = 'support:agents';
  return {
    driver: 'redis',
    redis,
    async joinAgent(name) {
      await redis.hsetnx(KEY, name, JSON.stringify({ name, joinedAt: Date.now(), handled: 0 }));
      return this.listAgents();
    },
    async leaveAgent(name) {
      await redis.hdel(KEY, name);
      return this.listAgents();
    },
    async listAgents() {
      const raw = await redis.hgetall(KEY);
      return Object.values(raw).map((v) => JSON.parse(v));
    },
    async leastLoadedAgent() {
      const list = (await this.listAgents()).sort((a, b) => a.handled - b.handled || a.joinedAt - b.joinedAt);
      return list[0] || null;
    },
    async incrementHandled(name) {
      const raw = await redis.hget(KEY, name);
      if (!raw) return;
      const obj = JSON.parse(raw);
      obj.handled += 1;
      await redis.hset(KEY, name, JSON.stringify(obj));
    },
    async rateLimit(key, limit = 30, windowMs = 10000) {
      const k = `support:rl:${key}`;
      const count = await redis.incr(k);
      if (count === 1) await redis.pexpire(k, windowMs);
      return count <= limit;
    },
  };
}

export async function createCache() {
  if (process.env.REDIS_URL) {
    const cache = createRedisCache(process.env.REDIS_URL);
    try {
      await cache.redis.connect();
      await cache.redis.ping();
      console.log('[cache] Redis connected');
      return cache;
    } catch (err) {
      console.warn('[cache] Redis unavailable, falling back to memory:', err.message);
      cache.redis.disconnect();
    }
  }
  console.log('[cache] Memory cache ready');
  return createMemoryCache();
}
