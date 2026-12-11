import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AccessStore,
  cookieHeaderForUrl,
  getActiveCookieText,
  parseCookieInput,
  summarizeCookieText,
  withAccess
} from '../src/lib/access.js';

const NETSCAPE = [
  '# Netscape HTTP Cookie File',
  '.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSID\tabc123',
  '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t2147483647\tHSID\tdef456',
  '.youtube.com\tTRUE\t/\tTRUE\t2147483647\tPREF\tf1=abc',
  '.evil.example\tTRUE\t/\tTRUE\t2147483647\tSID\tstolen',
  '.youtube.com\tTRUE\t/\tTRUE\t1\tOLD\tstale'
].join('\n');

test('accepts Netscape exports and discards non-YouTube domains and expired cookies', () => {
  const parsed = parseCookieInput(NETSCAPE);
  assert.equal(parsed.cookieCount, 3);
  assert.equal(parsed.hasYouTubeCookies, true);
  assert.equal(parsed.signInLikely, true);
  assert.match(parsed.warning, /signed-in/);
  assert.doesNotMatch(parsed.cookieText, /evil\.example|stolen|stale/);
  assert.match(parsed.cookieText, /#HttpOnly_\.youtube\.com/);
});

test('accepts a Cookie header with quoted values and a Cookie: prefix', () => {
  const parsed = parseCookieInput('Cookie: SID="abc=123"; HSID=def; SSID=ghi; APISID=jkl; SAPISID=mno');
  assert.equal(parsed.cookieCount, 5);
  assert.equal(parsed.signInLikely, true);
  assert.match(parsed.cookieText, /SID\tabc=123/);
});

test('rejects a lone session value without a cookie name', () => {
  assert.throws(
    () => parseCookieInput('abc123-session-value'),
    (error) => error.code === 'BAD_COOKIE_HEADER' && /name=value/.test(error.message)
  );
});

test('rejects cookie payloads with no YouTube or Google cookies', () => {
  assert.throws(
    () => parseCookieInput('https://evil.example\tTRUE\t/\tTRUE\t2147483647\tSID\tabc'),
    (error) => error.code === 'NO_YOUTUBE_COOKIES'
  );
});

test('warns when a session cookie lacks companion sign-in cookies', () => {
  const summary = summarizeCookieText('.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSID\tabc');
  assert.equal(summary.cookieCount, 1);
  assert.equal(summary.signInLikely, false);
  assert.match(summary.warning, /companion cookies/);
});

test('builds a scoped Cookie header only for matching HTTPS YouTube/Google URLs', () => {
  const cookieText = [
    '.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSID\tabc',
    '.youtube.com\tTRUE\t/feed\tTRUE\t2147483647\tPREF\tfeed-only',
    '.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSECUREONLY\tsecure',
    '.google.com\tTRUE\t/\tTRUE\t2147483647\tNID\tgoogle',
    '.youtube.com\tTRUE\t/\tTRUE\t1\tEXPIRED\tgone'
  ].join('\n');

  assert.equal(cookieHeaderForUrl(cookieText, 'https://www.youtube.com/watch?v=abc'), 'SID=abc; SECUREONLY=secure');
  assert.equal(cookieHeaderForUrl(cookieText, 'https://www.youtube.com/feed/subscriptions'), 'SID=abc; PREF=feed-only; SECUREONLY=secure');
  assert.equal(cookieHeaderForUrl(cookieText, 'https://accounts.google.com/'), 'NID=google');
  assert.equal(cookieHeaderForUrl(cookieText, 'http://www.youtube.com/watch?v=abc'), '');
  assert.equal(cookieHeaderForUrl(cookieText, 'https://evil.example/'), '');
});

test('withAccess exposes cookies only inside the callback context', async () => {
  assert.equal(getActiveCookieText(), '');
  const value = await withAccess('SID=abc', async () => getActiveCookieText());
  assert.equal(value, 'SID=abc');
  assert.equal(getActiveCookieText(), '');
});

test('AccessStore keeps profiles isolated, refreshes expiry, and clears them', () => {
  const store = new AccessStore({ ttlMs: 60_000 });
  const id = 'A'.repeat(32);
  const other = 'B'.repeat(32);

  store.setCookies(id, '.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSID\tabc\n.youtube.com\tTRUE\t/\tTRUE\t2147483647\tHSID\tdef');
  assert.equal(store.getCookies(id).includes('SID\tabc'), true);
  assert.equal(store.getCookies(other), '');
  assert.equal(store.status(id).connected, true);
  assert.equal(store.status(id).signInLikely, true);

  assert.equal(store.clear(id), true);
  assert.equal(store.status(id).connected, false);
  assert.equal(store.clear(id), false);
});

test('AccessStore bounds stored profiles and evicts the oldest', () => {
  const store = new AccessStore({ ttlMs: 60_000, maxProfiles: 2 });
  const ids = ['C'.repeat(32), 'D'.repeat(32), 'E'.repeat(32)];
  const cookies = '.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSID\tabc';
  for (const id of ids) store.setCookies(id, cookies);

  assert.equal(store.size, 2);
  assert.equal(store.getCookies(ids[0]), '');
  assert.ok(store.getCookies(ids[1]));
  assert.ok(store.getCookies(ids[2]));
});
