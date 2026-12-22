/**
 * What floats over the map: the small panel, the page with every button, the
 * place card and full screen. Knows nothing about rooms, places or GPS.
 */
import { isSimple, onModeChange } from "./mode.js?v=22";
import { hideSheet } from "./sheets.js?v=22";

const TAP_SLOP_PX = 6;
const SWIPE_PX = 24;
const DISMISS_PX = 60;
const byId = (id) => document.getElementById(id);

/** Screens where the buttons stay open at the side. Keep in step with layout.css. */
const wide = window.matchMedia("(min-width: 900px) and (min-height: 501px)");
const isWide = () => wide.matches && !isSimple();

/** Swipe left on a touch screen to throw the card away. */
function makeDismissible(card, onDismiss) {
  let start = null;
  let dragging = false;
  const reset = () => {
    start = null;
    dragging = false;
    card.style.transform = "";
    card.style.opacity = "";
  };
  card.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse") start = { x: e.clientX, y: e.clientY };
  });
  card.addEventListener("pointermove", (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    if (!dragging) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
      dragging = true;
      card.setPointerCapture(e.pointerId);
    }
    const shift = Math.min(0, dx);
    card.style.transform = `translate3d(${shift}px, 0, 0)`;
    card.style.opacity = String(Math.max(0.2, 1 + shift / 220));
  });
  card.addEventListener("pointerup", (e) => {
    const dismissed = dragging && e.clientX - start.x < -DISMISS_PX;
    reset();
    if (dismissed) onDismiss();
  });
  card.addEventListener("pointercancel", reset);
}

/** Tap or swipe up: every button. Swipe down: fold the panel to one line. */
function bindPeek(peek, head, openMore) {
  let startY = null;
  let swiped = false;
  head.addEventListener("pointerdown", (e) => {
    startY = e.clientY;
    swiped = false;
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", (e) => {
    if (startY === null) return;
    const dy = e.clientY - startY;
    if (Math.abs(dy) > TAP_SLOP_PX) peek.style.translate = `0 ${Math.max(-26, Math.min(40, dy / 2))}px`;
  });
  const end = (e) => {
    if (startY === null) return;
    const dy = e.clientY - startY;
    startY = null;
    peek.style.translate = "";
    swiped = e.type === "pointerup" && Math.abs(dy) > SWIPE_PX;
    if (!swiped) return;
    if (dy > 0) peek.classList.add("folded");
    else if (peek.classList.contains("folded")) peek.classList.remove("folded");
    else openMore();
  };
  head.addEventListener("pointerup", end);
  head.addEventListener("pointercancel", end);
  head.addEventListener("click", () => {
    if (!swiped) openMore();
    swiped = false;
  });
}

/** onCardChange(): the place card was shown or hidden. */
export function createMapPanels({ onCardChange }) {
  const roomApp = byId("roomApp");
  const roomMain = byId("roomMain");
  const more = byId("morePage");
  const card = byId("placeCard");
  const peek = byId("peek");

  const openMore = () => {
    if (isWide()) return;
    hideSheet();
    more.classList.add("open");
    more.scrollTop = 0;
    roomMain.inert = true;
    byId("peekHead").setAttribute("aria-expanded", "true");
    more.focus({ preventScroll: true });
  };
  const closeMore = () => {
    if (!more.classList.contains("open")) return;
    more.classList.remove("open");
    roomMain.inert = false;
    byId("peekHead").setAttribute("aria-expanded", "false");
  };

  const isFull = () => roomApp.classList.contains("full-map");
  /** Hides every control but the way back, and the browser's own bars where it lets us. */
  const setFullMap = (full) => {
    if (isFull() === full) return;
    if (full) {
      closeMore();
      hideSheet();
      hideCard();
    }
    roomApp.classList.toggle("full-map", full);
    if (full) enterBrowserFullscreen();
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  // iPhones have no full screen for web pages: there only MeetPin's own controls hide
  const enterBrowserFullscreen = async () => {
    try {
      await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
      if (!isFull() && document.fullscreenElement) await document.exitFullscreen();
    } catch {
      // refused by the browser: the controls are hidden all the same
    }
  };

  const hideCard = () => {
    card.classList.add("hidden");
    onCardChange();
  };

  /** Phones search on the map, wide screens in the side column. */
  const placeSearch = () => {
    byId(isWide() ? "searchSlotSide" : "searchSlotMap").append(byId("searchWrap"));
    if (isWide()) closeMore();
  };
  wide.addEventListener("change", placeSearch);
  onModeChange(placeSearch);
  placeSearch();

  bindPeek(peek, byId("peekHead"), openMore);
  makeDismissible(card, hideCard);
  byId("placeCloseBtn").addEventListener("click", hideCard);
  byId("closeMoreBtn").addEventListener("click", closeMore);
  byId("exitFullBtn").addEventListener("click", () => setFullMap(false));
  document.querySelectorAll("[data-more]").forEach((b) => b.addEventListener("click", openMore));
  // Leaving the browser's full screen (Android back, Esc) brings the controls back too
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) setFullMap(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    closeMore();
    setFullMap(false);
  });

  return {
    closeMore,
    setFullMap,
    isFull,
    showCard() {
      if (isFull()) return; // a stray tap must not cover the clean map
      card.classList.remove("hidden");
      onCardChange();
    },
    hideCard,
    /** Back to everything visible, for the next room. */
    reset() {
      setFullMap(false);
      closeMore();
      hideSheet();
      hideCard();
      peek.classList.remove("folded");
    },
  };
}
