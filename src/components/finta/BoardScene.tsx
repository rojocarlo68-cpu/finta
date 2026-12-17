import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer, OrbitControls, useTexture } from "@react-three/drei";
import {
  ACESFilmicToneMapping,
  BackSide,
  CanvasTexture,
  CylinderGeometry,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  TOUCH,
  Vector3,
  type Group,
  type Mesh,
  type Texture,
} from "three";
import { CLASS_INFO, H, OBSTACLES, STANDARD, W, type ClassId, type Pos, type Unit } from "@/game/types";
import type { BoardProps } from "./Board";

const CELL = 1;
const PIECE_H = 0.15;
const PIECE_Y = PIECE_H / 2 + 0.012;
const FRAME = 0.55;

function worldOf(x: number, y: number, yLift = 0): [number, number, number] {
  return [(x - (W - 1) / 2) * CELL, yLift, ((H - 1) / 2 - y) * CELL];
}

function shownAt(unit: Unit, marks: BoardProps["marks"]): Pos {
  if (marks.ghostId === unit.id && marks.ghostAt) return marks.ghostAt;
  return unit;
}

function has(list: Pos[], x: number, y: number) {
  return list.some((p) => p.x === x && p.y === y);
}

const SIGIL: Record<ClassId | "veil", { d: string; fill?: boolean }[]> = {
  tirador: [
    { d: "M7 5c7 5.2 7 16.8 0 22" },
    { d: "M7 16h16" },
    { d: "M19 12.5 24.5 16 19 19.5" },
  ],
  tanque: [{ d: "M7 5h18v10.5c0 6.2-9 11.5-9 11.5S7 21.7 7 15.5z", fill: true }],
  cazador: [{ d: "M16 4 27 16 16 28 5 16z" }, { d: "M16 11v7" }],
  controlador: [
    { d: "M16 8a8 8 0 1 0 0.01 0" },
    { d: "M16 6v6M13 9l3-3 3 3M16 26v-6M13 23l3 3 3-3" },
  ],
  explorador: [{ d: "M16 4 26 26H6z", fill: true }],
  saltador: [{ d: "M5 22c3.5-10 18.5-10 22 0" }, { d: "M12 20h8v6H12z", fill: true }],
  veil: [
    { d: "M7 13c5 4 13 4 18 0" },
    { d: "M8 18c4.2 2.4 11.8 2.4 16 0" },
  ],
};

