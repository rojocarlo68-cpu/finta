import { chooseRivalAction, chooseSideAction, deployRival } from "./ai.ts";
import { quietAfter, recordAction, type JournalEntry, type OpeningUnit } from "./log.ts";
import {
  applyAction,
  arrangeSquares,
  blowDamage,
  deploySquares,
  destinations,
  makeUnit,
  reading,
  relocate,
  samePos,
  strikes,
  tellAfterMove,
} from "./rules.ts";
import {
  CLASS_INFO,
  QUICK_HUMAN,
  STANDARD,
  type Action,
  type ClassId,
  type Match,
  type Placement,
  type Pos,
  type Unit,
  type WinReason,
} from "./types.ts";

export type SfxKind = "move" | "hit" | "fizzle" | "reveal" | "win" | "lose";

export type Sfx = { n: number; kind: SfxKind };

export type Ctrl = {
  step: "pick" | "chosen" | "aim" | "wait" | "over";
  selectedId: string | null;
  pendingTo: Pos | null;
  inspectId: string | null;
  attentionId: string | null;
  log: string[];
  gen: number;
  sfx: Sfx | null;
  floater: { n: number; x: number; y: number; text: string } | null;
  summary: string | null;
  overNonce: number;
  watch: boolean;
  journal: JournalEntry[];
  opening: OpeningUnit[];
  matchNo: number;
  startedAt: number;
  endedAt: number | null;
  players: { human: string; rival: string };
  quiet: number;
};

export type DeployState = {
  name: "deploy";
  selected: ClassId | null;
  /** Ficha levantada para moverla o intercambiarla. */
  heldId: string | null;
  veil: boolean;
  units: Unit[];
};

export type Phase =
  | { name: "title" }
  | { name: "rules"; back: Exclude<Phase, { name: "rules" }> }
  | DeployState
  | { name: "battle"; match: Match; ctrl: Ctrl };

export type Event =
  | { type: "play" }
  | { type: "open-rules" }
  | { type: "close-rules" }
  | { type: "home" }
  | { type: "toggle-veil" }
  | { type: "pick-class"; classId: ClassId }
  | { type: "tap-deploy"; x: number; y: number }
  | { type: "quick-form" }
  | { type: "clear-deploy" }
  | { type: "start-match"; rng?: number; matchNo?: number }
  | { type: "watch"; rng?: number; matchNo?: number }
  | { type: "auto"; gen: number; rng?: number }
  | { type: "tap"; x: number; y: number }
  | { type: "look"; x: number; y: number }
  | { type: "clear-select" }
  | { type: "stay" }
  | { type: "back" }
  | { type: "pass-strike" }
  | { type: "rival"; gen: number; rng?: number }
  | { type: "rematch" };

const EMPTY_CTRL: Ctrl = {
  step: "pick",
  selectedId: null,
  pendingTo: null,
  inspectId: null,
  attentionId: null,
  log: ["Coloca mal y el tablero te lo devuelve."],
  gen: 1,
  sfx: null,
  floater: null,
  summary: null,
  overNonce: 0,
  watch: false,
  journal: [],
  opening: [],
  matchNo: 0,
  startedAt: 0,
  endedAt: null,
  players: { human: "Humano", rival: "CPU" },
  quiet: 0,
};

function unitsFrom(side: "human" | "rival", places: Placement[]): Unit[] {
  return places.map((place) => makeUnit(side, place));
}

function freshDeploy(): DeployState {
  return {
    name: "deploy",
    selected: null,
    heldId: null,
    veil: false,
    units: unitsFrom("human", QUICK_HUMAN),
  };
}

export function initialPhase(): Phase {
  return { name: "title" };
}

function withLog(ctrl: Ctrl, line: string): Ctrl {
  return { ...ctrl, log: [...ctrl.log.slice(-3), line] };
}

function buzz(ctrl: Ctrl, kind: SfxKind): Ctrl {
  return { ...ctrl, sfx: { n: (ctrl.sfx?.n ?? 0) + 1, kind } };
}

function className(id: ClassId): string {
  return CLASS_INFO[id].name.toLowerCase();
}

