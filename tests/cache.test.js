import test from 'node:test';
import assert from 'node:assert/strict';

import { FastMediaCache } from '../src/lib/cache.js';

test('caches loader results and reports hits', async () => {
  const cache = new FastMediaCache({ ttlMs: 60_000 });
  let calls = 0;
  const loader = async () => {
    calls += 1;
    return { value: 42 };
  };

  const first = await cache.getOrCompute('key', loader);
  assert.equal(first.cache, 'MISS');
  assert.deepEqual(first.data, { value: 42 });
  assert.equal(calls, 1);

  const second = await cache.getOrCompute('key', loader);
  assert.equal(second.cache, 'HIT');
  assert.deepEqual(second.data, { value: 42 });
  assert.equal(calls, 1);
  assert.equal(cache.stats().hits, 1);
  assert.equal(cache.stats().misses, 1);
});

test('coalesces concurrent duplicate loads', async () => {
  const cache = new FastMediaCache();
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });

  const loader = async () => {
    calls += 1;
    await gate;
    return ['entry'];
  };

  const first = cache.getOrCompute('same-key', loader);
  const second = cache.getOrCompute('same-key', loader);
  const third = cache.getOrCompute('same-key', loader);

  release();
  const results = await Promise.all([first, second, third]);

  assert.equal(calls, 1);
  assert.equal(results[0].cache, 'MISS');
  assert.equal(results[1].cache, 'COALESCED');
  assert.equal(results[2].cache, 'COALESCED');
  assert.deepEqual(results[0].data, ['entry']);
});

test('expired entries are removed and reloaded', async () => {
  const cache = new FastMediaCache({ ttlMs: 60_000 });
  cache.set('stale', 'old', -1);
  assert.equal(cache.get('stale'), undefined);

  let calls = 0;
  const result = await cache.getOrCompute('stale', async () => {
    calls += 1;
    return 'new';
  });
  assert.equal(result.data, 'new');
  assert.equal(result.cache, 'MISS');
  assert.equal(calls, 1);
});

test('evicts the least recently used entry at capacity', () => {
  const cache = new FastMediaCache({ maxEntries: 2 });
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1); // 'a' becomes most recently used
  cache.set('c', 3);

  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.stats().entries, 2);
});

test('a failed loader clears in-flight state and is not cached', async () => {
  const cache = new FastMediaCache();
  let calls = 0;
  await assert.rejects(
    cache.getOrCompute('failure', async () => {
      calls += 1;
      throw new Error('loader failed');
    }),
    /loader failed/
  );
  assert.equal(cache.stats().inflight, 0);

  const result = await cache.getOrCompute('failure', async () => {
    calls += 1;
    return 'recovered';
  });
  assert.equal(result.data, 'recovered');
  assert.equal(calls, 2);
});
