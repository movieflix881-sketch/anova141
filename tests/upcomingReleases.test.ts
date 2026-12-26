import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpcomingReleaseItem,
  classifyUpcomingType,
  formatCountdownDhaka,
  getDhakaCalendarParts,
  normalizeAndSortUpcomingReleases,
  resolveUpcomingReleaseDate,
  type RawUpcomingRelease,
} from '../src/lib/upcomingReleases.ts';

test('resolveUpcomingReleaseDate converts UTC timestamps into Asia/Dhaka across midnight boundaries', () => {
  // 2027-01-09T15:00:00Z == 2027-01-10T00:00:00+09:00 (JST) == 2027-01-09 9:00 PM Asia/Dhaka (UTC+6)
  const airingAtSec = 1799506800;
  const nowMs = Date.UTC(2026, 11, 21, 9, 0, 0); // Dec 21, 2026 15:00 Asia/Dhaka
  const info = resolveUpcomingReleaseDate({ status: 'NOT_YET_RELEASED', airingAt: airingAtSec }, nowMs);

  assert.equal(info.precision, 'exact');
  assert.equal(info.isConfirmed, true);
  assert.equal(info.isReleased, false);
  assert.equal(info.targetMs, airingAtSec * 1000);
  assert.ok(info.displayDate.includes('Jan 9, 2027'));
  assert.ok(info.displayDate.includes('9:00 PM'));
  assert.ok(info.displayDate.includes('Asia/Dhaka'));

  const countdown = formatCountdownDhaka(info.targetMs, nowMs);
  assert.ok(countdown !== null);
  assert.equal(countdown.days, 19);
  assert.equal(countdown.hours, 6);
  assert.equal(countdown.minutes, 0);

  // Check Dhaka midnight boundary: 2027-01-10T18:00:01Z is Jan 11 in Asia/Dhaka
  const dhakaAfterMidnight = getDhakaCalendarParts(Date.UTC(2027, 0, 10, 18, 0, 1));
  assert.deepEqual(dhakaAfterMidnight, { year: 2027, month: 1, day: 11 });

  const dhakaBeforeMidnight = getDhakaCalendarParts(Date.UTC(2027, 0, 10, 17, 59, 59));
  assert.deepEqual(dhakaBeforeMidnight, { year: 2027, month: 1, day: 10 });
});

test('resolveUpcomingReleaseDate distinguishes confirmed dates, estimated windows, TBA, and already-released items', () => {
  const nowMs = Date.UTC(2026, 11, 21, 9, 0, 0);

  // Month-only estimated window -> NO countdown
  const monthEst = resolveUpcomingReleaseDate(
    { status: 'NOT_YET_RELEASED', startDate: { year: 2027, month: 5, day: null } },
    nowMs
  );
  assert.equal(monthEst.precision, 'month');
  assert.equal(monthEst.isConfirmed, false);
  assert.equal(monthEst.isReleased, false);
  assert.equal(monthEst.targetMs, null);
  assert.equal(monthEst.displayDate, 'May 2027');
  assert.equal(formatCountdownDhaka(monthEst.targetMs, nowMs), null);

  // TBA -> "Date TBA" and NO countdown
  const tba = resolveUpcomingReleaseDate(
    { status: 'NOT_YET_RELEASED', startDate: { year: null, month: null, day: null } },
    nowMs
  );
  assert.equal(tba.precision, 'tba');
  assert.equal(tba.isConfirmed, false);
  assert.equal(tba.isReleased, false);
  assert.equal(tba.targetMs, null);
  assert.equal(tba.displayDate, 'Date TBA');
  assert.equal(formatCountdownDhaka(tba.targetMs, nowMs), null);

  // Already released via past exact timestamp -> isReleased = true, countdown = null
  const pastAiring = resolveUpcomingReleaseDate(
    { status: 'NOT_YET_RELEASED', airingAt: Math.floor((nowMs - 60_000) / 1000) },
    nowMs
  );
  assert.equal(pastAiring.isReleased, true);
  assert.equal(pastAiring.targetMs, null);
  assert.equal(formatCountdownDhaka(pastAiring.targetMs, nowMs), null);

  // Already released via FINISHED status
  const finished = resolveUpcomingReleaseDate({ status: 'FINISHED', airingAt: 1800000000 }, nowMs);
  assert.equal(finished.isReleased, true);

  // Same-day calendar date in Asia/Dhaka with no hour precision
  const sameDayStart = Date.UTC(2026, 11, 21, 0, 0, 0);
  const sameDayInfo = resolveUpcomingReleaseDate(
    { status: 'NOT_YET_RELEASED', startDate: { year: 2026, month: 12, day: 21 } },
    sameDayStart
  );
  assert.equal(sameDayInfo.isReleased, false);
  assert.equal(sameDayInfo.isToday, true);
  assert.equal(sameDayInfo.targetMs, null);
});