function describe(
  before: Match,
  action: Action,
  after: Match,
  watch: boolean,
): { line: string; kind: SfxKind; floater: { x: number; y: number; text: string } | null } {
  const actor = before.units.find((u) => u.id === action.unitId)!;
  const moved = !samePos(actor, action.to);
  const mine = actor.side === "human";

  if (!action.strike) {
    if (!moved) {
      const line = watch
        ? mine
          ? "Marfil pasa."
          : "Laca pasa."
        : mine
          ? "Pasas el turno."
          : "El rival pasa.";
      return { line, kind: "move", floater: null };
    }
    if (watch) {
      return {
        line: `${mine ? "Marfil" : "Laca"} mueve el ${className(actor.classId)}.`,
        kind: "move",
        floater: null,
      };
    }
    if (mine) {
      return { line: `Mueves tu ${className(actor.classId)}.`, kind: "move", floater: null };
    }
    const afterUnit = after.units.find((u) => u.id === actor.id)!;
    if (!actor.veiled) {
      return { line: `El ${className(actor.classId)} rival se mueve.`, kind: "move", floater: null };
    }
    const shown = reading(afterUnit, after.units);
    if (shown.length === 1) {
      return {
        line: `Ficha oculta. Solo encaja el ${className(shown[0]!)}.`,
        kind: "move",
        floater: null,
      };
    }
    if (shown.length <= 3) {
      return {
        line: `Ficha oculta. Encaja con ${shown.map(className).join(", ")}.`,
        kind: "move",
        floater: null,
      };
    }
    return { line: "El rival mueve una ficha oculta.", kind: "move", floater: null };
  }

  const target = before.units.find((u) => samePos(u, action.strike!))!;
  const standing = { ...actor, x: action.to.x, y: action.to.y };
  const relocated = before.units.map((u) => (u.id === actor.id ? standing : u));
  const dmg = blowDamage(standing, target, relocated);
  const afterTarget = after.units.find((u) => u.id === target.id);
  const killed = !afterTarget;
  const at = afterTarget ? { x: afterTarget.x, y: afterTarget.y } : { x: target.x, y: target.y };
  const hiddenFoe = target.veiled && target.side !== "human";
  const foe = hiddenFoe ? "una ficha oculta" : `al ${className(target.classId)} rival`;

  if (actor.classId === "controlador" && afterTarget && samePos(afterTarget, target)) {
    return {
      line: watch || mine ? "El empuje falla: hay algo detrás." : "El rival no logra empujar.",
      kind: "fizzle",
      floater: { ...at, text: "no" },
    };
  }
  if (actor.classId === "controlador" && afterTarget) {
    const afterActor = after.units.find((u) => u.id === actor.id);
    const stepped = !!afterActor && (afterActor.x !== action.to.x || afterActor.y !== action.to.y);
    return {
      line: watch
        ? stepped
          ? `${className(actor.classId)} empuja al ${className(target.classId)} y ocupa su casilla.`
          : `${className(actor.classId)} empuja al ${className(target.classId)}.`
        : mine
          ? stepped
            ? `Empujas ${foe} y ocupas su casilla.`
            : `Empujas ${foe}.`
          : stepped
            ? `El rival empuja tu ${className(target.classId)} y avanza.`
            : `El rival empuja tu ${className(target.classId)}.`,
      kind: "reveal",
      floater: { ...at, text: "empuje" },
    };
  }

  if (dmg <= 0) {
    return {
      line: watch
        ? "El golpe no hiere."
        : mine
          ? actor.veiled
            ? "No infliges daño. Sigues oculto."
            : "No está aislado. El golpe no hiere."
          : "El rival golpea y no hiere.",
      kind: "fizzle",
      floater: { ...at, text: "no" },
    };
  }

  if (killed) {
    return {
      line: watch
        ? `Cae el ${className(target.classId)}.`
        : mine
          ? `Eliminas al ${className(target.classId)} rival.`
          : `El rival elimina tu ${className(target.classId)}.`,
      kind: "hit",
      floater: killed ? null : { x: target.x, y: target.y, text: "cae" },
    };
  }
  const revealed = actor.veiled ? " Te revelas." : "";
  return {
    line: watch
      ? `${className(actor.classId)} hiere al ${className(target.classId)} (−${dmg}).`
      : mine
        ? `Hieres ${foe} (−${dmg}).${revealed}`
        : `El rival hiere tu ${className(target.classId)} (−${dmg}).`,
    kind: "hit",
    floater: { ...at, text: `−${dmg}` },
  };
}

function summaryFor(winner: "human" | "rival", reason: WinReason, watch: boolean): string {
  if (watch) {
    const who = winner === "human" ? "Marfil" : "Laca";
    return reason === "sello" ? `${who} pisó el sello.` : `${who} eliminó al otro bando.`;
  }
  if (winner === "human" && reason === "sello") return "Pisaste el sello.";
  if (winner === "human") return "No queda nadie enfrente.";
  if (reason === "sello") return "El rival pisó tu sello.";
  return "Perdiste todas tus unidades.";
}

