import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseRivalAction, chooseSideAction, deployRival } from "./ai.ts";
import { formatLog, quietAfter, recordAction, stallLine } from "./log.ts";
import { initialPhase, reduce } from "./machine.ts";
import {
  applyAction,
  blowDamage,
  destinations,
  legalActions,
  strikes,
  tellAfterMove,
} from "./rules.ts";
import {
  CLASS_INFO,
  CLASS_ORDER,
  H,
  OBSTACLES,
  QUICK_HUMAN,
  RIVAL_PATTERNS,
  STANDARD,
  type Match,
  type Unit,
} from "./types.ts";

function unit(partial: Pick<Unit, "classId" | "side" | "x" | "y"> & Partial<Unit>): Unit {
  return {
    id: partial.id ?? `${partial.side}-${partial.classId}-${partial.x}${partial.y}`,
    hp: partial.hp ?? CLASS_INFO[partial.classId].hp,
    veiled: partial.veiled ?? false,
    tell: partial.tell ?? [...CLASS_ORDER],
    ...partial,
  };
}

function match(units: Unit[], side: Match["side"] = "human"): Match {
  return { units, side, kills: { human: 0, rival: 0 }, winner: null, winReason: null };
}

describe("tablero", () => {
  it("es simétrico y el sello queda libre", () => {
    for (const obs of OBSTACLES) {
      const mirror = OBSTACLES.find((o) => o.x === obs.x && o.y === H - 1 - obs.y && o.kind === obs.kind);
      assert.ok(mirror, `${obs.kind} ${obs.x},${obs.y}`);
    }
    assert.equal(
      OBSTACLES.some((o) => o.x === STANDARD.human.x && o.y === STANDARD.human.y),
      false,
    );
  });

  it("el saltador cruza la pared en línea y el tirador no la pisa", () => {
    const jumper = unit({ classId: "saltador", side: "human", x: 4, y: 4 });
    const shooter = unit({ classId: "tirador", side: "human", x: 4, y: 4 });
    assert.equal(destinations(jumper, [jumper]).some((d) => d.x === 4 && d.y === 6), true);
    assert.equal(destinations(shooter, [shooter]).some((d) => d.x === 4 && d.y === 5), false);
    assert.equal(destinations(jumper, [jumper]).some((d) => d.x === 4 && d.y === 5), false);
  });

  it("el explorador no atraviesa el seto y nadie pisa la malla", () => {
    const corridor = [
      { x: 0, y: 2, kind: "seto" as const },
      { x: 1, y: 1, kind: "roca" as const },
      { x: 1, y: 2, kind: "roca" as const },
      { x: 1, y: 3, kind: "roca" as const },
    ];
    const scout = unit({ classId: "explorador", side: "human", x: 0, y: 1 });
    const jumper = unit({ classId: "saltador", side: "human", x: 0, y: 1 });
    assert.equal(destinations(scout, [scout], corridor).some((d) => d.x === 0 && d.y === 3), false);
    assert.equal(destinations(scout, [scout], corridor).some((d) => d.x === 0 && d.y === 2), false);
    assert.equal(destinations(jumper, [jumper], corridor).some((d) => d.x === 0 && d.y === 3), true);
    const onBoard = unit({ classId: "explorador", side: "human", x: 2, y: 2 });
    assert.equal(destinations(onBoard, [onBoard]).some((d) => d.x === 2 && d.y === 4), false);
    const beside = unit({ classId: "explorador", side: "human", x: 6, y: 2 });
    assert.equal(destinations(beside, [beside]).some((d) => d.x === 6 && d.y === 3), false);
    const tank = unit({ classId: "tanque", side: "human", x: 0, y: 0 });
    assert.equal(destinations(tank, [tank]).some((d) => d.y > 1), false);
  });

  it("la diagonal cuesta una casilla", () => {
    const scout = unit({ classId: "explorador", side: "human", x: 10, y: 4 });
    const shooter = unit({ classId: "tirador", side: "human", x: 10, y: 4 });
    assert.equal(destinations(shooter, [shooter]).some((d) => d.x === 8 && d.y === 2), true);
    assert.equal(destinations(scout, [scout]).some((d) => d.x === 7 && d.y === 1), true);
    assert.equal(destinations(shooter, [shooter]).some((d) => d.x === 7 && d.y === 1), false);
  });
});

