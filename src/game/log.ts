import { alliesNear, canReach, hunterBlocked, obstacleAt, pushBlock, strikes } from "./rules.ts";
import {
  CLASS_INFO,
  H,
  OBSTACLE_TRAITS,
  STANDARD,
  W,
  type Action,
  type ClassId,
  type Match,
  type Pos,
  type Side,
  type WinReason,
} from "./types.ts";

const FILES = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export type OpeningUnit = { side: Side; classId: ClassId; x: number; y: number };

export type JournalEntry = {
  turn: number;
  side: Side;
  classId: ClassId;
  from: Pos;
  to: Pos;
  strike: Pos | null;
  targetClass: ClassId | null;
  damage: number;
  killed: boolean;
  pushedTo: Pos | null;
  fail: string | null;
  revealed: boolean;
  obstacles: string[];
  targetDist: number | null;
  isolated: boolean | null;
  alliesAdjacent: number | null;
  attackNote: string | null;
  deniedClass: ClassId | null;
  goalSquare: string | null;
  goalDist: number | null;
  goalHeld: boolean | null;
  goalRoute: boolean | null;
  noAttack: string | null;
  stall: string | null;
  advanced: boolean;
};

export function squareName(p: Pos): string {
  return `${FILES[p.x] ?? "?"}${p.y + 1}`;
}

export function squaresWalked(from: Pos, to: Pos): number {
  return Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
}

function sealHeld(match: Match, pos: Pos): string {
  return match.units.find((u) => u.x === pos.x && u.y === pos.y)?.side ?? "-";
}

function tookDamage(before: Match, after: Match): boolean {
  if (before.kills.human !== after.kills.human || before.kills.rival !== after.kills.rival) return true;
  for (const unit of before.units) {
    const next = after.units.find((u) => u.id === unit.id);
    if (!next || next.hp < unit.hp) return true;
  }
  return false;
}

/** Turnos seguidos sin daño, sin cambio de sello y sin acercarse al objetivo. */
export function quietAfter(before: Match, after: Match, actorId: string, prev: number): number {
  const actor = before.units.find((u) => u.id === actorId);
  const landed = after.units.find((u) => u.id === actorId);
  if (!actor) return prev;
  const goal = actor.side === "human" ? STANDARD.rival : STANDARD.human;
  const closer = !!landed && squaresWalked(landed, goal) < squaresWalked(actor, goal);
  const sealChanged =
    sealHeld(before, STANDARD.human) !== sealHeld(after, STANDARD.human) ||
    sealHeld(before, STANDARD.rival) !== sealHeld(after, STANDARD.rival);
  if (closer || tookDamage(before, after) || sealChanged) return 0;
  return prev + 1;
}

export function stallLine(quiet: number): string | null {
  if (quiet >= 8 && quiet % 4 === 0) {
    return `sin daño, sin cambio de sello y sin acercarse al objetivo durante ${quiet} turnos`;
  }
  return null;
}

function lineObstacles(from: Pos, to: Pos): string[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  if (steps <= 1) return [];
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  if (sx !== 0 && sy !== 0 && Math.abs(dx) !== Math.abs(dy)) return [];
  const names: string[] = [];
  for (let i = 1; i < steps; i++) {
    const x = from.x + sx * i;
    const y = from.y + sy * i;
    const obs = obstacleAt(x, y);
    if (obs) names.push(`${OBSTACLE_TRAITS[obs.kind].label} ${squareName(obs)}`);
  }
  return names;
}