function paintFace(
  unit: Unit,
  marble: CanvasImageSource & { width: number; height: number },
): CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const ivory = unit.side !== "human";
  ctx.beginPath();
  ctx.arc(256, 256, 250, 0, Math.PI * 2);
  ctx.clip();

  if (ivory) {
    ctx.filter = "contrast(1.85) saturate(0.7) brightness(1.08)";
    ctx.drawImage(marble, 0, 0, marble.width, marble.height, -30, -10, size + 60, size + 40);
    ctx.filter = "none";
    const pixels = ctx.getImageData(0, 0, size, size);
    for (let i = 0; i < pixels.data.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const v = pixels.data[i + c] / 255;
        pixels.data[i + c] = Math.min(255, Math.max(0, (v - 0.5) * 1.55 + 0.52) * 255);
      }
    }
    ctx.putImageData(pixels, 0, 0);
    const shade = ctx.createRadialGradient(220, 190, 80, 256, 256, 260);
    shade.addColorStop(0, "rgba(255,255,255,0)");
    shade.addColorStop(1, "rgba(70,48,30,0.28)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, size, size);
  } else {
    const g = ctx.createRadialGradient(190, 160, 10, 256, 270, 300);
    g.addColorStop(0, "#3a3c44");
    g.addColorStop(0.42, "#141518");
    g.addColorStop(1, "#050506");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(186, 194, 210, 0.16)";
    ctx.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(-10, 30 + i * 64);
      ctx.bezierCurveTo(140, 90 + i * 28, 320, 8 + i * 50, 530, 70 + i * 40);
      ctx.stroke();
    }
    const rim = ctx.createRadialGradient(256, 256, 160, 256, 256, 255);
    rim.addColorStop(0, "rgba(0,0,0,0)");
    rim.addColorStop(1, "rgba(255,196,140,0.18)");
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, size, size);
  }

  const scale = size / 32;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.save();
  ctx.translate(16, 16);
  ctx.rotate(-Math.PI / 2);
  ctx.translate(-16, -16);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const known = unit.side === "human" || !unit.veiled;
  const mark = known ? SIGIL[unit.classId] : SIGIL.veil;
  for (const part of mark) {
    const path = new Path2D(part.d);
    ctx.save();
    ctx.translate(0.2, 0.24);
    ctx.globalCompositeOperation = "multiply";
    ctx.strokeStyle = "rgba(0,0,0,0.62)";
    ctx.fillStyle = "rgba(0,0,0,0.4)";
    ctx.lineWidth = 1.15;
    if (part.fill) ctx.fill(path);
    ctx.stroke(path);
    ctx.restore();
    ctx.save();
    ctx.globalCompositeOperation = ivory ? "multiply" : "screen";
    ctx.strokeStyle = ivory ? "rgba(36,20,12,0.95)" : "rgba(244,236,224,0.78)";
    ctx.fillStyle = ivory ? "rgba(42,24,16,0.42)" : "rgba(236,228,214,0.22)";
    ctx.lineWidth = part.fill ? 1.05 : 0.85;
    if (part.fill) ctx.fill(path);
    ctx.stroke(path);
    ctx.restore();
    ctx.save();
    ctx.translate(-0.14, -0.16);
    ctx.globalCompositeOperation = "screen";
    ctx.strokeStyle = ivory ? "rgba(255,244,220,0.5)" : "rgba(255,236,214,0.32)";
    ctx.lineWidth = 0.38;
    ctx.stroke(path);
    ctx.restore();
  }

  if (known) {
    const max = CLASS_INFO[unit.classId].hp;
    const gap = 1.7;
    const start = 16 - ((max - 1) * gap) / 2;
    for (let i = 0; i < max; i++) {
      ctx.beginPath();
      ctx.arc(start + i * gap, 27.2, 0.72, 0, Math.PI * 2);
      ctx.globalCompositeOperation = ivory ? "multiply" : "screen";
      ctx.fillStyle = i < unit.hp ? (ivory ? "rgba(30,16,10,0.9)" : "rgba(244,236,224,0.8)") : "rgba(80,80,80,0.35)";
      ctx.fill();
    }
  }
  ctx.restore();

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function Tap({
  disabled,
  onTap,
  children,
}: {
  disabled: boolean;
  onTap: () => void;
  children: ReactNode;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return (
    <group
      onPointerDown={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        start.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUp={(event: ThreeEvent<PointerEvent>) => {
        if (disabled || event.button !== 0 || !start.current) return;
        const dx = event.clientX - start.current.x;
        const dy = event.clientY - start.current.y;
        start.current = null;
        if (dx * dx + dy * dy < 64) onTap();
      }}
    >
      {children}
    </group>
  );
}

function TokenMesh({
  unit,
  at,
  marble,
  stoneSide,
  selected,
  shoved,
  flinch,
  aside,
}: {
  unit: Unit;
  at: Pos;
  marble: Texture;
  stoneSide: MeshPhysicalMaterial;
  selected: boolean;
  shoved: boolean;
  flinch: boolean;
  aside?: boolean;
}) {
  const { camera } = useThree();
  const group = useRef<Group>(null);
  const born = useRef(false);
  const travel = useRef(1);
  const from = useRef(new Vector3());
  const to = useRef(new Vector3());
  const exitTo = useRef<Vector3 | null>(null);
  const hop = useRef(0.34);
  const flinchT = useRef(1);
  const face = useMemo(() => {
    const image = marble.image as CanvasImageSource & { width: number; height: number };
    return paintFace(unit, image);
  }, [unit, marble]);
  const faceMat = useMemo(
    () =>
      new MeshPhysicalMaterial({
        map: face,
        roughness: unit.side === "human" ? 0.1 : 0.16,
        metalness: unit.side === "human" ? 0.08 : 0.02,
        clearcoat: 1,
        clearcoatRoughness: unit.side === "human" ? 0.04 : 0.08,
        envMapIntensity: unit.side === "human" ? 1.45 : 1.15,
      }),
    [face, unit.side],
  );
  useEffect(
    () => () => {
      face.dispose();
      faceMat.dispose();
    },
    [face, faceMat],
  );

  useLayoutEffect(() => {
    const dest = new Vector3(...worldOf(at.x, at.y, PIECE_Y));
    const node = group.current;
    if (!node) return;
    if (!born.current) {
      born.current = true;
      node.position.copy(dest);
      from.current.copy(dest);
      to.current.copy(dest);
      travel.current = aside ? 0 : 1;
      return;
    }
    if (aside) return;
    if (node.position.distanceTo(dest) < 0.001 && travel.current >= 1) return;
    from.current.copy(node.position);
    from.current.y = PIECE_Y;
    to.current.copy(dest);
    hop.current = shoved ? 0.2 : 0.36;
    travel.current = 0;
  }, [at.x, at.y, shoved, aside]);

  useEffect(() => {
    if (flinch) flinchT.current = 0;
  }, [flinch]);

  useFrame((state, dt) => {
    const node = group.current;
    if (!node) return;
    if (aside) {
      if (!exitTo.current) {
        exitTo.current = camera.position.clone().multiplyScalar(1.28);
      }
      travel.current = Math.min(1, travel.current + dt / 0.85);
      const k = 1 - (1 - travel.current) ** 3;
      node.position.lerpVectors(from.current, exitTo.current, k);
      node.rotation.z = -k * 0.4;
      node.rotation.x = k * 0.2;
      if (travel.current >= 1) node.scale.setScalar(0);
      return;
    }
    if (travel.current < 1) {
      travel.current = Math.min(1, travel.current + dt / (shoved ? 0.46 : 0.62));
      const t = 1 - (1 - travel.current) ** 3;
      node.position.lerpVectors(from.current, to.current, t);
      node.position.y = PIECE_Y + Math.sin(Math.PI * t) * hop.current;
      const dx = to.current.x - from.current.x;
      const dz = to.current.z - from.current.z;
      node.rotation.z = Math.sin(Math.PI * t) * dx * -0.12;
      node.rotation.x = Math.sin(Math.PI * t) * dz * 0.12;
      return;
    }
    node.rotation.x = 0;
    node.rotation.z = 0;
    if (flinchT.current < 1) {
      flinchT.current = Math.min(1, flinchT.current + dt / 0.42);
      const dip = Math.sin(flinchT.current * Math.PI);
      node.position.y = PIECE_Y + dip * 0.04;
      return;
    }
    const bob = selected ? Math.sin(state.clock.elapsedTime * 2.1) * 0.02 : 0;
    const lift = selected ? PIECE_Y + 0.15 + bob : PIECE_Y;
    node.position.y += (lift - node.position.y) * Math.min(1, dt * 5);
    node.scale.setScalar(1);
  });

  return (
    <group ref={group}>
      <mesh
        geometry={TOKEN}
        castShadow
        receiveShadow
        raycast={() => undefined}
        material={[stoneSide, faceMat, stoneSide]}
      />
    </group>
  );
}

const TOKEN = new CylinderGeometry(0.345, 0.368, PIECE_H, 72);

function PulseMark({ color, fill }: { color: string; fill: boolean }) {
  const mat = useRef<MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (!mat.current) return;
    const wave = (Math.sin(clock.elapsedTime * 1.65) + 1) / 2;
    mat.current.opacity = fill ? 0.14 + wave * 0.26 : 0.05 + wave * 0.9;
  });
  return fill ? (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.028, 0]} renderOrder={2}>
      <planeGeometry args={[0.9, 0.9]} />
      <meshBasicMaterial ref={mat} color={color} transparent depthWrite={false} />
    </mesh>
  ) : (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.034, 0]} renderOrder={3}>
      <ringGeometry args={[0.28, 0.42, 48]} />
      <meshBasicMaterial ref={mat} color={color} transparent depthWrite={false} />
    </mesh>
  );
}

