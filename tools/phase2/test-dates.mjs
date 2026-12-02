const DAY_MS = 86_400_000;
const VIETNAM_OFFSET_MS = 7 * 3_600_000;

// Capture one Vietnam calendar day for a multi-request fixture. Re-reading the
// wall clock between awaits can move later requests/queries to different nights.
export function vietnamDateOffsets(now = Date.now()) {
  const day = new Date(now + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
  const anchor = Date.parse(day + 'T00:00:00Z');
  return offset => {
    if (!Number.isSafeInteger(offset)) throw new Error('INVALID_TEST_DAY_OFFSET');
    return new Date(anchor + offset * DAY_MS).toISOString().slice(0, 10);
  };
}
