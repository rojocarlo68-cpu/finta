import type { ClassId } from "@/game/types";

type Props = { classId: ClassId; className?: string };

export function Sigil({ classId, className }: Props) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      {classId === "tirador" && (
        <>
          <path d="M7 5c7 5.2 7 16.8 0 22" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <path d="M7 16h16" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <path d="M19 12.5 24.5 16 19 19.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
        </>
      )}
      {classId === "tanque" && (
        <path d="M7 5h18v10.5c0 6.2-9 11.5-9 11.5S7 21.7 7 15.5z" fill="currentColor" />
      )}
      {classId === "cazador" && (
        <>
          <path d="M16 4 27 16 16 28 5 16z" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <path d="M16 11v7" fill="none" stroke="currentColor" strokeWidth="2.2" />
        </>
      )}
      {classId === "controlador" && (
        <>
          <circle cx="16" cy="16" r="8" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <path d="M16 6v6M13 9l3-3 3 3M16 26v-6M13 23l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="2.2" />
        </>
      )}
      {classId === "explorador" && <path d="M16 4 26 26H6z" fill="currentColor" />}
      {classId === "saltador" && (
        <>
          <path d="M5 22c3.5-10 18.5-10 22 0" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <path d="M12 20h8v6H12z" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export function VeilMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path d="M7 13c5 4 13 4 18 0" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M8 18c4.2 2.4 11.8 2.4 16 0" fill="none" stroke="currentColor" strokeWidth="1.7" opacity="0.75" />
    </svg>
  );
}
