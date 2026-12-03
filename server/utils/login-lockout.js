'use strict';

/**
 * Per-account login lockout.
 *
 * IP rate limits can be sidestepped (rotating addresses, or a spoofed
 * X-Forwarded-For when no proxy is in front). This tracks failures per
 * account identity instead: after MAX_FAILURES within WINDOW_MS, further
 * attempts for that account are refused for LOCK_MS. A successful sign-in
 * clears the record. State is in memory: a restart resets it, which is an
 * acceptable trade-off for a single-instance app.
 */

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_TRACKED = 10000;

const records = new Map();

function keyFor(scope, identity) {
  const normalized = String(identity == null ? '' : identity).trim().toLowerCase();
  return normalized ? `${scope}:${normalized}` : '';
}

function prune(now) {
  if (records.size <= MAX_TRACKED) {
    return;
  }
  for (const [key, record] of records) {
    if (record.lockedUntil <= now && now - record.firstFailureAt > WINDOW_MS) {
      records.delete(key);
    }
  }
}

/** Seconds until the account may try again, or 0 when not locked. */
function getLockRemainingSeconds(scope, identity, now = Date.now()) {
  const key = keyFor(scope, identity);
  const record = key ? records.get(key) : null;
  if (!record || record.lockedUntil <= now) {
    return 0;
  }
  return Math.ceil((record.lockedUntil - now) / 1000);
}

function recordFailure(scope, identity, now = Date.now()) {
  const key = keyFor(scope, identity);
  if (!key) {
    return 0;
  }
  let record = records.get(key);
  if (!record || now - record.firstFailureAt > WINDOW_MS) {
    record = { failures: 0, firstFailureAt: now, lockedUntil: 0 };
  }
  record.failures += 1;
  if (record.failures >= MAX_FAILURES) {
    record.lockedUntil = now + LOCK_MS;
    record.failures = 0;
    record.firstFailureAt = now;
  }
  records.set(key, record);
  prune(now);
  return getLockRemainingSeconds(scope, identity, now);
}

function recordSuccess(scope, identity) {
  const key = keyFor(scope, identity);
  if (key) {
    records.delete(key);
  }
}

/** Sends a 429 and returns true when the account is locked. */
function rejectIfLocked(res, scope, identity) {
  const seconds = getLockRemainingSeconds(scope, identity);
  if (!seconds) {
    return false;
  }
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  res.set('Retry-After', String(seconds));
  res.status(429).json({
    error: `Too many failed attempts for this account. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`,
  });
  return true;
}

function resetAll() {
  records.clear();
}

module.exports = {
  MAX_FAILURES,
  getLockRemainingSeconds,
  recordFailure,
  recordSuccess,
  rejectIfLocked,
  resetAll,
};
