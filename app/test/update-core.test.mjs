// node --test test/update-core.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../electron/update-core.js');

test('compareVersions orders numerically, not lexicographically', () => {
  assert.equal(core.compareVersions('1.2.5', '1.2.4'), 1);
  assert.equal(core.compareVersions('1.2.4', '1.2.5'), -1);
  assert.equal(core.compareVersions('1.2.4', '1.2.4'), 0);
  assert.equal(core.compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(core.compareVersions('v1.2.4', '1.2.4'), 0);
  assert.equal(core.compareVersions('2', '1.9.9'), 1);
  assert.equal(core.compareVersions('1.2', '1.2.0'), 0);
});

test('isNewer', () => {
  assert.equal(core.isNewer('1.2.5', '1.2.4'), true);
  assert.equal(core.isNewer('1.2.4', '1.2.4'), false);
  assert.equal(core.isNewer('1.2.3', '1.2.4'), false);
});

test('normalizeManifest accepts a valid manifest', () => {
  const m = core.normalizeManifest({
    version: 'v1.2.5',
    url: 'https://example.com/a.exe',
    sha256: 'A'.repeat(64),
    size: 123,
    notes: 'fix',
  });
  assert.equal(m.version, '1.2.5');
  assert.equal(m.sha256, 'a'.repeat(64));
  assert.equal(m.size, 123);
  assert.equal(m.notes, 'fix');
});

test('normalizeManifest rejects junk', () => {
  assert.throws(() => core.normalizeManifest(null));
  assert.throws(() => core.normalizeManifest({version: 'abc', url: 'https://a/b', sha256: 'a'.repeat(64)}));
  assert.throws(() => core.normalizeManifest({version: '1.0', url: 'ftp://a/b', sha256: 'a'.repeat(64)}));
  assert.throws(() => core.normalizeManifest({version: '1.0', url: 'https://a/b', sha256: 'zz'}));
});