function Shatter({ unit, at, born }: { unit: Unit; at: Pos; born: number }) {
  const ivory = unit.side !== "human";
  const bits = useRef(
    Array.from({ length: 8 }, (_, i) => {
      const ang = (i / 8) * Math.PI * 2;
      const [x, y, z] = worldOf(at.x, at.y, 0.11);
      return {
        pos: new Vector3(x, y, z),
        vel: new Vector3(Math.cos(ang) * 0.85, 1.2 + (i % 3) * 0.25, Math.sin(ang) * 0.85),
        rot: new Vector3(0, ang, 0),
        spin: new Vector3(i - 3, 1.4, 2 - i),
        size: 0.07 + (i % 3) * 0.025,
      };
    }),
  );
  const group = useRef<Group>(null);
  useFrame((_, dt) => {
    const step = Math.min(dt, 0.033);
    const node = group.current;
    if (!node) return;
    const age = performance.now() - born;
    const fade = age < 900 ? 1 : Math.max(0, 1 - (age - 900) / 400);
    bits.current.forEach((shard, i) => {
      shard.vel.y -= 8 * step;
      shard.pos.addScaledVector(shard.vel, step);
      const floor = 0.025 + shard.size * 0.22;
      if (shard.pos.y < floor) {
        shard.pos.y = floor;
        if (shard.vel.y < 0) shard.vel.y *= -0.28;
        shard.vel.x *= 0.68;
        shard.vel.z *= 0.68;
        shard.spin.multiplyScalar(0.84);
      }
      shard.rot.addScaledVector(shard.spin, step);
      const mesh = node.children[i] as { position: Vector3; rotation: { set: (x: number, y: number, z: number) => void }; material?: { opacity: number; transparent: boolean } };
      if (!mesh) return;
      mesh.position.copy(shard.pos);
      mesh.rotation.set(shard.rot.x, shard.rot.y, shard.rot.z);
      if (mesh.material) {
        mesh.material.transparent = true;
        mesh.material.opacity = fade;
      }
    });
  });
  return (
    <group ref={group}>
      {bits.current.map((shard, i) => (
        <mesh key={i} castShadow raycast={() => undefined}>
          <boxGeometry args={[shard.size, shard.size * 0.4, shard.size * 0.7]} />
          <meshPhysicalMaterial
            color={ivory ? "#e4dcd0" : "#141518"}
            roughness={0.18}
            clearcoat={1}
            clearcoatRoughness={0.08}
            transparent
          />
        </mesh>
      ))}
    </group>
  );
}

