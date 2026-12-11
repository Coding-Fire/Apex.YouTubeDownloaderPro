import test from 'node:test';
import assert from 'node:assert/strict';

import {
  collectPostRenderers,
  findPostContinuationToken,
  normalizePost
} from '../src/lib/youtube.js';

function postThread(postId) {
  return { backstagePostThreadRenderer: { post: { backstagePostRenderer: { postId } } } };
}

function continuation(token) {
  return {
    continuationItemRenderer: {
      continuationEndpoint: {
        continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' }
      }
    }
  };
}

test('collects nested post renderers without inventing posts', () => {
  const root = {
    contents: [
      postThread('post-a'),
      { unrelatedRenderer: {} },
      postThread('post-b'),
      { backstagePostRenderer: { postId: 'post-c' } }
    ]
  };
  assert.deepEqual(collectPostRenderers(root).map((post) => post.postId), ['post-c', 'post-b', 'post-a']);
  assert.deepEqual(collectPostRenderers({ contents: [{ unrelatedRenderer: {} }] }), []);
});

test('chooses the continuation that belongs to the posts section', () => {
  const root = {
    contents: [
      {
        itemSectionRenderer: {
          contents: [continuation('unrelated-tab-token')]
        }
      },
      {
        itemSectionRenderer: {
          contents: [postThread('post-a'), postThread('post-b'), continuation('posts-token')]
        }
      }
    ]
  };
  assert.equal(findPostContinuationToken(root), 'posts-token');
});

test('follows append continuations and skips tokens already used', () => {
  const root = {
    onResponseReceivedEndpoints: [{
      appendContinuationItemsAction: {
        continuationItems: [postThread('post-c'), continuation('next-token')]
      }
    }]
  };
  assert.equal(findPostContinuationToken(root, new Set(['old-token'])), 'next-token');
  assert.equal(findPostContinuationToken(root, ['next-token']), null);
});

test('normalizes a post with video, multi-image, poll, and playlist attachments', () => {
  const channel = { title: 'Test channel', avatarUrl: 'https://yt3.ggpht.com/avatar=s88' };
  const post = normalizePost({
    postId: 'Ugkxtestpost123',
    contentText: { runs: [{ text: 'A real public ' }, { text: 'post body' }] },
    publishedTimeText: { simpleText: '2 days ago' },
    voteCount: { simpleText: '1.2K' },
    authorText: { simpleText: 'Test channel' },
    authorThumbnail: {
      thumbnails: [{ url: 'https://yt3.ggpht.com/avatar=s88', width: 88, height: 88 }]
    },
    backstageAttachment: {
      videoRenderer: {
        videoId: 'Lbnb_HZP9io',
        title: { simpleText: 'Attached video' },
        thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/Lbnb_HZP9io/hqdefault.jpg', width: 480, height: 360 }] },
        viewCountText: { simpleText: '12,345 views' },
        lengthText: { simpleText: '4:05' }
      },
      postMultiImageRenderer: {
        images: [
          {
            backstageImageRenderer: {
              image: {
                thumbnails: [{ url: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg', width: 480, height: 360 }],
                accessibility: { accessibilityData: { label: 'First image' } }
              }
            }
          },
          {
            backstageImageRenderer: {
              image: {
                thumbnails: [{ url: 'https://i.ytimg.com/vi/bbbbbbbbbbb/hqdefault.jpg', width: 480, height: 360 }]
              }
            }
          }
        ]
      },
      pollRenderer: {
        choices: [{ text: { simpleText: 'Choice A' } }, { text: { simpleText: 'Choice B' } }],
        totalVotes: { simpleText: '9.8K' }
      },
      playlistRenderer: {
        playlistId: 'PL123456789012345678901234567890',
        title: { simpleText: 'Attached playlist' },
        videoCount: 12
      }
    }
  }, channel, 0);

  assert.equal(post.id, 'Ugkxtestpost123');
  assert.equal(post.postId, 'Ugkxtestpost123');
  assert.equal(post.title, 'Attached video');
  assert.equal(post.url, 'https://www.youtube.com/watch?v=Lbnb_HZP9io');
  assert.equal(post.text, 'A real public post body');
  assert.equal(post.likeCount, 1200);
  assert.equal(post.videos.length, 1);
  assert.equal(post.videos[0].duration, 245);
  assert.equal(post.videos[0].viewCount, 12345);
  assert.equal(post.images.length, 2);
  assert.equal(post.images[0].alt, 'First image');
  assert.deepEqual(post.poll.choices, ['Choice A', 'Choice B']);
  assert.equal(post.poll.totalVotes, 9800);
  assert.equal(post.playlist.videoCount, 12);
  assert.equal(post.available, true);
  assert.equal(post.isPost, true);
});

test('normalizes text-only posts with an honest unavailable state', () => {
  const post = normalizePost({
    postId: 'Ugkxpollonly',
    contentText: { simpleText: 'Poll-only post' },
    voteCount: { simpleText: '14' },
    backstageAttachment: {
      pollRenderer: {
        choices: [{ text: { simpleText: 'Yes' } }, { text: { simpleText: 'No' } }],
        totalVotes: { simpleText: '2.1K' }
      }
    }
  }, { title: 'Channel', avatarUrl: '' }, 3);

  assert.equal(post.id, 'Ugkxpollonly');
  assert.equal(post.available, false);
  assert.equal(post.hasVideo, false);
  assert.equal(post.videos.length, 0);
  assert.equal(post.images.length, 0);
  assert.equal(post.poll.choices.length, 2);
  assert.equal(post.index, 4);
});
