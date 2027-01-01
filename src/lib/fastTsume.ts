import { Color, Move } from '../types';

// Piece IDs (1..14). Positive = Black (先手), Negative = White (後手), 0 = Empty.
const EMPTY = 0;
const FU = 1;
const KY = 2;
const KE = 3;
const GI = 4;
const KI = 5;
const KA = 6;
const HI = 7;
const OU = 8;
const TO = 9;
const NY = 10;
const NK = 11;
const NG = 12;
const UM = 13;
const RY = 14;

const DROP_FROM = 127;

const BASE_KIND = new Int8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 6, 7]);
const PROMOTE_KIND = new Int8Array([0, 9, 10, 11, 12, 0, 13, 14, 0, 0, 0, 0, 0, 0, 0]);
const IS_PROMOTED = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);

const KIND_TO_ID: Record<string, number> = {
  FU, KY, KE, GI, KI, KA, HI, OU, GY: OU, TO, NY, NK, NG, UM, RY,
};
const ID_TO_KIND = ['', 'FU', 'KY', 'KE', 'GI', 'KI', 'KA', 'HI', 'OU', 'TO', 'NY', 'NK', 'NG', 'UM', 'RY'];

const PIECE_VALUES = new Int16Array([0, 1, 3, 4, 6, 7, 10, 12, 1000, 7, 7, 7, 7, 12, 14]);
// Drop preference order (cheapest first for interpositions / futility)
const DROP_ORDER_WHITE = [FU, KY, KE, GI, KI, KA, HI];
const DROP_ORDER_BLACK = [KI, GI, HI, KA, KY, KE, FU];

// 8 Directions: 0:N, 1:S, 2:E(-x), 3:W(+x), 4:NE, 5:NW, 6:SE, 7:SW
const DX = [0, 0, -1, 1, -1, 1, -1, 1];
const DY = [-1, 1, 0, 0, -1, -1, 1, 1];

// Precomputed ray squares for each square (81) and direction (8)
const RAYS: Int8Array[][] = Array.from({ length: 81 }, () => new Array(8));
// Precomputed direction between sq1 and sq2 (-1 if not aligned)
const DIR_BETWEEN = new Int8Array(81 * 81);
// Precomputed squares strictly between sq1 and sq2
const BETWEEN_SQ: Int8Array[][] = Array.from({ length: 81 }, () => new Array(81));
// Precomputed step targets for [colorIdx(0=B,1=W)][pieceId(1..14)][sq(0..80)]
const STEP_MOVES: Int8Array[][][] = [
  Array.from({ length: 15 }, () => new Array(81)),
  Array.from({ length: 15 }, () => new Array(81)),
];
// Precomputed knight attacker squares for a king at sq: [attackerColorIdx][sq]
const KNIGHT_ATTACKERS: Int8Array[][] = [new Array(81), new Array(81)];
// Precomputed board mask (bit or flag) for promotion zones
const IS_BLACK_PROMO_Y = new Uint8Array([1, 1, 1, 0, 0, 0, 0, 0, 0]);
const IS_WHITE_PROMO_Y = new Uint8Array([0, 0, 0, 0, 0, 0, 1, 1, 1]);
// Can a sliding piece of given kind slide in direction d? (from attacker toward target, or vice versa - symmetric for HI/KA/RY/UM)
// For KY: Black KY slides N (dy=-1, moves up toward smaller y), so looking FROM target we check dir 1 (S).
// For White KY: White KY slides S (dy=+1, moves down toward larger y), so looking FROM target we check dir 0 (N).

const EMPTY_I8 = new Int8Array(0);

(function initTables() {
  DIR_BETWEEN.fill(-1);

  for (let sq = 0; sq < 81; sq++) {
    const x = sq % 9;
    const y = (sq / 9) | 0;

    for (let d = 0; d < 8; d++) {
      const list: number[] = [];
      let nx = x + DX[d];
      let ny = y + DY[d];
      while (nx >= 0 && nx < 9 && ny >= 0 && ny < 9) {
        list.push(ny * 9 + nx);
        nx += DX[d];
        ny += DY[d];
      }
      RAYS[sq][d] = list.length > 0 ? Int8Array.from(list) : EMPTY_I8;
    }

    // Knight attackers (where a knight must stand to attack sq)
    const bKnights: number[] = [];
    const wKnights: number[] = [];
    if (y + 2 < 9) {
      if (x - 1 >= 0) bKnights.push((y + 2) * 9 + (x - 1));
      if (x + 1 < 9) bKnights.push((y + 2) * 9 + (x + 1));
    }
    if (y - 2 >= 0) {
      if (x - 1 >= 0) wKnights.push((y - 2) * 9 + (x - 1));
      if (x + 1 < 9) wKnights.push((y - 2) * 9 + (x + 1));
    }
    KNIGHT_ATTACKERS[0][sq] = bKnights.length ? Int8Array.from(bKnights) : EMPTY_I8;
    KNIGHT_ATTACKERS[1][sq] = wKnights.length ? Int8Array.from(wKnights) : EMPTY_I8;

    for (let c = 0; c < 2; c++) {
      const fwd = c === 0 ? -1 : 1; // Black moves -y, White moves +y
      for (let p = 1; p <= 14; p++) {
        const targets: number[] = [];
        const add = (tx: number, ty: number) => {
          if (tx >= 0 && tx < 9 && ty >= 0 && ty < 9) targets.push(ty * 9 + tx);
        };
        if (p === FU) {
          add(x, y + fwd);
        } else if (p === KE) {
          add(x - 1, y + 2 * fwd);
          add(x + 1, y + 2 * fwd);
        } else if (p === GI) {
          add(x - 1, y + fwd);
          add(x, y + fwd);
          add(x + 1, y + fwd);
          add(x - 1, y - fwd);
          add(x + 1, y - fwd);
        } else if (p === KI || p === TO || p === NY || p === NK || p === NG) {
          add(x - 1, y + fwd);
          add(x, y + fwd);
          add(x + 1, y + fwd);
          add(x - 1, y);
          add(x + 1, y);
          add(x, y - fwd);
        } else if (p === OU) {
          for (let d = 0; d < 8; d++) add(x + DX[d], y + DY[d]);
        } else if (p === UM) {
          add(x, y - 1);
          add(x, y + 1);
          add(x - 1, y);
          add(x + 1, y);
        } else if (p === RY) {
          add(x - 1, y - 1);
          add(x + 1, y - 1);
          add(x - 1, y + 1);
          add(x + 1, y + 1);
        }
        STEP_MOVES[c][p][sq] = targets.length ? Int8Array.from(targets) : EMPTY_I8;
      }
    }
  }

  for (let sq1 = 0; sq1 < 81; sq1++) {
    const x1 = sq1 % 9;
    const y1 = (sq1 / 9) | 0;
    for (let sq2 = 0; sq2 < 81; sq2++) {
      if (sq1 === sq2) {
        BETWEEN_SQ[sq1][sq2] = EMPTY_I8;
        continue;
      }
      const x2 = sq2 % 9;
      const y2 = (sq2 / 9) | 0;
      const dx = x2 - x1;
      const dy = y2 - y1;
      let dir = -1;
      if (dx === 0) dir = dy < 0 ? 0 : 1;
      else if (dy === 0) dir = dx < 0 ? 2 : 3;
      else if (Math.abs(dx) === Math.abs(dy)) {
        if (dx < 0 && dy < 0) dir = 4;
        else if (dx > 0 && dy < 0) dir = 5;
        else if (dx < 0 && dy > 0) dir = 6;
        else dir = 7;
      }
      if (dir !== -1) {
        DIR_BETWEEN[sq1 * 81 + sq2] = dir;
        const between: number[] = [];
        let nx = x1 + DX[dir];
        let ny = y1 + DY[dir];
        while (nx !== x2 || ny !== y2) {
          between.push(ny * 9 + nx);
          nx += DX[dir];
          ny += DY[dir];
        }
        BETWEEN_SQ[sq1][sq2] = between.length ? Int8Array.from(between) : EMPTY_I8;
      } else {
        BETWEEN_SQ[sq1][sq2] = EMPTY_I8;
      }
    }
  }
})();

// Deterministic Zobrist hashing (2x32-bit for virtually zero collision)
const Z_BOARD_HI = new Int32Array(29 * 81); // index = (piece + 14) * 81 + sq
const Z_BOARD_LO = new Int32Array(29 * 81);
const Z_HAND_HI = new Int32Array(2 * 8 * 19); // [color][piece(1..7)][count(0..18)]
const Z_HAND_LO = new Int32Array(2 * 8 * 19);
let Z_TURN_HI = 0;
let Z_TURN_LO = 0;

(function initZobrist() {
  let seed = 0x9e3779b9;
  const nextRand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed | 0;
  };
  for (let i = 0; i < Z_BOARD_HI.length; i++) {
    Z_BOARD_HI[i] = nextRand();
    Z_BOARD_LO[i] = nextRand();
  }
  for (let i = 0; i < Z_HAND_HI.length; i++) {
    Z_HAND_HI[i] = nextRand();
    Z_HAND_LO[i] = nextRand();
  }
  Z_TURN_HI = nextRand();
  Z_TURN_LO = nextRand();
})();

// Move packing:
// bits 0..6: from (0..80, or 127 for drop)
// bits 7..13: to (0..80)
// bits 14..17: piece (1..14)
// bit 18: promote (0 or 1)
function packMove(from: number, to: number, piece: number, promote: number): number {
  return from | (to << 7) | (piece << 14) | (promote << 18);
}
function mvFrom(mv: number): number { return mv & 127; }
function mvTo(mv: number): number { return (mv >> 7) & 127; }
function mvPiece(mv: number): number { return (mv >> 14) & 15; }
function mvPromote(mv: number): number { return (mv >> 18) & 1; }

function unpackMove(mv: number): Move {
  const from = mvFrom(mv);
  const to = mvTo(mv);
  const tx = (to % 9) + 1;
  const ty = ((to / 9) | 0) + 1;
  if (from === DROP_FROM) {
    return { to: { x: tx, y: ty }, piece: ID_TO_KIND[mvPiece(mv)] };
  }
  const fx = (from % 9) + 1;
  const fy = ((from / 9) | 0) + 1;
  return { from: { x: fx, y: fy }, to: { x: tx, y: ty }, promote: mvPromote(mv) === 1 };
}

