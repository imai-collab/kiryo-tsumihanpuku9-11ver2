import * as ShogiModule from 'shogi.js';
import { Color, Move, Problem, Position } from '../types';
import { findBestDefenderMoveFast, getLegalMovesFast } from './fastTsume';

export const Shogi = (ShogiModule as any).Shogi || (ShogiModule as any).default || ShogiModule;
export const Piece = (ShogiModule as any).Piece || (ShogiModule as any).default?.Piece;

export const PIECE_NAMES: Record<string, string> = {
  FU: '歩',
  KY: '香',
  KE: '桂',
  GI: '銀',
  KI: '金',
  KA: '角',
  HI: '飛',
  OU: '玉',
  TO: 'と',
  NY: '杏',
  NK: '圭',
  NG: '全',
  UM: '馬',
  RY: '龍',
};

export const fillGoteHand = (shogiObj: any) => {
  const TOTAL_PIECES: Record<string, number> = { FU: 18, KY: 4, KE: 4, GI: 4, KI: 4, KA: 2, HI: 2 };
  const counts: Record<string, number> = { FU: 0, KY: 0, KE: 0, GI: 0, KI: 0, KA: 0, HI: 0 };

  for (let x = 1; x <= 9; x++) {
    for (let y = 1; y <= 9; y++) {
      const p = shogiObj.get(x, y);
      if (p) {
        let kind = p.kind;
        if (['TO', 'NY', 'NK', 'NG'].includes(kind)) {
          if (kind === 'TO') kind = 'FU';
          if (kind === 'NY') kind = 'KY';
          if (kind === 'NK') kind = 'KE';
          if (kind === 'NG') kind = 'GI';
        }
        if (kind === 'UM') kind = 'KA';
        if (kind === 'RY') kind = 'HI';
        if (counts[kind] !== undefined) counts[kind]++;
      }
    }
  }

  const senteHand = shogiObj.getHandsSummary(Color.Black);
  for (const kind in senteHand) {
    if (counts[kind] !== undefined) counts[kind] += senteHand[kind];
  }

  const goteHand = shogiObj.getHandsSummary(Color.White);
  for (const kind in goteHand) {
    while (shogiObj.getHandsSummary(Color.White)[kind] > 0) {
      shogiObj.popFromHand(kind, Color.White);
    }
  }

  for (const kind in TOTAL_PIECES) {
    const remaining = TOTAL_PIECES[kind] - counts[kind];
    for (let i = 0; i < remaining; i++) {
      shogiObj.pushToHand(new Piece('-' + kind));
    }
  }
};

export const attachAnswerImages = (probs: Problem[], imageMap: Record<string, string>): Problem[] => {
  if (!probs || !Array.isArray(probs)) return probs;
  return probs.map((prob, idx) => {
    let answerImageUrl = prob.answerImageUrl;
    if (!answerImageUrl && imageMap) {
      answerImageUrl = imageMap[`id_${prob.id}`] ||
                       (prob.title ? imageMap[`title_${prob.title}`] : undefined) ||
                       (prob.initialSfen ? imageMap[`sfen_${prob.initialSfen}`] : undefined) ||
                       imageMap[`idx_${idx}`];
    }
    return {
      ...prob,
      answerImageUrl
    };
  });
};

export const applyMoveToShogi = (shogiObj: any, move: Move) => {
  if (move.from) {
    shogiObj.move(move.from.x, move.from.y, move.to.x, move.to.y, move.promote);
  } else if (move.piece) {
    shogiObj.drop(move.to.x, move.to.y, move.piece);
  }
};

export const isSameMove = (m1?: Move | null, m2?: Move | null): boolean => {
  if (!m1 || !m2) return false;
  const fromMatch = (!m1.from && !m2.from) ||
    (m1.from?.x === m2.from?.x && m1.from?.y === m2.from?.y);
  const toMatch = m1.to.x === m2.to.x && m1.to.y === m2.to.y;
  const pieceMatch = (m1.piece || undefined) === (m2.piece || undefined);
  const promoteMatch = Boolean(m1.promote) === Boolean(m2.promote);
  return fromMatch && toMatch && pieceMatch && promoteMatch;
};

export const matchesMoveHistory = (sequence: Move[], history: Move[]): boolean => {
  if (!sequence || !history || sequence.length < history.length) return false;
  for (let i = 0; i < history.length; i++) {
    if (!isSameMove(sequence[i], history[i])) return false;
  }
  return true;
};

