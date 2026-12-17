import { useEffect, useState, type ComponentType } from "react";
import type { Pos, Unit } from "@/game/types";

export type Marks = {
  moves: Pos[];
  zones: Pos[];
  strikes: Pos[];
  isolated: Pos[];
  pushes: Pos[];
  emphasize: boolean;
  picked: Pos | null;
  ghostId: string | null;
  ghostAt: Pos | null;
  selectedId: string | null;
};

export type Floater = { n: number; x: number; y: number; text: string };

export type BoardProps = {
  units: Unit[];
  marks: Marks;
  disabled: boolean;
  shake: boolean;
  floater: Floater | null;
  onTap: (x: number, y: number) => void;
  exit?: "aside" | "shatter" | "none";
  onMiss?: () => void;
  haunt?: boolean;
};

export function Board(props: BoardProps) {
  const [Scene, setScene] = useState<ComponentType<BoardProps> | null>(null);
  useEffect(() => {
    let live = true;
    void import("./BoardScene").then((mod) => {
      if (live) setScene(() => mod.BoardScene);
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="relative h-[min(62dvh,540px)] w-full overflow-hidden rounded-2xl bg-[#070504]">
      {Scene ? <Scene {...props} /> : null}
    </div>
  );
}
