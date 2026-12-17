import {
  CLASS_INFO,
  CLASS_ORDER,
  H,
  OBSTACLES,
  OBSTACLE_TRAITS,
  STANDARD,
  W,
  type Action,
  type ClassId,
  type Match,
  type Obstacle,
  type Placement,
  type Pos,
  type Side,
  type Unit,
} from "./types.ts";

const ORTHO: Pos[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

const OCT: Pos[] = [
  ...ORTHO,
  { x: 1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
];

export type AttackProfile = {
  zone: Pos[];
  targets: Pos[];
  isolated: Pos[];
  pushes: Pos[];
};

export function other(side: Side): Side {
  return side === "human" ? "rival" : "human";
}

export function samePos(a: Pos, b: Pos): boolean {
  return a.x === b.x && a.y === b.y;
}

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < W && y < H;
}

export function keyOf(p: Pos): string {
  return `${p.x},${p.y}`;
}

export function obstacleAt(
  x: number,
  y: number,
  obstacles: Obstacle[] = OBSTACLES,
): Obstacle | undefined {
  return obstacles.find((o) => o.x === x && o.y === y);
}

export function unitAt(units: Unit[], x: number, y: number): Unit | undefined {
  return units.find((u) => u.x === x && u.y === y);
}

export function freshTell(): ClassId[] {
  return [...CLASS_ORDER];
}

export function makeUnit(side: Side, place: Placement): Unit {
  return {
    id: `${side}-${place.classId}`,
    classId: place.classId,
    side,
    x: place.x,
    y: place.y,
    hp: CLASS_INFO[place.classId].hp,
    veiled: place.veiled,
    tell: freshTell(),
  };
}

export function deploySquares(side: Side, obstacles: Obstacle[] = OBSTACLES): Pos[] {
  const rows = side === "human" ? [0, 1] : [H - 2, H - 1];
  const out: Pos[] = [];
  for (const y of rows) {
    for (let x = 0; x < W; x++) {
      if (!obstacleAt(x, y, obstacles)) out.push({ x, y });
    }
  }
  return out;
}

/** Casillas del despliegue a las que esta ficha puede pasar de un movimiento. */
export function arrangeSquares(unit: Unit, units: Unit[], obstacles: Obstacle[] = OBSTACLES): Pos[] {
  const home = deploySquares(unit.side, obstacles);
  return destinations(unit, units, obstacles).filter((square) => home.some((cell) => samePos(cell, square)));
}

export function reading(unit: Unit, units: Unit[]): ClassId[] {
  if (!unit.veiled) return [unit.classId];
  const taken = new Set(
    units
      .filter((u) => u.side === unit.side && u.id !== unit.id && !u.veiled)
      .map((u) => u.classId),
  );
  const left = unit.tell.filter((c) => !taken.has(c));
  return left.length > 0 ? left : [...unit.tell];
}

export function pushDest(from: Pos, target: Pos): Pos {
  return {
    x: target.x + Math.sign(target.x - from.x),
    y: target.y + Math.sign(target.y - from.y),
  };
}

/** Aislada: ninguna de las ocho casillas vecinas tiene un aliado suyo. */
export function isolated(target: Unit, units: Unit[]): boolean {
  return alliesNear(target, units) === 0;
}

export function alliesNear(target: Unit, units: Unit[]): number {
  return units.filter(
    (u) =>
      u.id !== target.id &&
      u.side === target.side &&
      Math.max(Math.abs(u.x - target.x), Math.abs(u.y - target.y)) === 1,
  ).length;
}

export function blowDamage(actor: Unit, target: Unit, units: Unit[]): number {
  if (actor.classId === "controlador") return 0;
  if (actor.classId === "cazador") return isolated(target, units) ? 2 : 0;
  return CLASS_INFO[actor.classId].damage;
}

function canCross(obs: Obstacle): boolean {
  return !OBSTACLE_TRAITS[obs.kind].blocksMove;
}

export function destinations(
  unit: Unit,
  units: Unit[],
  obstacles: Obstacle[] = OBSTACLES,
): Pos[] {
  if (unit.classId === "saltador") return leaps(unit, units, obstacles);
  return walks(unit, units, obstacles);
}

function leaps(unit: Unit, units: Unit[], obstacles: Obstacle[]): Pos[] {
  const out: Pos[] = [];
  for (const dir of ORTHO) {
    for (let dist = 1; dist <= 5; dist++) {
      const x = unit.x + dir.x * dist;
      const y = unit.y + dir.y * dist;
      if (!inBounds(x, y)) break;
      const obs = obstacleAt(x, y, obstacles);
      if (obs) {
        if (!OBSTACLE_TRAITS[obs.kind].saltadorJump) break;
        continue;
      }
      const occ = unitAt(units, x, y);
      if (occ && occ.id !== unit.id) continue;
      out.push({ x, y });
    }
  }
  return out;
}

function walks(unit: Unit, units: Unit[], obstacles: Obstacle[]): Pos[] {
  const occupied = new Set(units.filter((u) => u.id !== unit.id).map((u) => keyOf(u)));
  const max = CLASS_INFO[unit.classId].move;
  const q: { x: number; y: number; d: number }[] = [{ x: unit.x, y: unit.y, d: 0 }];
  const seen = new Set([keyOf(unit)]);
  const out: Pos[] = [];
  while (q.length > 0) {
    const cur = q.shift()!;
    if (cur.d > 0 && !obstacleAt(cur.x, cur.y, obstacles)) out.push({ x: cur.x, y: cur.y });
    if (cur.d === max) continue;
    for (const dir of OCT) {
      const x = cur.x + dir.x;
      const y = cur.y + dir.y;
      if (!inBounds(x, y)) continue;
      const k = `${x},${y}`;
      if (seen.has(k) || occupied.has(k)) continue;
      const obs = obstacleAt(x, y, obstacles);
      if (obs && !canCross(obs)) continue;
      seen.add(k);
      q.push({ x, y, d: cur.d + 1 });
    }
  }
  return out;
}

/** Hay un camino, por turnos, hasta la casilla. Las fichas y los muros cortan; el saltador salta. */
export function canReach(unit: Unit, goal: Pos, units: Unit[], obstacles: Obstacle[] = OBSTACLES): boolean {
  if (samePos(unit, goal)) return true;
  if (unitAt(units, goal.x, goal.y)) return false;
  const seen = new Set([keyOf(unit)]);
  const q: Pos[] = [{ x: unit.x, y: unit.y }];
  while (q.length > 0) {
    const cur = q.shift()!;
    const ghost: Unit = { ...unit, x: cur.x, y: cur.y };
    const steps = unit.classId === "saltador" ? leaps(ghost, units, obstacles) : foot(ghost, units, obstacles);
    for (const step of steps) {
      if (samePos(step, goal)) return true;
      const k = keyOf(step);
      if (seen.has(k)) continue;
      seen.add(k);
      q.push(step);
    }
  }
  return false;
}

function foot(unit: Unit, units: Unit[], obstacles: Obstacle[]): Pos[] {
  const out: Pos[] = [];
  for (const dir of OCT) {
    const x = unit.x + dir.x;
    const y = unit.y + dir.y;
    if (!inBounds(x, y)) continue;
    const obs = obstacleAt(x, y, obstacles);
    if (obs && !canCross(obs)) continue;
    const occ = unitAt(units, x, y);
    if (occ && occ.id !== unit.id) continue;
    out.push({ x, y });
  }
  return out;
}

function blocksShot(obs: Obstacle): boolean {
  return OBSTACLE_TRAITS[obs.kind].blocksProjectile;
}

function blocksForce(obs: Obstacle): boolean {
  return OBSTACLE_TRAITS[obs.kind].blocksAttack;
}

function ray(
  unit: Unit,
  dir: Pos,
  max: number,
  blocked: (obs: Obstacle) => boolean,
  units: Unit[],
  obstacles: Obstacle[],
): { zone: Pos[]; enemy: Pos | null } {
  const zone: Pos[] = [];
  let enemy: Pos | null = null;
  for (let dist = 1; dist <= max; dist++) {
    const x = unit.x + dir.x * dist;
    const y = unit.y + dir.y * dist;
    if (!inBounds(x, y)) break;
    const obs = obstacleAt(x, y, obstacles);
    if (obs && blocked(obs)) break;
    const occ = unitAt(units, x, y);
    if (occ && occ.id !== unit.id) {
      if (occ.side !== unit.side) {
        zone.push({ x, y });
        enemy = { x, y };
      }
      break;
    }
    if (!obs) zone.push({ x, y });
  }
  return { zone, enemy };
}

function adjacent(
  unit: Unit,
  dirs: Pos[],
  units: Unit[],
  obstacles: Obstacle[],
): { zone: Pos[]; targets: Pos[] } {
  const zone: Pos[] = [];
  const targets: Pos[] = [];
  for (const dir of dirs) {
    const x = unit.x + dir.x;
    const y = unit.y + dir.y;
    if (!inBounds(x, y) || obstacleAt(x, y, obstacles)) continue;
    const occ = unitAt(units, x, y);
    if (occ && occ.id !== unit.id) {
      if (occ.side !== unit.side) {
        zone.push({ x, y });
        targets.push({ x, y });
      }
      continue;
    }
    zone.push({ x, y });
  }
  return { zone, targets };
}

export function pushBlock(
  from: Pos,
  target: Pos,
  units: Unit[],
  obstacles: Obstacle[] = OBSTACLES,
): string | null {
  const dest = pushDest(from, target);
  if (!inBounds(dest.x, dest.y)) return "fuera del tablero";
  const obs = obstacleAt(dest.x, dest.y, obstacles);
  if (obs) return `obstáculo detrás del objetivo (${OBSTACLE_TRAITS[obs.kind].label})`;
  if (unitAt(units, dest.x, dest.y)) return "casilla ocupada";
  return null;
}

export function attackOf(
  unit: Unit,
  units: Unit[],
  obstacles: Obstacle[] = OBSTACLES,
): AttackProfile {
  if (unit.classId === "tirador") {
    const zone: Pos[] = [];
    const targets: Pos[] = [];
    for (const dir of ORTHO) {
      const hit = ray(unit, dir, 5, blocksShot, units, obstacles);
      zone.push(...hit.zone);
      if (hit.enemy) targets.push(hit.enemy);
    }
    return { zone, targets, isolated: [], pushes: [] };
  }

  if (unit.classId === "cazador") {
    const zone: Pos[] = [];
    const targets: Pos[] = [];
    const lone: Pos[] = [];
    for (const dir of OCT) {
      const hit = ray(unit, dir, 2, blocksForce, units, obstacles);
      zone.push(...hit.zone);
      if (!hit.enemy) continue;
      const foe = unitAt(units, hit.enemy.x, hit.enemy.y);
      if (!foe || !isolated(foe, units)) continue;
      targets.push(hit.enemy);
      lone.push(hit.enemy);
    }
    return { zone, targets, isolated: lone, pushes: [] };
  }

  if (unit.classId === "controlador") {
    const zone: Pos[] = [];
    const targets: Pos[] = [];
    const pushes: Pos[] = [];
    for (const dir of ORTHO) {
      const hit = ray(unit, dir, 3, blocksForce, units, obstacles);
      zone.push(...hit.zone);
      if (!hit.enemy) continue;
      targets.push(hit.enemy);
      const dest = pushDest(unit, hit.enemy);
      if (!pushBlock(unit, hit.enemy, units, obstacles)) pushes.push(dest);
    }
    return { zone, targets, isolated: [], pushes };
  }

  const dirs = unit.classId === "saltador" ? ORTHO : OCT;
  const hit = adjacent(unit, dirs, units, obstacles);
  return { zone: hit.zone, targets: hit.targets, isolated: [], pushes: [] };
}

export function strikes(unit: Unit, units: Unit[], obstacles: Obstacle[] = OBSTACLES): Pos[] {
  return attackOf(unit, units, obstacles).targets;
}

/** Enemigo en el rayo del cazador que no se puede herir porque no está aislado. */
export function hunterBlocked(unit: Unit, units: Unit[], obstacles: Obstacle[] = OBSTACLES): Unit | null {
  if (unit.classId !== "cazador") return null;
  let best: Unit | null = null;
  let bestD = 99;
  for (const dir of OCT) {
    const hit = ray(unit, dir, 2, blocksForce, units, obstacles);
    if (!hit.enemy) continue;
    const foe = unitAt(units, hit.enemy.x, hit.enemy.y);
    if (!foe || isolated(foe, units)) continue;
    const d = Math.max(Math.abs(foe.x - unit.x), Math.abs(foe.y - unit.y));
    if (d < bestD) {
      best = foe;
      bestD = d;
    }
  }
  return best;
}

export function relocate(units: Unit[], id: string, to: Pos): Unit[] {
  return units.map((u) => (u.id === id ? { ...u, x: to.x, y: to.y } : u));
}

export function legalActions(match: Match, unitId: string): Action[] {
  if (match.winner) return [];
  const unit = match.units.find((u) => u.id === unitId);
  if (!unit || unit.side !== match.side) return [];
  const dests = [{ x: unit.x, y: unit.y }, ...destinations(unit, match.units)];
  const actions: Action[] = [];
  for (const to of dests) {
    const movedUnits = samePos(unit, to) ? match.units : relocate(match.units, unit.id, to);
    const moved = movedUnits.find((u) => u.id === unit.id)!;
    actions.push({ unitId, to, strike: null });
    for (const strike of strikes(moved, movedUnits)) {
      actions.push({ unitId, to, strike });
    }
  }
  return actions;
}

function sameAction(a: Action, b: Action): boolean {
  return (
    a.unitId === b.unitId &&
    a.to.x === b.to.x &&
    a.to.y === b.to.y &&
    (a.strike === null
      ? b.strike === null
      : b.strike !== null && a.strike.x === b.strike.x && a.strike.y === b.strike.y)
  );
}

export function applyAction(match: Match, action: Action): Match | null {
  if (match.winner) return null;
  if (!legalActions(match, action.unitId).some((a) => sameAction(a, action))) return null;

  const units = match.units.map((u) => ({ ...u, tell: [...u.tell] }));
  const actor = units.find((u) => u.id === action.unitId)!;
  actor.x = action.to.x;
  actor.y = action.to.y;
  const kills = { human: match.kills.human, rival: match.kills.rival };

  if (action.strike) {
    const target = units.find(
      (u) => u.x === action.strike!.x && u.y === action.strike!.y && u.id !== actor.id,
    );
    if (!target || target.side === actor.side) return null;
    if (actor.classId === "controlador") {
      const reason = pushBlock(actor, target, units);
      if (!reason) {
        const vacated = { x: target.x, y: target.y };
        const dest = pushDest(actor, target);
        target.x = dest.x;
        target.y = dest.y;
        const beside =
          Math.abs(actor.x - vacated.x) + Math.abs(actor.y - vacated.y) === 1;
        if (beside) {
          actor.x = vacated.x;
          actor.y = vacated.y;
        }
      }
    } else {
      const dmg = blowDamage(actor, target, units);
      if (dmg > 0) {
        actor.veiled = false;
        actor.tell = [actor.classId];
        target.hp -= dmg;
        if (target.hp <= 0) {
          kills[actor.side] += 1;
          const idx = units.findIndex((u) => u.id === target.id);
          if (idx >= 0) units.splice(idx, 1);
        }
      }
    }
  }

  const seal = STANDARD[other(actor.side)];
  let winner: Side | null = null;
  let winReason: Match["winReason"] = null;
  const foeLeft = units.some((u) => u.side !== actor.side);
  if (!foeLeft) {
    winner = actor.side;
    winReason = "limpia";
  } else if (actor.x === seal.x && actor.y === seal.y) {
    winner = actor.side;
    winReason = "sello";
  }

  return {
    units,
    kills,
    winner,
    winReason,
    side: winner ? match.side : other(match.side),
  };
}

/** Classes that could have made this silent step. Truth is always included. */
export function tellAfterMove(before: Match, action: Action): ClassId[] | null {
  const unit = before.units.find((u) => u.id === action.unitId);
  if (!unit || !unit.veiled || action.strike) return null;
  if (samePos(unit, action.to)) return null;
  const possible = CLASS_ORDER.filter((classId) => {
    const fake: Unit = { ...unit, classId, tell: [...unit.tell] };
    const units = before.units.map((u) => (u.id === unit.id ? fake : u));
    return destinations(fake, units).some((d) => samePos(d, action.to));
  });
  const next = unit.tell.filter((c) => possible.includes(c));
  return next.length > 0 ? next : possible;
}

export function emptyMatch(): Match {
  return {
    units: [],
    side: "human",
    kills: { human: 0, rival: 0 },
    winner: null,
    winReason: null,
  };
}