function paintWalker(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 280;
  canvas.height = 520;
  const ctx = canvas.getContext("2d");
  const tex = new CanvasTexture(canvas);
  if (!ctx) return tex;
  ctx.clearRect(0, 0, 280, 520);
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.filter = "blur(7px)";
  ctx.beginPath();
  ctx.ellipse(138, 64, 30, 34, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 46;
  ctx.beginPath();
  ctx.moveTo(136, 96);
  ctx.quadraticCurveTo(128, 170, 124, 236);
  ctx.stroke();
  ctx.lineWidth = 30;
  ctx.beginPath();
  ctx.moveTo(132, 228);
  ctx.quadraticCurveTo(168, 330, 198, 430);
  ctx.quadraticCurveTo(208, 468, 188, 486);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(120, 230);
  ctx.quadraticCurveTo(78, 330, 52, 410);
  ctx.quadraticCurveTo(42, 448, 64, 462);
  ctx.stroke();
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.moveTo(150, 140);
  ctx.quadraticCurveTo(196, 190, 176, 268);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(116, 146);
  ctx.quadraticCurveTo(78, 200, 96, 262);
  ctx.stroke();
  tex.needsUpdate = true;
  return tex;
}

function Passer({ units, enabled }: { units: Unit[]; enabled: boolean }) {
  const tex = useMemo(() => paintWalker(), []);
  const mat = useRef<MeshBasicMaterial>(null);
  const mesh = useRef<Mesh>(null);
  const start = useRef(0);
  const marks = useRef<number[] | null>(null);
  const next = useRef(0);
  const pass = useRef<{
    born: number;
    dur: number;
    ang: number;
    span: number;
    dir: number;
    vanish: boolean;
  } | null>(null);
  const lastKey = useRef<string | null>(null);
  const busyUntil = useRef(0);
  const camPos = useRef(new Vector3());
  const camDir = useRef(new Vector3());
  const dir = useRef(new Vector3());
  const { camera } = useThree();

  useEffect(
    () => () => {
      tex.dispose();
    },
    [tex],
  );

  useFrame((_, dt) => {
    const node = mesh.current;
    const material = mat.current;
    if (!node || !material) return;
    if (!enabled) {
      material.opacity = 0;
      node.visible = false;
      return;
    }
    const now = performance.now();
    if (start.current === 0) start.current = now;
    if (!marks.current) {
      const first = 7 * 60_000 + Math.random() * 90_000;
      const second = first + 90_000 + Math.random() * 150_000;
      marks.current = [start.current + first, start.current + second];
    }
    const key = units.map((unit) => `${unit.id}:${unit.x}:${unit.y}`).join("|");
    if (lastKey.current === null) lastKey.current = key;
    else if (key !== lastKey.current) {
      lastKey.current = key;
      busyUntil.current = now + 1000;
    }
    const idle = now >= busyUntil.current;
    camera.getWorldDirection(dir.current);
    let opacity = material.opacity;
    const current = pass.current;
    if (current) {
      const moved =
        camera.position.distanceTo(camPos.current) > 0.85 || dir.current.angleTo(camDir.current) > 0.06;
      if (moved) current.vanish = true;
      const age = (now - current.born) / current.dur;
      if (current.vanish || !idle || age >= 1) {
        opacity = Math.max(0, opacity - dt * (current.vanish ? 3.4 : 0.65));
        if (opacity <= 0.01) pass.current = null;
      } else {
        opacity = Math.min(0.7, opacity + dt * 0.4);
        const ang = current.ang + current.dir * current.span * age;
        node.position.set(Math.cos(ang) * 9.35, -0.4, Math.sin(ang) * 9.35);
        node.rotation.set(-Math.PI / 2, 0, -ang + (current.dir < 0 ? Math.PI : 0));
      }
    } else if (idle && marks.current && next.current < marks.current.length && now >= marks.current[next.current]!) {
      pass.current = {
        born: now,
        dur: 6400 + Math.random() * 2000,
        ang: Math.random() * Math.PI * 2,
        span: 1.15 + Math.random() * 0.7,
        dir: Math.random() < 0.5 ? 1 : -1,
        vanish: false,
      };
      camPos.current.copy(camera.position);
      camDir.current.copy(dir.current);
      next.current += 1;
      opacity = 0;
    }
    material.opacity = opacity;
    node.visible = opacity > 0.02;
  });

  return (
    <mesh ref={mesh} visible={false} raycast={() => undefined}>
      <planeGeometry args={[1.2, 2.65]} />
      <meshBasicMaterial ref={mat} map={tex} transparent opacity={0} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function RoundTable({ oak }: { oak: Texture }) {
  return (
    <group>
      <mesh position={[0, -0.78, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[10.2, 10.2, 0.72, 80]} />
        <meshPhysicalMaterial
          map={oak}
          color={"#d8d2cc"}
          roughness={0.58}
          metalness={0.08}
          clearcoat={0.16}
          clearcoatRoughness={0.42}
          envMapIntensity={0.35}
        />
      </mesh>
      <mesh position={[0, -1.28, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[9.55, 9.85, 0.28, 80]} />
        <meshPhysicalMaterial map={oak} color={"#cfc8c2"} roughness={0.62} metalness={0.07} clearcoat={0.1} clearcoatRoughness={0.5} />
      </mesh>
      <mesh position={[0, -2.05, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.58, 0.74, 1.28, 36]} />
        <meshPhysicalMaterial map={oak} color={"#c8c2bc"} roughness={0.64} metalness={0.06} clearcoat={0.08} />
      </mesh>
      <mesh position={[0, -2.72, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[2.4, 2.55, 0.16, 56]} />
        <meshPhysicalMaterial map={oak} color={"#d0cac4"} roughness={0.6} metalness={0.07} clearcoat={0.12} clearcoatRoughness={0.46} />
      </mesh>
    </group>
  );
}

function Table({
  wood,
  marks,
  disabled,
  onTap,
  onMiss,
}: {
  wood: Texture;
  marks: BoardProps["marks"];
  disabled: boolean;
  onTap: (x: number, y: number) => void;
  onMiss?: () => void;
}) {
  const outerW = W + FRAME * 2;
  const outerD = H + FRAME * 2;
  return (
    <group>
      <Tap disabled={false} onTap={() => onMiss?.()}>
        <mesh position={[0, -0.2, 0]} receiveShadow castShadow>
          <boxGeometry args={[outerW, 0.36, outerD]} />
          <meshPhysicalMaterial
            map={wood}
            roughness={0.48}
            metalness={0.03}
            clearcoat={0.22}
            clearcoatRoughness={0.4}
            envMapIntensity={0.4}
          />
        </mesh>
      </Tap>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]} receiveShadow>
        <planeGeometry args={[W - 0.04, H - 0.04]} />
        <meshPhysicalMaterial
          map={wood}
          roughness={0.42}
          metalness={0.04}
          clearcoat={0.28}
          clearcoatRoughness={0.35}
          envMapIntensity={0.45}
        />
      </mesh>
      {Array.from({ length: W + 1 }, (_, i) => (
        <mesh key={`v${i}`} position={[i - W / 2, 0.008, 0]}>
          <boxGeometry args={[0.028, 0.012, H - 0.04]} />
          <meshStandardMaterial color={"#2a140e"} roughness={0.72} metalness={0.08} />
        </mesh>
      ))}
      {Array.from({ length: H + 1 }, (_, i) => (
        <mesh key={`h${i}`} position={[0, 0.008, i - H / 2]}>
          <boxGeometry args={[W - 0.04, 0.012, 0.028]} />
          <meshStandardMaterial color={"#2a140e"} roughness={0.72} metalness={0.08} />
        </mesh>
      ))}
      {Array.from({ length: H }, (_, y) =>
        Array.from({ length: W }, (_, x) => {
          const dark = (x + y) % 2 === 1;
          const move = has(marks.moves, x, y);
          const zone = has(marks.zones, x, y);
          const strike = marks.emphasize && has(marks.strikes, x, y);
          const lone = has(marks.isolated, x, y);
          const push = has(marks.pushes, x, y);
          const picked = marks.picked !== null && marks.picked.x === x && marks.picked.y === y;
          const seal =
            (x === STANDARD.human.x && y === STANDARD.human.y) ||
            (x === STANDARD.rival.x && y === STANDARD.rival.y);
          const obs = OBSTACLES.find((o) => o.x === x && o.y === y);
          const [wx, , wz] = worldOf(x, y);
          return (
            <group key={`${x}-${y}`} position={[wx, 0, wz]}>
              {dark && (
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
                  <planeGeometry args={[0.94, 0.94]} />
                  <meshBasicMaterial color={"#1a0c08"} transparent opacity={0.16} />
                </mesh>
              )}
              <Tap disabled={disabled} onTap={() => onTap(x, y)}>
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
                  <planeGeometry args={[0.96, 0.96]} />
                  <meshBasicMaterial transparent opacity={0} depthWrite={false} />
                </mesh>
              </Tap>
              {seal && (
                <mesh rotation={[-Math.PI / 2, 0, Math.PI / 4]} position={[0, 0.012, 0]}>
                  <planeGeometry args={[0.28, 0.28]} />
                  <meshStandardMaterial
                    color={"#e8c56a"}
                    emissive={"#a87828"}
                    emissiveIntensity={0.25}
                    metalness={0.75}
                    roughness={0.28}
                  />
                </mesh>
              )}
              {move && <PulseMark color={"#e0b15a"} fill={false} />}
              {(zone || strike) && <PulseMark color={"#a33b32"} fill />}
              {lone && (
                <mesh rotation={[-Math.PI / 2, 0, Math.PI / 4]} position={[0, 0.016, 0]}>
                  <ringGeometry args={[0.16, 0.2, 4]} />
                  <meshBasicMaterial color={"#a33b32"} />
                </mesh>
              )}
              {push && (
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.016, 0]}>
                  <ringGeometry args={[0.16, 0.2, 28]} />
                  <meshBasicMaterial color={"#e0b15a"} />
                </mesh>
              )}
              {picked && (
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.018, 0]}>
                  <ringGeometry args={[0.4, 0.45, 40]} />
                  <meshBasicMaterial color={"#f4ece3"} />
                </mesh>
              )}
              {obs?.kind === "roca" && (
                <mesh position={[0, 0.13, 0]} castShadow raycast={() => undefined}>
                  <boxGeometry args={[0.46, 0.22, 0.46]} />
                  <meshPhysicalMaterial color={"#2c2926"} roughness={0.35} metalness={0.08} clearcoat={0.4} />
                </mesh>
              )}
              {obs?.kind === "malla" && (
                <group rotation={[0, Math.PI / 4, 0]}>
                  {[-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3].map((offset) => (
                    <mesh
                      key={`v${offset}`}
                      position={[offset, 0.07, 0]}
                      castShadow
                      raycast={() => undefined}
                    >
                      <boxGeometry args={[0.016, 0.1, 0.64]} />
                      <meshStandardMaterial color={"#d4b06a"} metalness={0.86} roughness={0.22} />
                    </mesh>
                  ))}
                  {[-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3].map((offset) => (
                    <mesh
                      key={`h${offset}`}
                      position={[0, 0.12, offset]}
                      castShadow
                      raycast={() => undefined}
                    >
                      <boxGeometry args={[0.64, 0.1, 0.016]} />
                      <meshStandardMaterial color={"#d4b06a"} metalness={0.86} roughness={0.22} />
                    </mesh>
                  ))}
                </group>
              )}
              {obs?.kind === "seto" && (
                <mesh position={[0, 0.04, 0]} rotation={[0, 0, Math.PI / 2]} castShadow raycast={() => undefined}>
                  <cylinderGeometry args={[0.045, 0.045, 0.78, 16]} />
                  <meshStandardMaterial color={"#1a120e"} roughness={0.55} metalness={0.2} />
                </mesh>
              )}
            </group>
          );
        }),
      )}
    </group>
  );
}

