import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { playTone, unlockAudio } from "@/game/audio";
import { initialPhase, reduce, type Ctrl, type Event, type Phase } from "@/game/machine";
import { arrangeSquares, deploySquares, destinations, reading, relocate, samePos, attackOf } from "@/game/rules";
import {
  CLASS_INFO,
  CLASS_ORDER,
  type Match,
  type Pos,
  type Unit,
} from "@/game/types";
import { copyLog, downloadLog, formatLog, isHandheld, logFileName, offerPhoneLog } from "@/game/log";
import { Board, type Marks } from "@/components/finta/Board";
import { Sigil } from "@/components/finta/Sigil";

type Record = { wins: number; losses: number };

const QUIET: Marks = {
  moves: [],
  zones: [],
  strikes: [],
  isolated: [],
  pushes: [],
  emphasize: false,
  picked: null,
  ghostId: null,
  ghostAt: null,
  selectedId: null,
};

const GUIDE_KEY = "finta-guides";
const LIVE_KEY = "finta-live";
const SAVE_KEY = "finta-save";
const COUNTED_KEY = "finta-counted";

type GuideMode = "auto" | "siempre";

type Guides = {
  moves: boolean;
  marks: boolean;
  pick: boolean;
};

function guidesFor(played: number, mode: GuideMode): Guides {
  if (mode === "siempre") return { moves: true, marks: true, pick: true };
  return {
    moves: played < 100,
    marks: played < 10,
    pick: played < 10,
  };
}

function guideLabel(played: number, mode: GuideMode): string {
  if (mode === "siempre") return "Guías: siempre";
  if (played >= 100) return "Guías: sin recorrido";
  if (played >= 10) return "Guías: sin objetivo";
  return "Guías: completas";
}

function isPhase(value: unknown): value is Phase {
  if (!value || typeof value !== "object") return false;
  const name = (value as { name?: unknown }).name;
  if (name === "deploy") return Array.isArray((value as { units?: unknown }).units);
  if (name === "battle") {
    const match = (value as { match?: { units?: unknown }; ctrl?: unknown }).match;
    return Array.isArray(match?.units) && !!(value as { ctrl?: unknown }).ctrl;
  }
  if (name === "rules") return isPhase((value as { back?: unknown }).back);
  return false;
}

function readLive(): Phase | null {
  try {
    const raw = sessionStorage.getItem(LIVE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isPhase(parsed) ? normalizeLive(parsed) : null;
  } catch {
    return null;
  }
}

function normalizeLive(phase: Phase): Phase {
  if (phase.name === "deploy") return { ...phase, heldId: phase.heldId ?? null };
  if (phase.name !== "battle") return phase;
  const ctrl = phase.ctrl;
  return {
    ...phase,
    ctrl: {
      ...ctrl,
      watch: ctrl.watch ?? false,
      journal: ctrl.journal ?? [],
      opening: ctrl.opening ?? [],
      matchNo: ctrl.matchNo ?? 0,
      startedAt: ctrl.startedAt || Date.now(),
      endedAt: ctrl.endedAt ?? null,
      players: ctrl.players ?? { human: "Humano", rival: "CPU" },
      quiet: ctrl.quiet ?? 0,
    },
  };
}

function takeMatchNo(): number {
  const next = Number(localStorage.getItem("finta-match-no") ?? "0") + 1;
  localStorage.setItem("finta-match-no", String(next));
  return next;
}

function battleLog(state: Extract<Phase, { name: "battle" }>): string {
  const { match, ctrl } = state;
  return formatLog({
    matchNo: ctrl.matchNo,
    players: ctrl.players,
    opening: ctrl.opening,
    journal: ctrl.journal,
    winner: match.winner,
    winReason: match.winReason,
    startedAt: ctrl.startedAt,
    endedAt: ctrl.endedAt,
    unitsLeft: {
      human: match.units.filter((u) => u.side === "human").length,
      rival: match.units.filter((u) => u.side === "rival").length,
    },
    kills: match.kills,
  });
}

function writeLive(phase: Phase) {
  try {
    if (phase.name === "title") sessionStorage.removeItem(LIVE_KEY);
    else sessionStorage.setItem(LIVE_KEY, JSON.stringify(phase));
  } catch {
    /* el tablero sigue en memoria si el almacenamiento falla */
  }
}

type SaveSlot = { savedAt: number; phase: Phase };
type SlotNote = "saved" | "loaded" | "empty" | "fail" | "ready";

function playable(phase: Phase): Phase | null {
  const body = phase.name === "rules" ? phase.back : phase;
  return body.name === "title" ? null : body;
}

function readSave(): SaveSlot | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { v?: unknown; savedAt?: unknown; phase?: unknown };
    if (parsed.v !== 1 || !isPhase(parsed.phase)) return null;
    const phase = playable(normalizeLive(parsed.phase));
    if (!phase) return null;
    return { savedAt: Number(parsed.savedAt) || Date.now(), phase };
  } catch {
    return null;
  }
}

