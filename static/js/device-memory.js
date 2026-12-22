/**
 * What this device remembers between visits: the user's name, their id, their rooms and the places they searched.
 * Nothing is kept unless they leave "Remember my name and searches on this device" ticked.
 */
import { generatePeerId } from "./room-service.js?v=22";

const CONSENT = "meetpin_cookie_consent";
const NAME = "meetpin_name";
const PEER = "meetpin_peer_id";
const ROOMS = "meetpin_rooms";
const PLACES = "meetpin_places";
const MOST_PLACES = 20;

function getCookie(name) {
  const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[2]) : "";
}

function setCookie(name, value, days = 30) {
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function deleteCookie(name) {
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
}

let allowed = getCookie(CONSENT) === "allow";

/** False once the user has unticked the box on this visit. */
export function wantsMemory() {
  return sessionStorage.getItem("meetpin_cookie_choice") !== "decline";
}

export function savedName() {
  return allowed ? getCookie(NAME) || localStorage.getItem(NAME) || "" : "";
}

export function getPeerId() {
  const kept = allowed && (getCookie(PEER) || localStorage.getItem(PEER));
  const id = kept || sessionStorage.getItem(PEER) || generatePeerId();
  sessionStorage.setItem(PEER, id);
  return id;
}

export function remember(name, peerId) {
  allowed = true;
  sessionStorage.removeItem("meetpin_cookie_choice");
  setCookie(CONSENT, "allow", 365);
  for (const [key, value] of [[NAME, name], [PEER, peerId]]) {
    setCookie(key, value, 30);
    localStorage.setItem(key, value);
  }
}

export function forgetEverything() {
  allowed = false;
  sessionStorage.setItem("meetpin_cookie_choice", "decline");
  [CONSENT, NAME, PEER].forEach(deleteCookie);
  [NAME, PEER, ROOMS, PLACES].forEach((key) => localStorage.removeItem(key));
}

export function rememberedRooms() {
  try {
    return JSON.parse(localStorage.getItem(ROOMS)) || {};
  } catch {
    return {};
  }
}

export function rememberRoom(code, expiresAt) {
  if (!allowed || !expiresAt) return;
  localStorage.setItem(ROOMS, JSON.stringify({ ...rememberedRooms(), [code]: expiresAt }));
}

export function forgetRoom(code) {
  const rooms = rememberedRooms();
  delete rooms[code];
  localStorage.setItem(ROOMS, JSON.stringify(rooms));
}

/** Places picked from search, latest first: [{ title, subtitle, lng, lat }]. */
export function rememberedPlaces() {
  if (!allowed) return [];
  try {
    const places = JSON.parse(localStorage.getItem(PLACES)) || [];
    return places.filter((p) => p?.title && Number.isFinite(p.lng) && Number.isFinite(p.lat));
  } catch {
    return [];
  }
}

export function rememberPlace(place) {
  if (!allowed) return;
  const same = (p) => p.title === place.title && Math.abs(p.lng - place.lng) + Math.abs(p.lat - place.lat) < 0.001;
  const others = rememberedPlaces().filter((p) => !same(p));
  localStorage.setItem(PLACES, JSON.stringify([place, ...others].slice(0, MOST_PLACES)));
}

export function forgetPlaces() {
  localStorage.removeItem(PLACES);
}