function samePackedMove(packed: number, m: Move): boolean {
  const from = mvFrom(packed);
  const to = mvTo(packed);
  const tx = (to % 9) + 1;
  const ty = ((to / 9) | 0) + 1;
  if (tx !== m.to.x || ty !== m.to.y) return false;
  if (from === DROP_FROM) {
    return !m.from && m.piece === ID_TO_KIND[mvPiece(packed)];
  }
  if (!m.from) return false;
  const fx = (from % 9) + 1;
  const fy = ((from / 9) | 0) + 1;
  return fx === m.from.x && fy === m.from.y && Boolean(mvPromote(packed)) === Boolean(m.promote);
}

// Fast position state with undo stack
const MAX_PLY = 32;
const TT_SIZE = 1 << 18; // 262,144 entries
const TT_MASK = TT_SIZE - 1;

// Shared TT typed arrays (cleared per top-level search to keep memory zero-GC and fast)
const ttKeyHi = new Int32Array(TT_SIZE);
const ttKeyLo = new Int32Array(TT_SIZE);
const ttMateDepth = new Int8Array(TT_SIZE); // 0 = unknown, else <= this many plies Black mates
const ttNoMateDepth = new Int8Array(TT_SIZE); // -1 = unknown, else <= this many plies Black fails to mate
const ttBestMove = new Int32Array(TT_SIZE); // killer/hash move
const ttGen = new Uint16Array(TT_SIZE);
let currentTTGen = 1;

function nextTTGen() {
  currentTTGen++;
  if (currentTTGen >= 65000) {
    ttGen.fill(0);
    currentTTGen = 1;
  }
}

class FastBoard {
  board = new Int8Array(81);
  handB = new Int8Array(8);
  handW = new Int8Array(8);
  pawnFileB = new Int8Array(9);
  pawnFileW = new Int8Array(9);
  kingB = -1;
  kingW = -1;
  hashHi = 0;
  hashLo = 0;

  // Undo stacks
  uCaptured = new Int8Array(MAX_PLY);
  uFromPiece = new Int8Array(MAX_PLY);
  uKingB = new Int8Array(MAX_PLY);
  uKingW = new Int8Array(MAX_PLY);
  uHashHi = new Int32Array(MAX_PLY);
  uHashLo = new Int32Array(MAX_PLY);
  pathHi = new Int32Array(MAX_PLY);
  pathLo = new Int32Array(MAX_PLY);

  loadFromShogi(shogiObj: any, isBlackTurn: boolean) {
    this.board.fill(0);
    this.handB.fill(0);
    this.handW.fill(0);
    this.pawnFileB.fill(0);
    this.pawnFileW.fill(0);
    this.kingB = -1;
    this.kingW = -1;
    this.hashHi = 0;
    this.hashLo = 0;

    for (let x = 1; x <= 9; x++) {
      for (let y = 1; y <= 9; y++) {
        const p = shogiObj.get(x, y);
        if (p) {
          const id = KIND_TO_ID[p.kind];
          if (!id) continue;
          const sq = (y - 1) * 9 + (x - 1);
          const signed = p.color === Color.Black ? id : -id;
          this.board[sq] = signed;
          const zi = (signed + 14) * 81 + sq;
          this.hashHi ^= Z_BOARD_HI[zi];
          this.hashLo ^= Z_BOARD_LO[zi];
          if (id === OU) {
            if (p.color === Color.Black) this.kingB = sq;
            else this.kingW = sq;
          } else if (id === FU) {
            if (p.color === Color.Black) this.pawnFileB[x - 1]++;
            else this.pawnFileW[x - 1]++;
          }
        }
      }
    }

    const hsB = shogiObj.getHandsSummary(Color.Black);
    if (hsB) {
      for (let id = 1; id <= 7; id++) {
        const cnt = hsB[ID_TO_KIND[id]] || 0;
        this.handB[id] = cnt;
        const zi = (id * 19) + Math.min(cnt, 18);
        this.hashHi ^= Z_HAND_HI[zi];
        this.hashLo ^= Z_HAND_LO[zi];
      }
    }
    const hsW = shogiObj.getHandsSummary(Color.White);
    if (hsW) {
      for (let id = 1; id <= 7; id++) {
        const cnt = hsW[ID_TO_KIND[id]] || 0;
        this.handW[id] = cnt;
        const zi = 152 + (id * 19) + Math.min(cnt, 18);
        this.hashHi ^= Z_HAND_HI[zi];
        this.hashLo ^= Z_HAND_LO[zi];
      }
    }
    if (!isBlackTurn) {
      this.hashHi ^= Z_TURN_HI;
      this.hashLo ^= Z_TURN_LO;
    }
  }

  loadFromSFEN(sfen: string): boolean {
    const parts = sfen.trim().split(/\s+/);
    if (parts.length < 3) return false;
    this.board.fill(0);
    this.handB.fill(0);
    this.handW.fill(0);
    this.pawnFileB.fill(0);
    this.pawnFileW.fill(0);
    this.kingB = -1;
    this.kingW = -1;
    this.hashHi = 0;
    this.hashLo = 0;

    const SFEN_MAP: Record<string, number> = {
      P: FU, L: KY, N: KE, S: GI, G: KI, B: KA, R: HI, K: OU,
    };

    const ranks = parts[0].split('/');
    if (ranks.length !== 9) return false;
    for (let y = 0; y < 9; y++) {
      let col = 0; // SFEN starts from file 9 (x0=8) down to file 1 (x0=0)
      const rank = ranks[y];
      let promoteNext = false;
      for (let i = 0; i < rank.length; i++) {
        const ch = rank[i];
        if (ch === '+') {
          promoteNext = true;
          continue;
        }
        if (ch >= '1' && ch <= '9') {
          col += ch.charCodeAt(0) - 48;
          promoteNext = false;
          continue;
        }
        const upper = ch.toUpperCase();
        let id = SFEN_MAP[upper];
        if (!id) return false;
        if (promoteNext) {
          id = PROMOTE_KIND[id] || id;
          promoteNext = false;
        }
        const isBlack = ch === upper;
        const x0 = 8 - col;
        const sq = y * 9 + x0;
        const signed = isBlack ? id : -id;
        this.board[sq] = signed;
        const zi = (signed + 14) * 81 + sq;
        this.hashHi ^= Z_BOARD_HI[zi];
        this.hashLo ^= Z_BOARD_LO[zi];
        if (id === OU) {
          if (isBlack) this.kingB = sq;
          else this.kingW = sq;
        } else if (id === FU) {
          if (isBlack) this.pawnFileB[x0]++;
          else this.pawnFileW[x0]++;
        }
        col++;
      }
    }

    const handStr = parts[2];
    if (handStr && handStr !== '-') {
      let count = 0;
      for (let i = 0; i < handStr.length; i++) {
        const ch = handStr[i];
        if (ch >= '0' && ch <= '9') {
          count = count * 10 + (ch.charCodeAt(0) - 48);
          continue;
        }
        const upper = ch.toUpperCase();
        const id = SFEN_MAP[upper];
        if (id && id <= 7) {
          const cnt = count > 0 ? count : 1;
          if (ch === upper) this.handB[id] += cnt;
          else this.handW[id] += cnt;
        }
        count = 0;
      }
    }

    for (let id = 1; id <= 7; id++) {
      const ziB = (id * 19) + Math.min(this.handB[id], 18);
      this.hashHi ^= Z_HAND_HI[ziB];
      this.hashLo ^= Z_HAND_LO[ziB];
      const ziW = 152 + (id * 19) + Math.min(this.handW[id], 18);
      this.hashHi ^= Z_HAND_HI[ziW];
      this.hashLo ^= Z_HAND_LO[ziW];
    }

    const isBlackTurn = parts[1] !== 'w';
    if (!isBlackTurn) {
      this.hashHi ^= Z_TURN_HI;
      this.hashLo ^= Z_TURN_LO;
    }
    return true;
  }

  private toggleHandHash(isBlack: boolean, baseId: number, oldCnt: number, newCnt: number) {
    const offset = isBlack ? 0 : 152;
    const i1 = offset + baseId * 19 + Math.min(oldCnt, 18);
    const i2 = offset + baseId * 19 + Math.min(newCnt, 18);
    this.hashHi ^= Z_HAND_HI[i1] ^ Z_HAND_HI[i2];
    this.hashLo ^= Z_HAND_LO[i1] ^ Z_HAND_LO[i2];
  }

  makeMove(mv: number, isBlack: boolean, ply: number) {
    this.pathHi[ply] = this.hashHi;
    this.pathLo[ply] = this.hashLo;
    this.uHashHi[ply] = this.hashHi;
    this.uHashLo[ply] = this.hashLo;
    this.uKingB[ply] = this.kingB;
    this.uKingW[ply] = this.kingW;

    const from = mvFrom(mv);
    const to = mvTo(mv);
    const promote = mvPromote(mv);

    if (from === DROP_FROM) {
      const piece = mvPiece(mv);
      this.uCaptured[ply] = 0;
      this.uFromPiece[ply] = 0;
      const signed = isBlack ? piece : -piece;
      this.board[to] = signed;
      const zi = (signed + 14) * 81 + to;
      this.hashHi ^= Z_BOARD_HI[zi];
      this.hashLo ^= Z_BOARD_LO[zi];

      if (isBlack) {
        const oldCnt = this.handB[piece];
        this.handB[piece] = oldCnt - 1;
        this.toggleHandHash(true, piece, oldCnt, oldCnt - 1);
        if (piece === FU) this.pawnFileB[to % 9]++;
      } else {
        const oldCnt = this.handW[piece];
        this.handW[piece] = oldCnt - 1;
        this.toggleHandHash(false, piece, oldCnt, oldCnt - 1);
        if (piece === FU) this.pawnFileW[to % 9]++;
      }
    } else {
      const movingSigned = this.board[from];
      const movingKind = movingSigned > 0 ? movingSigned : -movingSigned;
      const capturedSigned = this.board[to];
      this.uFromPiece[ply] = movingSigned;
      this.uCaptured[ply] = capturedSigned;

      // Remove from origin
      const ziFrom = (movingSigned + 14) * 81 + from;
      this.hashHi ^= Z_BOARD_HI[ziFrom];
      this.hashLo ^= Z_BOARD_LO[ziFrom];
      this.board[from] = EMPTY;

      // Handle capture
      if (capturedSigned !== EMPTY) {
        const ziCap = (capturedSigned + 14) * 81 + to;
        this.hashHi ^= Z_BOARD_HI[ziCap];
        this.hashLo ^= Z_BOARD_LO[ziCap];
        const capKind = capturedSigned > 0 ? capturedSigned : -capturedSigned;
        const capBase = BASE_KIND[capKind];
        if (capKind === FU) {
          if (capturedSigned > 0) this.pawnFileB[to % 9]--;
          else this.pawnFileW[to % 9]--;
        }
        if (capBase >= 1 && capBase <= 7) {
          if (isBlack) {
            const oldCnt = this.handB[capBase];
            this.handB[capBase] = oldCnt + 1;
            this.toggleHandHash(true, capBase, oldCnt, oldCnt + 1);
          } else {
            const oldCnt = this.handW[capBase];
            this.handW[capBase] = oldCnt + 1;
            this.toggleHandHash(false, capBase, oldCnt, oldCnt + 1);
          }
        }
      }

      // Place at destination
      const newKind = promote ? PROMOTE_KIND[movingKind] : movingKind;
      const newSigned = isBlack ? newKind : -newKind;
      this.board[to] = newSigned;
      const ziTo = (newSigned + 14) * 81 + to;
      this.hashHi ^= Z_BOARD_HI[ziTo];
      this.hashLo ^= Z_BOARD_LO[ziTo];

      if (movingKind === FU && promote) {
        if (isBlack) this.pawnFileB[to % 9]--;
        else this.pawnFileW[to % 9]--;
      } else if (movingKind === OU) {
        if (isBlack) this.kingB = to;
        else this.kingW = to;
      }
    }

    this.hashHi ^= Z_TURN_HI;
    this.hashLo ^= Z_TURN_LO;
  }

