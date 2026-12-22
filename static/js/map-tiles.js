/** Reads the names of places out of a vector map tile (Mapbox Vector Tile format). */
const text = new TextDecoder();

function reader(bytes) {
  let at = 0;
  const number = () => {
    let value = 0;
    let scale = 1;
    let byte;
    do {
      byte = bytes[at++];
      value += (byte & 127) * scale;
      scale *= 128;
    } while (byte & 128);
    return value;
  };
  const block = () => {
    const length = number();
    at += length;
    return bytes.subarray(at - length, at);
  };
  return {
    more: () => at < bytes.length,
    number,
    block,
    numbers() {
      const inside = reader(block());
      const list = [];
      while (inside.more()) list.push(inside.number());
      return list;
    },
    skip(type) {
      if (type === 0) number();
      else if (type === 1) at += 8;
      else if (type === 2) block();
      else if (type === 5) at += 4;
      else throw new Error("Unreadable map tile");
    },
  };
}

/** Calls each[field](reader) for the fields it knows and skips the others. */
function readFields(bytes, each) {
  const r = reader(bytes);
  while (r.more()) {
    const key = r.number();
    const field = Math.floor(key / 8);
    if (each[field]) each[field](r);
    else r.skip(key & 7);
  }
}

const signed = (n) => (n >>> 1) ^ -(n & 1);

/** Returns [{ layer, tags, x, y }] for the points of these layers; x and y go from 0 to 1 across the tile. */
export function readPoints(bytes, layers) {
  const points = [];
  readFields(bytes, {
    3: (tile) => {
      let layer = "";
      let extent = 4096;
      const keys = [];
      const values = [];
      const features = [];
      readFields(tile.block(), {
        1: (r) => (layer = text.decode(r.block())),
        2: (r) => features.push(r.block()),
        3: (r) => keys.push(text.decode(r.block())),
        4: (r) => {
          let value = null; // only text matters here
          readFields(r.block(), { 1: (v) => (value = text.decode(v.block())) });
          values.push(value);
        },
        5: (r) => (extent = r.number()),
      });
      if (!layers.includes(layer)) return;
      for (const feature of features) {
        let pairs = [];
        let shape = [];
        readFields(feature, { 2: (r) => (pairs = r.numbers()), 4: (r) => (shape = r.numbers()) });
        const x = signed(shape[1]) / extent;
        const y = signed(shape[2]) / extent;
        // Tiles repeat what is just outside their edge
        if (!(x >= 0 && x < 1 && y >= 0 && y < 1)) continue;
        const tags = {};
        for (let i = 0; i < pairs.length; i += 2) tags[keys[pairs[i]]] = values[pairs[i + 1]];
        points.push({ layer, tags, x, y });
      }
    },
  });
  return points;
}
