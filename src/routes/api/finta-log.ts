import { createFileRoute } from "@tanstack/react-router";

function fileName(raw: FormDataEntryValue | null): string {
  const cleaned = String(raw ?? "")
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .slice(0, 80);
  if (!cleaned || cleaned === ".txt") return "finta-partida.txt";
  return cleaned.endsWith(".txt") ? cleaned : `${cleaned}.txt`;
}

export const Route = createFileRoute("/api/finta-log")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const form = await request.formData();
        const text = String(form.get("text") ?? "");
        if (text.length > 400_000) return new Response("demasiado largo", { status: 413 });
        const name = fileName(form.get("filename"));
        return new Response(text, {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Disposition": `attachment; filename="${name}"`,
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});