  unmakeMove(mv: number, isBlack: boolean, ply: number) {
    const from = mvFrom(mv);
    const to = mvTo(mv);
    const promote = mvPromote(mv);

    if (from === DROP_FROM) {
      const piece = mvPiece(mv);
      this.board[to] = EMPTY;
      if (isBlack) {
        this.handB[piece]++;
        if (piece === FU) this.pawnFileB[to % 9]--;
      } else {
        this.handW[piece]++;
        if (piece === FU) this.pawnFileW[to % 9]--;
      }
    } else {
      const movingSigned = this.uFromPiece[ply];
      const movingKind = movingSigned > 0 ? movingSigned : -movingSigned;
      const capturedSigned = this.uCaptured[ply];
      this.board[from] = movingSigned;
      this.board[to] = capturedSigned;

      if (movingKind === FU && promote) {
        if (isBlack) this.pawnFileB[to % 9]++;
        else this.pawnFileW[to % 9]++;
      }
      if (capturedSigned !== EMPTY) {
        const capKind = capturedSigned > 0 ? capturedSigned : -capturedSigned;
        const capBase = BASE_KIND[capKind];
        if (capKind === FU) {
          if (capturedSigned > 0) this.pawnFileB[to % 9]++;
          else this.pawnFileW[to % 9]++;
        }
        if (capBase >= 1 && capBase <= 7) {
          if (isBlack) this.handB[capBase]--;
          else this.handW[capBase]--;
        }
      }
    }

    this.kingB = this.uKingB[ply];
    this.kingW = this.uKingW[ply];
    this.hashHi = this.uHashHi[ply];
    this.hashLo = this.uHashLo[ply];
  }

