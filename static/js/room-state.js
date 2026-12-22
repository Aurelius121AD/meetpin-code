/** What every part of the room shares: its current state and small page helpers. */
import { getPeerId } from "./device-memory.js?v=23";

export const state = {
  roomCode: null,
  roomMeta: null,
  myPeerId: getPeerId(),
  myName: "",
  members: {},
  meetingSpot: null,
  messages: {},
  myCoords: null,
  isSharing: false,
  isPickingPin: false,
  is3D: false,
  mapKind: "streets",
};

export const $ = (id) => document.getElementById(id);

/** Writes the same fact everywhere it is shown (phone panel, side column, chat header). */
export function setText(key, text) {
  for (const node of document.querySelectorAll(`[data-text="${key}"]`)) {
    if (node.textContent !== text) node.textContent = text;
  }
}

let toastTimer = null;

export function showToast(text) {
  $("toast").textContent = text;
  $("toast").classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.add("hidden"), 2800);
}

export function hasPosition(member) {
  return Boolean(member?.sharing) && typeof member.lat === "number" && typeof member.lng === "number";
}

export const PIN_SVG =
  '<svg class="pin-logo" viewBox="0 0 24 28" aria-hidden="true"><path d="M12 27C7 20 2.5 16 2.5 10.5a9.5 9.5 0 0 1 19 0C21.5 16 17 20 12 27Z"/><circle cx="12" cy="10.5" r="3.6"/></svg>';