test('classifyUpcomingType and normalizeAndSortUpcomingReleases exclude trailerless entries and sort by popularity DESC', () => {
  assert.equal(classifyUpcomingType('MOVIE', 'Lost Echoes', true), 'Movie');
  assert.equal(classifyUpcomingType('TV', 'Delicious in Dungeon Season 2', true), 'New Season');
  assert.equal(classifyUpcomingType('TV', 'Kagurabachi', false), 'Anime Series');

  const nowMs = Date.UTC(2026, 11, 21, 9, 0, 0);
  const raw: RawUpcomingRelease[] = [
    {
      id: 1,
      anilistId: 1,
      popularity: 38471,
      title: 'Demon Slayer: Kimetsu no Yaiba Infinity Castle Part 2',
      format: 'MOVIE',
      status: 'NOT_YET_RELEASED',
      startDate: { year: null, month: null, day: null },
      poster: 'https://example.com/1.jpg',
      trailerId: null,
    },
    {
      id: 2,
      anilistId: 2,
      popularity: 90000,
      title: 'Already Out',
      format: 'TV',
      status: 'NOT_YET_RELEASED',
      airingAt: Math.floor((nowMs - 3600_000) / 1000),
      poster: 'https://example.com/2.jpg',
      trailerId: 'R67NmkIwhco',
    },
    {
      id: 3,
      anilistId: 3,
      popularity: 12000,
      title: 'Lower Pop Confirmed Movie',
      format: 'MOVIE',
      status: 'NOT_YET_RELEASED',
      airingAt: 1799506800,
      poster: 'https://example.com/3.jpg',
      trailerId: 'TC_BqJdg03E',
    },
    {
      id: 4,
      anilistId: 4,
      popularity: 50000,
      title: 'Invalid Trailer',
      format: 'TV',
      status: 'NOT_YET_RELEASED',
      startDate: { year: 2027, month: 4, day: 1 },
      poster: 'https://example.com/4.jpg',
      trailerId: 'bad',
    },
    {
      id: 5,
      anilistId: 5,
      popularity: 35000,
      relationPopularity: 700000,
      title: 'JUJUTSU KAISEN The Culling Game Part 2',
      format: 'TV',
      status: 'NOT_YET_RELEASED',
      startDate: { year: 2027, month: 10, day: null },
      poster: 'https://example.com/5.jpg',
      trailerId: 'p8uEJBTwXoc',
    },
  ];

  // Trailerless, already released, and invalid trailer entries are all excluded
  assert.equal(buildUpcomingReleaseItem(raw[0], nowMs), null);
  assert.equal(buildUpcomingReleaseItem(raw[1], nowMs), null);
  assert.equal(buildUpcomingReleaseItem(raw[3], nowMs), null);

  // When a previously trailerless anime gets a valid trailer, it is automatically added
  const withTrailerNow = buildUpcomingReleaseItem({ ...raw[0], trailerId: '6vMuWuWlW4I' }, nowMs);
  assert.ok(withTrailerNow !== null);
  assert.equal(withTrailerNow.trailerId, '6vMuWuWlW4I');

  const sorted = normalizeAndSortUpcomingReleases(raw, nowMs);
  assert.equal(sorted.length, 2);
  assert.equal(sorted[0].title, 'JUJUTSU KAISEN The Culling Game Part 2');
  assert.equal(sorted[0].trailerId, 'p8uEJBTwXoc');
  assert.equal(sorted[1].title, 'Lower Pop Confirmed Movie');
  assert.equal(sorted[1].trailerId, 'TC_BqJdg03E');
  assert.ok(sorted[1].dateInfo.targetMs !== null);
  assert.ok(sorted[0].popularity > sorted[1].popularity);
});