  // Is `sq` attacked by side `byBlack`?
  isAttacked(sq: number, byBlack: boolean): boolean {
    const b = this.board;
    const x = sq % 9;
    const y = (sq / 9) | 0;

    if (byBlack) {
      // Knights
      const ks = KNIGHT_ATTACKERS[0][sq];
      for (let i = 0; i < ks.length; i++) {
        if (b[ks[i]] === KE) return true;
      }
      // Step checks (adjacent 8 squares)
      if (y + 1 < 9) {
        const pS = b[sq + 9];
        if (pS === FU || pS === GI || pS === KI || pS === TO || pS === NY || pS === NK || pS === NG || pS === OU || pS === UM || pS === HI || pS === RY || pS === KY) return true;
        if (x - 1 >= 0) {
          const pSE = b[sq + 8];
          if (pSE === GI || pSE === KI || pSE === TO || pSE === NY || pSE === NK || pSE === NG || pSE === OU || pSE === RY || pSE === KA || pSE === UM) return true;
        }
        if (x + 1 < 9) {
          const pSW = b[sq + 10];
          if (pSW === GI || pSW === KI || pSW === TO || pSW === NY || pSW === NK || pSW === NG || pSW === OU || pSW === RY || pSW === KA || pSW === UM) return true;
        }
      }
      if (y - 1 >= 0) {
        const pN = b[sq - 9];
        if (pN === KI || pN === TO || pN === NY || pN === NK || pN === NG || pN === OU || pN === UM || pN === HI || pN === RY) return true;
        if (x - 1 >= 0) {
          const pNE = b[sq - 10];
          if (pNE === GI || pNE === OU || pNE === RY || pNE === KA || pNE === UM) return true;
        }
        if (x + 1 < 9) {
          const pNW = b[sq - 8];
          if (pNW === GI || pNW === OU || pNW === RY || pNW === KA || pNW === UM) return true;
        }
      }
      if (x - 1 >= 0) {
        const pE = b[sq - 1];
        if (pE === KI || pE === TO || pE === NY || pE === NK || pE === NG || pE === OU || pE === UM || pE === HI || pE === RY) return true;
      }
      if (x + 1 < 9) {
        const pW = b[sq + 1];
        if (pW === KI || pW === TO || pW === NY || pW === NK || pW === NG || pW === OU || pW === UM || pW === HI || pW === RY) return true;
      }
      // Rays (skip distance-1 already checked above? Easier & cleaner to scan from index 1)
      const rays = RAYS[sq];
      // N (0): HI, RY
      let r = rays[0];
      for (let i = 0; i < r.length; i++) {
        const p = b[r[i]];
        if (p !== EMPTY) {
          if (p === HI || p === RY) return true;
          break;
        }
      }
      // S (1): HI, RY, KY
      r = rays[1];
      for (let i = 0; i < r.length; i++) {
        const p = b[r[i]];
        if (p !== EMPTY) {
          if (p === HI || p === RY || p === KY) return true;
          break;
        }
      }
      // E (2), W (3): HI, RY
      for (let d = 2; d <= 3; d++) {
        r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const p = b[r[i]];
          if (p !== EMPTY) {
            if (p === HI || p === RY) return true;
            break;
          }
        }
      }
      // Diagonals (4..7): KA, UM
      for (let d = 4; d < 8; d++) {
        r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const p = b[r[i]];
          if (p !== EMPTY) {
            if (p === KA || p === UM) return true;
            break;
          }
        }
      }
      return false;
    } else {
      // Attacker is White (negative piece IDs)
      const ks = KNIGHT_ATTACKERS[1][sq];
      for (let i = 0; i < ks.length; i++) {
        if (b[ks[i]] === -KE) return true;
      }
      if (y - 1 >= 0) {
        const pN = b[sq - 9];
        if (pN === -FU || pN === -GI || pN === -KI || pN === -TO || pN === -NY || pN === -NK || pN === -NG || pN === -OU || pN === -UM || pN === -HI || pN === -RY || pN === -KY) return true;
        if (x - 1 >= 0) {
          const pNE = b[sq - 10];
          if (pNE === -GI || pNE === -KI || pNE === -TO || pNE === -NY || pNE === -NK || pNE === -NG || pNE === -OU || pNE === -RY || pNE === -KA || pNE === -UM) return true;
        }
        if (x + 1 < 9) {
          const pNW = b[sq - 8];
          if (pNW === -GI || pNW === -KI || pNW === -TO || pNW === -NY || pNW === -NK || pNW === -NG || pNW === -OU || pNW === -RY || pNW === -KA || pNW === -UM) return true;
        }
      }
      if (y + 1 < 9) {
        const pS = b[sq + 9];
        if (pS === -KI || pS === -TO || pS === -NY || pS === -NK || pS === -NG || pS === -OU || pS === -UM || pS === -HI || pS === -RY) return true;
        if (x - 1 >= 0) {
          const pSE = b[sq + 8];
          if (pSE === -GI || pSE === -OU || pSE === -RY || pSE === -KA || pSE === -UM) return true;
        }
        if (x + 1 < 9) {
          const pSW = b[sq + 10];
          if (pSW === -GI || pSW === -OU || pSW === -RY || pSW === -KA || pSW === -UM) return true;
        }
      }
      if (x - 1 >= 0) {
        const pE = b[sq - 1];
        if (pE === -KI || pE === -TO || pE === -NY || pE === -NK || pE === -NG || pE === -OU || pE === -UM || pE === -HI || pE === -RY) return true;
      }
      if (x + 1 < 9) {
        const pW = b[sq + 1];
        if (pW === -KI || pW === -TO || pW === -NY || pW === -NK || pW === -NG || pW === -OU || pW === -UM || pW === -HI || pW === -RY) return true;
      }
      const rays = RAYS[sq];
      // N (0): -HI, -RY, -KY
      let r = rays[0];
      for (let i = 0; i < r.length; i++) {
        const p = b[r[i]];
        if (p !== EMPTY) {
          if (p === -HI || p === -RY || p === -KY) return true;
          break;
        }
      }
      // S (1), E (2), W (3): -HI, -RY
      for (let d = 1; d <= 3; d++) {
        r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const p = b[r[i]];
          if (p !== EMPTY) {
            if (p === -HI || p === -RY) return true;
            break;
          }
        }
      }
      // Diagonals (4..7): -KA, -UM
      for (let d = 4; d < 8; d++) {
        r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const p = b[r[i]];
          if (p !== EMPTY) {
            if (p === -KA || p === -UM) return true;
            break;
          }
        }
      }
      return false;
    }
  }

  isInCheck(isBlack: boolean): boolean {
    const ksq = isBlack ? this.kingB : this.kingW;
    if (ksq === -1) return false;
    return this.isAttacked(ksq, !isBlack);
  }

  // Returns checker info for White's King (called when White is to move)
  // { count, sq1, isSlider1 }
  findCheckersOn(ksq: number, attackerIsBlack: boolean): { count: number; sq1: number; isSlider1: boolean } {
    if (ksq === -1) return { count: 0, sq1: -1, isSlider1: false };
    const b = this.board;
    const x = ksq % 9;
    const y = (ksq / 9) | 0;
    const sign = attackerIsBlack ? 1 : -1;
    let count = 0;
    let sq1 = -1;
    let isSlider1 = false;

    const record = (sq: number, slider: boolean) => {
      if (count === 0) {
        sq1 = sq;
        isSlider1 = slider;
      }
      count++;
    };

    // Knights
    const ks = KNIGHT_ATTACKERS[attackerIsBlack ? 0 : 1][ksq];
    for (let i = 0; i < ks.length; i++) {
      if (b[ks[i]] === sign * KE) {
        record(ks[i], false);
        if (count >= 2) return { count, sq1, isSlider1 };
      }
    }

    // Step checks + Rays together so we never double-count adjacent sliders!
    const rays = RAYS[ksq];
    for (let d = 0; d < 8; d++) {
      const r = rays[d];
      if (r.length === 0) continue;
      // Check first square (distance 1)
      const firstSq = r[0];
      const fp = b[firstSq];
      if (fp !== EMPTY) {
        const k = fp * sign;
        if (k > 0) {
          // Is piece `k` attacking along opposite direction (from firstSq back to ksq)?
          let hits = false;
          let slider = false;
          if (k === OU) {
            hits = true;
          } else if (d < 4) {
            // Orthogonal ray
            if (k === HI || k === RY) { hits = true; slider = true; }
            else if (k === UM) { hits = true; }
            else if (k === KY) {
              if ((attackerIsBlack && d === 1) || (!attackerIsBlack && d === 0)) { hits = true; slider = true; }
            } else if (k === FU) {
              if ((attackerIsBlack && d === 1) || (!attackerIsBlack && d === 0)) hits = true;
            } else if (k === GI) {
              if ((attackerIsBlack && d === 1) || (!attackerIsBlack && d === 0)) hits = true;
            } else if (k === KI || k === TO || k === NY || k === NK || k === NG) {
              hits = true;
            }
          } else {
            // Diagonal ray
            if (k === KA || k === UM) { hits = true; slider = true; }
            else if (k === RY) { hits = true; }
            else if (k === GI) { hits = true; }
            else if (k === KI || k === TO || k === NY || k === NK || k === NG) {
              if (attackerIsBlack) {
                if (d === 6 || d === 7) hits = true; // attacker below-left/below-right attacking up-diag
              } else {
                if (d === 4 || d === 5) hits = true;
              }
            }
          }
          if (hits) {
            record(firstSq, false); // adjacent slider has 0 squares between anyway!
            if (count >= 2) return { count, sq1, isSlider1 };
          }
        }
        continue; // Blocked at distance 1
      }

      // Distance >= 2: only sliders can check
      for (let i = 1; i < r.length; i++) {
        const s = r[i];
        const p = b[s];
        if (p !== EMPTY) {
          const k = p * sign;
          if (k > 0) {
            if (d < 4) {
              if (k === HI || k === RY || (k === KY && ((attackerIsBlack && d === 1) || (!attackerIsBlack && d === 0)))) {
                record(s, true);
                if (count >= 2) return { count, sq1, isSlider1 };
              }
            } else {
              if (k === KA || k === UM) {
                record(s, true);
                if (count >= 2) return { count, sq1, isSlider1 };
              }
            }
          }
          break;
        }
      }
    }

    return { count, sq1, isSlider1 };
  }

  // Does a single piece `kind` of color `isBlack` standing at `sq` attack `targetSq`?
  pieceAttacks(sq: number, kind: number, isBlack: boolean, targetSq: number): boolean {
    if (sq === targetSq) return false;
    const x = sq % 9;
    const y = (sq / 9) | 0;
    const tx = targetSq % 9;
    const ty = (targetSq / 9) | 0;
    const dx = tx - x;
    const dy = ty - y;
    const fwd = isBlack ? -1 : 1;

    switch (kind) {
      case FU: return dx === 0 && dy === fwd;
      case KE: return (dx === -1 || dx === 1) && dy === 2 * fwd;
      case GI: return (dy === fwd && Math.abs(dx) <= 1) || (dy === -fwd && Math.abs(dx) === 1);
      case KI:
      case TO:
      case NY:
      case NK:
      case NG:
        return (dy === fwd && Math.abs(dx) <= 1) || (dy === 0 && Math.abs(dx) === 1) || (dy === -fwd && dx === 0);
      case OU:
        return Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
      case KY: {
        if (dx !== 0 || (isBlack ? dy >= 0 : dy <= 0)) return false;
        const between = BETWEEN_SQ[sq][targetSq];
        for (let i = 0; i < between.length; i++) if (this.board[between[i]] !== EMPTY) return false;
        return true;
      }
      case KA: {
        if (Math.abs(dx) !== Math.abs(dy)) return false;
        const between = BETWEEN_SQ[sq][targetSq];
        for (let i = 0; i < between.length; i++) if (this.board[between[i]] !== EMPTY) return false;
        return true;
      }
      case UM: {
        if (Math.abs(dx) + Math.abs(dy) === 1) return true;
        if (Math.abs(dx) !== Math.abs(dy)) return false;
        const between = BETWEEN_SQ[sq][targetSq];
        for (let i = 0; i < between.length; i++) if (this.board[between[i]] !== EMPTY) return false;
        return true;
      }
      case HI: {
        if (dx !== 0 && dy !== 0) return false;
        const between = BETWEEN_SQ[sq][targetSq];
        for (let i = 0; i < between.length; i++) if (this.board[between[i]] !== EMPTY) return false;
        return true;
      }
      case RY: {
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) return true;
        if (dx !== 0 && dy !== 0) return false;
        const between = BETWEEN_SQ[sq][targetSq];
        for (let i = 0; i < between.length; i++) if (this.board[between[i]] !== EMPTY) return false;
        return true;
      }
      default:
        return false;
    }
  }

  // Test if moving `from -> to` leaves own king safe (only needed when own king exists)
  isMoveSafeForKing(from: number, to: number, isBlack: boolean): boolean {
    const ksq = isBlack ? this.kingB : this.kingW;
    if (ksq === -1) return true;
    const savedFrom = this.board[from];
    const savedTo = this.board[to];
    this.board[from] = EMPTY;
    this.board[to] = savedFrom;
    const checkSq = from === ksq ? to : ksq;
    const safe = !this.isAttacked(checkSq, !isBlack);
    this.board[from] = savedFrom;
    this.board[to] = savedTo;
    return safe;
  }

  // Emit board move with exact promotion rules
  private pushBoardMove(out: number[], from: number, to: number, kind: number, isBlack: boolean) {
    const fy = (from / 9) | 0;
    const ty = (to / 9) | 0;
    const promo = PROMOTE_KIND[kind];
    const canPromote = promo !== 0 && (
      isBlack ? (IS_BLACK_PROMO_Y[fy] === 1 || IS_BLACK_PROMO_Y[ty] === 1)
              : (IS_WHITE_PROMO_Y[fy] === 1 || IS_WHITE_PROMO_Y[ty] === 1)
    );
    const mustPromote = canPromote && (
      ((kind === FU || kind === KY) && (isBlack ? ty === 0 : ty === 8)) ||
      (kind === KE && (isBlack ? ty <= 1 : ty >= 7))
    );
    if (!mustPromote) out.push(packMove(from, to, kind, 0));
    if (canPromote) out.push(packMove(from, to, kind, 1));
  }

  // Does a board piece of `kind` at `from` have a pseudo-legal move to `to` (ignoring own-color occupancy)?
  private pushPseudoMovesFrom(out: number[], from: number, kind: number, isBlack: boolean) {
    const b = this.board;
    const cIdx = isBlack ? 0 : 1;
    const sign = isBlack ? 1 : -1;

    // Step moves
    const steps = STEP_MOVES[cIdx][kind][from];
    for (let i = 0; i < steps.length; i++) {
      const to = steps[i];
      const tp = b[to];
      if (tp === EMPTY || tp * sign < 0) {
        this.pushBoardMove(out, from, to, kind, isBlack);
      }
    }

    // Ray moves
    const rays = RAYS[from];
    if (kind === KY) {
      const r = rays[isBlack ? 0 : 1];
      for (let i = 0; i < r.length; i++) {
        const to = r[i];
        const tp = b[to];
        if (tp === EMPTY) {
          this.pushBoardMove(out, from, to, kind, isBlack);
        } else {
          if (tp * sign < 0) this.pushBoardMove(out, from, to, kind, isBlack);
          break;
        }
      }
    } else if (kind === HI || kind === RY) {
      for (let d = 0; d < 4; d++) {
        const r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const to = r[i];
          const tp = b[to];
          if (tp === EMPTY) {
            this.pushBoardMove(out, from, to, kind, isBlack);
          } else {
            if (tp * sign < 0) this.pushBoardMove(out, from, to, kind, isBlack);
            break;
          }
        }
      }
    } else if (kind === KA || kind === UM) {
      for (let d = 4; d < 8; d++) {
        const r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const to = r[i];
          const tp = b[to];
          if (tp === EMPTY) {
            this.pushBoardMove(out, from, to, kind, isBlack);
          } else {
            if (tp * sign < 0) this.pushBoardMove(out, from, to, kind, isBlack);
            break;
          }
        }
      }
    }
  }

  canDropPiece(sq: number, piece: number, isBlack: boolean): boolean {
    if (this.board[sq] !== EMPTY) return false;
    const x = sq % 9;
    const y = (sq / 9) | 0;
    if (piece === FU) {
      if (isBlack ? y === 0 : y === 8) return false;
      if ((isBlack ? this.pawnFileB[x] : this.pawnFileW[x]) > 0) return false;
    } else if (piece === KY) {
      if (isBlack ? y === 0 : y === 8) return false;
    } else if (piece === KE) {
      if (isBlack ? y <= 1 : y >= 7) return false;
    }
    return true;
  }

  // Generate ALL legal moves for `isBlack` (used by UI getLegalMoves and non-check positions)
  generateAllLegalMoves(isBlack: boolean, out: number[]) {
    const b = this.board;
    const sign = isBlack ? 1 : -1;
    const ksq = isBlack ? this.kingB : this.kingW;
    const hand = isBlack ? this.handB : this.handW;
    const chk = this.findCheckersOn(ksq, !isBlack);

    if (chk.count >= 2) {
      // Double check: ONLY King moves!
      const steps = STEP_MOVES[isBlack ? 0 : 1][OU][ksq];
      b[ksq] = EMPTY;
      for (let i = 0; i < steps.length; i++) {
        const to = steps[i];
        const tp = b[to];
        if (tp === EMPTY || tp * sign < 0) {
          if (!this.isAttacked(to, !isBlack)) {
            out.push(packMove(ksq, to, OU, 0));
          }
        }
      }
      b[ksq] = sign * OU;
      return;
    }

    if (chk.count === 1) {
      this.generateEvasions(isBlack, chk.sq1, chk.isSlider1, out, true);
      return;
    }

    // Not in check: all legal moves
    const tmp: number[] = [];
    for (let sq = 0; sq < 81; sq++) {
      const p = b[sq];
      if (p !== EMPTY && p * sign > 0) {
        tmp.length = 0;
        const kind = p > 0 ? p : -p;
        this.pushPseudoMovesFrom(tmp, sq, kind, isBlack);
        for (let i = 0; i < tmp.length; i++) {
          const mv = tmp[i];
          if (this.isMoveSafeForKing(sq, mvTo(mv), isBlack)) {
            out.push(mv);
          }
        }
      }
    }

    for (let piece = 1; piece <= 7; piece++) {
      if (hand[piece] <= 0) continue;
      for (let sq = 0; sq < 81; sq++) {
        if (this.canDropPiece(sq, piece, isBlack)) {
          out.push(packMove(DROP_FROM, sq, piece, 0));
        }
      }
    }
  }

  // Generate ALL legal evasions when `isBlack`'s King is in SINGLE check by `checkerSq`.
  // `includeDrops`: if false, only King moves + board-piece captures/blocks are emitted.
  generateEvasions(isBlack: boolean, checkerSq: number, isSlider: boolean, out: number[], includeDrops: boolean) {
    const b = this.board;
    const sign = isBlack ? 1 : -1;
    const ksq = isBlack ? this.kingB : this.kingW;
    const cIdx = isBlack ? 0 : 1;

    // 1. King moves (always legal if destination not attacked after temporarily removing King)
    const savedKing = b[ksq];
    b[ksq] = EMPTY;
    const kSteps = STEP_MOVES[cIdx][OU][ksq];
    for (let i = 0; i < kSteps.length; i++) {
      const to = kSteps[i];
      const tp = b[to];
      if (tp === EMPTY || tp * sign < 0) {
        if (!this.isAttacked(to, !isBlack)) {
          out.push(packMove(ksq, to, OU, 0));
        }
      }
    }
    b[ksq] = savedKing;

    // 2. Non-King captures of checkerSq & blocks onto between squares
    const between = isSlider ? BETWEEN_SQ[checkerSq][ksq] : EMPTY_I8;
    const targetListLen = 1 + between.length;

    for (let sq = 0; sq < 81; sq++) {
      const p = b[sq];
      if (p === EMPTY || p * sign <= 0) continue;
      const kind = p > 0 ? p : -p;
      if (kind === OU) continue;

      for (let tIdx = 0; tIdx < targetListLen; tIdx++) {
        const target = tIdx === 0 ? checkerSq : between[tIdx - 1];
        if (this.pieceAttacks(sq, kind, isBlack, target)) {
          if (this.isMoveSafeForKing(sq, target, isBlack)) {
            this.pushBoardMove(out, sq, target, kind, isBlack);
          }
        }
      }
    }

    // 3. Drops onto between squares (only if single sliding check!)
    if (includeDrops && between.length > 0) {
      const hand = isBlack ? this.handB : this.handW;
      const dropOrder = isBlack ? DROP_ORDER_BLACK : DROP_ORDER_WHITE;
      for (let bi = 0; bi < between.length; bi++) {
        const sq = between[bi];
        for (let di = 0; di < dropOrder.length; di++) {
          const piece = dropOrder[di];
          if (hand[piece] > 0 && this.canDropPiece(sq, piece, isBlack)) {
            out.push(packMove(DROP_FROM, sq, piece, 0));
          }
        }
      }
    }
  }

  // Ultra-fast check: does White have ANY legal evasion from check?
  // Returns `true` immediately on the FIRST legal move found!
  hasAnyLegalEvasion(isBlack: boolean): boolean {
    const ksq = isBlack ? this.kingB : this.kingW;
    if (ksq === -1) return true;
    const chk = this.findCheckersOn(ksq, !isBlack);
    if (chk.count === 0) return true;

    const b = this.board;
    const sign = isBlack ? 1 : -1;
    const cIdx = isBlack ? 0 : 1;

    // 1. King escape
    const savedKing = b[ksq];
    b[ksq] = EMPTY;
    const kSteps = STEP_MOVES[cIdx][OU][ksq];
    for (let i = 0; i < kSteps.length; i++) {
      const to = kSteps[i];
      const tp = b[to];
      if ((tp === EMPTY || tp * sign < 0) && !this.isAttacked(to, !isBlack)) {
        b[ksq] = savedKing;
        return true;
      }
    }
    b[ksq] = savedKing;

    if (chk.count >= 2) return false;

    const between = chk.isSlider1 ? BETWEEN_SQ[chk.sq1][ksq] : EMPTY_I8;

    // 2. Drop on any square between (instant O(1) check before scanning board!)
    if (between.length > 0) {
      const hand = isBlack ? this.handB : this.handW;
      for (let bi = 0; bi < between.length; bi++) {
        const sq = between[bi];
        for (let piece = 1; piece <= 7; piece++) {
          if (hand[piece] > 0 && this.canDropPiece(sq, piece, isBlack)) {
            return true;
          }
        }
      }
    }

    // 3. Non-King capture of checker or block onto between
    const targetListLen = 1 + between.length;
    for (let sq = 0; sq < 81; sq++) {
      const p = b[sq];
      if (p === EMPTY || p * sign <= 0) continue;
      const kind = p > 0 ? p : -p;
      if (kind === OU) continue;
      for (let tIdx = 0; tIdx < targetListLen; tIdx++) {
        const target = tIdx === 0 ? chk.sq1 : between[tIdx - 1];
        if (this.pieceAttacks(sq, kind, isBlack, target)) {
          if (this.isMoveSafeForKing(sq, target, isBlack)) {
            return true;
          }
        }
      }
    }

    return false;
  }

  // Generate ONLY legal CHECKING moves for Black (attacker) against White's King
  generateBlackChecks(out: number[]) {
    const ksq = this.kingW;
    if (ksq === -1) return;
    const b = this.board;
    const hasBlackKing = this.kingB !== -1;

    // Precompute discovered-check blockers (squares between White's King and a Black slider)
    const isBlocker = new Uint8Array(81);
    const rays = RAYS[ksq];
    for (let d = 0; d < 8; d++) {
      const r = rays[d];
      let firstBlackSq = -1;
      for (let i = 0; i < r.length; i++) {
        const s = r[i];
        const p = b[s];
        if (p !== EMPTY) {
          if (firstBlackSq === -1) {
            if (p > 0) firstBlackSq = s;
            else break; // White piece blocks the ray first
          } else {
            if (p > 0) {
              if (d < 4) {
                if (p === HI || p === RY || (p === KY && d === 1)) {
                  isBlocker[firstBlackSq] = 1;
                }
              } else {
                if (p === KA || p === UM) {
                  isBlocker[firstBlackSq] = 1;
                }
              }
            }
            break;
          }
        }
      }
    }

    const tmp: number[] = [];
    // 1. Board moves that give direct or discovered check
    for (let sq = 0; sq < 81; sq++) {
      const p = b[sq];
      if (p <= 0) continue;
      tmp.length = 0;
      this.pushPseudoMovesFrom(tmp, sq, p, true);
      const blocker = isBlocker[sq] === 1;
      for (let i = 0; i < tmp.length; i++) {
        const mv = tmp[i];
        const to = mvTo(mv);
        const movedKind = mvPromote(mv) ? PROMOTE_KIND[p] : p;

        if (blocker) {
          // Moving a blocker almost always gives check; verify it's legal and actually check
          const savedFrom = b[sq];
          const savedTo = b[to];
          b[sq] = EMPTY;
          b[to] = movedKind;
          const ok = (!hasBlackKing || !this.isAttacked(sq === this.kingB ? to : this.kingB, false)) &&
                     this.isAttacked(ksq, true);
          b[sq] = savedFrom;
          b[to] = savedTo;
          if (ok) out.push(mv);
        } else {
          // Direct check: verify moved piece attacks ksq (temporarily clear sq so piece doesn't block itself)
          const savedFrom = b[sq];
          const savedTo = b[to];
          b[sq] = EMPTY;
          b[to] = movedKind;
          const givesCheck = this.pieceAttacks(to, movedKind, true, ksq);
          const safe = !hasBlackKing || !this.isAttacked(sq === this.kingB ? to : this.kingB, false);
          b[sq] = savedFrom;
          b[to] = savedTo;
          if (givesCheck && safe) {
            out.push(mv);
          }
        }
      }
    }

    // 2. Drops that give direct check (ONLY check squares!)
    const hand = this.handB;
    const kx = ksq % 9;
    const ky = (ksq / 9) | 0;

    // KI
    if (hand[KI] > 0) {
      const sqs = STEP_MOVES[1][KI][ksq]; // squares from which a Black KI attacks ksq
      for (let i = 0; i < sqs.length; i++) {
        if (b[sqs[i]] === EMPTY) out.push(packMove(DROP_FROM, sqs[i], KI, 0));
      }
    }
    // GI
    if (hand[GI] > 0) {
      const sqs = STEP_MOVES[1][GI][ksq];
      for (let i = 0; i < sqs.length; i++) {
        if (b[sqs[i]] === EMPTY) out.push(packMove(DROP_FROM, sqs[i], GI, 0));
      }
    }
    // HI (orthogonal rays)
    if (hand[HI] > 0) {
      for (let d = 0; d < 4; d++) {
        const r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const s = r[i];
          if (b[s] !== EMPTY) break;
          out.push(packMove(DROP_FROM, s, HI, 0));
        }
      }
    }
    // KA (diagonal rays)
    if (hand[KA] > 0) {
      for (let d = 4; d < 8; d++) {
        const r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const s = r[i];
          if (b[s] !== EMPTY) break;
          out.push(packMove(DROP_FROM, s, KA, 0));
        }
      }
    }
    // KY (south ray from King)
    if (hand[KY] > 0) {
      const r = rays[1];
      for (let i = 0; i < r.length; i++) {
        const s = r[i];
        if (b[s] !== EMPTY) break;
        out.push(packMove(DROP_FROM, s, KY, 0));
      }
    }
    // KE
    if (hand[KE] > 0) {
      const ks = KNIGHT_ATTACKERS[0][ksq];
      for (let i = 0; i < ks.length; i++) {
        if (b[ks[i]] === EMPTY) out.push(packMove(DROP_FROM, ks[i], KE, 0));
      }
    }
    // FU (single square directly below King; uchifuzume checked when played)
    if (hand[FU] > 0 && ky + 1 < 9 && this.pawnFileB[kx] === 0) {
      const sq = ksq + 9;
      if (b[sq] === EMPTY) out.push(packMove(DROP_FROM, sq, FU, 0));
    }
  }
}

