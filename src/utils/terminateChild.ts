import type { ChildProcess } from "node:child_process";

export function terminateChild(child: ChildProcess): void {
  if (child.killed || !child.kill("SIGTERM")) return;
  const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
  timer.unref();
  child.once("close", () => clearTimeout(timer));
}
