import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildChannelUrl,
  isMixPlaylistId,
  isYouTubeVideoUrl,
  parseAllowedImageUrl,
  parseAllowedYouTubePageUrl,
  parseYouTubeInput,
  uploadDateToIso
} from '../src/lib/urlParser.js';

test('parses standard video links and normalizes them', () => {
  const watch = parseYouTubeInput('https://www.youtube.com/watch?v=Lbnb_HZP9io&feature=share');
  assert.equal(watch.kind, 'video');
  assert.equal(watch.videoId, 'Lbnb_HZP9io');
  assert.equal(watch.canonicalUrl, 'https://www.youtube.com/watch?v=Lbnb_HZP9io');

  const short = parseYouTubeInput('https://youtu.be/Lbnb_HZP9io?t=42');
  assert.equal(short.kind, 'video');
  assert.equal(short.videoId, 'Lbnb_HZP9io');
  assert.equal(short.sourceUrl, 'https://youtu.be/Lbnb_HZP9io');

  const embed = parseYouTubeInput('https://www.youtube-nocookie.com/embed/Lbnb_HZP9io');
  assert.equal(embed.kind, 'video');
  assert.equal(embed.isEmbed, true);

  const live = parseYouTubeInput('https://www.youtube.com/live/Lbnb_HZP9io');
  assert.equal(live.kind, 'video');
  assert.equal(live.videoId, 'Lbnb_HZP9io');

  assert.equal(isYouTubeVideoUrl('https://youtu.be/Lbnb_HZP9io'), true);
  assert.equal(isYouTubeVideoUrl('https://www.youtube.com/watch?v=Lbnb_HZP9io'), true);
});

test('parses Shorts and keeps the vertical source URL', () => {
  const parsed = parseYouTubeInput('https://www.youtube.com/shorts/k5Z7sFwFF7Q');
  assert.equal(parsed.kind, 'shorts');
  assert.equal(parsed.videoId, 'k5Z7sFwFF7Q');
  assert.equal(parsed.extractionUrl, 'https://www.youtube.com/shorts/k5Z7sFwFF7Q');
  assert.equal(isYouTubeVideoUrl('https://www.youtube.com/shorts/k5Z7sFwFF7Q'), true);
});

test('parses plain playlists and keeps normal watch links as videos', () => {
  const playlist = parseYouTubeInput('https://www.youtube.com/playlist?list=PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ');
  assert.equal(playlist.kind, 'playlist');
  assert.equal(playlist.playlistId, 'PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ');
  assert.equal(playlist.isMix, false);
  assert.equal(playlist.seedVideoId, undefined);

  const watchWithList = parseYouTubeInput('https://www.youtube.com/watch?v=Lbnb_HZP9io&list=PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ');
  assert.equal(watchWithList.kind, 'video');
  assert.equal(watchWithList.videoId, 'Lbnb_HZP9io');

  const music = parseYouTubeInput('https://music.youtube.com/playlist?list=PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ');
  assert.equal(music.kind, 'playlist');
  assert.equal(music.isMusic, true);
  assert.equal(music.extractionUrl, 'https://www.youtube.com/playlist?list=PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ');
});

test('detects RD mixes and preserves the seed token', () => {
  const parsed = parseYouTubeInput('https://www.youtube.com/watch?v=-ZwgCqyp6reY&list=RDuWoYIOcOpwU&index=10');
  assert.equal(parsed.kind, 'playlist');
  assert.equal(parsed.playlistId, 'RDuWoYIOcOpwU');
  assert.equal(parsed.seedVideoId, '-ZwgCqyp6reY');
  assert.equal(parsed.isMix, true);
  assert.equal(parsed.extractionUrl, 'https://www.youtube.com/watch?v=-ZwgCqyp6reY&list=RDuWoYIOcOpwU');
  assert.match(parsed.canonicalUrl, /watch\?v=-ZwgCqyp6reY&list=RDuWoYIOcOpwU/);

  // YouTube sometimes emits a longer, unavailable seed token while the mix
  // panel itself still works. Keep it, but only when it is URL-safe.
  const longSeed = parseYouTubeInput(`https://www.youtube.com/watch?v=${'a'.repeat(30)}&list=RDuWoYIOcOpwU`);
  assert.equal(longSeed.kind, 'playlist');
  assert.equal(longSeed.seedVideoId, 'a'.repeat(30));

  assert.equal(isMixPlaylistId('RDuWoYIOcOpwU'), true);
  assert.equal(isMixPlaylistId('PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ'), false);

  const bareMix = parseYouTubeInput('https://www.youtube.com/playlist?list=RDuWoYIOcOpwU');
  assert.equal(bareMix.kind, 'playlist');
  assert.equal(bareMix.isMix, true);
  assert.equal(bareMix.seedVideoId, undefined);
});

