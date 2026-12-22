/** The list under the search box. Rows that stay glide to their new place, new ones fade in, old ones fade away. */
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

function makeRow(row) {
  const node = document.createElement(row.onClick ? "button" : "div");
  if (row.onClick) node.type = "button";
  node.dataset.key = row.key;
  node.append(...["strong", "span", "small"].map((tag) => document.createElement(tag)));
  return node;
}

function fill(node, row) {
  node.className = `search-item${row.action ? " action" : ""}${row.waiting ? " waiting" : ""}`;
  const [title, distance, subtitle] = node.children;
  title.textContent = row.title;
  distance.textContent = row.distance || "";
  subtitle.textContent = row.subtitle || "";
  node.onclick = row.onClick || null;
}

/** Leaves a fading copy where the row was, which nothing can tap. */
function leaveGhost(list, node, top) {
  const ghost = node.cloneNode(true);
  ghost.removeAttribute("data-key");
  ghost.classList.add("ghost");
  ghost.inert = true;
  ghost.style.top = `${top}px`;
  list.append(ghost);
  ghost.animate({ opacity: [0.7, 0] }, { duration: 130, easing: "ease-out" }).finished.then(
    () => ghost.remove(),
    () => ghost.remove()
  );
}

/** rows: [{ key, title, subtitle, distance, onClick, action, waiting }] */
export function showRows(list, rows) {
  list.querySelectorAll(".ghost").forEach((ghost) => ghost.remove());
  const old = new Map([...list.children].map((node) => [node.dataset.key, node]));
  const moves = !calm.matches && list.checkVisibility() && !list.classList.contains("hidden");
  const tops = new Map(moves ? [...old].map(([key, node]) => [key, node.offsetTop]) : []);

  const seen = new Set();
  const nodes = [];
  for (const row of rows) {
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    const node = old.get(row.key) || makeRow(row);
    fill(node, row);
    nodes.push(node);
  }
  const same = nodes.length === old.size && nodes.every((node, i) => node === list.children[i]);
  if (same) return;
  list.replaceChildren(...nodes);
  if (calm.matches) return;

  let fresh = 0;
  for (const node of nodes) {
    const before = tops.get(node.dataset.key);
    if (before === undefined) {
      const delay = Math.min(fresh++, 6) * 22;
      node.animate({ opacity: [0, 1], translate: ["0 8px", "0 0"] }, { duration: 200, delay, easing: EASE, fill: "backwards" });
    } else if (before !== node.offsetTop) {
      node.animate({ translate: [`0 ${before - node.offsetTop}px`, "0 0"] }, { duration: 240, easing: EASE });
    }
  }
  if (moves) for (const [key, node] of old) if (!seen.has(key)) leaveGhost(list, node, tops.get(key));
}
