import { hungarianAssign, INFEASIBLE } from "./hungarian.js";

// Pool sites often use older/different team codes than ESPN does.
export const ABBR_ALIASES = {
  WAS: "WSH", WFT: "WSH", JAC: "JAX", LVR: "LV", OAK: "LV", SD: "LAC", SDG: "LAC",
  STL: "LAR", LA: "LAR", GNB: "GB", KAN: "KC", NWE: "NE", NOR: "NO", SFO: "SF",
  TAM: "TB", ARZ: "ARI", BLT: "BAL", CLV: "CLE", HST: "HOU",
};

// Returns a function: raw code from the paste -> ESPN abbreviation (or null).
export function makeNormalizer(teamAbbrs) {
  const known = new Set(teamAbbrs);
  return (raw) => {
    const a = String(raw).toUpperCase();
    if (known.has(a)) return a;
    const alias = ABBR_ALIASES[a];
    return alias && known.has(alias) ? alias : null;
  };
}

// Parses the table copied from the pool site:
//   Week  Pick  Points  Rank      (header, ignored)
//   Week 1  DAL  8  8             (one row per pick; double weeks have two rows)
export function parsePoolPaste(text, normalize, totalWeeks) {
  const picks = [];
  const unknown = [];
  let skipped = 0;
  let rank = null;
  let rankWeek = -1;

  for (const line of String(text).split(/\r?\n/)) {
    const clean = line.replace(/\u2212/g, "-").trim();
    if (!clean) continue;
    if (/^week\s+pick/i.test(clean)) continue; // header row
    const m = clean.match(/^Week\s+(\d+)\s+([A-Za-z]{2,4})\s+([+-]?\d+(?:\.\d+)?)(?:\s+(\d+))?\b/i);
    if (!m) { skipped++; continue; }

    const week = parseInt(m[1], 10);
    const raw = m[2].toUpperCase();
    const team = normalize(raw);
    if (!team) { if (!unknown.includes(raw)) unknown.push(raw); continue; }
    if (week < 1 || week > totalWeeks) { skipped++; continue; }

    picks.push({ week, team, points: parseFloat(m[3]) });
    if (m[4] !== undefined && week >= rankWeek) { rank = parseInt(m[4], 10); rankWeek = week; }
  }
  return { picks, unknown, skipped, rank };
}

// Checks pasted points against real ESPN results to work out the sign convention.
// getGame(week, team) -> { completed, actualDiff } where actualDiff = team score - opponent score.
// Pool convention: points = opponent score - team score (a big loss = big positive).
export function verifyPicks(picks, getGame) {
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  let matchPool = 0, matchRaw = 0, checked = 0;
  const noGame = [];

  const comparable = [];
  for (const p of picks) {
    const g = getGame(p.week, p.team);
    if (!g) { noGame.push(p); continue; }
    if (!g.completed || g.actualDiff == null || g.actualDiff === 0) continue;
    checked++;
    comparable.push({ p, d: g.actualDiff });
    if (close(p.points, -g.actualDiff)) matchPool++;
    if (close(p.points, g.actualDiff)) matchRaw++;
  }

  const flip = matchRaw > matchPool; // pasted points were picked-minus-opponent
  const matched = flip ? matchRaw : matchPool;
  const mismatches = comparable
    .filter(({ p, d }) => !close(p.points, flip ? d : -d))
    .map(({ p, d }) => ({ ...p, espnDiff: d }));

  return { flip, checked, matched, mismatches, noGame };
}

// How many picks are still owed per week, given picks already made.
export function openWeeksFor(countsByWeek, doubleWeeks, totalWeeks) {
  const open = [];
  for (let w = 1; w <= totalWeeks; w++) {
    const need = doubleWeeks.includes(w) ? 2 : 1;
    for (let k = countsByWeek[w] || 0; k < need; k++) open.push(w);
  }
  return open;
}

// Best possible remaining total (in pool points, higher is better) for an entry,
// given the teams it has already used and the weeks it still has to fill.
// predictedMargin(team, week) = predicted (team score - opponent score).
// Only teams whose game for that week hasn't finished are eligible.
export function projectBestCase({ teams, usedTeams, openWeeks, isPickable, predictedMargin }) {
  const avail = teams.filter((t) => !usedTeams.has(t.abbr));
  const marginFor = (abbr, w) => (isPickable(abbr, w) ? predictedMargin(abbr, w) : null);

  let cols = openWeeks
    .filter((w) => avail.some((t) => marginFor(t.abbr, w) != null))
    .sort((a, b) => a - b);
  if (cols.length > avail.length) cols = cols.slice(0, avail.length);
  if (!cols.length) return { points: 0, picks: [] };

  const cost = avail.map((t) =>
    cols.map((w) => {
      const m = marginFor(t.abbr, w);
      return m == null ? INFEASIBLE : m;
    })
  );
  const assign = hungarianAssign(cost);

  const picks = [];
  let points = 0;
  cols.forEach((w, j) => {
    const i = assign[j];
    if (i == null || i < 0) return;
    const c = cost[i][j];
    if (c >= INFEASIBLE) return;
    picks.push({ week: w, team: avail[i].abbr, points: -c });
    points += -c;
  });
  return { points, picks };
}
