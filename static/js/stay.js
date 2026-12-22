/**
 * Remembers that this device is in a room until the user leaves it. Phones close pages in the
 * background to save memory, so coming back to MeetPin must lead back into the same room.
 */
import { mayRemember } from "./device-memory.js?v=23";
import { isValidRoomCode } from "./sanitize.js?v=23";

const STAY = "meetpin_stay";
let letGo = null;

function read(store) {
  try {
    const stay = JSON.parse(store.getItem(STAY));
    return isValidRoomCode(stay?.code) && stay.name ? stay : null;
  } catch {
    return null;
  }
}

/** { code, name, sharing, leavesAt } or null. This tab's own room first, then this device's. */
export function savedStay() {
  return read(sessionStorage) || read(localStorage);
}

/** Without permission to remember, it lasts only as long as this tab. */
export function saveStay(changes) {
  const stay = JSON.stringify({ ...savedStay(), ...changes });
  sessionStorage.setItem(STAY, stay);
  if (mayRemember()) localStorage.setItem(STAY, stay);
}

export function clearStay() {
  sessionStorage.removeItem(STAY);
  localStorage.removeItem(STAY);
}

const lockName = (code) => `meetpin-${code}`;

/** Marks the room as open in this tab, so a second tab does not join as the same person. */
export function holdRoom(code) {
  releaseRoom();
  navigator.locks
    ?.request(lockName(code), { ifAvailable: true }, (lock) => lock && new Promise((done) => (letGo = done)))
    .catch(() => {});
}

export function releaseRoom() {
  letGo?.();
  letGo = null;
}

export async function isOpenInAnotherTab(code) {
  try {
    const { held } = await navigator.locks.query();
    return held.some((lock) => lock.name === lockName(code));
  } catch {
    return false; // an older browser that cannot tell
  }
}