function Pieces({
  units,
  marks,
  floater,
  marble,
  ivorySide,
  obsidianSide,
  deaths,
  exit,
}: {
  units: Unit[];
  marks: BoardProps["marks"];
  floater: BoardProps["floater"];
  marble: Texture;
  ivorySide: MeshPhysicalMaterial;
  obsidianSide: MeshPhysicalMaterial;
  deaths: { id: string; unit: Unit; born: number }[];
  exit: "aside" | "shatter" | "none";
}) {
  return (
    <group>
      {units.map((unit) => {
        const at = shownAt(unit, marks);
        const shoved = floater?.text === "empuje" && floater.x === at.x && floater.y === at.y;
        const flinch =
          !!floater && floater.text !== "empuje" && floater.text !== "no" && floater.x === at.x && floater.y === at.y;
        return (
          <TokenMesh
            key={unit.id}
            unit={unit}
            at={at}
            marble={marble}
            stoneSide={unit.side === "human" ? obsidianSide : ivorySide}
            selected={marks.selectedId === unit.id}
            shoved={!!shoved}
            flinch={flinch}
          />
        );
      })}
      {deaths.map((death) =>
        exit === "aside" ? (
          <TokenMesh
            key={death.id}
            unit={death.unit}
            at={death.unit}
            marble={marble}
            stoneSide={death.unit.side === "human" ? obsidianSide : ivorySide}
            selected={false}
            shoved={false}
            flinch={false}
            aside
          />
        ) : (
          <Shatter key={death.id} unit={death.unit} at={death.unit} born={death.born} />
        ),
      )}
    </group>
  );
}