// Distance helper for move ordering
function manhattan(sq1: number, sq2: number): number {
  const x1 = sq1 % 9, y1 = (sq1 / 9) | 0;
  const x2 = sq2 % 9, y2 = (sq2 / 9) | 0;
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

// Search context
interface SearchCtx {
  fb: FastBoard;
  deadline: number;
  nodes: number;
  timedOut: boolean;
  sawRepetition: boolean;
}

function isRepetition(fb: FastBoard, ply: number): boolean {
  const hi = fb.hashHi;
  const lo = fb.hashLo;
  for (let i = ply - 2; i >= 0; i -= 2) {
    if (fb.pathHi[i] === hi && fb.pathLo[i] === lo) return true;
  }
  return false;
}

function orderBlackMoves(fb: FastBoard, moves: number[], ttMove: number): void {
  const ksq = fb.kingW;
  const b = fb.board;
  if (moves.length <= 1) return;
  const scores = new Int32Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    if (mv === ttMove) {
      scores[i] = 1_000_000;
      continue;
    }
    let s = 0;
    const from = mvFrom(mv);
    const to = mvTo(mv);
    const dist = manhattan(to, ksq);
    if (dist <= 1) s += 300;
    else if (dist === 2) s += 150;
    else s -= dist * 15;

    if (from === DROP_FROM) {
      const p = mvPiece(mv);
      // Prefer strong close drops (KI/GI/HI/KA)
      if (p === KI) s += 120;
      else if (p === GI) s += 100;
      else if (p === HI) s += 90;
      else if (p === KA) s += 80;
      else if (p === KE) s += 60;
      else if (p === KY) s += 40;
      else s += 10;
    } else {
      const cap = b[to];
      if (cap !== EMPTY) {
        const capKind = cap > 0 ? cap : -cap;
        s += 400 + PIECE_VALUES[capKind] * 25;
      }
      if (mvPromote(mv)) s += 140;
      const p = mvPiece(mv);
      if (p === RY || p === UM) s += 60;
    }
    scores[i] = s;
  }
  // Simple insertion sort (arrays are typically 5..30 elements — faster than JS .sort callback!)
  for (let i = 1; i < moves.length; i++) {
    const mv = moves[i];
    const sc = scores[i];
    let j = i - 1;
    while (j >= 0 && scores[j] < sc) {
      moves[j + 1] = moves[j];
      scores[j + 1] = scores[j];
      j--;
    }
    moves[j + 1] = mv;
    scores[j + 1] = sc;
  }
}