export const formatMovesToJapanese = (moves: Move[], initialSfen: string): string[] => {
  if (!moves || moves.length === 0) return [];
  const tempShogi = new Shogi();
  try {
    if (tempShogi.initializeFromSFENString) {
      tempShogi.initializeFromSFENString(initialSfen);
    } else if (tempShogi.initializeFromSFEN) {
      tempShogi.initializeFromSFEN(initialSfen);
    }
  } catch (e) {
    return moves.map((m, i) => `${i % 2 === 0 ? '▲' : '△'}${m.to.x}${m.to.y}`);
  }

  const KANJI_NUMS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const FULL_WIDTH_NUMS = ['', '１', '２', '３', '４', '５', '６', '７', '８', '９'];
  
  const result: string[] = [];
  let prevTo: Position | null = null;

  moves.forEach((move, index) => {
    const isSente = index % 2 === 0;
    const prefix = isSente ? '▲' : '△';
    
    let destStr = '';
    if (prevTo && prevTo.x === move.to.x && prevTo.y === move.to.y) {
      destStr = '同　';
    } else {
      destStr = `${FULL_WIDTH_NUMS[move.to.x] || move.to.x}${KANJI_NUMS[move.to.y] || move.to.y}`;
    }

    let pieceKind = '';
    if (move.from) {
      const piece = tempShogi.get(move.from.x, move.from.y);
      if (piece) pieceKind = piece.kind;
    } else if (move.piece) {
      pieceKind = move.piece;
    }

    const pieceName = PIECE_NAMES[pieceKind] || pieceKind || '駒';
    
    let actionStr = '';
    if (move.promote) {
      actionStr = '成';
    } else if (move.piece) {
      actionStr = '打';
    }

    result.push(`${prefix}${destStr}${pieceName}${actionStr}`);

    try {
      applyMoveToShogi(tempShogi, move);
    } catch (e) {}
    prevTo = move.to;
  });

  return result;
};

export const cloneShogi = (shogiObj: any) => {
  const newShogi = new Shogi();
  const sfen = shogiObj.toSFENString ? shogiObj.toSFENString(1) : shogiObj.toSFEN(1);
  if (newShogi.initializeFromSFENString) {
    newShogi.initializeFromSFENString(sfen);
  } else if (newShogi.initializeFromSFEN) {
    newShogi.initializeFromSFEN(sfen);
  }
  return newShogi;
};

export const compressImage = (file: File, maxWidth = 1200, maxHeight = 1200, quality = 0.82): Promise<string> => {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const rawDataUrl = event.target?.result as string;
      if (!rawDataUrl) {
        resolve('');
        return;
      }
      try {
        const img = new Image();
        img.onload = () => {
          try {
            let width = img.width || 800;
            let height = img.height || 600;

            if (width > maxWidth || height > maxHeight) {
              if (width / height > maxWidth / maxHeight) {
                height = Math.round((height * maxWidth) / width);
                width = maxWidth;
              } else {
                width = Math.round((width * maxHeight) / height);
                height = maxHeight;
              }
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(rawDataUrl);
              return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            const compressedUrl = canvas.toDataURL('image/jpeg', quality);
            resolve(compressedUrl || rawDataUrl);
          } catch (e) {
            console.warn("Canvas compression error, using raw image:", e);
            resolve(rawDataUrl);
          }
        };
        img.onerror = (err) => {
          console.warn("Image load error in compressImage, using raw image:", err);
          resolve(rawDataUrl);
        };
        img.src = rawDataUrl;
      } catch (e) {
        console.warn("Image compression exception, using raw image:", e);
        resolve(rawDataUrl);
      }
    };
    reader.onerror = (err) => {
      console.error("FileReader error in compressImage:", err);
      resolve('');
    };
    reader.readAsDataURL(file);
  });
};

export const getLegalMoves = (currentShogi: any, color: Color): Move[] => {
  return getLegalMovesFast(currentShogi, color);
};

export const findBestDefenderMove = (
  currentShogi: any,
  maxDepth: number,
  solvedAiMovesMap: Record<string, Move[]>,
  preferredAiMovesMap: Record<string, Move>
): { bestMove: Move | null, steps: number, mate: boolean, mateCount?: number, timeout?: boolean } => {
  return findBestDefenderMoveFast(currentShogi, maxDepth, solvedAiMovesMap, preferredAiMovesMap);
};
