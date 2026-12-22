/**
 * Map panels: folding and swiping the controls that float over the map, so the
 * map stays visible. Knows nothing about rooms, places or GPS.
 */
const FOLD_MS = 260; // keep in step with .foldable in styles.css
const TAP_SLOP_PX = 6;
const SWIPE_PX = 24;
const DISMISS_PX = 60;

/** Phones, where two open panels would cover the map. */
const smallScreen = window.matchMedia("(max-width: 699px), (max-height: 500px)");

/**
 * Lets `handle` fold `body` away by tap, keyboard or a swipe that follows the finger.
 * openDirection: 1 if dragging down opens it (top panel), -1 if dragging up does.
 */
function makeFoldable({ panel, body, handle, openDirection, onChange }) {
  let open = true;
  let settleTimer = null;
  let drag = null;
  let suppressClick = false;

  const setOpen = (next) => {
    const from = body.getBoundingClientRect().height;
    open = next;
    panel.classList.toggle("folded", !open);
    body.inert = !open;
    handle.setAttribute("aria-expanded", String(open));

    // Heights cannot animate to "auto", so go to a pixel height and release it after
    clearTimeout(settleTimer);
    body.style.transition = "none";
    body.style.overflow = "hidden";
    body.style.height = `${from}px`;
    void body.offsetHeight;
    body.style.transition = "";
    body.style.height = open ? `${body.scrollHeight}px` : "0px";
    settleTimer = setTimeout(() => {
      if (!open) return;
      body.style.height = "";
      body.style.overflow = "";
    }, FOLD_MS + 20);
    onChange?.(open);
  };

  handle.addEventListener("click", () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    setOpen(!open);
  });

  handle.addEventListener("pointerdown", (e) => {
    suppressClick = false;
    drag = { id: e.pointerId, y: e.clientY, height: body.getBoundingClientRect().height, moved: false };
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dy) < TAP_SLOP_PX) return;
      drag.moved = true;
      clearTimeout(settleTimer);
      body.style.transition = "none";
      body.style.overflow = "hidden";
    }
    const height = drag.height + dy * openDirection;
    body.style.height = `${Math.min(body.scrollHeight, Math.max(0, height))}px`;
  });

  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved, y } = drag;
    drag = null;
    if (!moved) return;
    suppressClick = e.type === "pointerup";
    const travel = (e.clientY - y) * openDirection;
    const swiped = e.type === "pointerup" && Math.abs(travel) > SWIPE_PX;
    setOpen(swiped ? travel > 0 : open);
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);

  return { setOpen, isOpen: () => open };
}

/** Swipe left on a touch screen to throw the card away. */
function makeDismissible(card, onDismiss) {
  let start = null;
  let dragging = false;

  const reset = () => {
    start = null;
    dragging = false;
    card.classList.remove("dragging");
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
      card.classList.add("dragging");
      card.setPointerCapture(e.pointerId);
    }
    const shift = Math.min(0, dx);
    card.style.transform = `translate3d(${shift}px, 0, 0)`;
    card.style.opacity = String(Math.max(0.2, 1 + shift / 220));
  });
  card.addEventListener("pointerup", (e) => {
    const dismissed = dragging && start && e.clientX - start.x < -DISMISS_PX;
    reset();
    if (dismissed) onDismiss();
  });
  card.addEventListener("pointercancel", reset);
}

export function createMapPanels() {
  const byId = (id) => document.getElementById(id);
  const roomApp = byId("roomApp");
  const card = byId("streetViewCard");
  const cardFoldBtn = byId("svFoldBtn");
  const fullMapBtn = byId("fullMapBtn");

  const setCardFolded = (folded) => {
    card.classList.toggle("folded", folded);
    cardFoldBtn.setAttribute("aria-expanded", String(!folded));
    cardFoldBtn.setAttribute("aria-label", folded ? "Show preview picture" : "Hide preview picture");
    if (!folded && smallScreen.matches && sheet.isOpen()) sheet.setOpen(false);
  };

  const sheet = makeFoldable({
    panel: byId("mapSheet"),
    body: byId("mapSheetBody"),
    handle: byId("mapSheetHandle"),
    openDirection: -1,
    onChange: (open) => {
      byId("mapSheetToggleText").textContent = open ? "Hide ▾" : "Show ▴";
      if (open && smallScreen.matches) setCardFolded(true);
    },
  });

  const top = makeFoldable({
    panel: byId("mapTop"),
    body: byId("mapTopBody"),
    handle: byId("mapTopHandle"),
    openDirection: 1,
    onChange: (open) => {
      byId("mapTopToggleText").textContent = open ? "Hide ▴" : "Search & map options ▾";
      if (open) setTimeout(() => panelsCollide() && sheet.setOpen(false), FOLD_MS + 40);
    },
  });

  /** On small screens the two stacks can meet in the middle once routes and people fill the panel. */
  const panelsCollide = () => {
    const a = byId("mapTop").getBoundingClientRect();
    const b = byId("mapBottom").getBoundingClientRect();
    return a.height > 0 && a.bottom > b.top && a.left < b.right && b.left < a.right;
  };
  new ResizeObserver(() => {
    if (top.isOpen() && sheet.isOpen() && !isFull() && panelsCollide()) top.setOpen(false);
  }).observe(byId("mapBottom"));

  const isFull = () => roomApp.classList.contains("full-map");

  /** Hides every control but the way back, and the browser's own bars where it lets us. */
  const setFullMap = (full) => {
    if (isFull() === full) return;
    roomApp.classList.toggle("full-map", full);
    fullMapBtn.setAttribute("aria-pressed", String(full));
    const label = full ? "Exit full screen" : "Full screen map";
    fullMapBtn.setAttribute("aria-label", label);
    fullMapBtn.title = label;
    if (full) {
      hideCard();
      enterBrowserFullscreen();
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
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

  const hideCard = () => card.classList.add("hidden");

  cardFoldBtn.addEventListener("click", () => setCardFolded(!card.classList.contains("folded")));
  fullMapBtn.addEventListener("click", () => setFullMap(!isFull()));
  // Leaving the browser's full screen (Android back, Esc) brings the controls back too
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) setFullMap(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setFullMap(false);
  });
  makeDismissible(card, hideCard);

  return {
    showCard() {
      if (isFull()) return; // a stray tap must not cover the clean map
      card.classList.remove("hidden");
      setCardFolded(false);
    },
    hideCard,
    foldCard: () => setCardFolded(true),
    /** Back to everything visible, for the next room. */
    reset() {
      setFullMap(false);
      hideCard();
      top.setOpen(true);
      sheet.setOpen(true);
    },
  };
}