function orderWhiteMoves(fb: FastBoard, moves: number[], ttMove: number, checkerSq: number): void {
  const b = fb.board;
  if (moves.length <= 1) return;
  const scores = new Int32Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    if (mv === ttMove) {
      scores[i] = 1_000_000;
      continue;
    }
    let s = 0;
    const from = mvFrom(mv);
    const to = mvTo(mv);
    if (to === checkerSq) {
      const cap = b[to];
      const capKind = cap > 0 ? cap : -cap;
      s += 600 + PIECE_VALUES[capKind] * 20;
    }
    if (from !== DROP_FROM) {
      const p = mvPiece(mv);
      if (p === OU) s += 200; // King escapes first
      else s += 100; // board blocks
      if (mvPromote(mv)) s += 30;
    } else {
      const p = mvPiece(mv);
      s += 20 - p; // Prefer cheaper interposition
    }
    scores[i] = s;
  }
  for (let i = 1; i < moves.length; i++) {
    const mv = moves[i];
    const sc = scores[i];
    let j = i - 1;
    while (j >= 0 && scores[j] < sc) {
      moves[j + 1] = moves[j];
      scores[j + 1] = scores[j];
      j--;
    }
    moves[j + 1] = mv;
    scores[j + 1] = sc;
  }
}

// Check if Black capturing `checkerSq -> midSq` (without adding dropped piece to Black's hand)
// keeps check and forces mate in `remAfterCapture` plies!
// Returns true iff ALL drops on `midSq` are strictly dominated (guaranteed mated).
function isMidSqDropDominated(ctx: SearchCtx, checkerSq: number, midSq: number, remAfterDrop: number, ply: number): boolean {
  const fb = ctx.fb;
  const b = fb.board;
  const checkerSigned = b[checkerSq];
  if (checkerSigned <= 0) return false;
  const ksq = fb.kingW;
  const promo = PROMOTE_KIND[checkerSigned];
  const fy = (checkerSq / 9) | 0;
  const ty = (midSq / 9) | 0;
  const canPromote = promo !== 0 && (IS_BLACK_PROMO_Y[fy] === 1 || IS_BLACK_PROMO_Y[ty] === 1);
  const mustPromote = canPromote && checkerSigned === KY && ty === 0;

  // Test the virtual capture (no piece added to Black's hand, no piece removed from White's hand).
  // That strictly under-powers Black compared to ANY real drop on midSq, so if Black still mates,
  // EVERY drop piece on midSq is mathematically proven mated!
  const options: number[] = [];
  if (canPromote) options.push(promo);
  if (!mustPromote) options.push(checkerSigned);

  const savedHashHi = fb.hashHi;
  const savedHashLo = fb.hashLo;
  const savedPathHi = fb.pathHi[ply];
  const savedPathLo = fb.pathLo[ply];
  const hasBlackKing = fb.kingB !== -1;

  for (let i = 0; i < options.length; i++) {
    const newKind = options[i];
    // Update board & hash cleanly for the virtual move checkerSq -> midSq (leaving hands untouched)
    const ziFrom = (checkerSigned + 14) * 81 + checkerSq;
    const ziTo = (newKind + 14) * 81 + midSq;
    b[checkerSq] = EMPTY;
    b[midSq] = newKind;
    fb.hashHi = savedHashHi ^ Z_BOARD_HI[ziFrom] ^ Z_BOARD_HI[ziTo];
    fb.hashLo = savedHashLo ^ Z_BOARD_LO[ziFrom] ^ Z_BOARD_LO[ziTo];
    // Turn was White before drop, Black after drop, White after capture -> flip once?
    // Actually we didn't flip for the drop, so just keep White turn (no turn flip)!
    // Wait: we DO need a fresh hash for the white-to-move position, and Z_BOARD already differs because checker moved!
    // Don't even pollute path with the dummy drop state.

    const safe = !hasBlackKing || !fb.isAttacked(fb.kingB, false);
    const givesCheck = fb.pieceAttacks(midSq, newKind, true, ksq);

    let mates = false;
    if (safe && givesCheck) {
      if (remAfterDrop <= 1) {
        mates = !fb.hasAnyLegalEvasion(false);
      } else {
        mates = !canWhiteEscape(ctx, remAfterDrop - 1, ply + 1);
      }
    }

    b[checkerSq] = checkerSigned;
    b[midSq] = EMPTY;
    fb.hashHi = savedHashHi;
    fb.hashLo = savedHashLo;
    fb.pathHi[ply] = savedPathHi;
    fb.pathLo[ply] = savedPathLo;

    if (ctx.timedOut) return false;
    if (mates) return true;
  }

  return false;
}

// Can Black force mate in `<= rem` plies from current position (Black to move)?
function canBlackMateIn(ctx: SearchCtx, rem: number, ply: number): boolean {
  if (rem <= 0) return false;
  if ((++ctx.nodes & 2047) === 0 && Date.now() > ctx.deadline) {
    ctx.timedOut = true;
    return false;
  }

  const fb = ctx.fb;
  if (ply >= 2 && isRepetition(fb, ply)) {
    ctx.sawRepetition = true;
    return false;
  }

  // TT lookup
  const idx = (fb.hashLo & TT_MASK) >>> 0;
  let ttMove = 0;
  if (ttGen[idx] === currentTTGen && ttKeyHi[idx] === fb.hashHi && ttKeyLo[idx] === fb.hashLo) {
    ttMove = ttBestMove[idx];
    const md = ttMateDepth[idx];
    if (md > 0 && rem >= md) return true;
    const nmd = ttNoMateDepth[idx];
    if (nmd >= rem) return false;
  }

  const moves: number[] = [];
  fb.generateBlackChecks(moves);
  if (moves.length === 0) {
    storeTT(fb, false, rem, 0);
    return false;
  }

  // Fast 1-ply mate check (exact mate-in-1)
  orderBlackMoves(fb, moves, ttMove);

  const prevSawRep = ctx.sawRepetition;
  ctx.sawRepetition = false;

  if (rem === 1) {
    for (let i = 0; i < moves.length; i++) {
      const mv = moves[i];
      fb.makeMove(mv, true, ply);
      const isMate = !fb.hasAnyLegalEvasion(false);
      fb.unmakeMove(mv, true, ply);
      if (isMate) {
        if (mvFrom(mv) === DROP_FROM && mvPiece(mv) === FU) {
          // 打ち歩詰め is illegal!
          continue;
        }
        storeTT(fb, true, 1, mv);
        ctx.sawRepetition = prevSawRep;
        return true;
      }
    }
    if (!ctx.timedOut) storeTT(fb, false, 1, 0);
    ctx.sawRepetition = prevSawRep;
    return false;
  }

  // General case: rem >= 2
  let localRep = false;
  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    fb.makeMove(mv, true, ply);

    // Immediate checkmate?
    if (!fb.hasAnyLegalEvasion(false)) {
      fb.unmakeMove(mv, true, ply);
      if (mvFrom(mv) === DROP_FROM && mvPiece(mv) === FU) continue; // 打ち歩詰め
      storeTT(fb, true, 1, mv);
      ctx.sawRepetition = prevSawRep;
      return true;
    }

    ctx.sawRepetition = false;
    const escaped = canWhiteEscape(ctx, rem - 1, ply + 1);
    if (ctx.sawRepetition) localRep = true;
    fb.unmakeMove(mv, true, ply);

    if (ctx.timedOut) {
      ctx.sawRepetition = prevSawRep || localRep;
      return false;
    }
    if (!escaped) {
      storeTT(fb, true, rem, mv);
      ctx.sawRepetition = prevSawRep;
      return true;
    }
  }

  if (!ctx.timedOut && !localRep) {
    storeTT(fb, false, rem, 0);
  }
  ctx.sawRepetition = prevSawRep || localRep;
  return false;
}