function finish(ctrl: Ctrl, before: Match, action: Action, after: Match): Ctrl {
  const told = tellAfterMove(before, action);
  if (told) {
    after.units = after.units.map((u) => (u.id === action.unitId ? { ...u, tell: told } : u));
  }
  const note = describe(before, action, after, ctrl.watch);
  let next = withLog(ctrl, note.line);
  next = buzz(next, after.winner ? (after.winner === "human" ? "win" : "lose") : note.kind);
  next.floater = note.floater
    ? { n: (ctrl.floater?.n ?? 0) + 1, x: note.floater.x, y: note.floater.y, text: note.floater.text }
    : null;
  next.pendingTo = null;
  next.selectedId = null;
  next.inspectId = null;
  const actor = before.units.find((u) => u.id === action.unitId)!;
  const quiet = quietAfter(before, after, actor.id, ctrl.quiet);
  const cpu = ctrl.watch || actor.side === "rival";
  next.journal = [
    ...ctrl.journal,
    recordAction(before, action, after, ctrl.journal.length + 1, { cpu, quiet }),
  ];
  next.quiet = quiet;
  next.attentionId = actor.side === "rival" ? actor.id : null;
  if (after.winner && after.winReason) {
    next.step = "over";
    next.summary = summaryFor(after.winner, after.winReason, ctrl.watch);
    next.endedAt = Date.now();
    next.overNonce = ctrl.overNonce + 1;
    next.gen = ctrl.gen + 1;
    return next;
  }
  next.step = ctrl.watch || after.side === "rival" ? "wait" : "pick";
  next.gen = ctrl.gen + 1;
  return next;
}

function commit(state: Phase & { name: "battle" }, action: Action): Phase {
  const after = applyAction(state.match, action);
  if (!after) return state;
  return {
    name: "battle",
    match: after,
    ctrl: finish(state.ctrl, state.match, action, after),
  };
}

function previewMove(state: Phase & { name: "battle" }, unit: Unit, to: Pos): Phase {
  const board = samePos(unit, to) ? state.match.units : relocate(state.match.units, unit.id, to);
  const moved = board.find((u) => u.id === unit.id)!;
  const seal = STANDARD.rival;
  if (samePos(moved, seal)) {
    return commit(state, { unitId: unit.id, to, strike: null });
  }
  const opts = strikes(moved, board);
  if (opts.length === 0) {
    return commit(state, { unitId: unit.id, to, strike: null });
  }
  return {
    ...state,
    ctrl: {
      ...state.ctrl,
      step: "aim",
      selectedId: unit.id,
      pendingTo: to,
      inspectId: null,
    },
  };
}

