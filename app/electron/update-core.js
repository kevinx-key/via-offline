// Pure helpers for the in-app updater. No electron imports here, so this can
// be unit-tested with plain `node --test test/update-core.test.mjs`.
'use strict';

function parseVersion(value) {
  const cleaned = String(value || '').trim().replace(/^v/i, '');
  if (!/^\d+(\.\d+){0,3}$/.test(cleaned)) {
    throw new Error(`invalid version: ${JSON.stringify(value)}`);
  }
  return cleaned.split('.').map((part) => parseInt(part, 10));
}

/** -1 if a < b, 0 if equal, 1 if a > b. Missing parts count as 0. */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function isNewer(latest, current) {
  return compareVersions(latest, current) > 0;
}

/**
 * latest.json shape:
 *   {version, url, sha256, size, notes, page}
 * Throws when something is missing/malformed so we never install junk.
 */
function normalizeManifest(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('invalid manifest');
  }
  const version = String(raw.version || '').trim();
  parseVersion(version); // validates
  const url = String(raw.url || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('invalid manifest url');
  }
  const sha256 = String(raw.sha256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('invalid manifest sha256');
  }
  return {
    version: version.replace(/^v/i, ''),
    url,
    sha256,
    size: Number(raw.size) || 0,
    notes: String(raw.notes || ''),
    page: String(raw.page || ''),
  };
}

module.exports = {parseVersion, compareVersions, isNewer, normalizeManifest};