// Can White escape mate for `rem` plies (i.e. NOT mated in <= rem plies)?
function canWhiteEscape(ctx: SearchCtx, rem: number, ply: number): boolean {
  if (rem <= 0) return true;
  if ((++ctx.nodes & 2047) === 0 && Date.now() > ctx.deadline) {
    ctx.timedOut = true;
    return true;
  }

  const fb = ctx.fb;
  if (ply >= 2 && isRepetition(fb, ply)) {
    ctx.sawRepetition = true;
    return true; // Repetition escapes checkmate!
  }

  // TT lookup
  const idx = (fb.hashLo & TT_MASK) >>> 0;
  let ttMove = 0;
  if (ttGen[idx] === currentTTGen && ttKeyHi[idx] === fb.hashHi && ttKeyLo[idx] === fb.hashLo) {
    ttMove = ttBestMove[idx];
    const md = ttMateDepth[idx];
    if (md > 0 && rem >= md) return false;
    const nmd = ttNoMateDepth[idx];
    if (nmd >= rem) return true;
  }

  const chk = fb.findCheckersOn(fb.kingW, true);
  if (chk.count === 0) {
    // Non-check position: wait, in tsume search Black always checks, so this only occurs on non-check root.
    return true;
  }

  const prevSawRep = ctx.sawRepetition;
  ctx.sawRepetition = false;
  let localRep = false;

  // 1. Try King moves & board-piece evasions FIRST (no drops yet!)
  const boardMoves: number[] = [];
  if (chk.count >= 2) {
    const b = fb.board;
    const ksq = fb.kingW;
    b[ksq] = EMPTY;
    const steps = STEP_MOVES[1][OU][ksq];
    for (let i = 0; i < steps.length; i++) {
      const to = steps[i];
      const tp = b[to];
      if ((tp === EMPTY || tp > 0) && !fb.isAttacked(to, true)) {
        boardMoves.push(packMove(ksq, to, OU, 0));
      }
    }
    b[ksq] = -OU;
  } else {
    fb.generateEvasions(false, chk.sq1, chk.isSlider1, boardMoves, false);
  }

  orderWhiteMoves(fb, boardMoves, ttMove, chk.sq1);

  for (let i = 0; i < boardMoves.length; i++) {
    const mv = boardMoves[i];
    fb.makeMove(mv, false, ply);
    ctx.sawRepetition = false;
    const mated = canBlackMateIn(ctx, rem - 1, ply + 1);
    if (ctx.sawRepetition) localRep = true;
    fb.unmakeMove(mv, false, ply);

    if (ctx.timedOut) {
      ctx.sawRepetition = prevSawRep || localRep;
      return true;
    }
    if (!mated) {
      if (!localRep) storeTT(fb, false, rem, mv);
      ctx.sawRepetition = prevSawRep || localRep;
      return true;
    }
  }

  // 2. Try drops onto squares strictly between sliding checker and King (only if single sliding check!)
  if (chk.count === 1 && chk.isSlider1) {
    const between = BETWEEN_SQ[chk.sq1][fb.kingW];
    if (between.length > 0) {
      const hand = fb.handW;
      // Order squares closest to King first
      for (let bi = between.length - 1; bi >= 0; bi--) {
        const midSq = between[bi];

        // Drop-dominance theorem: if Black simply capturing checker->midSq (with NO piece added to Black)
        // STILL forces mate, then ALL 7 drop pieces on midSq are mathematically proven mated!
        if (rem >= 2 && isMidSqDropDominated(ctx, chk.sq1, midSq, rem - 1, ply)) {
          continue;
        }
        if (ctx.timedOut) {
          ctx.sawRepetition = prevSawRep || localRep;
          return true;
        }

        // Otherwise test each legal drop kind on midSq
        for (let di = 0; di < DROP_ORDER_WHITE.length; di++) {
          const piece = DROP_ORDER_WHITE[di];
          if (hand[piece] <= 0 || !fb.canDropPiece(midSq, piece, false)) continue;
          const mv = packMove(DROP_FROM, midSq, piece, 0);
          fb.makeMove(mv, false, ply);
          ctx.sawRepetition = false;
          const mated = canBlackMateIn(ctx, rem - 1, ply + 1);
          if (ctx.sawRepetition) localRep = true;
          fb.unmakeMove(mv, false, ply);

          if (ctx.timedOut) {
            ctx.sawRepetition = prevSawRep || localRep;
            return true;
          }
          if (!mated) {
            if (!localRep) storeTT(fb, false, rem, mv);
            ctx.sawRepetition = prevSawRep || localRep;
            return true;
          }
        }
      }
    }
  }

  // No legal moves at all -> immediate checkmate (0 plies)!
  if (boardMoves.length === 0 && !(chk.count === 1 && chk.isSlider1 && hasAnyLegalDropBetween(fb, chk.sq1, fb.kingW))) {
    storeTT(fb, true, 1, 0); // Actually mate in 0; storing 1 is safe for rem>=1
    ctx.sawRepetition = prevSawRep;
    return false;
  }

  if (!ctx.timedOut && !localRep) {
    storeTT(fb, true, rem, 0);
  }
  ctx.sawRepetition = prevSawRep || localRep;
  return false;
}

function hasAnyLegalDropBetween(fb: FastBoard, checkerSq: number, ksq: number): boolean {
  const between = BETWEEN_SQ[checkerSq][ksq];
  for (let bi = 0; bi < between.length; bi++) {
    const sq = between[bi];
    for (let piece = 1; piece <= 7; piece++) {
      if (fb.handW[piece] > 0 && fb.canDropPiece(sq, piece, false)) return true;
    }
  }
  return false;
}

function storeTT(fb: FastBoard, isMate: boolean, depth: number, bestMove: number) {
  const idx = (fb.hashLo & TT_MASK) >>> 0;
  const same = ttGen[idx] === currentTTGen && ttKeyHi[idx] === fb.hashHi && ttKeyLo[idx] === fb.hashLo;
  if (!same) {
    ttGen[idx] = currentTTGen;
    ttKeyHi[idx] = fb.hashHi;
    ttKeyLo[idx] = fb.hashLo;
    ttMateDepth[idx] = isMate ? depth : 0;
    ttNoMateDepth[idx] = isMate ? -1 : depth;
    ttBestMove[idx] = bestMove;
    return;
  }
  if (isMate) {
    const prev = ttMateDepth[idx];
    if (prev === 0 || depth < prev) ttMateDepth[idx] = depth;
  } else {
    if (depth > ttNoMateDepth[idx]) ttNoMateDepth[idx] = depth;
  }
  if (bestMove !== 0) ttBestMove[idx] = bestMove;
}

// Check if a drop on `midSq` (when `midSq` is NOT defended by any White piece, including King)
// is a textbook futile interposition (無駄合) relative to `targetMatePlies`:
// Black immediately captures checkerSq -> midSq (without taking the dropped piece) and STILL mates in <= targetMatePlies.
function isFutileInterposition(
  ctx: SearchCtx,
  checkerSq: number,
  midSq: number,
  targetMatePlies: number
): boolean {
  const fb = ctx.fb;
  // If ANY White piece (including King!) defends midSq, it's NOT an undefended futile drop.
  if (fb.isAttacked(midSq, false)) return false;

  const b = fb.board;
  const checkerSigned = b[checkerSq];
  if (checkerSigned <= 0) return false;
  const ksq = fb.kingW;
  const promo = PROMOTE_KIND[checkerSigned];
  const fy = (checkerSq / 9) | 0;
  const ty = (midSq / 9) | 0;
  const canPromote = promo !== 0 && (IS_BLACK_PROMO_Y[fy] === 1 || IS_BLACK_PROMO_Y[ty] === 1);
  const mustPromote = canPromote && checkerSigned === KY && ty === 0;

  const options: number[] = [];
  if (canPromote) options.push(promo);
  if (!mustPromote) options.push(checkerSigned);

  const savedHashHi = fb.hashHi;
  const savedHashLo = fb.hashLo;
  const hasBlackKing = fb.kingB !== -1;

  for (let i = 0; i < options.length; i++) {
    const newKind = options[i];
    const ziFrom = (checkerSigned + 14) * 81 + checkerSq;
    const ziTo = (newKind + 14) * 81 + midSq;
    b[checkerSq] = EMPTY;
    b[midSq] = newKind;
    fb.hashHi = savedHashHi ^ Z_BOARD_HI[ziFrom] ^ Z_BOARD_HI[ziTo];
    fb.hashLo = savedHashLo ^ Z_BOARD_LO[ziFrom] ^ Z_BOARD_LO[ziTo];

    const safe = !hasBlackKing || !fb.isAttacked(fb.kingB, false);
    const givesCheck = fb.pieceAttacks(midSq, newKind, true, ksq);

    let mates = false;
    if (safe && givesCheck) {
      if (targetMatePlies <= 0) {
        mates = !fb.hasAnyLegalEvasion(false);
      } else {
        mates = !canWhiteEscape(ctx, targetMatePlies, 1);
      }
    }

    b[checkerSq] = checkerSigned;
    b[midSq] = EMPTY;
    fb.hashHi = savedHashHi;
    fb.hashLo = savedHashLo;

    if (ctx.timedOut) return false;
    if (mates) return true;
  }

  return false;
}

export function getLegalMovesFast(shogiObj: any, color: Color): Move[] {
  const fb = new FastBoard();
  const isBlack = color === Color.Black;
  fb.loadFromShogi(shogiObj, isBlack);
  const out: number[] = [];
  fb.generateAllLegalMoves(isBlack, out);
  return out.map(unpackMove);
}