export function recordAction(
  before: Match,
  action: Action,
  after: Match,
  turn: number,
  note?: { cpu?: boolean; quiet?: number },
): JournalEntry {
  const actor = before.units.find((u) => u.id === action.unitId)!;
  const standing = { ...actor, x: action.to.x, y: action.to.y };
  const movedBoard = before.units.map((u) => (u.id === actor.id ? standing : u));
  const target = action.strike
    ? before.units.find((u) => u.x === action.strike!.x && u.y === action.strike!.y && u.id !== actor.id)
    : undefined;
  const afterTarget = target ? after.units.find((u) => u.id === target.id) : undefined;
  const afterActor = after.units.find((u) => u.id === actor.id);
  const landed = afterActor ? { x: afterActor.x, y: afterActor.y } : { x: action.to.x, y: action.to.y };
  const killed = !!target && !afterTarget;
  let pushedTo: Pos | null = null;
  let fail: string | null = null;
  let damage = 0;
  if (target && actor.classId === "controlador") {
    fail = pushBlock(standing, target, movedBoard);
    if (!fail && afterTarget) pushedTo = { x: afterTarget.x, y: afterTarget.y };
  } else if (target && afterTarget && afterTarget.hp < target.hp) {
    damage = target.hp - afterTarget.hp;
  } else if (target && killed) {
    damage = target.hp;
  }
  const advanced =
    actor.classId === "controlador" && (landed.x !== action.to.x || landed.y !== action.to.y);
  const obstacles = [...lineObstacles(actor, action.to), ...(target ? lineObstacles(standing, target) : [])];
  const actorAt = afterActor ?? standing;
  const boardAfter = after.units;
  let targetDist: number | null = null;
  let lone: boolean | null = null;
  let alliesAdjacent: number | null = null;
  let attackNote: string | null = null;
  let deniedClass: ClassId | null = null;
  if (actor.classId === "cazador" && target) {
    targetDist = squaresWalked(standing, target);
    lone = alliesNear(target, movedBoard) === 0;
    alliesAdjacent = alliesNear(target, movedBoard);
  } else if (actor.classId === "cazador" && !target) {
    const denied = hunterBlocked(actorAt, boardAfter);
    if (denied) {
      attackNote = "objetivo no aislado";
      deniedClass = denied.classId;
      targetDist = squaresWalked(actorAt, denied);
      lone = false;
      alliesAdjacent = alliesNear(denied, boardAfter);
    }
  }
  const cpu = note?.cpu === true;
  const goal = actor.side === "human" ? STANDARD.rival : STANDARD.human;
  const goalHeld = boardAfter.some((u) => u.x === goal.x && u.y === goal.y);
  let noAttack: string | null = null;
  if (cpu && !action.strike) {
    if (actor.classId === "cazador" && hunterBlocked(actorAt, boardAfter)) noAttack = "objetivo no aislado";
    else if (strikes(actorAt, boardAfter).length === 0) noAttack = "no hay enemigo en alcance";
    else noAttack = "había un ataque legal y no lo usó";
  }
  return {
    turn,
    side: actor.side,
    classId: actor.classId,
    from: { x: actor.x, y: actor.y },
    to: actor.classId === "controlador" ? landed : { x: action.to.x, y: action.to.y },
    strike: action.strike ? { x: action.strike.x, y: action.strike.y } : null,
    targetClass: target?.classId ?? null,
    damage,
    killed,
    pushedTo,
    fail,
    revealed: actor.veiled && !after.units.find((u) => u.id === actor.id)?.veiled,
    obstacles,
    targetDist,
    isolated: lone,
    alliesAdjacent,
    attackNote,
    deniedClass,
    goalSquare: cpu ? squareName(goal) : null,
    goalDist: cpu ? squaresWalked(landed, goal) : null,
    goalHeld: cpu ? goalHeld : null,
    goalRoute: cpu ? canReach(actorAt, goal, boardAfter) : null,
    noAttack,
    stall: stallLine(note?.quiet ?? 0),
    advanced,
  };
}

function sideLabel(side: Side, players: { human: string; rival: string }): string {
  return side === "human" ? players.human : players.rival;
}