describe("ataques", () => {
  it("el tirador dispara en cruz, atraviesa la malla y la pared lo corta", () => {
    const shooter = unit({ classId: "tirador", side: "human", x: 0, y: 0 });
    const beside = unit({ classId: "explorador", side: "rival", x: 0, y: 1 });
    const diag = unit({ classId: "explorador", side: "rival", x: 1, y: 1, id: "diag" });
    assert.equal(strikes(shooter, [shooter, beside]).some((s) => s.y === 1), true);
    assert.equal(strikes(shooter, [shooter, diag]).length, 0);
    const through = unit({ classId: "tirador", side: "human", x: 6, y: 1 });
    const pastMesh = unit({ classId: "explorador", side: "rival", x: 6, y: 4 });
    assert.equal(strikes(through, [through, pastMesh]).some((s) => s.y === 4), true);
    const blocked = unit({ classId: "tirador", side: "human", x: 4, y: 7 });
    const beyond = unit({ classId: "explorador", side: "rival", x: 4, y: 3 });
    assert.equal(strikes(blocked, [blocked, beyond]).length, 0);
    const far = unit({ classId: "tirador", side: "human", x: 0, y: 0 });
    const sixth = unit({ classId: "explorador", side: "rival", x: 0, y: 6, id: "far" });
    const fifth = unit({ classId: "explorador", side: "rival", x: 0, y: 5, id: "near" });
    assert.equal(strikes(far, [far, sixth]).length, 0);
    assert.equal(strikes(far, [far, fifth]).some((s) => s.y === 5), true);
    const throughHedge = unit({ classId: "tirador", side: "human", x: 2, y: 2, id: "hedge-shot" });
    const pastHedge = unit({ classId: "explorador", side: "rival", x: 2, y: 5, id: "past-hedge" });
    assert.equal(strikes(throughHedge, [throughHedge, pastHedge]).some((s) => s.y === 5), true);
  });

  it("el cazador hiere 2 solo si el objetivo está aislado", () => {
    const hunter = unit({ classId: "cazador", side: "human", x: 3, y: 0, veiled: true, id: "caz" });
    const alone = unit({ classId: "explorador", side: "rival", x: 3, y: 2, id: "a" });
    assert.equal(strikes(hunter, [hunter, alone]).length, 1);
    const hit = applyAction(match([hunter, alone]), {
      unitId: hunter.id,
      to: { x: 3, y: 0 },
      strike: { x: 3, y: 2 },
    });
    assert.equal(hit?.units.some((u) => u.id === "a"), false);
    assert.equal(hit?.units.find((u) => u.id === "caz")?.veiled, false);

    const pairA = unit({ classId: "explorador", side: "rival", x: 3, y: 2, id: "a", hp: 2 });
    const pairB = unit({ classId: "tanque", side: "rival", x: 4, y: 2, id: "b" });
    assert.equal(strikes(hunter, [hunter, pairA, pairB]).some((s) => s.x === 3), false);
    const miss = applyAction(match([hunter, pairA, pairB]), {
      unitId: hunter.id,
      to: { x: 3, y: 0 },
      strike: { x: 3, y: 2 },
    });
    assert.equal(miss, null);
    assert.equal(blowDamage(hunter, pairA, [hunter, pairA, pairB]), 0);
  });

  it("el controlador empuja sin revelar, también al tanque, y no atraviesa la pared", () => {
    const control = unit({ classId: "controlador", side: "human", x: 0, y: 0, veiled: true, id: "ctrl" });
    const hidden = unit({ classId: "tanque", side: "rival", x: 0, y: 2, veiled: true, id: "hid" });
    assert.equal(strikes(control, [control, hidden]).some((s) => s.y === 2), true);
    const after = applyAction(match([control, hidden]), {
      unitId: control.id,
      to: { x: 0, y: 0 },
      strike: { x: 0, y: 2 },
    });
    assert.ok(after);
    const shoved = after.units.find((u) => u.id === "hid")!;
    assert.equal(shoved.veiled, true);
    assert.equal(shoved.y, 3);
    assert.equal(after.units.find((u) => u.id === "ctrl")?.y, 0);
    assert.equal(after.units.find((u) => u.id === "ctrl")?.veiled, true);

    const wall = unit({ classId: "tanque", side: "rival", x: 4, y: 6, id: "wall" });
    const pusher = unit({ classId: "controlador", side: "human", x: 4, y: 7, id: "push" });
    assert.equal(strikes(pusher, [pusher, wall]).some((s) => s.x === 4 && s.y === 6), true);
    const before = match([pusher, wall]);
    const action = { unitId: pusher.id, to: { x: 4, y: 7 }, strike: { x: 4, y: 6 } };
    const stuck = applyAction(before, action);
    assert.ok(stuck);
    assert.equal(stuck.units.find((u) => u.id === "wall")?.y, 6);
    assert.equal(stuck.units.find((u) => u.id === "push")?.y, 7);
    const entry = recordAction(before, action, stuck, 1);
    assert.match(entry.fail ?? "", /obstáculo/);
    const text = formatLog({
      matchNo: 1,
      players: { human: "CPU", rival: "CPU" },
      opening: [
        { side: "human", classId: "controlador", x: 4, y: 7 },
        { side: "rival", classId: "tanque", x: 4, y: 6 },
      ],
      journal: [entry],
      winner: null,
      winReason: null,
      startedAt: 0,
      endedAt: 1000,
      unitsLeft: { human: 1, rival: 1 },
      kills: { human: 0, rival: 0 },
    });
    assert.match(text, /PARTIDA #001/);
    assert.match(text, /TABLERO: 11x11/);
    assert.match(text, /E8/);
    assert.match(text, /Empuje: E7/);
    assert.match(text, /FALLÓ/);
    assert.match(text, /pared/);
  });

  it("el controlador al lado ocupa la casilla que deja el empuje", () => {
    const control = unit({ classId: "controlador", side: "human", x: 3, y: 3, id: "ctrl" });
    const foe = unit({ classId: "explorador", side: "rival", x: 3, y: 4, id: "foe" });
    const before = match([control, foe]);
    const action = { unitId: "ctrl", to: { x: 3, y: 3 }, strike: { x: 3, y: 4 } };
    const after = applyAction(before, action);
    assert.ok(after);
    assert.equal(after.units.find((u) => u.id === "foe")?.y, 5);
    assert.equal(after.units.find((u) => u.id === "ctrl")?.x, 3);
    assert.equal(after.units.find((u) => u.id === "ctrl")?.y, 4);
    assert.equal(after.winner, null);
    const entry = recordAction(before, action, after, 1);
    const text = formatLog({
      matchNo: 2,
      players: { human: "CPU", rival: "CPU" },
      opening: [
        { side: "human", classId: "controlador", x: 3, y: 3 },
        { side: "rival", classId: "explorador", x: 3, y: 4 },
      ],
      journal: [entry],
      winner: null,
      winReason: null,
      startedAt: 0,
      endedAt: 1000,
      unitsLeft: { human: 1, rival: 1 },
      kills: { human: 0, rival: 0 },
    });
    assert.match(text, /Movimiento: D4 → D5/);
    assert.match(text, /Empuje: D5/);
    assert.match(text, /empujado a D6/);
    assert.match(text, /Avance: ocupó D5/);
  });

  it("el empuje que le deja el sello lo pisa, y desde lejos no se teletransporta", () => {
    const control = unit({ classId: "controlador", side: "human", x: 3, y: 10, id: "ctrl" });
    const foe = unit({ classId: "tanque", side: "rival", x: 4, y: 10, id: "foe" });
    const after = applyAction(match([control, foe]), {
      unitId: "ctrl",
      to: { x: 3, y: 10 },
      strike: { x: 4, y: 10 },
    });
    assert.equal(after?.winner, "human");
    assert.equal(after?.winReason, "sello");
    assert.equal(after?.units.find((u) => u.id === "ctrl")?.x, 4);
    assert.equal(after?.units.find((u) => u.id === "foe")?.x, 5);
    assert.equal(after?.units.find((u) => u.id === "foe")?.y, 10);
    const far = unit({ classId: "controlador", side: "human", x: 4, y: 7, id: "far" });
    const pawn = unit({ classId: "explorador", side: "rival", x: 4, y: 9, id: "pawn" });
    const remote = applyAction(match([far, pawn]), {
      unitId: "far",
      to: { x: 4, y: 7 },
      strike: { x: 4, y: 9 },
    });
    assert.equal(remote?.winner, null);
    assert.equal(remote?.units.find((u) => u.id === "far")?.y, 7);
    assert.equal(remote?.units.find((u) => u.id === "pawn")?.y, 10);
  });

  it("el log del cazador anota aislamiento, y el tiro negado", () => {
    const hunter = unit({ classId: "cazador", side: "human", x: 3, y: 6, id: "caz" });
    const prey = unit({ classId: "explorador", side: "rival", x: 1, y: 4, id: "prey" });
    const before = match([hunter, prey]);
    const action = { unitId: "caz", to: { x: 3, y: 6 }, strike: { x: 1, y: 4 } };
    const after = applyAction(before, action);
    assert.ok(after);
    const entry = recordAction(before, action, after, 1, { cpu: true, quiet: 0 });
    const text = formatLog({
      matchNo: 3,
      players: { human: "CPU", rival: "CPU" },
      opening: [
        { side: "human", classId: "cazador", x: 3, y: 6 },
        { side: "rival", classId: "explorador", x: 1, y: 4 },
      ],
      journal: [entry],
      winner: after.winner,
      winReason: after.winReason,
      startedAt: 0,
      endedAt: 1000,
      unitsLeft: { human: 1, rival: 0 },
      kills: after.kills,
    });
    assert.match(text, /Movimiento: ninguno/);
    assert.match(text, /Ataque: B5/);
    assert.match(text, /Objetivo: Explorador/);
    assert.match(text, /Distancia: 2/);
    assert.match(text, /Objetivo aislado: SÍ/);
    assert.match(text, /Aliados adyacentes al objetivo: 0/);
    assert.match(text, /Resultado: eliminado/);
    assert.match(text, /Daño: 2/);
    assert.match(text, /Objetivo de victoria: E11/);
    assert.match(text, /Ruta legal: /);

    const packed = unit({ classId: "tanque", side: "rival", x: 4, y: 2, id: "pack" });
    const covered = unit({ classId: "explorador", side: "rival", x: 3, y: 2, id: "cov" });
    const watcher = unit({ classId: "cazador", side: "human", x: 3, y: 0, id: "caz2" });
    const deniedBefore = match([watcher, covered, packed]);
    const deniedAction = { unitId: "caz2", to: { x: 3, y: 0 }, strike: null };
    const deniedAfter = applyAction(deniedBefore, deniedAction);
    assert.ok(deniedAfter);
    const denied = recordAction(deniedBefore, deniedAction, deniedAfter, 2, { cpu: true, quiet: 0 });
    const deniedText = formatLog({
      matchNo: 4,
      players: { human: "CPU", rival: "CPU" },
      opening: [],
      journal: [denied],
      winner: null,
      winReason: null,
      startedAt: 0,
      endedAt: 1000,
      unitsLeft: { human: 1, rival: 2 },
      kills: { human: 0, rival: 0 },
    });
    assert.match(deniedText, /Ataque: no disponible/);
    assert.match(deniedText, /Motivo: objetivo no aislado/);
    assert.match(deniedText, /Objetivo aislado: NO/);
    assert.match(deniedText, /Sin ataque: objetivo no aislado/);
  });

  it("el estancamiento se anota y no cierra la partida", () => {
    const a = unit({ classId: "tanque", side: "human", x: 0, y: 0, id: "a" });
    const b = unit({ classId: "tanque", side: "rival", x: 5, y: 6, id: "b" });
    let board = match([a, b]);
    let quiet = 0;
    for (let i = 0; i < 8; i++) {
      const actor = board.units.find((u) => u.side === board.side)!;
      const action = { unitId: actor.id, to: { x: actor.x, y: actor.y }, strike: null };
      const after = applyAction(board, action);
      assert.ok(after);
      assert.equal(after.winner, null);
      quiet = quietAfter(board, after, actor.id, quiet);
      board = after;
    }
    assert.equal(quiet, 8);
    assert.match(stallLine(quiet) ?? "", /8 turnos/);
    assert.equal(stallLine(7), null);
  });

  it("el saltador golpea en cruz aunque no haya saltado, no en diagonal", () => {
    const jumper = unit({ classId: "saltador", side: "human", x: 4, y: 0 });
    const foe = unit({ classId: "explorador", side: "rival", x: 5, y: 0 });
    const diag = unit({ classId: "explorador", side: "rival", x: 5, y: 1, id: "diag" });
    assert.equal(strikes(jumper, [jumper, foe]).some((s) => s.x === 5 && s.y === 0), true);
    assert.equal(strikes(jumper, [jumper, diag]).length, 0);
  });
});

describe("victoria y lectura", () => {
  it("pisar el sello gana y eliminar a todos también, no tres bajas", () => {
    const scout = unit({ classId: "explorador", side: "human", x: 4, y: 8 });
    const board = match([scout, unit({ classId: "tanque", side: "rival", x: 0, y: 10 })]);
    const step = applyAction(board, { unitId: scout.id, to: { x: 4, y: 10 }, strike: null });
    assert.equal(step?.winner, "human");
    assert.equal(step?.winReason, "sello");

    const hunter = unit({ classId: "cazador", side: "human", x: 0, y: 0 });
    const prey = unit({ classId: "explorador", side: "rival", x: 0, y: 1, id: "prey" });
    const survivor = unit({ classId: "tanque", side: "rival", x: 5, y: 6, id: "rest" });
    const breaking = match([hunter, prey, survivor]);
    breaking.kills.human = 2;
    const still = applyAction(breaking, { unitId: hunter.id, to: { x: 0, y: 0 }, strike: { x: 0, y: 1 } });
    assert.equal(still?.winner, null);
    assert.equal(still?.winReason, null);
    assert.equal(still?.units.some((u) => u.id === "prey"), false);
    assert.equal(still?.units.some((u) => u.id === "rest"), true);

    const wipe = applyAction(match([hunter, prey]), {
      unitId: hunter.id,
      to: { x: 0, y: 0 },
      strike: { x: 0, y: 1 },
    });
    assert.equal(wipe?.winner, "human");
    assert.equal(wipe?.winReason, "limpia");
    assert.equal(wipe?.units.some((u) => u.id === "prey"), false);
  });

  it("un salto sobre la pared, con el rodeo cerrado, delata al saltador", () => {
    const hidden = unit({
      classId: "saltador",
      side: "rival",
      x: 4,
      y: 6,
      veiled: true,
      id: "rival-saltador",
    });
    const blockers = [
      unit({ classId: "tanque", side: "human", x: 3, y: 5, id: "a" }),
      unit({ classId: "tanque", side: "human", x: 3, y: 6, id: "b" }),
      unit({ classId: "tanque", side: "human", x: 3, y: 7, id: "c" }),
      unit({ classId: "tanque", side: "human", x: 4, y: 7, id: "d" }),
      unit({ classId: "tanque", side: "human", x: 5, y: 7, id: "e" }),
      unit({ classId: "tanque", side: "human", x: 5, y: 6, id: "f" }),
      unit({ classId: "tanque", side: "human", x: 5, y: 5, id: "g" }),
    ];
    const board = match([hidden, ...blockers], "rival");
    const action = { unitId: hidden.id, to: { x: 4, y: 4 }, strike: null };
    const after = applyAction(board, action);
    assert.ok(after);
    const told = tellAfterMove(board, action);
    assert.deepEqual(told, ["saltador"]);
  });
});

describe("partida", () => {
  it("la formación rápida y los patrones rivales son legales", () => {
    let phase = reduce(initialPhase(), { type: "play" });
    assert.equal(phase.name, "deploy");
    if (phase.name !== "deploy") return;
    assert.equal(phase.units.length, 6);
    phase = reduce(phase, { type: "start-match", rng: 3 });
    assert.equal(phase.name, "battle");
    if (phase.name !== "battle") return;
    assert.equal(phase.match.units.every((u) => !u.veiled), true);
    for (const pattern of RIVAL_PATTERNS) {
      const ids = new Set(pattern.map((p) => p.classId));
      assert.equal(ids.size, 6);
    }
    for (const place of QUICK_HUMAN) {
      assert.equal(OBSTACLES.some((o) => o.x === place.x && o.y === place.y), false);
    }
  });

  it("en el acomodo la ficha se mueve, se intercambia o se suelta", () => {
    let phase = reduce(initialPhase(), { type: "play" });
    assert.equal(phase.name, "deploy");
    if (phase.name !== "deploy") return;
    phase = reduce(phase, { type: "tap-deploy", x: 4, y: 0 });
    assert.equal(phase.name, "deploy");
    if (phase.name !== "deploy") return;
    assert.equal(phase.heldId, "human-tanque");
    assert.equal(phase.units.length, 6);
    phase = reduce(phase, { type: "tap-deploy", x: 0, y: 0 });
    if (phase.name !== "deploy") return;
    assert.equal(phase.heldId, null);
    assert.equal(phase.units.find((u) => u.classId === "tanque")?.x, 4);
    phase = reduce(phase, { type: "tap-deploy", x: 4, y: 0 });
    phase = reduce(phase, { type: "tap-deploy", x: 4, y: 1 });
    if (phase.name !== "deploy") return;
    assert.equal(phase.units.find((u) => u.classId === "tanque")?.y, 1);
    assert.equal(phase.heldId, null);
    phase = reduce(phase, { type: "tap-deploy", x: 4, y: 1 });
    phase = reduce(phase, { type: "tap-deploy", x: 2, y: 0 });
    if (phase.name !== "deploy") return;
    assert.equal(phase.units.find((u) => u.classId === "tanque")?.x, 2);
    assert.equal(phase.units.find((u) => u.classId === "tanque")?.y, 0);
    assert.equal(phase.units.find((u) => u.classId === "tirador")?.x, 4);
    assert.equal(phase.units.find((u) => u.classId === "tirador")?.y, 1);
    assert.equal(phase.heldId, null);
    phase = reduce(phase, { type: "tap-deploy", x: 2, y: 0 });
    phase = reduce(phase, { type: "tap-deploy", x: 8, y: 8 });
    if (phase.name !== "deploy") return;
    assert.equal(phase.heldId, null);
    assert.equal(phase.units.find((u) => u.classId === "tanque")?.x, 2);
    phase = reduce(phase, { type: "tap-deploy", x: 2, y: 0 });
    phase = reduce(phase, { type: "clear-select" });
    if (phase.name !== "deploy") return;
    assert.equal(phase.heldId, null);
    assert.equal(phase.units.length, 6);
  });

  it("el rival responde con una acción legal y la apertura no se congela", () => {
    let phase = reduce(initialPhase(), { type: "play" });
    phase = reduce(phase, { type: "start-match", rng: 7 });
    if (phase.name !== "battle") throw new Error("sin batalla");
    const rivalTurn: Match = { ...phase.match, side: "rival" };
    const started = performance.now();
    const action = chooseRivalAction(rivalTurn, () => 0.2);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 250, `lento ${elapsed}`);
    const legal = legalActions(rivalTurn, action.unitId);
    assert.equal(
      legal.some(
        (a) =>
          a.to.x === action.to.x &&
          a.to.y === action.to.y &&
          (a.strike === null
            ? action.strike === null
            : action.strike !== null && a.strike.x === action.strike.x && a.strike.y === action.strike.y),
      ),
      true,
    );
    const after = applyAction(rivalTurn, action);
    assert.ok(after);
  });

  it("la cpu del lado humano elige una acción legal", () => {
    let phase = reduce(initialPhase(), { type: "play" });
    phase = reduce(phase, { type: "start-match", rng: 7 });
    if (phase.name !== "battle") throw new Error("sin batalla");
    const action = chooseSideAction(phase.match, () => 0.2);
    const legal = legalActions(phase.match, action.unitId);
    assert.equal(
      legal.some(
        (a) =>
          a.to.x === action.to.x &&
          a.to.y === action.to.y &&
          (a.strike === null
            ? action.strike === null
            : action.strike !== null && a.strike.x === action.strike.x && a.strike.y === action.strike.y),
      ),
      true,
    );
  });

  it("cpu contra cpu anota turnos con coordenadas", () => {
    let phase = reduce({ name: "title" }, { type: "watch", rng: 4, matchNo: 7 });
    if (phase.name !== "battle") throw new Error("sin observación");
    assert.equal(phase.ctrl.watch, true);
    assert.equal(phase.match.units.every((u) => !u.veiled), true);
    for (let i = 0; i < 6 && phase.name === "battle" && !phase.match.winner; i++) {
      phase = reduce(phase, { type: "auto", gen: phase.ctrl.gen, rng: 11 + i });
    }
    if (phase.name !== "battle") throw new Error("se salió de la batalla");
    assert.ok(phase.ctrl.journal.length > 0);
    const text = formatLog({
      matchNo: phase.ctrl.matchNo,
      players: phase.ctrl.players,
      opening: phase.ctrl.opening,
      journal: phase.ctrl.journal,
      winner: phase.match.winner,
      winReason: phase.match.winReason,
      startedAt: phase.ctrl.startedAt,
      endedAt: phase.ctrl.endedAt,
      unitsLeft: {
        human: phase.match.units.filter((u) => u.side === "human").length,
        rival: phase.match.units.filter((u) => u.side === "rival").length,
      },
      kills: phase.match.kills,
    });
    assert.match(text, /PARTIDA #007/);
    assert.match(text, /TABLERO: 11x11/);
    assert.match(text, /JUGADOR 1: CPU/);
    assert.match(text, /[A-F][1-7]/);
  });

  it("un tanque solo no pasa si puede acercarse", () => {
    const rival = unit({ classId: "tanque", side: "rival", x: 2, y: 4, id: "rt" });
    const human = unit({ classId: "tanque", side: "human", x: 0, y: 0, id: "ht" });
    const board = match([rival, human], "rival");
    const action = chooseRivalAction(board, () => 0.1);
    const actor = board.units.find((u) => u.id === action.unitId)!;
    const pass = !action.strike && actor.x === action.to.x && actor.y === action.to.y;
    assert.equal(pass, false);
  });

  it("dos tanques no se quedan pasándose el turno", () => {
    const human = unit({ classId: "tanque", side: "human", x: 0, y: 1, id: "ht" });
    const rival = unit({ classId: "tanque", side: "rival", x: 5, y: 5, id: "rt" });
    let board = match([human, rival], "rival");
    let streak = 0;
    let worst = 0;
    for (let i = 0; i < 80 && !board.winner; i++) {
      const action = chooseSideAction(board, () => 0.25);
      const actor = board.units.find((u) => u.id === action.unitId)!;
      const pass = !action.strike && actor.x === action.to.x && actor.y === action.to.y;
      streak = pass ? streak + 1 : 0;
      worst = Math.max(worst, streak);
      const next = applyAction(board, action);
      assert.ok(next);
      board = next;
    }
    assert.equal(worst < 4, true, `racha de pases ${worst}`);
    assert.ok(board.winner, "la partida no se resolvió");
  });

  it("varias partidas al azar conservan el tablero", () => {
    for (let n = 0; n < 12; n++) {
      const rng = mulberry(n + 1);
      const units = [
        ...QUICK_HUMAN.map((place, i) =>
          unit({
            classId: place.classId,
            side: "human",
            x: place.x,
            y: place.y,
            veiled: place.veiled,
            id: `human-${place.classId}-${i}`,
          }),
        ),
        ...deployRival(rng),
      ];
      let board = match(units, n % 2 === 0 ? "human" : "rival");
      for (let turn = 0; turn < 24 && !board.winner; turn++) {
        const actor = board.units.filter((u) => u.side === board.side);
        assert.ok(actor.length > 0);
        const choice = board.side === "rival" ? chooseRivalAction(board, rng) : randomAction(board, rng);
        const next = applyAction(board, choice);
        assert.ok(next, `acción ilegal en turno ${turn}`);
        board = next;
        const seen = new Set<string>();
        for (const u of board.units) {
          assert.ok(u.hp > 0);
          assert.equal(OBSTACLES.some((o) => o.x === u.x && o.y === u.y), false);
          const key = `${u.x},${u.y}`;
          assert.equal(seen.has(key), false);
          seen.add(key);
        }
      }
    }
  });
});

function randomAction(board: Match, rng: () => number) {
  const bag = board.units.filter((u) => u.side === board.side).flatMap((u) => legalActions(board, u.id));
  return bag[Math.floor(rng() * bag.length)]!;
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
