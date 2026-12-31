import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOAuth1Header, computeOAuth1Signature } from '../src/oauth1.js';

// RFC 5849 section 3.4.1.1 signature test vector
test('OAuth 1.0a signing matches the RFC 5849 reference vector', () => {
  const signature = computeOAuth1Signature({
    method: 'GET',
    url: 'http://photos.example.net/photos?file=vacation.jpg&size=original',
    timestamp: '1191242096',
    nonce: 'kllo9940pd9333jh',
    credentials: {
      consumerKey: 'dpf43f3p2l4k3l03',
      consumerSecret: 'kd94hf93k423kf44',
      token: 'nnch734d00sl2jdk',
      tokenSecret: 'pfkkdhi9sl3r4s00',
    },
  });
  assert.equal(signature, 'tR3+Ty81lMeYAr/Fid0kMTYa/WM=');
});

test('OAuth 1.0a Authorization header includes all required parameters', () => {
  const header = buildOAuth1Header({
    method: 'POST',
    url: 'https://api.x.com/2/tweets',
    timestamp: '1191242096',
    nonce: 'kllo9940pd9333jh',
    credentials: {
      consumerKey: 'key',
      consumerSecret: 'secret',
      token: 'token',
      tokenSecret: 'token-secret',
    },
  });
  assert.match(header, /^OAuth /);
  assert.match(header, /oauth_consumer_key="key"/);
  assert.match(header, /oauth_signature_method="HMAC-SHA1"/);
  assert.match(header, /oauth_token="token"/);
  assert.match(header, /oauth_signature="[^"]+"/);
});