test('parses channel forms and tabs', () => {
  const handle = parseYouTubeInput('https://www.youtube.com/@NASA/shorts');
  assert.equal(handle.kind, 'channel');
  assert.equal(handle.channelRoot, 'https://www.youtube.com/@NASA');
  assert.equal(handle.handle, 'NASA');
  assert.equal(handle.tab, 'shorts');

  const bareHandle = parseYouTubeInput('@NASA');
  assert.equal(bareHandle.kind, 'channel');
  assert.equal(bareHandle.channelRoot, 'https://www.youtube.com/@NASA');

  const channelId = parseYouTubeInput('UC08F6JQ0NQ0n0FCk0x0C5h0');
  assert.equal(channelId.kind, 'channel');
  assert.equal(channelId.channelId, 'UC08F6JQ0NQ0n0FCk0x0C5h0');

  const named = parseYouTubeInput('https://www.youtube.com/c/NASA');
  assert.equal(named.kind, 'channel');
  assert.equal(named.channelRoot, 'https://www.youtube.com/c/NASA');

  const user = parseYouTubeInput('https://www.youtube.com/user/NASA');
  assert.equal(user.kind, 'channel');
  assert.equal(user.channelRoot, 'https://www.youtube.com/user/NASA');
});

test('buildChannelUrl builds tabs and encoded searches', () => {
  const info = { channelRoot: 'https://www.youtube.com/@NASA/' };
  assert.equal(buildChannelUrl(info, 'videos'), 'https://www.youtube.com/@NASA/videos');
  assert.equal(buildChannelUrl(info, 'shorts'), 'https://www.youtube.com/@NASA/shorts');
  assert.equal(buildChannelUrl(info, 'featured'), 'https://www.youtube.com/@NASA/videos');
  assert.equal(
    buildChannelUrl(info, 'videos', 'artemis & launch'),
    'https://www.youtube.com/@NASA/search?query=artemis%20%26%20launch'
  );
});

test('rejects hostile, malformed, and non-YouTube input', () => {
  const rejected = [
    '',
    '   ',
    'not a url',
    'http://example.com/watch?v=Lbnb_HZP9io',
    'https://youtube.com.evil.example/watch?v=Lbnb_HZP9io',
    'https://www.youtube.com.evil.example/watch?v=Lbnb_HZP9io',
    'https://www.youtube.com@evil.example/watch?v=Lbnb_HZP9io',
    'https://user:pass@www.youtube.com/watch?v=Lbnb_HZP9io',
    'https://www.youtube.com:8080/watch?v=Lbnb_HZP9io',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/shorts/../../etc',
    'https://www.youtube.com/channel/notachannel',
    'https://evil.example/@NASA',
    `https://www.youtube.com/watch?v=${'A'.repeat(2049)}`
  ];
  for (const value of rejected) {
    assert.equal(parseYouTubeInput(value), null, `should reject: ${value}`);
  }
});

test('allows only https YouTube image CDN URLs', () => {
  assert.ok(parseAllowedImageUrl('https://i.ytimg.com/vi/Lbnb_HZP9io/hqdefault.jpg'));
  assert.ok(parseAllowedImageUrl('https://yt3.googleusercontent.com/abc=w1280'));
  assert.ok(parseAllowedImageUrl('https://lh3.googleusercontent.com/abc'));

  assert.equal(parseAllowedImageUrl('http://i.ytimg.com/vi/Lbnb_HZP9io/hqdefault.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://evil.example/i.ytimg.com.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://i.ytimg.com.evil.example/x.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://127.0.0.1/x.jpg'), null);
  assert.equal(parseAllowedImageUrl('file:///etc/passwd'), null);
  assert.equal(parseAllowedImageUrl('https://user:pass@i.ytimg.com/x.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://i.ytimg.com:8443/x.jpg'), null);
  assert.equal(parseAllowedImageUrl('not a url'), null);
});

test('allows only YouTube page URLs for metadata lookups', () => {
  assert.ok(parseAllowedYouTubePageUrl('https://www.youtube.com/@NASA'));
  assert.ok(parseAllowedYouTubePageUrl('https://music.youtube.com/watch?v=Lbnb_HZP9io'));
  assert.equal(parseAllowedYouTubePageUrl('http://www.youtube.com/@NASA'), null);
  assert.equal(parseAllowedYouTubePageUrl('https://www.youtube.com.evil.example/@NASA'), null);
  assert.equal(parseAllowedYouTubePageUrl('https://evil.example/?next=youtube.com'), null);
});

test('formats upload dates honestly', () => {
  assert.equal(uploadDateToIso('20240131'), '2024-01-31');
  assert.equal(uploadDateToIso('2024-01-31'), null);
  assert.equal(uploadDateToIso('20241340'), null);
  assert.equal(uploadDateToIso(''), null);
});
