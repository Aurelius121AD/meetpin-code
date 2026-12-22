/**
 * Takes only this person out of the room at a time they chose, with a warning a minute before.
 * tick() is called every second; a phone that slept past the time leaves as soon as it wakes.
 */
const WARN_MS = 60_000;

export function createAutoLeave({ onChange, onWarn, onLeave, onSet = () => {}, now = Date.now }) {
  let leavesAt = null;
  let warned = false;

  const start = (at) => {
    leavesAt = at;
    warned = false;
    onWarn(null);
    onSet(at);
    tick();
  };

  const tick = () => {
    if (leavesAt === null) return;
    const left = leavesAt - now();
    if (left <= 0) {
      const at = leavesAt;
      off();
      return onLeave(at);
    }
    if (left <= WARN_MS || warned) {
      warned = true;
      onWarn(left);
    }
    onChange(left);
  };

  const off = () => {
    leavesAt = null;
    warned = false;
    onWarn(null);
    onChange(null);
    onSet(null);
  };

  return {
    /** Goes on with a time set before the page was closed. */
    resume: start,
    set: (minutes) => start(now() + minutes * 60_000),
    extend: (minutes) => leavesAt !== null && start(leavesAt + minutes * 60_000),
    off,
    tick,
    get leavesAt() {
      return leavesAt;
    },
  };
}
