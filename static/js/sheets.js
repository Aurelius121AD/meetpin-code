/**
 * Panels that slide up over the map. data-clear: the map stays bright and can be moved.
 * data-locked: only its own buttons close it.
 */
const SWIPE_PX = 50;
let openSheet = null;
let returnFocusTo = null;

export function isSheetOpen(id) {
  return openSheet?.id === id;
}

/** Where the open panel ends up, even while it is still sliding, so the map can keep a route clear of it. */
export function openSheetRect() {
  const box = openSheet?.querySelector(".sheet-box");
  if (!box) return null;
  return new DOMRect(box.offsetLeft, box.offsetTop, box.offsetWidth, box.offsetHeight); // its parent fills the screen
}

export function showSheet(id) {
  const sheet = document.getElementById(id);
  if (openSheet === sheet) return;
  if (openSheet) hideSheet();
  returnFocusTo = document.activeElement;
  openSheet = sheet;
  sheet.classList.remove("hidden");
  sheet.querySelector(".sheet-box").focus({ preventScroll: true });
}

export function hideSheet(id = openSheet?.id) {
  if (!openSheet || openSheet.id !== id) return;
  openSheet.classList.add("hidden");
  openSheet = null;
  if (returnFocusTo?.isConnected) returnFocusTo.focus({ preventScroll: true });
}

/** Lets the grip at the top of a panel pull it down and away. */
function bindSwipe(sheet) {
  const box = sheet.querySelector(".sheet-box");
  const grip = sheet.querySelector(".sheet-grip");
  let startY = null;
  const end = (e) => {
    if (startY === null) return;
    const moved = e.clientY - startY;
    startY = null;
    box.style.translate = "";
    if (e.type === "pointerup" && moved > SWIPE_PX) hideSheet(sheet.id);
  };
  grip.addEventListener("pointerdown", (e) => {
    startY = e.clientY;
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener("pointermove", (e) => {
    if (startY !== null) box.style.translate = `0 ${Math.max(0, e.clientY - startY)}px`;
  });
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
}

export function initSheets() {
  for (const sheet of document.querySelectorAll(".sheet")) {
    if ("locked" in sheet.dataset) continue;
    bindSwipe(sheet);
    sheet.addEventListener("click", (e) => {
      if (e.target === sheet || e.target.closest("[data-close]")) hideSheet(sheet.id);
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openSheet && !("locked" in openSheet.dataset)) {
      e.stopPropagation();
      hideSheet();
    }
  }, true);
}