export function hasAnyLegalMoveFast(shogiObj: any, color: Color): boolean {
  const fb = new FastBoard();
  const isBlack = color === Color.Black;
  fb.loadFromShogi(shogiObj, isBlack);
  const ksq = isBlack ? fb.kingB : fb.kingW;
  const chk = fb.findCheckersOn(ksq, !isBlack);
  if (chk.count > 0) return fb.hasAnyLegalEvasion(isBlack);
  const out: number[] = [];
  fb.generateAllLegalMoves(isBlack, out);
  return out.length > 0;
}

export interface DefenderResult {
  bestMove: Move | null;
  steps: number;
  mate: boolean;
  mateCount?: number;
  timeout?: boolean;
}

// Fast iterative-deepening Tsume Shogi defender.
// maxDepth = 6 covers up to 7手詰 (White2 -> Black3 -> White4 -> Black5 -> White6 -> Black7 -> mate).
export function findBestDefenderMoveFast(
  currentShogi: any,
  maxDepth: number,
  solvedAiMovesMap: Record<string, Move[]>,
  preferredAiMovesMap: Record<string, Move>,
  timeLimitMs = 1200
): DefenderResult {
  const sfenKey = currentShogi.toSFENString(1);
  const fb = new FastBoard();
  fb.loadFromShogi(currentShogi, false);

  const allMoves: number[] = [];
  fb.generateAllLegalMoves(false, allMoves);

  if (allMoves.length === 0) {
    return { bestMove: null, steps: 0, mate: true, mateCount: 0, timeout: false };
  }

  // Respect user's manually preferred Gote move if legal
  const prefMove = preferredAiMovesMap[sfenKey];
  if (prefMove) {
    const found = allMoves.find(mv => samePackedMove(mv, prefMove));
    if (found !== undefined) {
      return { bestMove: prefMove, steps: 1, mate: false, mateCount: 0, timeout: false };
    }
  }

  if (allMoves.length === 1) {
    return { bestMove: unpackMove(allMoves[0]), steps: 0, mate: false, mateCount: 0, timeout: false };
  }

  nextTTGen();
  const ctx: SearchCtx = {
    fb,
    deadline: Date.now() + timeLimitMs,
    nodes: 0,
    timedOut: false,
    sawRepetition: false,
  };

  const chk = fb.findCheckersOn(fb.kingW, true);
  const isCheck = chk.count > 0;
  const previousMoves = solvedAiMovesMap[sfenKey] || [];

  // Separate real moves from undefended interposition drops (only meaningful when in single sliding check)
  const isUndefendedDrop = (mv: number): boolean => {
    if (!isCheck || chk.count !== 1 || !chk.isSlider1) return false;
    if (mvFrom(mv) !== DROP_FROM) return false;
    return !fb.isAttacked(mvTo(mv), false);
  };

  // Iterative deepening on exact mate distances: 2 (3手詰), 4 (5手詰), 6 (7手詰), etc.
  const effectiveMaxDepth = Math.max(2, maxDepth % 2 === 0 ? maxDepth : maxDepth - 1);
  // Build depth stages: [2, 4, 6, ...] up to effectiveMaxDepth
  const stages: number[] = [];
  for (let d = 2; d <= effectiveMaxDepth; d += 2) {
    stages.push(d);
  }

  // Track exact mate distance (in plies from White's turn) for every move:
  // 0 = still surviving, else exact shortest mate distance (2 = 3手詰, 4 = 5手詰, 6 = 7手詰)
  const mateAt = new Int8Array(allMoves.length);
  const futileDrop = new Uint8Array(allMoves.length);

  // Order moves reasonably before round 1
  if (isCheck) {
    orderWhiteMoves(fb, allMoves, 0, chk.sq1);
  }

  // Optimization: cache dominance per midSq for each depth stage
  const dominatedMidSq = new Map<number, boolean>();

  for (let si = 0; si < stages.length; si++) {
    const stageDepth = stages[si]; // 2, 4, 6
    const blackRem = stageDepth - 1; // 1, 3, 5
    dominatedMidSq.clear();

    // Check if there are any surviving moves to test at this stage
    let survivors = 0;
    for (let i = 0; i < allMoves.length; i++) {
      if (mateAt[i] === 0) survivors++;
    }
    if (survivors === 0) break;

    for (let i = 0; i < allMoves.length; i++) {
      if (mateAt[i] !== 0) continue;
      if (Date.now() > ctx.deadline) {
        ctx.timedOut = true;
        break;
      }

      const mv = allMoves[i];

      // Fast drop-dominance check at root: skip redundant piece types on the same midSq
      // if Black simply capturing checker->midSq (without taking the dropped piece) already mates in blackRem!
      if (isCheck && chk.count === 1 && chk.isSlider1 && mvFrom(mv) === DROP_FROM) {
        const midSq = mvTo(mv);
        let dom = dominatedMidSq.get(midSq);
        if (dom === undefined) {
          dom = isMidSqDropDominated(ctx, chk.sq1, midSq, blackRem, 0);
          dominatedMidSq.set(midSq, dom);
          if (ctx.timedOut) break;
        }
        if (dom) {
          mateAt[i] = stageDepth;
          // If midSq is undefended, also mark futile (無駄合)
          if (!fb.isAttacked(midSq, false)) {
            futileDrop[i] = 1;
          }
          continue;
        }
      }

      fb.makeMove(mv, false, 0);
      ctx.sawRepetition = false;
      const mated = canBlackMateIn(ctx, blackRem, 1);
      fb.unmakeMove(mv, false, 0);

      if (ctx.timedOut) break;
      if (mated) {
        mateAt[i] = stageDepth;
      }
    }

    if (ctx.timedOut) break;

    // Early check: if EVERY surviving move was mated at this stage, we're done!
    // Wait: double-check if there were non-futile moves mated at this stage vs undefended drops that survived.
    let remaining = 0;
    for (let i = 0; i < allMoves.length; i++) {
      if (mateAt[i] === 0) remaining++;
    }
    if (remaining === 0) break;
  }

  // Classify every move's survival & check 無駄合 (futile interposition) accurately!
  // Determine best surviving (non-mated) or longest-mated distance among REAL (non-undefended-drop) moves first.
  let bestRealRank = -1; // 100 = escaped all stages, else exact mateAt (2,4,6)
  for (let i = 0; i < allMoves.length; i++) {
    if (isUndefendedDrop(allMoves[i])) continue;
    const rank = mateAt[i] === 0 ? 100 : mateAt[i];
    if (rank > bestRealRank) bestRealRank = rank;
  }

  // If real moves get mated in <= bestRealRank (e.g. 2 = 3手詰, 4 = 5手詰),
  // mark any undefended drop whose checker->midSq (without taking the piece) ALREADY mates in <= bestRealRank
  // as a textbook 無駄合 (futile interposition) so it doesn't artificially lengthen a 3手詰/5手詰!
  if (bestRealRank > 0 && bestRealRank < 100 && !ctx.timedOut) {
    const futileSqCache = new Map<number, boolean>();
    for (let i = 0; i < allMoves.length; i++) {
      const mv = allMoves[i];
      if (!isUndefendedDrop(mv)) continue;
      const midSq = mvTo(mv);
      let isFutile = futileSqCache.get(midSq);
      if (isFutile === undefined) {
        isFutile = isFutileInterposition(ctx, chk.sq1, midSq, bestRealRank);
        futileSqCache.set(midSq, isFutile);
      }
      if (isFutile) futileDrop[i] = 1;
    }
  }

  // Choose the best move:
  // Priority 1: Non-futile moves > futile drops (無駄合)
  // Priority 2: Escaping moves (mateAt === 0) > longest mate distance (6 > 4 > 2)
  // Priority 3: Natural tsume defense heuristic (capture attacker, prefer King/board moves over drops, cheap interposition, variety via solvedAiMovesMap)
  const effectiveMoves: number[] = [];
  let maxRank = -1;
  let hasNonFutile = false;

  for (let i = 0; i < allMoves.length; i++) {
    if (futileDrop[i] === 0) {
      hasNonFutile = true;
      break;
    }
  }

  for (let i = 0; i < allMoves.length; i++) {
    if (hasNonFutile && futileDrop[i] === 1) continue;
    const rank = mateAt[i] === 0 ? 100 : mateAt[i];
    if (rank > maxRank) {
      maxRank = rank;
      effectiveMoves.length = 0;
      effectiveMoves.push(allMoves[i]);
    } else if (rank === maxRank) {
      effectiveMoves.push(allMoves[i]);
    }
  }

  const scoreOption = (mv: number): number => {
    let score = 0;
    const from = mvFrom(mv);
    const to = mvTo(mv);
    const unpacked = unpackMove(mv);

    if (from !== DROP_FROM) {
      const captured = fb.board[to];
      if (captured !== EMPTY) {
        const capKind = captured > 0 ? captured : -captured;
        score += PIECE_VALUES[capKind] * 20;
      }
      const movingKind = mvPiece(mv);
      if (movingKind === OU) score += 25;
      else score += 15;
      if (mvPromote(mv)) score += 5;
    } else {
      // Interposition drop: prefer cheaper piece (FU > KY > KE > GI > KI > KA > HI)
      const p = mvPiece(mv);
      score -= p * 10;
      // Slightly prefer defended interposition
      if (fb.isAttacked(to, false)) score += 40;
    }

    // Variety among exact-equal longest defenses (never compromises mate length!)
    const usedCount = previousMoves.filter(pm =>
      unpacked.from?.x === pm.from?.x &&
      unpacked.from?.y === pm.from?.y &&
      unpacked.to.x === pm.to.x &&
      unpacked.to.y === pm.to.y &&
      unpacked.piece === pm.piece &&
      Boolean(unpacked.promote) === Boolean(pm.promote)
    ).length;
    score -= usedCount * 1000;

    return score + Math.random() * 0.5;
  };

  let bestMv = effectiveMoves[0] ?? allMoves[0];
  let bestScore = -Infinity;
  for (let i = 0; i < effectiveMoves.length; i++) {
    const s = scoreOption(effectiveMoves[i]);
    if (s > bestScore) {
      bestScore = s;
      bestMv = effectiveMoves[i];
    }
  }

  const isAllMate = maxRank > 0 && maxRank < 100;
  return {
    bestMove: unpackMove(bestMv),
    steps: isAllMate ? maxRank : 0,
    mate: isAllMate,
    mateCount: 0,
    timeout: ctx.timedOut,
  };
}
