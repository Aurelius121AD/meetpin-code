/**
 * Road routes from each member to the meeting spot (see route-sources.js for where they come from).
 * The sources are free but limited, so requests are few: at most one per MIN_GAP_MS, and only
 * when someone leaves their route or the meeting spot moves.
 * In between, the route already loaded is trimmed as the person moves along it.
 */
const MIN_GAP_MS = 1500;
const RETRY_MS = 60000;
const OFF_ROUTE_M = 70;
const SAME_ROAD_M = 30;
const MIN_ROUTE_M = 60;
const MAX_ROUTE_M = 300000;

const M_PER_DEG_LAT = 111320;

/** Metres east and north of `from`; accurate enough at the size of a meetup. */
function offset(from, to) {
  return [(to[0] - from[0]) * M_PER_DEG_LAT * Math.cos((from[1] * Math.PI) / 180), (to[1] - from[1]) * M_PER_DEG_LAT];
}

function metres(a, b) {
  return Math.hypot(...offset(a, b));
}

function lengthOf(line) {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += metres(line[i - 1], line[i]);
  return total;
}

/** The part of `line` still ahead of `point`, and how far `point` is from it. */
export function trimRoute(line, point) {
  let best = { away: Infinity, index: 0, at: line[0] };
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = offset(point, line[i]);
    const [bx, by] = offset(point, line[i + 1]);
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSq)) : 0;
    const away = Math.hypot(ax + t * dx, ay + t * dy);
    if (away < best.away) {
      const at = [line[i][0] + t * (line[i + 1][0] - line[i][0]), line[i][1] + t * (line[i + 1][1] - line[i][1])];
      best = { away, index: i, at };
    }
  }
  return { away: best.away, line: [best.at, ...line.slice(best.index + 1)] };
}

/**
 * onRoute: called when new routes have arrived and the map should be redrawn.
 * fetchRoutes(from, to, choices): resolves to [{ line, metres, seconds, source }].
 */
export function createRoutePlanner({ onRoute, fetchRoutes }) {
  const plans = new Map(); // member id -> { destination, options, chosen, slack }
  const wanted = new Map(); // member id -> { from, to, choices }, waiting for its turn
  const failed = new Map(); // member id -> { destination, until }: no new request before then
  let busy = false;
  let generation = 0;

  const next = async () => {
    if (busy || wanted.size === 0) return;
    busy = true;
    const [id, { from, to, choices }] = wanted.entries().next().value;
    wanted.delete(id);
    const startedIn = generation;
    const destination = to.join();
    try {
      const options = (await fetchRoutes(from, to, choices)).sort((a, b) => a.metres - b.metres);
      if (startedIn === generation) {
        failed.delete(id);
        // Someone may start well away from any road: only count what they stray beyond that
        plans.set(id, { destination, options, chosen: 0, slack: trimRoute(options[0].line, from).away });
        onRoute();
      }
    } catch {
      if (startedIn === generation) failed.set(id, { destination, until: Date.now() + RETRY_MS });
    }
    setTimeout(() => {
      busy = false;
      next();
    }, MIN_GAP_MS);
  };

  const request = (id, from, to, choices) => {
    const failure = failed.get(id);
    if (failure && failure.destination === to.join() && Date.now() < failure.until) return;
    wanted.set(id, { from, to, choices });
    next();
  };

  return {
    /**
     * The way from `from` to `to` (both [lng, lat]) right now: the chosen option plus all
     * options, shortest first. options is empty while no road route is known; `line` is then straight.
     * choices: ask for alternatives too.
     */
    route(id, from, to, { choices = false } = {}) {
      const direct = metres(from, to);
      const straight = { line: [from, to], metres: direct, seconds: null, options: [], chosen: 0 };
      if (direct < MIN_ROUTE_M || direct > MAX_ROUTE_M) {
        wanted.delete(id);
        return straight;
      }
      const plan = plans.get(id);
      if (!plan || plan.destination !== to.join()) {
        request(id, from, to, choices);
        return straight;
      }

      const options = plan.options.map((option) => {
        const { away, line } = trimRoute(option.line, from);
        const full = [from, ...line, to];
        const left = lengthOf(full);
        return { away, line: full, metres: left, seconds: (option.seconds * left) / option.metres, source: option.source };
      });
      const allowed = OFF_ROUTE_M + plan.slack;
      if (options[plan.chosen].away > allowed) {
        const followed = options.findIndex((o) => o.away < SAME_ROAD_M);
        if (followed >= 0) plan.chosen = followed; // took one of the other options instead
        else request(id, from, to, choices);
      } else {
        wanted.delete(id);
      }
      return { ...options[plan.chosen], options, chosen: plan.chosen };
    },
    choose(id, index) {
      const plan = plans.get(id);
      if (plan?.options[index]) plan.chosen = index;
    },
    forget(id) {
      plans.delete(id);
      wanted.delete(id);
      failed.delete(id);
    },
    clear() {
      generation++;
      plans.clear();
      wanted.clear();
      failed.clear();
    },
  };
}
