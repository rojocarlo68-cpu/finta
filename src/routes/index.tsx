import { createFileRoute } from "@tanstack/react-router";
import { FintaApp } from "@/components/finta/FintaApp";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <FintaApp />;
}
