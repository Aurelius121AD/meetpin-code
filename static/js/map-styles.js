/** How the map looks: street map (light or dark), satellite, and the route lines on top. */
const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

const STREETS_URL = {
  light: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
const STREETS_CREDIT = [
  link("https://openfreemap.org", "OpenFreeMap"),
  link("https://www.openmaptiles.org/", "&copy; OpenMapTiles"),
  link("https://www.openstreetmap.org/copyright", "&copy; OpenStreetMap"),
].join(" ");

const SATELLITE = {
  version: 8,
  sources: {
    "hidpi-satellite": {
      type: "raster",
      tiles: [0, 1, 2, 3].map((n) => `https://mt${n}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&scale=2`),
      tileSize: 256,
      maxzoom: 21,
    },
  },
  layers: [{ id: "sat-base", type: "raster", source: "hidpi-satellite" }],
};

// The free dark map is almost black: these make its roads and names readable. First match wins.
const DARK_PAINT = [
  [/^background$/, { "background-color": "#101b1f" }],
  [/^water$/, { "fill-color": "#0b2b37" }],
  [/^waterway$/, { "line-color": "#0f3a49" }],
  [/^water_name/, { "text-color": "#7fb3c4", "text-halo-color": "#0b2b37" }],
  [/residential|ice_shelf|glacier|pier$/, { "fill-color": "#131f23" }],
  [/wood|park/, { "fill-color": "#13281f" }],
  [/^building/, { "fill-color": "#1a2a2f", "fill-outline-color": "#24383e" }],
  [/^aeroway-area/, { "fill-color": "#172529" }],
  [/^aeroway/, { "line-color": "#2a3d43" }],
  [/^highway_path/, { "line-color": "#23363c" }],
  [/^highway_minor/, { "line-color": "#2c4249" }],
  [/_casing$/, { "line-color": "#16252a" }],
  [/^highway_major/, { "line-color": "#3e5a62" }],
  [/^highway_motorway/, { "line-color": "#56777f" }],
  [/dashline/, { "line-color": "#101b1f" }],
  [/^railway/, { "line-color": "#283b41" }],
  [/^highway_name/, { "text-color": "#9db4b1", "text-halo-color": "#101b1f" }],
  [/^place_/, { "text-color": "#c3d4d1", "text-halo-color": "#101b1f" }],
];

function brightenDark(style) {
  for (const layer of style.layers) {
    const paint = DARK_PAINT.find(([id]) => id.test(layer.id))?.[1];
    for (const [key, color] of Object.entries(paint || {})) {
      // "road_pier" and similar are lines: only recolour what the layer already draws
      if (layer.paint && key in layer.paint) layer.paint[key] = color;
    }
  }
  return style;
}

/** kind: "streets" or "satellite". Returns the arguments for map.setStyle(). */
export function mapStyle(kind, theme) {
  if (kind === "satellite") return [SATELLITE, { diff: false }];
  const options = { diff: false };
  if (theme === "dark") options.transformStyle = (_previous, next) => brightenDark(next);
  return [STREETS_URL[theme], options];
}

export function mapCredit(kind) {
  return kind === "satellite" ? "Satellite &copy; Google" : STREETS_CREDIT;
}

/** Small arrowhead that points along the route, drawn here so no image file is needed. */
function arrowImage(color) {
  const size = 28;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(10, 6);
  ctx.lineTo(18, 14);
  ctx.lineTo(10, 22);
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

/** kind of line: "mine" (the way I chose), "option" (my other ways), "friend", "straight" (no road route). */
export function addRouteLayers(map, kind, theme) {
  if (map.getSource("friend-lines")) return;
  const dark = theme === "dark" && kind !== "satellite";
  const mine = dark ? "#5eead4" : "#1d63e0";
  if (map.hasImage("route-arrow")) map.removeImage("route-arrow");
  map.addImage("route-arrow", arrowImage(dark ? "#06312c" : "#ffffff"), { pixelRatio: 2 });
  map.addSource("friend-lines", { type: "geojson", data: { type: "FeatureCollection", features: [] } });

  const addLine = (id, lineKind, paint) =>
    map.addLayer({
      id,
      type: "line",
      source: "friend-lines",
      filter: ["==", ["get", "kind"], lineKind],
      layout: lineKind === "straight" ? {} : { "line-cap": "round", "line-join": "round" },
      paint,
    });
  addLine("route-option-edge", "option", { "line-color": dark ? "#0b1f24" : "#ffffff", "line-width": 9 });
  addLine("route-option", "option", { "line-color": dark ? "#7f989d" : "#8595a8", "line-width": 5 });
  addLine("route-friend", "friend", { "line-color": ["get", "color"], "line-width": 4, "line-opacity": 0.85 });
  addLine("route-straight", "straight", {
    "line-color": ["get", "color"],
    "line-width": 3.5,
    "line-dasharray": [2, 2],
  });
  addLine("route-mine-edge", "mine", { "line-color": dark ? "#0b1f24" : "#ffffff", "line-width": 12 });
  addLine("route-mine", "mine", { "line-color": mine, "line-width": 7.5 });
  map.addLayer({
    id: "route-mine-arrows",
    type: "symbol",
    source: "friend-lines",
    filter: ["==", ["get", "kind"], "mine"],
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 60,
      "icon-image": "route-arrow",
      "icon-size": 0.55,
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
  });
}