function clock(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m} min ${s} s` : `${s} s`;
}

export function formatLog(input: {
  matchNo: number;
  players: { human: string; rival: string };
  opening: OpeningUnit[];
  journal: JournalEntry[];
  winner: Side | null;
  winReason: WinReason | null;
  startedAt: number;
  endedAt: number | null;
  unitsLeft: Record<Side, number>;
  kills: Record<Side, number>;
}): string {
  const no = String(input.matchNo).padStart(3, "0");
  const lines: string[] = [
    `PARTIDA #${no}`,
    "",
    `TABLERO: ${W}x${H}`,
    `JUGADOR 1: ${input.players.human}`,
    `JUGADOR 2: ${input.players.rival}`,
    "",
    "UNIDADES INICIALES",
    "",
    "J1:",
  ];
  for (const unit of input.opening.filter((u) => u.side === "human")) {
    lines.push(`${CLASS_INFO[unit.classId].name} — ${squareName(unit)}`);
  }
  lines.push("", "J2:");
  for (const unit of input.opening.filter((u) => u.side === "rival")) {
    lines.push(`${CLASS_INFO[unit.classId].name} — ${squareName(unit)}`);
  }
  lines.push("", "--------------------------------", "");
  if (input.journal.length === 0) lines.push("Sin turnos todavía.", "");
  for (const entry of input.journal) {
    lines.push(`TURNO ${entry.turn}`);
    lines.push(`Jugador: ${entry.side === "human" ? "Jugador 1" : "Jugador 2"} (${sideLabel(entry.side, input.players)})`);
    lines.push("");
    lines.push(CLASS_INFO[entry.classId].name);
    if (entry.from.x === entry.to.x && entry.from.y === entry.to.y) {
      lines.push("Movimiento: ninguno");
    } else {
      lines.push(`Movimiento: ${squareName(entry.from)} → ${squareName(entry.to)}`);
      lines.push(`Casillas recorridas: ${squaresWalked(entry.from, entry.to)}`);
    }
    if (entry.obstacles.length > 0) lines.push(`Obstáculos: ${entry.obstacles.join(", ")}`);
    if (entry.classId === "cazador" && entry.attackNote) {
      lines.push("Ataque: no disponible");
      lines.push(`Motivo: ${entry.attackNote}`);
      if (entry.deniedClass) lines.push(`Objetivo: ${CLASS_INFO[entry.deniedClass].name}`);
      if (entry.targetDist !== null) lines.push(`Distancia: ${entry.targetDist}`);
      lines.push("Objetivo aislado: NO");
      if (entry.alliesAdjacent !== null) lines.push(`Aliados adyacentes al objetivo: ${entry.alliesAdjacent}`);
      lines.push("Resultado: sin daño");
      lines.push("Daño: 0");
    } else if (!entry.strike || !entry.targetClass) {
      lines.push("Ataque: ninguno");
    } else if (entry.classId === "controlador") {
      lines.push(`Empuje: ${squareName(entry.strike)}`);
      lines.push(`Objetivo: ${CLASS_INFO[entry.targetClass].name}`);
      if (entry.fail) {
        lines.push("Resultado: FALLÓ");
        lines.push(`Razón: ${entry.fail}`);
      } else {
        lines.push(`Resultado: empujado a ${entry.pushedTo ? squareName(entry.pushedTo) : "?"}`);
        if (entry.advanced) lines.push(`Avance: ocupó ${squareName(entry.to)}`);
      }
    } else {
      lines.push(`Ataque: ${squareName(entry.strike)}`);
      lines.push(`Objetivo: ${CLASS_INFO[entry.targetClass].name}`);
      if (entry.classId === "cazador") {
        if (entry.targetDist != null) lines.push(`Distancia: ${entry.targetDist}`);
        if (entry.isolated != null) lines.push(`Objetivo aislado: ${entry.isolated ? "SÍ" : "NO"}`);
        if (entry.alliesAdjacent != null) lines.push(`Aliados adyacentes al objetivo: ${entry.alliesAdjacent}`);
      }
      if (entry.killed) lines.push("Resultado: eliminado");
      else if (entry.damage > 0) lines.push("Resultado: impacto");
      else lines.push("Resultado: sin daño");
      lines.push(`Daño: ${entry.damage}`);
    }
    if (entry.goalSquare) {
      lines.push(`Objetivo de victoria: ${entry.goalSquare}`);
      lines.push(`Distancia al objetivo: ${entry.goalDist ?? "?"}`);
      lines.push(`Objetivo controlado: ${entry.goalHeld ? "SÍ" : "NO"}`);
      lines.push(`Ruta legal: ${entry.goalRoute ? "SÍ" : "NO"}`);
    }
    if (entry.noAttack) lines.push(`Sin ataque: ${entry.noAttack}`);
    if (entry.stall) lines.push(`Estancamiento: ${entry.stall}`);
    if (entry.revealed) lines.push("Oculto: se reveló al infligir daño");
    lines.push("", "--------------------------------", "");
  }
  const reason =
    input.winReason === "sello" ? "objetivo del tablero" : input.winReason === "limpia" ? "eliminación" : null;
  lines.push("RESULTADO", "");
  if (input.winner) {
    lines.push(`Ganador: ${sideLabel(input.winner, input.players)}`);
    if (reason) lines.push(`Condición: ${reason}`);
  } else {
    lines.push("Ganador: en curso");
  }
  lines.push(`Turnos: ${input.journal.length}`);
  lines.push(`Unidades restantes ${input.players.human}: ${input.unitsLeft.human}`);
  lines.push(`Unidades restantes ${input.players.rival}: ${input.unitsLeft.rival}`);
  lines.push(`Unidades eliminadas ${input.players.human}: ${input.kills.rival}`);
  lines.push(`Unidades eliminadas ${input.players.rival}: ${input.kills.human}`);
  const end = input.endedAt ?? Date.now();
  lines.push(`Duración: ${clock(end - input.startedAt)}`);
  lines.push("");
  return lines.join("\n");
}