function writeSave(phase: Phase): boolean {
  const body = playable(phase);
  if (!body) return false;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), phase: body }));
    return true;
  } catch {
    return false;
  }
}

function savedWhen(at: number): string {
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
}

export function FintaApp() {
  const [state, setState] = useState<Phase>(initialPhase);
  const [record, setRecord] = useState<Record | null>(null);
  const [guideMode, setGuideMode] = useState<GuideMode>("auto");
  const [shake, setShake] = useState(false);
  const [paused, setPaused] = useState(false);
  const [slotNote, setSlotNote] = useState<SlotNote | null>(null);
  const [slotWhen, setSlotWhen] = useState<number | null>(null);
  const heard = useRef(0);
  const counted = useRef(false);
  const stateRef = useRef(state);
  const pausedRef = useRef(paused);
  const bootedRef = useRef(false);
  stateRef.current = state;
  pausedRef.current = paused;

  const act = (event: Event) => {
    unlockAudio();
    setState((prev) => reduce(prev, event));
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem("finta-record");
      if (!raw) {
        setRecord({ wins: 0, losses: 0 });
        return;
      }
      const parsed = JSON.parse(raw) as Record;
      setRecord({
        wins: Number(parsed.wins) || 0,
        losses: Number(parsed.losses) || 0,
      });
    } catch {
      setRecord({ wins: 0, losses: 0 });
    }
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(GUIDE_KEY);
      if (raw === "siempre" || raw === "auto") setGuideMode(raw);
    } catch {
      setGuideMode("auto");
    }
  }, []);

  useEffect(() => {
    if (state.name !== "battle" || state.ctrl.step !== "over") {
      counted.current = false;
      return;
    }
    if (!record || counted.current || !state.ctrl.summary) return;
    if (localStorage.getItem(COUNTED_KEY) === String(state.ctrl.overNonce)) {
      counted.current = true;
      return;
    }
    counted.current = true;
    const win = state.match.winner === "human";
    const next = {
      wins: record.wins + (win ? 1 : 0),
      losses: record.losses + (win ? 0 : 1),
    };
    setRecord(next);
    localStorage.setItem("finta-record", JSON.stringify(next));
    localStorage.setItem(COUNTED_KEY, String(state.ctrl.overNonce));
  }, [state, record]);

  useEffect(() => {
    if (paused) return;
    if (state.name !== "battle" || !state.ctrl.sfx) return;
    if (heard.current === state.ctrl.sfx.n) return;
    heard.current = state.ctrl.sfx.n;
    playTone(state.ctrl.sfx.kind);
    if (state.ctrl.sfx.kind !== "hit" && state.ctrl.sfx.kind !== "fizzle") return;
    setShake(true);
    const timer = window.setTimeout(() => setShake(false), 240);
    return () => window.clearTimeout(timer);
  }, [state, paused]);

  useLayoutEffect(() => {
    const saved = readLive();
    bootedRef.current = true;
    if (!saved) return;
    if (saved.name === "battle") heard.current = saved.ctrl.sfx?.n ?? 0;
    setState(saved);
    setPaused(true);
  }, []);

  useEffect(() => {
    if (!bootedRef.current) return;
    writeLive(stateRef.current);
  }, [state]);

  useEffect(() => {
    const hold = () => {
      if (!bootedRef.current) return;
      writeLive(stateRef.current);
      writeSave(stateRef.current);
      if (stateRef.current.name === "title") return;
      pausedRef.current = true;
      setPaused(true);
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") hold();
    };
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) hold();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", hold);
    window.addEventListener("pageshow", onShow);
    document.addEventListener("freeze", hold);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", hold);
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("freeze", hold);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      writeSave(stateRef.current);
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (paused) return;
    if (state.name !== "battle" || state.ctrl.step !== "wait" || state.ctrl.watch) return;
    const gen = state.ctrl.gen;
    const timer = window.setTimeout(() => {
      if (pausedRef.current || document.visibilityState === "hidden") return;
      setState((prev) => reduce(prev, { type: "rival", gen }));
    }, 680);
    return () => window.clearTimeout(timer);
  }, [state, paused]);

  useEffect(() => {
    if (paused) return;
    if (state.name !== "battle" || !state.ctrl.watch || state.ctrl.step === "over" || state.match.winner) return;
    const gen = state.ctrl.gen;
    const timer = window.setTimeout(() => {
      if (pausedRef.current || document.visibilityState === "hidden") return;
      setState((prev) => reduce(prev, { type: "auto", gen }));
    }, 720);
    return () => window.clearTimeout(timer);
  }, [state, paused]);

  const played = (record?.wins ?? 0) + (record?.losses ?? 0);
  const guides = guidesFor(played, guideMode);
  const toggleGuides = () => {
    const next: GuideMode = guideMode === "auto" ? "siempre" : "auto";
    setGuideMode(next);
    localStorage.setItem(GUIDE_KEY, next);
  };

  return (
    <div
      className="min-h-dvh bg-bg text-fg"
      onPointerDown={() => unlockAudio()}
    >
      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col px-3 pt-4 pb-5">
        {state.name === "title" && (
          <Title
            record={record}
            guideLabel={guideLabel(played, guideMode)}
            onPlay={() => act({ type: "play" })}
            onWatch={() => act({ type: "watch", matchNo: takeMatchNo() })}
            onLoad={() => {
              const slot = readSave();
              if (!slot) return false;
              if (slot.phase.name === "battle") heard.current = slot.phase.ctrl.sfx?.n ?? heard.current;
              setState(slot.phase);
              setPaused(true);
              setSlotWhen(slot.savedAt);
              setSlotNote("loaded");
              return true;
            }}
            onRules={() => act({ type: "open-rules" })}
            onGuides={toggleGuides}
          />
        )}
        {state.name === "rules" && <Rules onClose={() => act({ type: "close-rules" })} />}
        {state.name === "deploy" && <Deploy state={state} act={act} />}
        {state.name === "battle" && (
          <Battle state={state} act={act} shake={shake} guides={guides} onPause={() => setPaused(true)} />
        )}
        {paused && state.name !== "title" && (
          <div className="fixed inset-0 z-40 flex items-end bg-bg/80 px-4 pb-8" role="dialog" aria-modal="true" aria-label="En pausa">
            <div className="glass-panel mx-auto flex max-h-[85dvh] w-full max-w-lg flex-col overflow-y-auto rounded-2xl p-5">
              <p className="font-display text-3xl text-ivory">En pausa</p>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                La partida sigue donde la dejaste. El rival no mueve mientras el teléfono duerme o estás en otra cosa.
                Se guarda sola cada 5 segundos en este dispositivo.
              </p>
              <div className="mt-4 flex flex-col gap-2">
                <Btn
                  onClick={() => {
                    unlockAudio();
                    setSlotNote(null);
                    setPaused(false);
                  }}
                >
                  Continuar
                </Btn>
                <Btn
                  tone="quiet"
                  onClick={() => {
                    const ok = writeSave(state);
                    setSlotNote(ok ? "saved" : "fail");
                    if (ok) setSlotWhen(Date.now());
                  }}
                >
                  Guardar partida
                </Btn>
                <Btn
                  tone="quiet"
                  onClick={() => {
                    const slot = readSave();
                    if (!slot) {
                      setSlotNote("empty");
                      setSlotWhen(null);
                      return;
                    }
                    if (slotNote !== "ready") {
                      setSlotWhen(slot.savedAt);
                      setSlotNote("ready");
                      return;
                    }
                    if (slot.phase.name === "battle") heard.current = slot.phase.ctrl.sfx?.n ?? heard.current;
                    setState(slot.phase);
                    setPaused(true);
                    setSlotWhen(slot.savedAt);
                    setSlotNote("loaded");
                  }}
                >
                  Cargar partida
                </Btn>
                <Btn
                  tone="quiet"
                  onClick={() => {
                    unlockAudio();
                    setSlotNote(null);
                    setPaused(false);
                    act({ type: "home" });
                  }}
                >
                  Volver al título
                </Btn>
                {slotNote === "saved" && (
                  <p role="status" className="text-sm leading-relaxed text-gold">
                    Partida guardada en este dispositivo. Sigue aquí aunque cierres el juego.
                  </p>
                )}
                {slotNote === "ready" && slotWhen !== null && (
                  <p role="status" className="text-sm leading-relaxed text-gold">
                    Hay una partida del {savedWhen(slotWhen)}. Pulsa Cargar otra vez para sustituir la que estás
                    jugando.
                  </p>
                )}
                {slotNote === "loaded" && (
                  <p role="status" className="text-sm leading-relaxed text-gold">
                    Partida cargada. Pulsa Continuar para seguir donde se guardó.
                  </p>
                )}
                {slotNote === "empty" && (
                  <p role="status" className="text-sm leading-relaxed text-muted">
                    No hay partida guardada en este dispositivo.
                  </p>
                )}
                {slotNote === "fail" && (
                  <p role="status" className="text-sm leading-relaxed text-muted">
                    No se pudo guardar. El navegador bloqueó el almacenamiento.
                  </p>
                )}
                {state.name === "battle" && <LogActions match={state.match} ctrl={state.ctrl} />}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Title({
  record,
  guideLabel: guidesText,
  onPlay,
  onWatch,
  onLoad,
  onRules,
  onGuides,
}: {
  record: Record | null;
  guideLabel: string;
  onPlay: () => void;
  onWatch: () => void;
  onLoad: () => boolean;
  onRules: () => void;
  onGuides: () => void;
}) {
  const [empty, setEmpty] = useState(false);
  const [stamp, setStamp] = useState<number | null>(null);
  useEffect(() => {
    setStamp(readSave()?.savedAt ?? null);
  }, []);
  return (
    <main data-screen="title" className="flex flex-1 flex-col">
      <p className="text-xs tracking-widest text-gold uppercase">Tablero táctico</p>
      <h1 className="mt-2 font-display text-6xl leading-none text-ivory">FINTA</h1>
      <p className="mt-4 max-w-sm text-base leading-relaxed text-muted">
        Dos ejércitos iguales y seis clases. Ganas si pisas el sello enemigo o si eliminas todo su ejército.
      </p>
      <div className="mt-8 flex justify-between gap-2 text-ivory">
        {CLASS_ORDER.map((classId) => (
          <span key={classId} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface">
            <Sigil classId={classId} className="h-6 w-6" />
          </span>
        ))}
      </div>
      <div className="mt-auto flex flex-col gap-3 pt-10">
        <Btn onClick={onPlay}>Jugar</Btn>
        <Btn
          tone="quiet"
          onClick={() => {
            setEmpty(!onLoad());
          }}
        >
          Cargar partida
        </Btn>
        {empty && (
          <p role="status" className="text-center text-sm text-muted">
            No hay partida guardada en este dispositivo.
          </p>
        )}
        {!empty && stamp !== null && (
          <p className="text-center text-xs text-muted">Hay una partida del {savedWhen(stamp)}.</p>
        )}
        <Btn tone="quiet" onClick={onWatch}>
          CPU contra CPU
        </Btn>
        <Btn tone="quiet" onClick={onRules}>
          Reglas
        </Btn>
        <Btn tone="quiet" onClick={onGuides}>
          {guidesText}
        </Btn>
        {record && (record.wins > 0 || record.losses > 0) && (
          <p className="text-center text-sm text-muted">
            {record.wins} {record.wins === 1 ? "victoria" : "victorias"} · {record.losses}{" "}
            {record.losses === 1 ? "derrota" : "derrotas"}
          </p>
        )}
      </div>
    </main>
  );
}

function Rules({ onClose }: { onClose: () => void }) {
  return (
    <main data-screen="rules" className="flex flex-1 flex-col">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-3xl text-ivory">Reglas</h1>
        <Btn tone="quiet" onClick={onClose}>
          Volver
        </Btn>
      </div>
      <div className="glass-panel mt-5 flex flex-col gap-6 overflow-y-auto rounded-2xl p-4 pb-6 text-sm leading-relaxed text-muted">
        <section>
          <h2 className="font-display text-xl text-ivory">Cómo se gana</h2>
          <p className="mt-1">
            Termina tu acción sobre el sello enemigo —el rombo de oro en su fondo— o elimina todas sus
            unidades. Perder algunas no cierra la partida. El rival juega con las mismas seis clases.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl text-ivory">El turno</h2>
          <p className="mt-1">
            Eliges una ficha. El oro marca a dónde puede caminar. El punto rojo marca el alcance. Primero se
            mueve —cada casilla, también la diagonal, cuesta uno— y después puede golpear. Una sola ficha por
            turno.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl text-ivory">Obstáculos</h2>
          <p className="mt-1">
            La pared corta el paso y los disparos. La malla y el seto cortan el paso, pero el tiro los
            atraviesa. Nadie camina a través de ellos. El saltador salta en línea por encima de los tres.
          </p>
        </section>
        <section>
          <h2 className="font-display text-xl text-ivory">Guías</h2>
          <p className="mt-1">
            Las primeras diez partidas marcan el objetivo antes de golpear. Después queda el oro y el alcance.
            A partir de cien, el recorrido deja de pintarse. En el inicio puedes volver a encenderlas.
          </p>
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-xl text-ivory">Las seis clases</h2>
          {CLASS_ORDER.map((classId) => (
            <div key={classId} className="flex gap-3 rounded-xl bg-surface p-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ivory text-ivory-ink">
                <Sigil classId={classId} className="h-6 w-6" />
              </span>
              <div>
                <p className="font-medium text-fg">{CLASS_INFO[classId].name}</p>
                <p>{CLASS_INFO[classId].line}</p>
              </div>
            </div>
          ))}
          <p>Aislado: ninguna de las ocho casillas de alrededor tiene un aliado. Solo entonces el cazador hiere.</p>
        </section>
      </div>
    </main>
  );
}

function Deploy({
  state,
  act,
}: {
  state: Extract<Phase, { name: "deploy" }>;
  act: (event: Event) => void;
}) {
  const held = state.units.find((unit) => unit.id === state.heldId) ?? null;
  const free = deploySquares("human").filter((square) => !state.units.some((unit) => samePos(unit, square)));
  const marks: Marks = {
    ...QUIET,
    moves: held ? arrangeSquares(held, state.units) : state.selected ? free : [],
    selectedId: held?.id ?? null,
  };
  return (
    <main
      data-screen="deploy"
      className="flex flex-1 flex-col"
      onPointerDown={(event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest("button, canvas")) return;
        act({ type: "clear-select" });
      }}
    >
      <div className="mb-2 flex items-end justify-between gap-3">
        <div>
          <p className="text-xs tracking-widest text-gold uppercase">Despliegue</p>
          <h1 className="font-display text-3xl text-ivory">Tu lado</h1>
        </div>
        <p className="text-sm text-muted">{state.units.length}/6</p>
      </div>
      <p className="mb-3 text-sm text-muted">
        Toca una ficha para levantarla. El oro marca hasta dónde puede pasar. Toca otra para intercambiarlas.
      </p>
        <Board
          units={state.units}
          marks={marks}
          disabled={false}
          shake={false}
          floater={null}
          exit="none"
          onMiss={() => act({ type: "clear-select" })}
          onTap={(x, y) => act({ type: "tap-deploy", x, y })}
        />
      <div className="mt-3">
        <Btn tone="quiet" onClick={() => act({ type: "clear-deploy" })}>
          Vaciar
        </Btn>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {CLASS_ORDER.map((classId) => {
          const placed = state.units.some((u) => u.classId === classId);
          const on = state.selected === classId || held?.classId === classId;
          return (
            <button
              key={classId}
              type="button"
              onClick={() => act({ type: "pick-class", classId })}
              className={`glass-panel flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-xs ${
                on ? "text-gold ring-2 ring-gold" : placed ? "text-muted" : "text-fg"
              }`}
            >
              <Sigil classId={classId} className="h-5 w-5" />
              {CLASS_INFO[classId].name}
            </button>
          );
        })}
      </div>
      <div className="sticky bottom-0 mt-3 grid grid-cols-2 gap-2 bg-bg py-2">
        <Btn tone="quiet" onClick={() => act({ type: "quick-form" })}>
          Formación
        </Btn>
        <Btn disabled={state.units.length !== 6} onClick={() => act({ type: "start-match", matchNo: takeMatchNo() })}>
          Empezar
        </Btn>
      </div>
    </main>
  );
}

function Battle({
  state,
  act,
  shake,
  guides,
  onPause,
}: {
  state: Extract<Phase, { name: "battle" }>;
  act: (event: Event) => void;
  shake: boolean;
  guides: Guides;
  onPause: () => void;
}) {
  const { match, ctrl } = state;
  const [picked, setPicked] = useState<Pos | null>(null);
  useEffect(() => {
    setPicked(null);
  }, [ctrl.step, ctrl.selectedId, ctrl.pendingTo?.x, ctrl.pendingTo?.y, ctrl.gen]);
  const marks = battleMarks(match, ctrl, guides, guides.pick ? picked : null);
  const locked = ctrl.watch || ctrl.step === "wait" || ctrl.step === "over";
  const onTap = (x: number, y: number) => {
    const occup = match.units.find((u) => u.x === x && u.y === y);
    if (occup?.side === "rival") act({ type: "look", x, y });
    const hit = marks.strikes.some((p) => p.x === x && p.y === y);
    if (guides.pick && hit && (ctrl.step === "chosen" || ctrl.step === "aim")) {
      if (picked && samePos(picked, { x, y })) {
        setPicked(null);
        act({ type: "tap", x, y });
        return;
      }
      setPicked({ x, y });
      return;
    }
    setPicked(null);
    act({ type: "tap", x, y });
  };
  return (
    <main data-screen="battle" className="flex flex-1 flex-col">
      <header className="mb-2 grid grid-cols-3 items-center">
        <div>
          <p className="text-xs text-muted">{ctrl.watch ? "CPU 1" : "Tú"}</p>
          <p className="font-display text-xl leading-none text-ivory">
            {match.units.filter((u) => u.side === "human").length}
          </p>
        </div>
        <div className="text-center">
          <button type="button" onClick={() => act({ type: "open-rules" })} className="font-display text-xl text-ivory">
            FINTA
          </button>
          <p className={`text-xs ${ctrl.step === "wait" ? "animate-pulse text-gold" : "text-muted"}`}>
            {ctrl.watch && ctrl.step !== "over"
              ? "CPU contra CPU"
              : ctrl.step === "wait"
                ? "El rival piensa"
                : ctrl.step === "over"
                  ? "Cerrada"
                  : "Tu turno"}
          </p>
          {ctrl.step !== "over" && (
            <button type="button" onClick={onPause} className="text-xs text-gold">
              Pausa
            </button>
          )}
        </div>
        <div className="text-right">
          <p className="text-xs text-muted">{ctrl.watch ? "CPU 2" : "Rival"}</p>
          <p className="font-display text-xl leading-none text-lacquer">
            {match.units.filter((u) => u.side === "rival").length}
          </p>
        </div>
      </header>
      {(ctrl.step === "chosen" || ctrl.step === "aim") && (
        <p className="mb-2 text-center text-xs tracking-wide text-muted">
          {picked
            ? "Objetivo marcado. Toca otra vez para golpear."
            : `${guides.moves ? "Oro, mover · " : ""}Rojo, alcance${
                actorOf(match, ctrl)?.classId === "controlador" ? " · Punteado, empuje" : ""
              }${actorOf(match, ctrl)?.classId === "cazador" ? " · Rombo, aislado" : ""}`}
        </p>
      )}
      <Board
        units={match.units}
        marks={marks}
        disabled={locked}
        shake={shake}
        floater={ctrl.floater}
        exit="shatter"
        haunt
        onMiss={() => act({ type: "clear-select" })}
        onTap={onTap}
      />
      <Dock match={match} ctrl={ctrl} act={act} picked={picked} />
    </main>
  );
}

function actorOf(match: Match, ctrl: Ctrl): Unit | undefined {
  return match.units.find((u) => u.id === ctrl.selectedId);
}

function battleMarks(match: Match, ctrl: Ctrl, guides: Guides, picked: Pos | null): Marks {
  const actor = actorOf(match, ctrl);
  if (!actor || (ctrl.step !== "chosen" && ctrl.step !== "aim")) {
    return { ...QUIET, selectedId: null };
  }
  const at = ctrl.step === "aim" && ctrl.pendingTo ? ctrl.pendingTo : { x: actor.x, y: actor.y };
  const board = samePos(actor, at) ? match.units : relocate(match.units, actor.id, at);
  const moved = board.find((u) => u.id === actor.id) ?? actor;
  const profile = attackOf(moved, board);
  return {
    moves: ctrl.step === "chosen" && guides.moves ? destinations(actor, match.units) : [],
    zones: profile.zone,
    strikes: profile.targets,
    isolated: profile.isolated,
    pushes: profile.pushes,
    emphasize: guides.marks,
    picked,
    ghostId: ctrl.step === "aim" ? actor.id : null,
    ghostAt: ctrl.step === "aim" ? at : null,
    selectedId: actor.id,
  };
}

function LogActions({ match, ctrl }: { match: Match; ctrl: Ctrl }) {
  const [savedFile, setSavedFile] = useState<string | null>(null);
  const [saveKind, setSaveKind] = useState<"file" | "text" | "desktop" | "cancel" | "blocked" | null>(null);
  const [logOffer, setLogOffer] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const board = { name: "battle" as const, match, ctrl };

  return (
    <>
      <Btn
        tone="quiet"
        onClick={() => {
          const text = battleLog(board);
          const name = logFileName(ctrl.matchNo);
          setCopied(false);
          setCopyFailed(false);
          setSavedFile(null);
          setLogOffer(null);
          const phone = offerPhoneLog(text, ctrl.matchNo);
          if (phone) {
            void phone
              .then((kind) => {
                setSaveKind(kind);
                setSavedFile(name);
              })
              .catch((err: unknown) => {
                if (err instanceof DOMException && err.name === "AbortError") {
                  setSaveKind("cancel");
                  setSavedFile(name);
                  return;
                }
                setSaveKind("blocked");
                setSavedFile(name);
                setLogOffer(text);
              });
            return;
          }
          if (isHandheld()) {
            setSaveKind("blocked");
            setSavedFile(name);
            setLogOffer(text);
            return;
          }
          try {
            downloadLog(text, ctrl.matchNo);
            setSaveKind("desktop");
            setSavedFile(name);
          } catch {
            setSaveKind("blocked");
            setSavedFile(name);
            setLogOffer(text);
          }
        }}
      >
        Descargar log de movimientos
      </Btn>
      <Btn
        tone="quiet"
        onClick={() => {
          const text = battleLog(board);
          setSaveKind(null);
          setSavedFile(null);
          void copyLog(text).then((ok) => {
            setCopied(ok);
            setCopyFailed(!ok);
          });
        }}
      >
        Copiar log al portapapeles
      </Btn>
      {saveKind === "file" && savedFile && (
        <p role="status" className="text-sm leading-relaxed text-gold">
          Se abrió la hoja del teléfono. Pulsa Guardar en Archivos. El archivo se llama {savedFile}. No aparece en
          Descargas hasta que lo guardes ahí.
        </p>
      )}
      {saveKind === "text" && savedFile && (
        <p role="status" className="text-sm leading-relaxed text-gold">
          Se abrió la hoja del teléfono con el texto de {savedFile}. Elige Notas o Archivos para quedártelo.
        </p>
      )}
      {saveKind === "cancel" && (
        <p role="status" className="text-sm leading-relaxed text-muted">
          No se guardó. Vuelve a pulsar y, en la hoja, elige Guardar en Archivos.
        </p>
      )}
      {saveKind === "desktop" && savedFile && (
        <p role="status" className="text-sm leading-relaxed text-gold">
          Se descargó {savedFile}. Está en tu carpeta de Descargas.
        </p>
      )}
      {copied && (
        <p role="status" className="text-sm leading-relaxed text-gold">
          Listo. El log ya está en el portapapeles. Pégalo en el bloc de notas.
        </p>
      )}
      {copyFailed && (
        <p role="status" className="text-sm leading-relaxed text-muted">
          No se pudo copiar. Vuelve a pulsar el botón.
        </p>
      )}
      {logOffer && (
        <div className="flex flex-col gap-2">
          <p className="text-sm leading-relaxed text-muted">
            Este visor no puede escribir en Archivos del teléfono. El log está aquí por si quieres seleccionarlo.
          </p>
          <pre className="max-h-48 overflow-auto rounded-xl bg-bg p-3 text-xs leading-relaxed whitespace-pre-wrap text-ivory select-text">
            {logOffer}
          </pre>
        </div>
      )}
    </>
  );
}

function Dock({
  match,
  ctrl,
  act,
  picked,
}: {
  match: Match;
  ctrl: Ctrl;
  act: (event: Event) => void;
  picked: Pos | null;
}) {
  if (ctrl.step === "over") {
    const win = match.winner === "human";
    return (
      <section className="glass-panel mt-3 rounded-2xl p-4">
        <p className="font-display text-2xl text-ivory">{win ? "Victoria" : "Derrota"}</p>
        <p className="mt-1 text-sm text-muted">{ctrl.summary}</p>
        <p className="mt-2 text-sm text-fg">{ctrl.log[ctrl.log.length - 1]}</p>
        <div className="mt-4 flex flex-col gap-2">
          <LogActions match={match} ctrl={ctrl} />
          <div className="grid grid-cols-2 gap-2">
            <Btn tone="quiet" onClick={() => act({ type: "home" })}>
              Inicio
            </Btn>
            <Btn onClick={() => act({ type: "rematch" })}>Revancha</Btn>
          </div>
        </div>
      </section>
    );
  }

  const looked = match.units.find((u) => u.id === ctrl.inspectId);
  const focusId =
    looked && looked.side === "rival" ? looked.id : (ctrl.selectedId ?? ctrl.inspectId ?? ctrl.attentionId);
  const focus = match.units.find((u) => u.id === focusId);
  return (
    <section className="glass-panel mt-3 rounded-2xl p-4">
      {focus ? <Focus unit={focus} units={match.units} /> : <Prompt ctrl={ctrl} />}
      <p className="mt-2 text-sm text-fg">{ctrl.log[ctrl.log.length - 1]}</p>
      {ctrl.step === "chosen" && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Btn tone="quiet" onClick={() => act({ type: "back" })}>
            Volver
          </Btn>
          {picked ? (
            <Btn onClick={() => act({ type: "tap", x: picked.x, y: picked.y })}>Golpear</Btn>
          ) : (
            <Btn tone="quiet" onClick={() => act({ type: "stay" })}>
              Pasar
            </Btn>
          )}
        </div>
      )}
      {ctrl.step === "aim" && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Btn tone="quiet" onClick={() => act({ type: "back" })}>
            Volver
          </Btn>
          {picked ? (
            <Btn onClick={() => act({ type: "tap", x: picked.x, y: picked.y })}>Golpear</Btn>
          ) : (
            <Btn tone="lacquer" onClick={() => act({ type: "pass-strike" })}>
              No golpear
            </Btn>
          )}
        </div>
      )}
    </section>
  );
}

