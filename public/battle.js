// The two replays of a battle, without the page: what a replay file says about itself, and which ones go together.
// No DOM in here; app.js draws it.

const MODS = 'NF EZ TD HD HR SD DT RX HT NC FL AT SO AP PF'.split(' ');
const STRING_MARK = 0x0b;
/** .NET counts in steps of 100 ns from the year 1. */
const TICKS_TO_1970 = 621355968000000000n;
const TICKS_PER_MS = 10000n;
/** Hit counts, score, combo and whether it was perfect: nothing a battle has to know. */
const RESULT_BYTES = 6 * 2 + 4 + 2 + 1;
const SIDES = 2;

/** Who played which map, when and with which mods: the first bytes of an .osr. Null when it is no replay. */
export function readReplay(buffer) {
  const view = new DataView(buffer);
  let at = 0;
  const skip = (bytes) => { at += bytes; return at - bytes; };
  const string = () => {
    if (view.getUint8(skip(1)) !== STRING_MARK) return '';
    let length = 0;
    for (let shift = 0, part = 0x80; part & 0x80; shift += 7) {
      part = view.getUint8(skip(1));
      length += (part & 0x7f) * 2 ** shift;
    }
    return new TextDecoder().decode(new Uint8Array(buffer, skip(length), length));
  };
  try {
    const mode = view.getUint8(skip(1));
    skip(4);
    const [checksum, player] = [string().toLowerCase(), string()];
    string();
    skip(RESULT_BYTES);
    const mods = view.getInt32(skip(4), true);
    string();
    const playedAt = Number((view.getBigInt64(skip(8), true) - TICKS_TO_1970) / TICKS_PER_MS);
    if (!/^[a-f0-9]{32}$/.test(checksum)) return null;
    return { mode, checksum, player, mods: MODS.filter((_, bit) => mods & (1 << bit)).join(''), playedAt };
  } catch { return null; }
}

/** The same for every render of one play. Null when it is not known when it was played. */
const playOf = ({ checksum, player, playedAt }) => (playedAt ? `${checksum} ${playedAt} ${player}` : null);

/** What is picked for both sides: `{ id }` of a render or `{ file }`, each with player, mods, playedAt and checksum. */
export class Picks {
  constructor() { this.sides = Array(SIDES).fill(null); }

  get full() { return this.sides.every(Boolean); }

  get ready() { return this.full && !this.problem; }

  get map() { return this.sides.find(Boolean)?.checksum ?? null; }

  /** What the page can tell before the server does. */
  get problem() {
    const [first, second] = this.sides;
    if (this.sides.some((pick) => pick && (pick.mode ?? 0) !== 0)) return { code: 'UNSUPPORTED_MODE' };
    return first && second && first.checksum !== second.checksum ? { code: 'BATTLE_OTHER_MAP' } : null;
  }

  /** On `side`, else on the empty one, else in the place of the second. */
  put(pick, side = this.sides.indexOf(null)) { this.sides[side < 0 ? SIDES - 1 : side] = pick; }

  clear(side) { this.sides[side] = null; }

  /** One render of every play whose replay is still there, without the picked ones and other maps. Battles have two players already. */
  offers(items) {
    const seen = new Set(this.sides.filter(Boolean).flatMap((pick) => [pick.id, playOf(pick)]));
    return items.filter((item) => {
      const checksum = item.beatmap?.checksum;
      if (!checksum || !item.player || item.rival || item.filesDeleted || (this.map && checksum !== this.map)) return false;
      const keys = [item.id, playOf({ ...item, checksum })].filter(Boolean);
      if (keys.some((key) => seen.has(key))) return false;
      for (const key of keys) seen.add(key);
      return true;
    });
  }
}