export function logFileName(matchNo: number): string {
  return `finta-partida-${String(matchNo).padStart(3, "0")}.txt`;
}

export function isHandheld(): boolean {
  if (typeof navigator === "undefined") return false;
  if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) return true;
  return navigator.maxTouchPoints > 1 && window.matchMedia("(pointer: coarse)").matches;
}

function logFile(text: string, matchNo: number): File {
  return new File([text], logFileName(matchNo), { type: "text/plain" });
}

/** En el teléfono hay que abrir la hoja del sistema. Se llama en el mismo clic. */
export function offerPhoneLog(text: string, matchNo: number): Promise<"file" | "text"> | null {
  if (!isHandheld() || typeof navigator.share !== "function") return null;
  const name = logFileName(matchNo);
  try {
    const file = logFile(text, matchNo);
    const asFile = !!navigator.canShare?.({ files: [file] });
    const task = asFile
      ? navigator.share({ files: [file], title: name })
      : navigator.share({ title: name, text });
    return task.then(() => (asFile ? "file" : "text"));
  } catch {
    return null;
  }
}

export async function copyLog(text: string): Promise<boolean> {
  const plain = text.replace(/\r?\n/g, "\r\n");
  const area = document.createElement("textarea");
  area.value = plain;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.focus();
  area.select();
  area.setSelectionRange(0, plain.length);
  let legacy = false;
  try {
    legacy = document.execCommand("copy");
  } catch {
    legacy = false;
  }
  let modern = false;
  try {
    await navigator.clipboard.writeText(plain);
    modern = true;
  } catch {
    modern = false;
  }
  area.remove();
  return modern || legacy;
}

/** En escritorio, el navegador sí puede dejar el .txt en Descargas. */
export function downloadLog(text: string, matchNo: number): string {
  const name = logFileName(matchNo);
  const frameId = "finta-download-frame";
  let frame = document.getElementById(frameId);
  if (!(frame instanceof HTMLIFrameElement)) {
    const created = document.createElement("iframe");
    created.id = frameId;
    created.name = frameId;
    created.hidden = true;
    created.setAttribute("aria-hidden", "true");
    created.tabIndex = -1;
    document.body.appendChild(created);
    frame = created;
  }
  const form = document.createElement("form");
  form.method = "POST";
  form.action = "/api/finta-log";
  form.target = frameId;
  form.acceptCharset = "UTF-8";
  form.hidden = true;
  const textField = document.createElement("textarea");
  textField.name = "text";
  textField.value = `\uFEFF${text}`;
  const nameField = document.createElement("input");
  nameField.type = "hidden";
  nameField.name = "filename";
  nameField.value = name;
  form.append(textField, nameField);
  document.body.appendChild(form);
  form.submit();
  form.remove();
  return name;
}
