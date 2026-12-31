// A civil-date timeline independent of browser time zones and DST.
export type GanttSpan = 7 | 30 | 90;
export type GanttRange = { start: string; end: string; days: GanttSpan };
export type GanttPlacement =
  | { kind: "bar"; left: number; width: number; clippedStart: boolean; clippedEnd: boolean }
  | { kind: "start" | "due"; left: number }
  | { kind: "outside" | "undated" | "invalid"; message: string };

const DAY_MS = 86400000;
export function validGanttDay(value: unknown): value is string {
  return typeof value === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
}
export function ganttAddDays(day: string, count: number): string {
  if (!validGanttDay(day) || !Number.isInteger(count)) throw new Error("Invalid civil date.");
  return new Date(Date.parse(day + "T00:00:00Z") + count * DAY_MS).toISOString().slice(0, 10);
}
const distance = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / DAY_MS;
export function ganttRange(start: string, days: GanttSpan): GanttRange {
  return { start, end: ganttAddDays(start, days - 1), days };
}
export function ganttCenter(day: string, range: GanttRange): number | null {
  if (!validGanttDay(day) || day < range.start || day > range.end) return null;
  return (distance(day, range.start) + 0.5) * 100 / range.days;
}
export function ganttPlacement(start: string | null | undefined, due: string | null | undefined, range: GanttRange): GanttPlacement {
  const hasStart = start !== null && start !== undefined;
  const hasDue = due !== null && due !== undefined;
  if ((hasStart && !validGanttDay(start)) || (hasDue && !validGanttDay(due))) return { kind: "invalid", message: "Check recorded dates" };
  if (!hasStart && !hasDue) return { kind: "undated", message: "No dates recorded" };
  if (validGanttDay(start) && validGanttDay(due)) {
    if (start > due) return { kind: "invalid", message: "Start is after completion" };
    if (due < range.start || start > range.end) return { kind: "outside", message: due < range.start ? "Before range" : "After range" };
    const first = start < range.start ? range.start : start;
    const last = due > range.end ? range.end : due;
    return { kind: "bar", left: distance(first, range.start) * 100 / range.days,
      width: (distance(last, first) + 1) * 100 / range.days,
      clippedStart: start < range.start, clippedEnd: due > range.end };
  }
  const recorded = validGanttDay(start) ? start : due as string;
  const left = ganttCenter(recorded, range);
  if (left === null) return { kind: "outside", message: recorded < range.start ? "Recorded date before range" : "Recorded date after range" };
  return { kind: validGanttDay(start) ? "start" : "due", left };
}
export function ganttTicks(range: GanttRange) {
  const step = range.days === 7 ? 1 : range.days === 30 ? 5 : 14;
  return Array.from({ length: Math.ceil(range.days / step) }, (_, i) => ({
    day: ganttAddDays(range.start, i * step),
    left: i * step * 100 / range.days,
  }));
}
export function ganttTaskCompletion(tasks: number, completed: number): number | null {
  return Number.isInteger(tasks) && Number.isInteger(completed) && tasks > 0 && completed >= 0 && completed <= tasks
    ? Math.round(completed * 100 / tasks) : null;
}
