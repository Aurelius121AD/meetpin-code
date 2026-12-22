/**
 * Everything read from a room was written by another person's browser, so it is
 * untrusted. These helpers validate it before it reaches the page or the map.
 */
export const LIMITS = { name: 20, label: 60, message: 1000, photoChars: 1_500_000 };

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escape text for use inside an HTML template string (content or quoted attribute). */
export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

export function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export function safeColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : "#0ea5e9";
}

export function isValidRoomCode(code) {
  return typeof code === "string" && /^[A-Z0-9]{4,8}$/.test(code);
}

function isValidLatLng(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/** Only inline JPEGs taken by the app: a remote URL would leak each viewer's IP address. */
export function isSafePhotoUrl(url) {
  return (
    typeof url === "string" &&
    url.length <= LIMITS.photoChars &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(url)
  );
}

/** Drops incomplete records and keeps only well-formed fields. */
export function normalizeMembers(raw) {
  const members = {};
  for (const [id, m] of Object.entries(raw || {})) {
    const name = cleanText(m?.name, LIMITS.name);
    if (!name) continue;
    const located = isValidLatLng(m.lat, m.lng);
    members[id] = {
      id,
      name,
      color: safeColor(m.color),
      sharing: m.sharing === true && located,
      lat: located ? m.lat : null,
      lng: located ? m.lng : null,
      // Away: their phone lost the connection or closed the page, but they did not leave
      away: Number.isFinite(m.awayAt),
      awayAt: Number.isFinite(m.awayAt) ? m.awayAt : null,
      leaveAt: Number.isFinite(m.leaveAt) ? m.leaveAt : null,
      inCall: m.inCall === true && !Number.isFinite(m.awayAt),
      callId: typeof m.callId === "string" ? m.callId : null,
    };
  }
  return members;
}

export function normalizeSpot(spot) {
  if (!spot || !isValidLatLng(spot.lat, spot.lng)) return null;
  return { label: cleanText(spot.label, LIMITS.label) || "Meeting Spot", lat: spot.lat, lng: spot.lng };
}
