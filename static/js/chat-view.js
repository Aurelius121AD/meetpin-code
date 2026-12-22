/** Group chat: messages, quick pings, the unread number and live photos. */
import { closeCamera, bindCamera } from "./camera.js?v=21";
import { sendMessage } from "./room-service.js?v=21";
import { $, PIN_SVG, setText, showToast, state } from "./room-state.js?v=21";
import { LIMITS, cleanText, isSafePhotoUrl, normalizeSpot } from "./sanitize.js?v=21";

let seen = 0;
let openSpot = () => {};

export function say(message) {
  return sendMessage(state.roomCode, { senderId: state.myPeerId, senderName: state.myName, ...message });
}

async function sayOrWarn(message, fallback) {
  try {
    await say(message);
  } catch (err) {
    console.warn("Could not send:", err);
    showToast("Not sent. Check your connection and try again.");
    fallback?.();
  }
}

const isChatOnScreen = () => $("chatView").getClientRects().length > 0;

function make(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function messageNode(msg) {
  const text = cleanText(msg.text, LIMITS.message);
  if (msg.type === "system") return make("div", "msg-system", text);

  if (msg.type === "pin") {
    const card = make("button", "msg-pin");
    card.type = "button";
    card.innerHTML = PIN_SVG;
    card.append(make("span", "", text));
    card.addEventListener("click", () => {
      const spot = normalizeSpot(msg);
      if (spot) openSpot(spot);
    });
    return card;
  }

  const isMine = msg.senderId === state.myPeerId;
  const row = make("div", `msg-row ${isMine ? "mine" : "other"}`);
  row.append(make("div", "msg-sender", isMine ? "You" : cleanText(msg.senderName, LIMITS.name) || "Guest"));
  if (msg.type === "photo" && isSafePhotoUrl(msg.mediaUrl)) {
    const bubble = make("button", "msg-bubble media");
    bubble.type = "button";
    const img = document.createElement("img");
    img.src = msg.mediaUrl;
    img.alt = "Shared photo";
    bubble.append(img);
    bubble.addEventListener("click", () => {
      $("lightboxImg").src = msg.mediaUrl;
      $("photoLightbox").classList.remove("hidden");
    });
    row.append(bubble);
  } else row.append(make("div", "msg-bubble", text));
  return row;
}

export function renderMessages() {
  const list = $("messagesList");
  const entries = Object.entries(state.messages)
    .filter(([, msg]) => msg && typeof msg === "object")
    .sort(([, a], [, b]) => (a.sentAt || 0) - (b.sentAt || 0));
  const shown = new Set(Array.from(list.children, (n) => n.dataset.key));
  // Reading older messages must not be interrupted by a new one
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
  let mineAdded = false;
  for (const [key, msg] of entries) {
    if (shown.has(key)) continue;
    const node = messageNode(msg);
    node.dataset.key = key;
    list.append(node);
    mineAdded ||= msg.senderId === state.myPeerId;
  }
  if (atEnd || mineAdded) list.scrollTop = list.scrollHeight;
  renderUnread();
}

// My own messages and "Ana joined the room" are not worth a red number
const fromOthers = () => Object.values(state.messages).filter((m) => m && m.type !== "system" && m.senderId !== state.myPeerId);

/** "Ben and Maria": who wrote the last few messages. */
function newestSenders(count) {
  const newest = fromOthers().sort((a, b) => (a.sentAt || 0) - (b.sentAt || 0)).slice(-count);
  const names = [...new Set(newest.map((m) => cleanText(m.senderName, LIMITS.name) || "Guest"))];
  return names.length > 2 ? `${names.length} friends` : names.join(" and ");
}

export function renderUnread() {
  const total = fromOthers().length;
  if (isChatOnScreen()) seen = total;
  const unread = Math.max(0, total - seen);
  for (const badge of document.querySelectorAll("[data-unread]")) {
    badge.textContent = unread > 99 ? "99+" : String(unread);
    badge.classList.toggle("hidden", unread === 0);
  }
  setText("unreadFrom", unread ? `${newestSenders(unread)} wrote` : "No new messages");
}

export function chatOpened() {
  renderUnread();
  $("messagesList").scrollTop = $("messagesList").scrollHeight;
}

export function resetChat() {
  seen = 0;
  state.messages = {};
  $("messagesList").replaceChildren();
  $("chatInput").value = "";
  $("photoLightbox").classList.add("hidden");
  closeCamera();
  renderUnread();
}

/** onOpenSpot(spot): a meeting spot message was tapped. */
export function bindChat(onOpenSpot) {
  openSpot = onOpenSpot;
  $("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("chatInput");
    const text = input.value.trim();
    if (!text || !state.roomCode) return;
    input.value = "";
    sayOrWarn({ type: "text", text }, () => (input.value ||= text));
  });
  document.querySelectorAll("[data-ping]").forEach((b) =>
    b.addEventListener("click", () => sayOrWarn({ type: "text", text: b.dataset.ping }))
  );
  $("photoLightbox").addEventListener("click", () => $("photoLightbox").classList.add("hidden"));
  bindCamera((mediaUrl) => {
    showToast("Sending photo…");
    sayOrWarn({ type: "photo", mediaUrl, text: "Took a live photo" });
  });
}
