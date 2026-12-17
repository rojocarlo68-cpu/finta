export const W = 11;
export const H = 11;

export type Side = "human" | "rival";
export type ClassId =
  | "tirador"
  | "tanque"
  | "cazador"
  | "controlador"
  | "explorador"
  | "saltador";

export type Pos = { x: number; y: number };

export type ObstacleKind = "roca" | "seto" | "malla";

export type Obstacle = { x: number; y: number; kind: ObstacleKind };

/** Cada tipo declara qué corta. El tablero puede mezclarlos. */
export type ObstacleTraits = {
  blocksMove: boolean;
  blocksAttack: boolean;
  blocksProjectile: boolean;
  blocksVision: boolean;
  saltadorJump: boolean;
  label: string;
};

export const OBSTACLE_TRAITS: Record<ObstacleKind, ObstacleTraits> = {
  roca: {
    blocksMove: true,
    blocksAttack: true,
    blocksProjectile: true,
    blocksVision: true,
    saltadorJump: true,
    label: "pared",
  },
  malla: {
    blocksMove: true,
    blocksAttack: true,
    blocksProjectile: false,
    blocksVision: false,
    saltadorJump: true,
    label: "malla",
  },
  seto: {
    blocksMove: true,
    blocksAttack: true,
    blocksProjectile: false,
    blocksVision: true,
    saltadorJump: true,
    label: "seto",
  },
};

export type Unit = {
  id: string;
  classId: ClassId;
  side: Side;
  x: number;
  y: number;
  hp: number;
  veiled: boolean;
  /** Classes still compatible with how this unit has moved while veiled. */
  tell: ClassId[];
};

export type WinReason = "sello" | "limpia";

export type Match = {
  units: Unit[];
  side: Side;
  kills: Record<Side, number>;
  winner: Side | null;
  winReason: WinReason | null;
};

export type Action = {
  unitId: string;
  to: Pos;
  strike: Pos | null;
};

export const CLASS_ORDER: ClassId[] = [
  "tirador",
  "tanque",
  "cazador",
  "controlador",
  "explorador",
  "saltador",
];

export type ClassInfo = {
  name: string;
  hp: number;
  move: number;
  damage: number;
  line: string;
};

export const CLASS_INFO: Record<ClassId, ClassInfo> = {
  tirador: {
    name: "Tirador",
    hp: 2,
    move: 2,
    damage: 1,
    line: "Camina 2. Dispara hasta 5 en línea recta. La malla y el seto dejan pasar el tiro; la pared no.",
  },
  tanque: {
    name: "Tanque",
    hp: 4,
    move: 1,
    damage: 2,
    line: "Camina 1. Golpea las ocho casillas de alrededor e inflige 2.",
  },
  cazador: {
    name: "Cazador",
    hp: 2,
    move: 3,
    damage: 2,
    line: "Camina 3. Alcanza hasta 2. Solo hiere, con 2, a quien está aislado.",
  },
  controlador: {
    name: "Controlador",
    hp: 2,
    move: 2,
    damage: 0,
    line: "Camina 2. Empuja hasta 3 en línea, una casilla. Si está al lado y el empuje entra, ocupa esa casilla. Si hay algo detrás, nadie se mueve.",
  },
  explorador: {
    name: "Explorador",
    hp: 2,
    move: 4,
    damage: 1,
    line: "Camina 4 en cualquier dirección. No cruza obstáculos. Golpea alrededor e inflige 1.",
  },
  saltador: {
    name: "Saltador",
    hp: 2,
    move: 5,
    damage: 1,
    line: "Salta hasta 5 en línea recta, sobre muros y fichas. Al caer golpea en cruz e inflige 1.",
  },
};

/** Pared, malla y seto. El espejo por el centro conserva el mismo tipo. */
export const OBSTACLES: Obstacle[] = [
  { x: 3, y: 3, kind: "roca" },
  { x: 6, y: 3, kind: "malla" },
  { x: 2, y: 4, kind: "seto" },
  { x: 7, y: 4, kind: "roca" },
  { x: 4, y: 5, kind: "roca" },
  { x: 2, y: 6, kind: "seto" },
  { x: 7, y: 6, kind: "roca" },
  { x: 3, y: 7, kind: "roca" },
  { x: 6, y: 7, kind: "malla" },
];

export const STANDARD: Record<Side, Pos> = {
  human: { x: 4, y: 0 },
  rival: { x: 4, y: 10 },
};

export type Placement = {
  classId: ClassId;
  x: number;
  y: number;
  veiled: boolean;
};

export const QUICK_HUMAN: Placement[] = [
  { classId: "tanque", x: 4, y: 0, veiled: false },
  { classId: "tirador", x: 2, y: 0, veiled: false },
  { classId: "controlador", x: 6, y: 0, veiled: false },
  { classId: "explorador", x: 2, y: 1, veiled: false },
  { classId: "cazador", x: 5, y: 0, veiled: false },
  { classId: "saltador", x: 7, y: 0, veiled: false },
];

export const RIVAL_PATTERNS: Placement[][] = [
  [
    { classId: "tanque", x: 4, y: 10, veiled: false },
    { classId: "tirador", x: 2, y: 10, veiled: false },
    { classId: "saltador", x: 7, y: 10, veiled: false },
    { classId: "explorador", x: 2, y: 9, veiled: false },
    { classId: "cazador", x: 5, y: 10, veiled: false },
    { classId: "controlador", x: 6, y: 10, veiled: false },
  ],
  [
    { classId: "tanque", x: 2, y: 10, veiled: false },
    { classId: "tirador", x: 5, y: 10, veiled: false },
    { classId: "explorador", x: 7, y: 9, veiled: false },
    { classId: "cazador", x: 4, y: 10, veiled: false },
    { classId: "saltador", x: 3, y: 10, veiled: false },
    { classId: "controlador", x: 6, y: 10, veiled: false },
  ],
  [
    { classId: "tanque", x: 7, y: 10, veiled: false },
    { classId: "tirador", x: 2, y: 10, veiled: false },
    { classId: "saltador", x: 4, y: 10, veiled: false },
    { classId: "controlador", x: 5, y: 10, veiled: false },
    { classId: "cazador", x: 2, y: 9, veiled: false },
    { classId: "explorador", x: 7, y: 9, veiled: false },
  ],
];