function Prompt({ ctrl }: { ctrl: Ctrl }) {
  return (
    <div>
      <p className="font-display text-xl text-ivory">
        {ctrl.step === "wait" ? "Observa" : "Elige una ficha"}
      </p>
      <p className="mt-1 text-sm text-muted">
        {ctrl.step === "wait"
          ? ctrl.watch
            ? "Las dos CPU juegan la partida."
            : "El rival elige su ficha."
          : "Las tuyas son obsidiana. Las suyas, mármol."}
      </p>
    </div>
  );
}

function Focus({ unit, units }: { unit: Unit; units: Unit[] }) {
  const known = unit.side === "human" || !unit.veiled;
  const opts = reading(unit, units);
  if (!known) {
    return (
      <div>
        <p className="font-display text-xl text-ivory">Ficha oculta</p>
        <p className="mt-1 text-sm text-muted">
          {opts.length === 1
            ? `Solo encaja el ${CLASS_INFO[opts[0]!].name.toLowerCase()}.`
            : opts.length === CLASS_ORDER.length
              ? "Todavía no delata cómo se mueve."
              : "En oro, las clases que aún encajan."}
        </p>
        <div className="mt-2 flex gap-2">
          {CLASS_ORDER.map((classId) => (
            <span key={classId} className={opts.includes(classId) ? "text-gold" : "text-line"}>
              <Sigil classId={classId} className="h-5 w-5" />
            </span>
          ))}
        </div>
      </div>
    );
  }
  const info = CLASS_INFO[unit.classId];
  return (
    <div className="flex gap-3">
      <span
        className={`token stone flex h-12 w-12 shrink-0 items-center justify-center ${
          unit.side === "human" ? "stone-dark" : "stone-light"
        }`}
      >
        <Sigil classId={unit.classId} className="h-7 w-7" />
      </span>
      <div>
        <p className="font-display text-xl leading-none text-ivory">
          {info.name}
          <span className="ml-2 font-sans text-sm text-muted">
            {unit.hp}/{info.hp}
            {unit.side === "rival" ? " · rival" : ""}
            {unit.side === "human" && unit.veiled ? " · oculta" : ""}
          </span>
        </p>
        <p className="mt-1 text-sm text-muted">{info.line}</p>
      </div>
    </div>
  );
}

function Btn({
  children,
  onClick,
  tone = "gold",
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  tone?: "gold" | "quiet" | "lacquer";
  disabled?: boolean;
}) {
  const skin =
    tone === "quiet"
      ? "border border-white/10 bg-white/10 text-fg backdrop-blur-md"
      : tone === "lacquer"
        ? "bg-lacquer text-ivory"
        : "bg-gold text-gold-ink";
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`min-h-11 w-full rounded-xl px-4 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-40 ${skin}`}
    >
      {children}
    </button>
  );
}
