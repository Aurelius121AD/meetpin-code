// Auto leave: warning, extending, turning off, and a phone that slept. Run: node tests/auto_leave_check.mjs
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../static/js/auto-leave.js", import.meta.url), "utf8");
const { createAutoLeave } = await import("data:text/javascript," + encodeURIComponent(source));

const MIN = 60_000;
let failures = 0;
function check(label, ok) {
  failures += !ok;
  console.log(ok ? "PASS" : "FAIL", label);
}

function setup() {
  const seen = { left: null, warn: null, leftAt: null, time: 0 };
  const timer = createAutoLeave({
    now: () => seen.time,
    onChange: (left) => (seen.left = left),
    onWarn: (left) => (seen.warn = left),
    onLeave: (at) => (seen.leftAt = at),
  });
  const goTo = (ms) => {
    seen.time = ms;
    timer.tick();
  };
  return { seen, timer, goTo };
}

{
  const { seen, timer, goTo } = setup();
  goTo(MIN);
  check("does nothing until it is set", seen.left === null && seen.leftAt === null);
  timer.set(30);
  check("shows the time left at once", seen.left === 30 * MIN);
  goTo(29 * MIN);
  check("no warning too early", seen.warn === null);
  goTo(30 * MIN);
  check("warns one minute before", seen.warn === MIN);
  timer.extend(15);
  check("staying 15 more minutes hides the warning", seen.warn === null && seen.left === 16 * MIN);
  goTo(31 * MIN);
  check("does not leave at the old time", seen.leftAt === null);
  goTo(46 * MIN);
  check("leaves at the new time", seen.leftAt === 46 * MIN && seen.left === null && seen.warn === null);
  seen.leftAt = null;
  goTo(50 * MIN);
  check("leaves only once", seen.leftAt === null);
}
{
  const { seen, timer, goTo } = setup();
  timer.set(10);
  timer.off();
  goTo(20 * MIN);
  check("turned off: stays in the room", seen.leftAt === null && seen.left === null);
}
{
  const { seen, timer, goTo } = setup();
  timer.set(10);
  goTo(3 * 60 * MIN);
  check("a phone that slept leaves when it wakes", seen.leftAt === 10 * MIN);
}

console.log(`\n${failures} failed`);
process.exit(failures ? 1 : 0);