function Rig({ shake }: { shake: boolean }) {
  const until = useRef(0);
  const { camera } = useThree();
  useEffect(() => {
    if (shake) until.current = performance.now() + 240;
  }, [shake]);
  useFrame(() => {
    const left = until.current - performance.now();
    if (left > 0) camera.position.x += Math.sin(left * 0.08) * 0.012;
  });
  return null;
}

function SceneBody(props: BoardProps) {
  const wood = useTexture("/textures/mahogany.jpg");
  const marble = useTexture("/textures/marble.jpg");
  const oak = useTexture("/textures/table-dark.jpg");
  const salon = useTexture("/textures/salon-loop.jpg");
  for (const tex of [wood, marble, oak, salon]) {
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 8;
  }
  const oakTop = useMemo(() => {
    const map = oak.clone();
    map.wrapS = RepeatWrapping;
    map.wrapT = RepeatWrapping;
    map.repeat.set(1.6, 1.6);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    map.needsUpdate = true;
    return map;
  }, [oak]);
  const salonMap = useMemo(() => {
    const map = salon.clone();
    map.wrapS = RepeatWrapping;
    map.wrapT = RepeatWrapping;
    map.repeat.set(1, 1);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    map.needsUpdate = true;
    return map;
  }, [salon]);
  const ivorySide = useMemo(
    () =>
      new MeshPhysicalMaterial({
        map: marble,
        roughness: 0.2,
        metalness: 0.02,
        clearcoat: 1,
        clearcoatRoughness: 0.1,
        envMapIntensity: 1.1,
      }),
    [marble],
  );
  const obsidianSide = useMemo(
    () =>
      new MeshPhysicalMaterial({
        color: "#121316",
        roughness: 0.08,
        metalness: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.02,
        envMapIntensity: 1.5,
      }),
    [],
  );
  const [deaths, setDeaths] = useState<{ id: string; unit: Unit; born: number }[]>([]);
  const deathsRef = useRef(deaths);
  const seen = useRef(props.units);
  useEffect(() => {
    if (props.exit === "none") {
      seen.current = props.units;
      return;
    }
    const gone = seen.current.filter((unit) => !props.units.some((next) => next.id === unit.id));
    seen.current = props.units;
    if (gone.length === 0) return;
    const now = performance.now();
    const batch = gone.map((unit, index) => ({
      id: `${unit.id}-${now}-${index}`,
      unit,
      born: now,
    }));
    deathsRef.current = [...deathsRef.current, ...batch];
    setDeaths(deathsRef.current);
  }, [props.units, props.exit]);
  useFrame(() => {
    const hold = props.exit === "aside" ? 980 : 1300;
    const now = performance.now();
    if (!deathsRef.current.some((death) => now - death.born >= hold)) return;
    deathsRef.current = deathsRef.current.filter((death) => now - death.born < hold);
    setDeaths(deathsRef.current);
  });

  return (
    <>
      <color attach="background" args={["#070504"]} />
      <fog attach="fog" args={["#070504", 40, 86]} />
      <ambientLight intensity={0.07} color={"#ffd2aa"} />
      <spotLight
        position={[1.6, 14, 2.4]}
        angle={0.72}
        penumbra={0.7}
        intensity={46}
        color={"#ffe0c2"}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-bias={-0.00025}
      />
      <spotLight position={[-3.4, 5.4, -2]} angle={0.7} penumbra={1} intensity={10} color={"#fff0dc"} />
      <Environment resolution={256} environmentIntensity={1.15}>
        <Lightformer form="rect" intensity={6} color={"#ffb15a"} position={[0, 4.5, 0.6]} scale={[7, 2.4, 1]} />
        <Lightformer
          form="rect"
          intensity={2.2}
          color={"#ffe2c2"}
          position={[-3.5, 2.2, 3]}
          scale={[2.4, 2.4, 1]}
          rotation={[0, 0.6, 0]}
        />
        <Lightformer form="rect" intensity={0.8} color={"#7a4a30"} position={[3.5, 1.4, -2]} scale={[3, 1.6, 1]} />
      </Environment>
      <Tap disabled={false} onTap={() => props.onMiss?.()}>
        <mesh position={[0, 6, 0]}>
          <cylinderGeometry args={[36, 36, 51, 72, 1, true]} />
          <meshBasicMaterial map={salonMap} side={BackSide} color={"#8d8680"} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -2.86, 0]} receiveShadow>
          <circleGeometry args={[32, 64]} />
          <meshStandardMaterial color={"#0c0a09"} roughness={0.96} metalness={0} />
        </mesh>
        <RoundTable oak={oakTop} />
        <Passer units={props.units} enabled={props.haunt === true} />
      </Tap>
      <Table wood={wood} marks={props.marks} disabled={props.disabled} onTap={props.onTap} onMiss={props.onMiss} />
      <Pieces
        units={props.units}
        marks={props.marks}
        floater={props.floater}
        marble={marble}
        ivorySide={ivorySide}
        obsidianSide={obsidianSide}
        deaths={deaths}
        exit={props.exit ?? "shatter"}
      />
      <ContactShadows position={[0, 0.002, 0]} opacity={0.45} scale={24} blur={2.4} far={2.2} color={"#1a0c06"} />
      <OrbitControls
        makeDefault
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        minPolarAngle={0.12}
        maxPolarAngle={Math.PI / 2 - 0.05}
        minDistance={14}
        maxDistance={32}
        target={[0, 0, 0]}
        touches={{ ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }}
      />
      <Rig shake={props.shake} />
    </>
  );
}

export function BoardScene(props: BoardProps) {
  const press = useRef({ x: 0, y: 0, moved: false });
  return (
    <Canvas
      className="touch-none"
      shadows
      dpr={[1, 1.75]}
      camera={{ position: [0, 26.5, 15.5], fov: 32, near: 0.1, far: 120 }}
      gl={{ antialias: true, toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.08 }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onMiss?.();
      }}
      onPointerDown={(event) => {
        if (event.button === 2) {
          event.preventDefault();
          props.onMiss?.();
          return;
        }
        press.current = { x: event.clientX, y: event.clientY, moved: false };
      }}
      onPointerMove={(event) => {
        const dx = event.clientX - press.current.x;
        const dy = event.clientY - press.current.y;
        if (dx * dx + dy * dy > 64) press.current.moved = true;
      }}
      onPointerMissed={() => {
        if (!press.current.moved) props.onMiss?.();
      }}
    >
      <Suspense fallback={null}>
        <SceneBody {...props} />
      </Suspense>
    </Canvas>
  );
}
