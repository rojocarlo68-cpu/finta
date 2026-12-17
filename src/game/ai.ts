import { applyAction, blowDamage, deploySquares, destinations, legalActions, pushBlock, reading, samePos, strikes } from "./rules.ts";
import {
  CLASS_INFO,
  CLASS_ORDER,
  H,
  RIVAL_PATTERNS,
  STANDARD,
  type Action,
  type ClassId,
  type Match,
  type Pos,
  type Unit,
} from "./types.ts";

function shuffle<T>(list: T[], rng: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

export function deployRival(rng: () => number): Unit[] {
  const pattern = RIVAL_PATTERNS[Math.floor(rng() * RIVAL_PATTERNS.length)] ?? RIVAL_PATTERNS[0]!;
  const legal = new Set(deploySquares("rival").map((p) => `${p.x},${p.y}`));
  return pattern.map((place) => {
    if (!legal.has(`${place.x},${place.y}`)) {
      throw new Error(`despliegue rival inválido ${place.classId}`);
    }
    return {
      id: `rival-${place.classId}`,
      classId: place.classId,
      side: "rival" as const,
      x: place.x,
      y: place.y,
      hp: CLASS_INFO[place.classId].hp,
      veiled: place.veiled,
      tell: [...CLASS_ORDER],
    };
  });
}

function dist(a: Pos, b: Pos): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function cheb(a: Pos, b: Pos): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function nearestCheb(from: Pos, units: Unit[], side: Unit["side"]): number {
  let best = 99;
  for (const unit of units) {
    if (unit.side === side) continue;
    const d = cheb(from, unit);
    if (d < best) best = d;
  }
  return best;
}

function fewLeft(match: Match): boolean {
  let human = 0;
  let rival = 0;
  for (const unit of match.units) {
    if (unit.side === "human") human += 1;
    else rival += 1;
  }
  return human <= 2 && rival <= 2;
}

function isPass(match: Match, action: Action): boolean {
  const actor = match.units.find((u) => u.id === action.unitId);
  return !!actor && !action.strike && samePos(actor, action.to);
}

function threatens(enemy: Unit, pos: Pos, units: Unit[]): boolean {
  const spots = [{ x: enemy.x, y: enemy.y }, ...destinations(enemy, units)];
  for (const spot of spots) {
    const reach =
      enemy.classId === "tirador" ? 5 : enemy.classId === "controlador" ? 3 : enemy.classId === "cazador" ? 4 : 1;
    if (dist(spot, pos) > reach) continue;
    const moved = { ...enemy, x: spot.x, y: spot.y };
    const board = units.map((u) => (u.id === enemy.id ? moved : u));
    if (strikes(moved, board).some((s) => samePos(s, pos))) return true;
  }
  return false;
}

function dangerAt(pos: Pos, match: Match, victimSide: "human" | "rival"): number {
  let danger = 0;
  for (const enemy of match.units) {
    if (enemy.side === victimSide) continue;
    const classes: ClassId[] =
      enemy.veiled && enemy.side === "human" ? reading(enemy, match.units) : [enemy.classId];
    let best = 0;
    for (const classId of classes) {
      const fake = { ...enemy, classId };
      const board = match.units.map((u) => (u.id === enemy.id ? fake : u));
      if (!threatens(fake, pos, board)) continue;
      const value = CLASS_INFO[classId].damage === 0 ? 16 : CLASS_INFO[classId].damage * 30;
      if (value > best) best = value;
    }
    danger += best;
  }
  return danger;
}

export function humanThreatensSeal(match: Match): boolean {
  const seal = STANDARD.rival;
  if (match.units.some((u) => samePos(u, seal))) return false;
  for (const unit of match.units) {
    if (unit.side !== "human") continue;
    const classes = unit.veiled ? reading(unit, match.units) : [unit.classId];
    for (const classId of classes) {
      const fake = { ...unit, classId };
      const board = match.units.map((u) => (u.id === unit.id ? fake : u));
      if (destinations(fake, board).some((d) => samePos(d, seal))) return true;
    }
  }
  return false;
}

function visibleHp(unit: Unit, units: Unit[]): number {
  if (unit.side === "rival" || !unit.veiled) return unit.hp;
  const opts = reading(unit, units);
  const sum = opts.reduce((acc, classId) => acc + CLASS_INFO[classId].hp, 0);
  return sum / Math.max(1, opts.length);
}

function speedOf(unit: Unit, units: Unit[]): number {
  if (unit.side === "rival" || !unit.veiled) return CLASS_INFO[unit.classId].move;
  const opts = reading(unit, units);
  return Math.max(...opts.map((c) => CLASS_INFO[c].move));
}

export function evalRival(match: Match): number {
  if (match.winner === "rival") return 100_000;
  if (match.winner === "human") return -100_000;
  let score = (match.kills.rival - match.kills.human) * 380;
  for (const unit of match.units) {
    const sign = unit.side === "rival" ? 1 : -1;
    score += sign * visibleHp(unit, match.units) * 42;
    const goal = unit.side === "rival" ? STANDARD.human : STANDARD.rival;
    const speed = speedOf(unit, match.units);
    score += sign * (16 - dist(unit, goal)) * (speed >= 3 ? 12 : 7);
    if (fewLeft(match)) {
      score += sign * (12 - cheb(unit, goal)) * 22;
      score += sign * (8 - nearestCheb(unit, match.units, unit.side)) * 8;
    }
    if (unit.side === "rival" && unit.classId === "tanque" && samePos(unit, STANDARD.rival)) {
      score += 28;
    }
  }
  if (humanThreatensSeal(match)) score -= 760;
  for (const unit of match.units) {
    if (unit.side !== "rival") continue;
    score -= dangerAt(unit, match, "rival") * 0.85;
  }
  return score;
}

function strikeExpectation(match: Match, action: Action): number {
  if (!action.strike) return 0;
  const actor = match.units.find((u) => u.id === action.unitId);
  const target = match.units.find((u) => u.x === action.strike!.x && u.y === action.strike!.y);
  if (!actor || !target) return 0;
  if (actor.classId === "controlador") {
    const actorAt = { ...actor, x: action.to.x, y: action.to.y };
    const board = match.units.map((u) => (u.id === actor.id ? actorAt : u));
    if (pushBlock(actorAt, target, board)) return 0;
    const beside = Math.abs(actorAt.x - target.x) + Math.abs(actorAt.y - target.y) === 1;
    return beside ? 80 : 46;
  }
  const actorAt = { ...actor, x: action.to.x, y: action.to.y };
  const board = match.units.map((u) => (u.id === actor.id ? actorAt : u));
  const dmg = blowDamage(actorAt, target, board);
  if (dmg <= 0) return 0;
  if (!target.veiled) return target.hp <= dmg ? 500 : dmg * 60;
  const opts = reading(target, match.units);
  const sum = opts.reduce((acc, classId) => {
    const hp = CLASS_INFO[classId].hp;
    return acc + (hp <= dmg ? 500 : dmg * 60);
  }, 0);
  return sum / opts.length;
}

function cheapScore(match: Match, action: Action, sealThreat: boolean): number {
  const actor = match.units.find((u) => u.id === action.unitId);
  if (!actor) return -9999;
  let score = strikeExpectation(match, action);
  const goal = STANDARD.human;
  const few = fewLeft(match);
  score += (dist(actor, goal) - dist(action.to, goal)) * (CLASS_INFO[actor.classId].move >= 3 ? 14 : 8);
  score += (cheb(actor, goal) - cheb(action.to, goal)) * (few ? 48 : 16);
  score +=
    (nearestCheb(actor, match.units, actor.side) - nearestCheb(action.to, match.units, actor.side)) *
    (few ? 20 : 5);
  if (samePos(action.to, goal)) score += 5000;
  if (sealThreat && samePos(action.to, STANDARD.rival)) score += few ? 4000 : 900;
  if (samePos(actor, action.to) && !action.strike) score -= few ? 400 : 40;
  return score;
}

function scoreAction(match: Match, action: Action, rng: () => number): number {
  const actor = match.units.find((u) => u.id === action.unitId);
  const target = action.strike
    ? match.units.find((u) => u.x === action.strike!.x && u.y === action.strike!.y)
    : undefined;
  const uncertain =
    !!target && target.veiled && target.side === "human" && reading(target, match.units).length > 1;

  const consider = (hyp: Match): number => {
    const after = applyAction(hyp, action);
    if (!after) return -50_000;
    return evalRival(after);
  };

  if (uncertain && target && actor) {
    const opts = reading(target, match.units);
    let total = 0;
    for (const classId of opts) {
      const hyp: Match = {
        ...match,
        units: match.units.map((u) =>
          u.id === target.id
            ? { ...u, classId, hp: CLASS_INFO[classId].hp, tell: [...u.tell] }
            : u,
        ),
      };
      total += consider(hyp);
    }
    return total / opts.length + rng() * 5;
  }
  return consider(match) + rng() * 5;
}

export function chooseRivalAction(match: Match, rng: () => number = Math.random): Action {
  const actions: Action[] = [];
  for (const unit of match.units) {
    if (unit.side === "rival") actions.push(...legalActions(match, unit.id));
  }
  const active = actions.filter((action) => !isPass(match, action));
  const poolActions = active.length > 0 ? active : actions;
  if (poolActions.length === 0) {
    const any = match.units.find((u) => u.side === "rival");
    if (!any) throw new Error("el rival no tiene unidades");
    return { unitId: any.id, to: { x: any.x, y: any.y }, strike: null };
  }
  const sealThreat = humanThreatensSeal(match);
  const ranked = poolActions
    .map((action) => ({ action, cheap: cheapScore(match, action, sealThreat) }))
    .sort((a, b) => b.cheap - a.cheap);
  const pool = ranked.slice(0, 12);
  let best = pool[0]!.action;
  let bestScore = -Infinity;
  const started = performance.now();
  for (const item of pool) {
    if (performance.now() - started > 80) break;
    const score = scoreAction(match, item.action, rng);
    if (score > bestScore) {
      bestScore = score;
      best = item.action;
    }
  }
  return best;
}

function mirrorToRival(match: Match): Match {
  const flip = (y: number) => H - 1 - y;
  return {
    ...match,
    side: "rival",
    winner: match.winner === "human" ? "rival" : match.winner === "rival" ? "human" : null,
    kills: { human: match.kills.rival, rival: match.kills.human },
    units: match.units.map((u) => ({ ...u, side: u.side === "human" ? "rival" : "human", y: flip(u.y) })),
  };
}

/** Juega el bando que tiene el turno. El lado humano se espeja para reutilizar la CPU. */
export function chooseSideAction(match: Match, rng: () => number = Math.random): Action {
  if (match.side === "rival") return chooseRivalAction(match, rng);
  const flip = (y: number) => H - 1 - y;
  const action = chooseRivalAction(mirrorToRival(match), rng);
  return {
    unitId: action.unitId,
    to: { x: action.to.x, y: flip(action.to.y) },
    strike: action.strike ? { x: action.strike.x, y: flip(action.strike.y) } : null,
  };
}

export { shuffle };