export function reduce(state: Phase, event: Event): Phase {
  switch (event.type) {
    case "play":
    case "rematch":
      return freshDeploy();
    case "home":
      return { name: "title" };
    case "open-rules":
      if (state.name === "rules") return state;
      return { name: "rules", back: state };
    case "close-rules":
      return state.name === "rules" ? state.back : state;
    case "toggle-veil":
      return state.name === "deploy" ? { ...state, veil: !state.veil } : state;
    case "quick-form":
      return state.name === "deploy" ? freshDeploy() : state;
    case "clear-deploy":
      return state.name === "deploy" ? { ...state, units: [], selected: null, heldId: null } : state;
    case "pick-class": {
      if (state.name !== "deploy") return state;
      const placed = state.units.find((u) => u.classId === event.classId);
      if (placed) {
        return { ...state, selected: null, heldId: state.heldId === placed.id ? null : placed.id };
      }
      return {
        ...state,
        heldId: null,
        selected: state.selected === event.classId ? null : event.classId,
      };
    }
    case "tap-deploy": {
      if (state.name !== "deploy") return state;
      const home = deploySquares("human");
      const onHome = home.some((p) => samePos(p, event));
      const occup = state.units.find((u) => u.x === event.x && u.y === event.y);
      if (occup) {
        if (!state.heldId || state.heldId === occup.id) {
          return { ...state, selected: null, heldId: state.heldId === occup.id ? null : occup.id };
        }
        const held = state.units.find((u) => u.id === state.heldId);
        if (!held) return { ...state, heldId: null, selected: null };
        return {
          ...state,
          selected: null,
          heldId: null,
          units: state.units.map((u) => {
            if (u.id === held.id) return { ...u, x: occup.x, y: occup.y };
            if (u.id === occup.id) return { ...u, x: held.x, y: held.y };
            return u;
          }),
        };
      }
      if (state.heldId) {
        const held = state.units.find((u) => u.id === state.heldId);
        const open = !!held && arrangeSquares(held, state.units).some((p) => samePos(p, event));
        if (!held || !open) return { ...state, heldId: null, selected: null };
        return {
          ...state,
          selected: null,
          heldId: null,
          units: state.units.map((u) => (u.id === held.id ? { ...u, x: event.x, y: event.y } : u)),
        };
      }
      if (!onHome || !state.selected) return { ...state, selected: null };
      if (state.units.some((u) => u.classId === state.selected)) return state;
      if (state.units.length >= 6) return state;
      const unit = makeUnit("human", {
        classId: state.selected,
        x: event.x,
        y: event.y,
        veiled: false,
      });
      return { ...state, units: [...state.units, unit], selected: null, heldId: null };
    }
    case "start-match": {
      if (state.name !== "deploy" || state.units.length !== 6) return state;
      const rng = mulberry(event.rng ?? Math.floor(Math.random() * 1_000_000_000));
      const units = [
        ...state.units.map((u) => ({ ...u, tell: [...u.tell], veiled: false })),
        ...deployRival(rng).map((u) => ({ ...u, veiled: false })),
      ];
      const match: Match = {
        units,
        side: "human",
        kills: { human: 0, rival: 0 },
        winner: null,
        winReason: null,
      };
      return {
        name: "battle",
        match,
        ctrl: {
          ...EMPTY_CTRL,
          matchNo: event.matchNo ?? 1,
          startedAt: Date.now(),
          opening: units.map((u) => ({ side: u.side, classId: u.classId, x: u.x, y: u.y })),
          log: ["Tu turno. Primero el paso, después el golpe."],
        },
      };
    }
    case "watch": {
      const rng = mulberry(event.rng ?? Math.floor(Math.random() * 1_000_000_000));
      const units = [
        ...unitsFrom("human", QUICK_HUMAN).map((u) => ({ ...u, veiled: false })),
        ...deployRival(rng).map((u) => ({ ...u, veiled: false })),
      ];
      const match: Match = {
        units,
        side: "human",
        kills: { human: 0, rival: 0 },
        winner: null,
        winReason: null,
      };
      return {
        name: "battle",
        match,
        ctrl: {
          ...EMPTY_CTRL,
          watch: true,
          step: "wait",
          matchNo: event.matchNo ?? 1,
          startedAt: Date.now(),
          players: { human: "CPU", rival: "CPU" },
          opening: units.map((u) => ({ side: u.side, classId: u.classId, x: u.x, y: u.y })),
          log: ["CPU contra CPU. La partida se juega sola."],
        },
      };
    }
    case "tap": {
      if (state.name !== "battle") return state;
      if (state.ctrl.step === "wait" || state.ctrl.step === "over") return state;
      const { match, ctrl } = state;
      const occup = match.units.find((u) => u.x === event.x && u.y === event.y);

      if (ctrl.step === "aim" && ctrl.selectedId && ctrl.pendingTo) {
        const actor = match.units.find((u) => u.id === ctrl.selectedId);
        if (!actor) return state;
        const board = samePos(actor, ctrl.pendingTo)
          ? match.units
          : relocate(match.units, actor.id, ctrl.pendingTo);
        const moved = board.find((u) => u.id === actor.id)!;
        const opts = strikes(moved, board);
        if (opts.some((p) => samePos(p, event))) {
          return commit(state, { unitId: actor.id, to: ctrl.pendingTo, strike: { x: event.x, y: event.y } });
        }
        if (occup && occup.side === "human") {
          if (occup.id === ctrl.selectedId) {
            return {
              ...state,
              ctrl: {
                ...ctrl,
                step: "pick",
                selectedId: null,
                pendingTo: null,
                inspectId: null,
                attentionId: null,
              },
            };
          }
          return {
            ...state,
            ctrl: {
              ...ctrl,
              step: "chosen",
              selectedId: occup.id,
              pendingTo: null,
              inspectId: null,
              attentionId: null,
            },
          };
        }
        if (occup && occup.side === "rival") {
          return {
            ...state,
            ctrl: {
              ...ctrl,
              step: "pick",
              selectedId: null,
              pendingTo: null,
              inspectId: occup.id,
              attentionId: occup.id,
            },
          };
        }
        return {
          ...state,
          ctrl: { ...ctrl, step: "pick", selectedId: null, pendingTo: null, inspectId: null, attentionId: null },
        };
      }

      if (occup && occup.side === "human" && (ctrl.step === "pick" || ctrl.step === "chosen")) {
        if (ctrl.selectedId === occup.id) {
          return {
            ...state,
            ctrl: {
              ...ctrl,
              step: "pick",
              selectedId: null,
              pendingTo: null,
              inspectId: null,
              attentionId: null,
            },
          };
        }
        return {
          ...state,
          ctrl: {
            ...ctrl,
            step: "chosen",
            selectedId: occup.id,
            pendingTo: null,
            inspectId: null,
            attentionId: null,
          },
        };
      }

      if (ctrl.step === "pick" && occup && occup.side === "rival") {
        return { ...state, ctrl: { ...ctrl, inspectId: occup.id, attentionId: occup.id } };
      }

      if (ctrl.step === "chosen" && ctrl.selectedId) {
        const actor = match.units.find((u) => u.id === ctrl.selectedId);
        if (!actor) return state;
        const dests = destinations(actor, match.units);
        if (samePos(actor, event) || dests.some((d) => samePos(d, event))) {
          return previewMove(state, actor, { x: event.x, y: event.y });
        }
        const inPlace = strikes(actor, match.units);
        if (inPlace.some((p) => samePos(p, event))) {
          return commit(state, {
            unitId: actor.id,
            to: { x: actor.x, y: actor.y },
            strike: { x: event.x, y: event.y },
          });
        }
        if (!occup) {
          return {
            ...state,
            ctrl: {
              ...ctrl,
              step: "pick",
              selectedId: null,
              pendingTo: null,
              inspectId: null,
              attentionId: null,
            },
          };
        }
        if (occup.side === "rival") {
          return {
            ...state,
            ctrl: {
              ...ctrl,
              step: "pick",
              selectedId: null,
              pendingTo: null,
              inspectId: occup.id,
              attentionId: occup.id,
            },
          };
        }
      }

      if (ctrl.step === "pick" && !occup) {
        return { ...state, ctrl: { ...ctrl, inspectId: null, attentionId: null } };
      }
      return state;
    }
    case "look": {
      if (state.name !== "battle") return state;
      if (state.ctrl.step === "wait" || state.ctrl.step === "over") return state;
      const occup = state.match.units.find((u) => u.x === event.x && u.y === event.y);
      if (!occup || occup.side !== "rival") return state;
      return { ...state, ctrl: { ...state.ctrl, inspectId: occup.id, attentionId: occup.id } };
    }
    case "clear-select": {
      if (state.name === "deploy") return { ...state, heldId: null, selected: null };
      if (state.name !== "battle") return state;
      if (state.ctrl.step === "wait" || state.ctrl.step === "over") return state;
      return {
        ...state,
        ctrl: {
          ...state.ctrl,
          step: "pick",
          selectedId: null,
          pendingTo: null,
          inspectId: null,
          attentionId: null,
        },
      };
    }
    case "stay": {
      if (state.name !== "battle" || state.ctrl.step !== "chosen" || !state.ctrl.selectedId) return state;
      const actor = state.match.units.find((u) => u.id === state.ctrl.selectedId);
      if (!actor) return state;
      return commit(state, { unitId: actor.id, to: { x: actor.x, y: actor.y }, strike: null });
    }
    case "back": {
      if (state.name !== "battle") return state;
      if (state.ctrl.step === "aim") {
        return {
          ...state,
          ctrl: { ...state.ctrl, step: "chosen", pendingTo: null },
        };
      }
      if (state.ctrl.step === "chosen") {
        return {
          ...state,
          ctrl: { ...state.ctrl, step: "pick", selectedId: null, pendingTo: null },
        };
      }
      return state;
    }
    case "pass-strike": {
      if (state.name !== "battle" || state.ctrl.step !== "aim") return state;
      const { selectedId, pendingTo } = state.ctrl;
      if (!selectedId || !pendingTo) return state;
      return commit(state, { unitId: selectedId, to: pendingTo, strike: null });
    }
    case "auto": {
      if (state.name !== "battle" || !state.ctrl.watch) return state;
      if (state.ctrl.step === "over" || state.match.winner) return state;
      if (state.ctrl.gen !== event.gen) return state;
      const rng = mulberry(event.rng ?? Math.floor(Math.random() * 1_000_000_000));
      return commit(state, chooseSideAction(state.match, rng));
    }
    case "rival": {
      if (state.name !== "battle") return state;
      if (state.ctrl.step !== "wait" || state.ctrl.gen !== event.gen) return state;
      if (state.match.side !== "rival" || state.match.winner) return state;
      const rng = mulberry(event.rng ?? Math.floor(Math.random() * 1_000_000_000));
      const action = chooseRivalAction(state.match, rng);
      return commit(state, action);
    }
    default:
      return state;
  }
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
