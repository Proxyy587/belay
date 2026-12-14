// Crew tasks on disk (tasks.json, 0600): saved at once on every change, loaded again on start.
import { Task } from "@belay/protocol";
import { readJson, writeJson } from "../persist/jsonfile";

export function loadTasks(file: string): Map<string, Task> {
  const out = new Map<string, Task>();
  const saved = readJson(file);
  if (!saved || !Array.isArray(saved.value)) return out;
  for (const r of saved.value) { const t = Task.safeParse(r); if (t.success) out.set(t.data.id, t.data.status === "running" ? orphaned(t.data) : t.data); }
  return out;
}

export function saveTasks(file: string, tasks: ReadonlyMap<string, Task>): void { writeJson(file, [...tasks.values()]); }

/** No process carries on a task across a restart, so one saved as `running` is marked stopped (you can start it again) instead of showing as busy forever. */
function orphaned(t: Task): Task {
  return { ...t, status: "stopped", note: "belayd restarted while this was running, so it was stopped. Start it again if you still want it.", steps: t.steps.map((s) => (s.status === "doing" ? { ...s, status: "skipped" as const } : s)) };
}
