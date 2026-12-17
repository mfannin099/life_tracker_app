import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";

type Weight = {
  id: number;
  name: string;
  date: string;
  weight: number;
  created_at: string;
};

type ExerciseSet = {
  id: number;
  set_number: number;
  reps: number;
  weight: number | null;
};

type WorkoutExercise = {
  id: number;
  exercise_name: string;
  sort_order: number;
  sets: ExerciseSet[];
};

type Workout = {
  id: number;
  name: string;
  date: string;
  lift_split: string;
  secondary_muscle_group: string | null;
  cardio_done: boolean;
  cardio_type: string | null;
  cardio_distance_miles: number | null;
  cardio_duration_minutes: number | null;
  cardio_run_type: string | null;
  notes: string | null;
  created_at: string;
  exercises: WorkoutExercise[];
};

type DraftExercise = { name: string; sets: string; reps: string; weight: string };

function emptyDraftExercise(): DraftExercise {
  return { name: "", sets: "3", reps: "10", weight: "" };
}

function formatExerciseSummary(exercise: WorkoutExercise): string {
  const sets = exercise.sets;
  if (sets.length === 0) {
    return exercise.exercise_name;
  }
  const sameReps = sets.every((s) => s.reps === sets[0].reps);
  const sameWeight = sets.every((s) => s.weight === sets[0].weight);
  if (sameReps && sameWeight) {
    const weightLabel = sets[0].weight != null ? ` @ ${sets[0].weight} lb` : "";
    return `${exercise.exercise_name} — ${sets.length} sets × ${sets[0].reps} reps${weightLabel}`;
  }
  const setsLabel = sets
    .map((s) => (s.weight != null ? `${s.reps} reps @ ${s.weight} lb` : `${s.reps} reps`))
    .join(", ");
  return `${exercise.exercise_name} — ${setsLabel}`;
}

type WeightChartRow = {
  date: string;
  avg?: number | null;
  moving_avg?: number | null;
  [key: string]: string | number | null | undefined;
};

// In production (e.g. on Vercel) the frontend and API share one domain via
// vercel.json routes, so relative paths just work. In local dev they run on
// different ports, so default to the FastAPI dev server unless overridden.
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.PROD ? "" : "http://localhost:8000");

type ApiValidationError = { type?: string; loc?: (string | number)[]; msg?: string };

function humanizeFieldName(field: string): string {
  const spaced = field.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// FastAPI/Pydantic errors point at a field via `loc`, e.g. ["weight"] or, for
// a set inside an exercise, ["exercises", 1, "sets", 0, "reps"]. This turns
// that into a short phrase a person can act on instead of a raw error path.
function describeFieldLocation(loc: (string | number)[]): string | null {
  if (loc[0] === "exercises" && typeof loc[1] === "number") {
    const exerciseLabel = `Exercise ${loc[1] + 1}`;
    if (loc[2] === "sets" && typeof loc[3] === "number") {
      return `${exerciseLabel}, set ${loc[3] + 1}`;
    }
    return exerciseLabel;
  }
  const fieldParts = loc.filter((part): part is string => typeof part === "string" && part !== "body");
  const field = fieldParts[fieldParts.length - 1];
  return field ? humanizeFieldName(field) : null;
}

function describeValidationError(err: ApiValidationError): string {
  const message = (err.msg ?? "Invalid value").replace(/^Value error,\s*/, "");
  const label = describeFieldLocation(err.loc ?? []);
  if (label && !message.toLowerCase().startsWith(label.toLowerCase())) {
    return `${label}: ${message}`;
  }
  return message;
}

// The API reports failures as JSON ({"detail": "..."} or a list of
// Pydantic validation errors); this turns that into one readable sentence
// instead of showing the raw response body to the user.
function extractErrorMessage(responseText: string, fallback: string): string {
  try {
    const detail = JSON.parse(responseText)?.detail;
    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }
    if (Array.isArray(detail) && detail.length > 0) {
      return detail.map(describeValidationError).join("; ");
    }
  } catch {
    // Not JSON (e.g. an HTML error page) -- fall through to the fallback.
  }
  return fallback;
}

function toSortableDate(value: string): number {
  const [month, day, year] = value.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
}

function toDate(value: string): Date {
  const [month, day, year] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function todayDateString(): string {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  const year = String(today.getFullYear());
  return `${month}-${day}-${year}`;
}

function getMonthBounds(date: Date) {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  return { start, end };
}

function formatMonthLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
  }).format(date);
}

function formatCalendarDay(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
  }).format(date);
}

function buildMonthGrid(date: Date) {
  const { start, end } = getMonthBounds(date);
  const leadingBlanks = start.getDay();
  const daysInMonth = end.getDate();
  const cells: Array<{ key: string; date: Date | null }> = [];

  for (let i = 0; i < leadingBlanks; i++) {
    cells.push({ key: `blank-${i}`, date: null });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      key: `day-${day}`,
      date: new Date(date.getFullYear(), date.getMonth(), day),
    });
  }

  return cells;
}

type WorkoutDayInfo = { lift: boolean; cardio: boolean };

function buildWorkoutDayInfo(workouts: Workout[]): Map<string, WorkoutDayInfo> {
  const map = new Map<string, WorkoutDayInfo>();
  workouts.forEach((workout) => {
    const info = map.get(workout.date) ?? { lift: false, cardio: false };
    if (workout.lift_split !== "rest") {
      info.lift = true;
    }
    if (workout.cardio_done) {
      info.cardio = true;
    }
    map.set(workout.date, info);
  });
  return map;
}

function countWorkoutsInRange(workouts: Workout[], start: Date, end: Date): number {
  return workouts.filter((workout) => {
    const workoutDate = toDate(workout.date);
    return workoutDate >= start && workoutDate <= end;
  }).length;
}

function countLiftsInRange(workouts: Workout[], start: Date, end: Date): number {
  return workouts.filter((workout) => {
    const workoutDate = toDate(workout.date);
    return workoutDate >= start && workoutDate <= end && workout.lift_split !== "rest";
  }).length;
}

function countCardioInRange(workouts: Workout[], start: Date, end: Date): number {
  return workouts.filter((workout) => {
    const workoutDate = toDate(workout.date);
    return workoutDate >= start && workoutDate <= end && workout.cardio_done;
  }).length;
}

const RUN_TYPE_LABELS: Record<string, string> = {
  easy: "Easy run",
  long: "Long run",
  tempo: "Tempo",
  intervals: "Intervals",
  race: "Race",
  other: "Other",
};

function isRun(workout: Workout): boolean {
  return workout.cardio_done && workout.cardio_type === "running";
}

// Pace in minutes-per-mile, formatted as the standard "M:SS /mi".
function formatPace(distanceMiles: number | null | undefined, durationMinutes: number | null | undefined): string | null {
  if (!distanceMiles || !durationMinutes || distanceMiles <= 0) return null;
  const paceMinutes = durationMinutes / distanceMiles;
  let minutes = Math.floor(paceMinutes);
  let seconds = Math.round((paceMinutes - minutes) * 60);
  if (seconds === 60) {
    minutes += 1;
    seconds = 0;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")} /mi`;
}

function sumRunningMiles(workouts: Workout[], start: Date, end: Date): number {
  return workouts
    .filter((w) => isRun(w) && w.cardio_distance_miles && toDate(w.date) >= start && toDate(w.date) <= end)
    .reduce((sum, w) => sum + (w.cardio_distance_miles ?? 0), 0);
}

function averageRunningPace(workouts: Workout[], start: Date, end: Date): string | null {
  const runs = workouts.filter(
    (w) => isRun(w) && w.cardio_distance_miles && w.cardio_duration_minutes && toDate(w.date) >= start && toDate(w.date) <= end,
  );
  const totalMiles = runs.reduce((sum, w) => sum + (w.cardio_distance_miles ?? 0), 0);
  const totalMinutes = runs.reduce((sum, w) => sum + (w.cardio_duration_minutes ?? 0), 0);
  return formatPace(totalMiles, totalMinutes);
}

function longestRunMiles(workouts: Workout[]): number {
  return workouts
    .filter((w) => isRun(w) && w.cardio_distance_miles)
    .reduce((max, w) => Math.max(max, w.cardio_distance_miles ?? 0), 0);
}

function computeMileageWeekOverWeekChange(
  current: number,
  previous: number,
): { change: number | null; changeLabel: string } {
  if (previous <= 0 && current <= 0) {
    return { change: null, changeLabel: "No runs yet" };
  }
  if (previous <= 0) {
    return { change: null, changeLabel: "No runs last wk" };
  }
  const diff = current - previous;
  const pct = (diff / previous) * 100;
  const roundedDiff = Math.round(diff * 10) / 10;
  const roundedPct = Math.round(pct * 10) / 10;
  const sign = roundedDiff > 0 ? "+" : "";
  return {
    change: diff,
    changeLabel: `${sign}${roundedDiff} mi (${sign}${roundedPct}%) vs last wk`,
  };
}

type RunningDayBucket = { label: string; miles: number };

function buildRunningWeekDays(workouts: Workout[], weekStart: Date): RunningDayBucket[] {
  const labels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return labels.map((label, i) => {
    const day = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i);
    const miles = workouts
      .filter((w) => {
        if (!isRun(w) || !w.cardio_distance_miles) return false;
        const d = toDate(w.date);
        return d.getFullYear() === day.getFullYear() && d.getMonth() === day.getMonth() && d.getDate() === day.getDate();
      })
      .reduce((sum, w) => sum + (w.cardio_distance_miles ?? 0), 0);
    return { label, miles };
  });
}

const RUNNING_WEEKS_SHOWN = 8;

type RunningWeeklyBucket = {
  key: string;
  label: string;
  weekStart: Date;
  weekEnd: Date;
  miles: number;
  runs: Workout[];
  isCurrentWeek: boolean;
};

// The last `count` calendar weeks (Sunday through Saturday), oldest first,
// ending with the week in progress. Runs keep the order they're passed in.
function buildRunningWeeklyBuckets(workouts: Workout[], currentWeekStart: Date, count: number): RunningWeeklyBucket[] {
  const runs = workouts.filter(isRun);
  const buckets: RunningWeeklyBucket[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const weekStart = new Date(
      currentWeekStart.getFullYear(),
      currentWeekStart.getMonth(),
      currentWeekStart.getDate() - i * 7,
    );
    const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6);
    const label = `${weekStart.getMonth() + 1}/${weekStart.getDate()}`;
    buckets.push({
      key: `${weekStart.getFullYear()}-${label}`,
      label,
      weekStart,
      weekEnd,
      miles: sumRunningMiles(runs, weekStart, weekEnd),
      runs: runs.filter((w) => toDate(w.date) >= weekStart && toDate(w.date) <= weekEnd),
      isCurrentWeek: i === 0,
    });
  }
  return buckets;
}

// Average miles per finished week. The week in progress is left out because a
// partial total would drag it down, as are empty weeks before the first run
// shown. Weeks off after that count as 0.
function averageWeeklyMiles(buckets: RunningWeeklyBucket[]): number | null {
  const finished = buckets.filter((b) => !b.isCurrentWeek);
  const firstActive = finished.findIndex((b) => b.miles > 0);
  if (firstActive === -1) return null;
  const counted = finished.slice(firstActive);
  return counted.reduce((sum, b) => sum + b.miles, 0) / counted.length;
}

function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}

function formatWeekdayDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" }).format(date);
}

type RunningMonthlyBucket = {
  key: string;
  label: string;
  monthStart: Date;
  monthEnd: Date;
  miles: number;
  isCurrentMonth: boolean;
};

function buildRunningMonthlyBuckets(workouts: Workout[], now: Date): RunningMonthlyBucket[] {
  const buckets: RunningMonthlyBucket[] = [];
  for (let i = 5; i >= 0; i--) {
    const cursor = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const { start, end } = getMonthBounds(cursor);
    buckets.push({
      key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`,
      label: formatMonthLabel(start),
      monthStart: start,
      monthEnd: end,
      miles: Math.round(sumRunningMiles(workouts, start, end) * 10) / 10,
      isCurrentMonth: i === 0,
    });
  }
  return buckets;
}

function calculateWorkoutStreaks(workouts: Workout[], now: Date) {
  const workoutDates = new Set(
    workouts.map((workout) => {
      const [month, day, year] = workout.date.split("-").map(Number);
      return new Date(year, month - 1, day).setHours(0, 0, 0, 0);
    }),
  );

  if (workoutDates.size === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  const sortedDates = Array.from(workoutDates).sort((a, b) => a - b);
  let longestStreak = 1;
  let currentRun = 1;

  for (let i = 1; i < sortedDates.length; i++) {
    const prev = sortedDates[i - 1];
    const current = sortedDates[i];
    const dayDiff = Math.round((current - prev) / (1000 * 60 * 60 * 24));

    if (dayDiff === 1) {
      currentRun += 1;
      longestStreak = Math.max(longestStreak, currentRun);
    } else if (dayDiff > 1) {
      currentRun = 1;
    }
  }

  const oneDay = 24 * 60 * 60 * 1000;
  const mostRecentWorkoutDate = sortedDates[sortedDates.length - 1];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const daysSinceLastWorkout = Math.round((today - mostRecentWorkoutDate) / oneDay);

  // A streak only counts as "current" if the most recent workout was today
  // or yesterday. Otherwise it's lapsed, and should read as 0 rather than
  // freezing at whatever the last active run happened to be.
  let currentStreak = 0;
  if (daysSinceLastWorkout <= 1) {
    currentStreak = 1;
    let cursor = mostRecentWorkoutDate;
    while (workoutDates.has(cursor - oneDay)) {
      currentStreak += 1;
      cursor -= oneDay;
    }
  }

  return { currentStreak, longestStreak };
}

type MonthlyTrendBucket = {
  key: string;
  label: string;
  monthStart: Date;
  monthEnd: Date;
  count: number;
  isCurrentMonth: boolean;
};

function buildMonthlyTrendBuckets(workouts: Workout[], now: Date): MonthlyTrendBucket[] {
  const buckets: MonthlyTrendBucket[] = [];
  for (let i = 5; i >= 0; i--) {
    const cursor = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const { start, end } = getMonthBounds(cursor);
    buckets.push({
      key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`,
      label: formatMonthLabel(start),
      monthStart: start,
      monthEnd: end,
      count: countWorkoutsInRange(workouts, start, end),
      isCurrentMonth: i === 0,
    });
  }
  return buckets;
}

function computeMonthOverMonthChange(buckets: MonthlyTrendBucket[]) {
  return buckets.map((bucket, idx) => {
    if (idx === 0) {
      return { ...bucket, change: null as number | null, changeLabel: "—" };
    }
    const prev = buckets[idx - 1].count;
    const curr = bucket.count;
    if (prev === 0 && curr === 0) {
      return { ...bucket, change: null as number | null, changeLabel: "—" };
    }
    if (prev === 0) {
      return { ...bucket, change: null as number | null, changeLabel: "New" };
    }
    const pct = ((curr - prev) / prev) * 100;
    const rounded = Math.round(pct);
    return { ...bucket, change: pct, changeLabel: `${rounded > 0 ? "+" : ""}${rounded}%` };
  });
}

type WeightMonthlyBucket = {
  key: string;
  label: string;
  monthStart: Date;
  monthEnd: Date;
  value: number | null;
  entryDate: string | null;
  isCurrentMonth: boolean;
};

// The value for a month is whichever entry falls closest to (on or before)
// the last day of that month, so a mid-month-only entry still counts.
function getEndOfMonthWeight(
  weights: Weight[],
  name: string,
  start: Date,
  end: Date,
): { value: number; date: string } | null {
  const entries = weights.filter((w) => {
    if (w.name !== name) return false;
    const d = toDate(w.date);
    return d >= start && d <= end;
  });
  if (entries.length === 0) return null;
  entries.sort((a, b) => toSortableDate(b.date) - toSortableDate(a.date));
  return { value: entries[0].weight, date: entries[0].date };
}

function buildWeightMonthlyBuckets(weights: Weight[], name: string, now: Date): WeightMonthlyBucket[] {
  const buckets: WeightMonthlyBucket[] = [];
  for (let i = 5; i >= 0; i--) {
    const cursor = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const { start, end } = getMonthBounds(cursor);
    const endOfMonth = getEndOfMonthWeight(weights, name, start, end);
    buckets.push({
      key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`,
      label: formatMonthLabel(start),
      monthStart: start,
      monthEnd: end,
      value: endOfMonth?.value ?? null,
      entryDate: endOfMonth?.date ?? null,
      isCurrentMonth: i === 0,
    });
  }
  return buckets;
}

type WeightWeeklyBucket = {
  key: string;
  label: string;
  weekStart: Date;
  weekEnd: Date;
  average: number | null;
  count: number;
  isCurrentWeek: boolean;
};

function formatWeekLabel(start: Date, end: Date): string {
  const startMonth = new Intl.DateTimeFormat("en-US", { month: "short" }).format(start);
  const endMonth = new Intl.DateTimeFormat("en-US", { month: "short" }).format(end);
  if (startMonth === endMonth) {
    return `${startMonth} ${start.getDate()}–${end.getDate()}`;
  }
  return `${startMonth} ${start.getDate()} – ${endMonth} ${end.getDate()}`;
}

// The average for a week is simply the mean of every entry logged that week —
// one entry just returns itself, and a week with none is reported as null
// rather than silently dropped, so callers can show "No data" instead of a bar.
function getWeekAverageWeight(
  weights: Weight[],
  name: string,
  start: Date,
  end: Date,
): { average: number; count: number } | null {
  const entries = weights.filter((w) => {
    if (w.name !== name) return false;
    const d = toDate(w.date);
    return d >= start && d <= end;
  });
  if (entries.length === 0) return null;
  const total = entries.reduce((sum, w) => sum + w.weight, 0);
  return { average: total / entries.length, count: entries.length };
}

const WEEKS_OF_HISTORY = 8;

function buildWeightWeeklyBuckets(weights: Weight[], name: string, now: Date): WeightWeeklyBucket[] {
  const buckets: WeightWeeklyBucket[] = [];
  const currentWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  for (let i = WEEKS_OF_HISTORY - 1; i >= 0; i--) {
    const start = new Date(
      currentWeekStart.getFullYear(),
      currentWeekStart.getMonth(),
      currentWeekStart.getDate() - i * 7,
    );
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
    const result = getWeekAverageWeight(weights, name, start, end);
    buckets.push({
      key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`,
      label: formatWeekLabel(start, end),
      weekStart: start,
      weekEnd: end,
      average: result?.average ?? null,
      count: result?.count ?? 0,
      isCurrentWeek: i === 0,
    });
  }
  return buckets;
}

function computeWeightWeekOverWeekChange(buckets: WeightWeeklyBucket[]) {
  return buckets.map((bucket, idx) => {
    if (idx === 0 || bucket.average === null) {
      return { ...bucket, change: null as number | null, changeLabel: bucket.average === null ? "No data" : "—" };
    }
    const prev = buckets[idx - 1].average;
    if (prev === null) {
      return { ...bucket, change: null as number | null, changeLabel: "New" };
    }
    const diff = bucket.average - prev;
    const pct = prev !== 0 ? (diff / prev) * 100 : 0;
    const roundedDiff = Math.round(diff * 10) / 10;
    const roundedPct = Math.round(pct * 10) / 10;
    return {
      ...bucket,
      change: diff,
      changeLabel: `${roundedDiff > 0 ? "+" : ""}${roundedDiff} lbs (${roundedPct > 0 ? "+" : ""}${roundedPct}%)`,
    };
  });
}

function computeWeightMonthOverMonthChange(buckets: WeightMonthlyBucket[]) {
  return buckets.map((bucket, idx) => {
    if (idx === 0 || bucket.value === null) {
      return { ...bucket, change: null as number | null, changeLabel: bucket.value === null ? "No data" : "—" };
    }
    const prev = buckets[idx - 1].value;
    if (prev === null) {
      return { ...bucket, change: null as number | null, changeLabel: "New" };
    }
    const diff = bucket.value - prev;
    const pct = prev !== 0 ? (diff / prev) * 100 : 0;
    const roundedDiff = Math.round(diff * 10) / 10;
    const roundedPct = Math.round(pct * 10) / 10;
    return {
      ...bucket,
      change: diff,
      changeLabel: `${roundedDiff > 0 ? "+" : ""}${roundedDiff} lbs (${roundedPct > 0 ? "+" : ""}${roundedPct}%)`,
    };
  });
}

type AppView = "dashboard" | "all_weights" | "all_workouts" | "running";

// Recharts takes colors as props, so these mirror the custom properties in
// index.css. Lifting is always marigold and cardio is always chalk.
const CHART = {
  lift: "#f4b731",
  cardio: "#dce8df",
  average: "#f4b731",
  people: ["#dce8df", "#8fb8d8", "#e58f7b", "#b9c96a", "#d9a5c7", "#9db0a2"],
  grid: "#2c3d32",
  tick: { fontSize: 12, fill: "#a3b3a7" },
  tooltip: {
    contentStyle: { background: "#0e1813", border: "none", borderRadius: 6, color: "#eef2ea", fontSize: 13 },
    labelStyle: { color: "#b4c2b6" },
    itemStyle: { color: "#eef2ea" },
  },
};

// Stored values are lowercase keys such as "full_body".
function formatLabel(value: string): string {
  return humanizeFieldName(value);
}

function changeClass(change: number | null): string {
  if (change === null || change === 0) return "change-none";
  return change > 0 ? "change-up" : "change-down";
}

function describeDay(info: WorkoutDayInfo | undefined): { className: string; label: string } {
  if (info?.lift && info.cardio) return { className: "day-both", label: "lift and cardio" };
  if (info?.lift) return { className: "day-lift", label: "lift" };
  if (info?.cardio) return { className: "day-cardio", label: "cardio" };
  return { className: "day-none", label: "no training" };
}

function toDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}-${day}-${date.getFullYear()}`;
}

const NAV_TABS: { key: AppView; label: string }[] = [
  { key: "dashboard", label: "Home" },
  { key: "all_weights", label: "Weight" },
  { key: "all_workouts", label: "Workouts" },
  { key: "running", label: "Running" },
];

function SiteHeader({ view, setView }: { view: AppView; setView: (view: AppView) => void }) {
  return (
    <div className="site-header">
      <span className="site-name">Fitness Tracker</span>
      <nav className="site-nav" aria-label="Main">
        {NAV_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className="site-nav-item"
            aria-current={view === tab.key ? "page" : undefined}
            onClick={() => {
              setView(tab.key);
              window.scrollTo({ top: 0 });
            }}
          >
            {tab.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Field({ id, label, wide, children }: { id: string; label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`field${wide ? " field-wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

type ReadoutItem = { label: string; value: ReactNode; note?: ReactNode };

function Readout({ items }: { items: ReadoutItem[] }) {
  return (
    <dl className="readout">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.note ? <dd className="readout-note">{item.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

function Disclosure({
  title,
  meta,
  open,
  onToggle,
  children,
}: {
  title: string;
  meta?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="disclosure">
      <h3>
        <button type="button" className="disclosure-toggle" onClick={onToggle} aria-expanded={open}>
          <span>{title}</span>
          {meta ? <span className="disclosure-meta">{meta}</span> : null}
        </button>
      </h3>
      {open ? <div className="disclosure-body">{children}</div> : null}
    </div>
  );
}

function RowActions({
  confirming,
  onEdit,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
}: {
  confirming: boolean;
  onEdit: () => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}) {
  if (confirming) {
    return (
      <div className="row-actions">
        <span>Delete this entry?</span>
        <button type="button" className="button-danger" onClick={onConfirmDelete}>
          Delete
        </button>
        <button type="button" className="button-text" onClick={onCancelDelete}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="row-actions">
      <button type="button" className="button-text" onClick={onEdit}>
        Edit
      </button>
      <button type="button" className="button-text button-text-danger" onClick={onAskDelete}>
        Delete
      </button>
    </div>
  );
}

function Pager({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  if (total <= 1) return null;
  return (
    <div className="pager">
      <button type="button" className="button-quiet" onClick={() => onChange(page - 1)} disabled={page === 0}>
        Previous
      </button>
      <span>
        Page {page + 1} of {total}
      </span>
      <button type="button" className="button-quiet" onClick={() => onChange(page + 1)} disabled={page >= total - 1}>
        Next
      </button>
    </div>
  );
}

// One line for a workout's cardio, e.g. "Running, 2 mi, 18 min, 9:00 /mi, Easy run".
function describeCardio(workout: Workout): string {
  return [
    formatLabel(workout.cardio_type ?? "cardio"),
    workout.cardio_distance_miles ? `${workout.cardio_distance_miles} mi` : null,
    workout.cardio_duration_minutes ? `${workout.cardio_duration_minutes} min` : null,
    isRun(workout) ? formatPace(workout.cardio_distance_miles, workout.cardio_duration_minutes) : null,
    workout.cardio_run_type ? RUN_TYPE_LABELS[workout.cardio_run_type] ?? workout.cardio_run_type : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function App() {
  const [view, setView] = useState<AppView>("dashboard");
  const [weights, setWeights] = useState<Weight[]>([]);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [weightError, setWeightError] = useState("");
  const [workoutError, setWorkoutError] = useState("");
  const [weightSuccess, setWeightSuccess] = useState("");
  const [workoutSuccess, setWorkoutSuccess] = useState("");
  const [weightsPage, setWeightsPage] = useState(0);
  const [workoutsPage, setWorkoutsPage] = useState(0);
  const [runningPage, setRunningPage] = useState(0);
  const [selectedRunningWeek, setSelectedRunningWeek] = useState<string | null>(null);
  const [expandedMonth, setExpandedMonth] = useState<string | null>(null);

  const STORED_NAME_KEY = "fitnessTracker.name";
  const getStoredName = () => localStorage.getItem(STORED_NAME_KEY) ?? "";
  const rememberName = (name: string) => {
    if (name.trim()) {
      localStorage.setItem(STORED_NAME_KEY, name.trim());
    }
  };

  const resetWeightForm = () => ({ name: getStoredName(), date: todayDateString(), weight: "" });
  const resetWorkoutForm = () => ({
    name: getStoredName(),
    date: todayDateString(),
    log_type: "" as "" | "lift" | "cardio" | "both" | "rest",
    lift_split: "push",
    secondary_muscle_group: "",
    cardio_type: "",
    cardio_distance_miles: "",
    cardio_duration_minutes: "",
    cardio_run_type: "",
    notes: "",
  });

  const [weightForm, setWeightForm] = useState(resetWeightForm());
  const [workoutForm, setWorkoutForm] = useState(resetWorkoutForm());
  const [draftExercises, setDraftExercises] = useState<DraftExercise[]>([]);
  const [exerciseInput, setExerciseInput] = useState<DraftExercise>(emptyDraftExercise());
  const [confirmDeleteWeightId, setConfirmDeleteWeightId] = useState<number | null>(null);
  const [confirmDeleteWorkoutId, setConfirmDeleteWorkoutId] = useState<number | null>(null);
  const [showConsistencyInsights, setShowConsistencyInsights] = useState(false);
  const [showRunningInsights, setShowRunningInsights] = useState(false);
  const [showRecentWeights, setShowRecentWeights] = useState(false);
  const [showRecentWorkouts, setShowRecentWorkouts] = useState(false);
  const [showExerciseFields, setShowExerciseFields] = useState(false);
  const [editingWeightId, setEditingWeightId] = useState<number | null>(null);
  const [editingWorkoutId, setEditingWorkoutId] = useState<number | null>(null);
  const weightFormRef = useRef<HTMLFormElement>(null);
  const workoutFormRef = useRef<HTMLFormElement>(null);

  function addDraftExercise() {
    if (!exerciseInput.name.trim()) return;
    setDraftExercises([...draftExercises, exerciseInput]);
    setExerciseInput(emptyDraftExercise());
  }

  function removeDraftExercise(index: number) {
    setDraftExercises(draftExercises.filter((_, i) => i !== index));
  }

  async function loadWeights() {
    const response = await fetch(`${API_BASE}/weights`);
    const data = await response.json();
    const normalized = (data.weights ?? []).map((w: Weight) => ({ ...w, name: (w.name ?? "").trim() }));
    setWeights(normalized);
    setWeightsPage(0);
  }

  async function loadWorkouts() {
    const response = await fetch(`${API_BASE}/workouts`);
    const data = await response.json();
    const normalized = (data.workouts ?? []).map((w: Workout) => ({ ...w, name: (w.name ?? "").trim() }));
    setWorkouts(normalized);
    setWorkoutsPage(0);
  }

  async function onWeightSubmit(e: FormEvent) {
    e.preventDefault();
    setWeightError("");
    setWeightSuccess("");
    const isEditing = editingWeightId !== null;
    try {
      const response = await fetch(`${API_BASE}/weights${isEditing ? `/${editingWeightId}` : ""}`, {
        method: isEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: weightForm.name,
          date: weightForm.date,
          weight: Number(weightForm.weight),
        }),
      });
      if (!response.ok) {
        const text = await response.text();
        setWeightError(
          extractErrorMessage(text, `Couldn't ${isEditing ? "update" : "add"} this weight entry. Please check the fields and try again.`)
        );
        return;
      }
      setWeightSuccess(`Weight ${isEditing ? "updated" : "added"} for ${weightForm.name}.`);
      rememberName(weightForm.name);
      setWeightForm(resetWeightForm());
      setEditingWeightId(null);
      await loadWeights();
    } catch {
      setWeightError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  function editWeight(entry: Weight) {
    setWeightError("");
    setWeightSuccess("");
    setWeightForm({ name: entry.name, date: entry.date, weight: String(entry.weight) });
    setEditingWeightId(entry.id);
    setView("dashboard");
  }

  function cancelEditWeight() {
    setEditingWeightId(null);
    setWeightForm(resetWeightForm());
    setWeightError("");
  }

  async function deleteWeight(id: number) {
    setConfirmDeleteWeightId(null);
    if (editingWeightId === id) {
      cancelEditWeight();
    }
    await fetch(`${API_BASE}/weights/${id}`, { method: "DELETE" });
    await loadWeights();
  }

  async function onWorkoutSubmit(e: FormEvent) {
    e.preventDefault();
    setWorkoutError("");
    setWorkoutSuccess("");

    if (!workoutForm.log_type) {
      setWorkoutError("Choose what you logged today: Lift, Cardio, Both, or Rest.");
      return;
    }

    const loggedLift = workoutForm.log_type === "lift" || workoutForm.log_type === "both";
    const cardioDone = workoutForm.log_type === "cardio" || workoutForm.log_type === "both";
    // A cardio-only or rest day has no lift split of its own; "rest" is what
    // the calendar/analytics already treat as "no lift happened."
    const liftSplit = loggedLift ? workoutForm.lift_split : "rest";
    const isEditing = editingWorkoutId !== null;

    try {
      const response = await fetch(`${API_BASE}/workouts${isEditing ? `/${editingWorkoutId}` : ""}`, {
        method: isEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: workoutForm.name,
          date: workoutForm.date,
          lift_split: liftSplit,
          secondary_muscle_group: loggedLift ? workoutForm.secondary_muscle_group || null : null,
          cardio_done: cardioDone,
          cardio_type: cardioDone ? workoutForm.cardio_type || null : null,
          cardio_distance_miles:
            cardioDone && workoutForm.cardio_distance_miles
              ? Number(workoutForm.cardio_distance_miles)
              : null,
          cardio_duration_minutes:
            cardioDone && workoutForm.cardio_duration_minutes
              ? Number(workoutForm.cardio_duration_minutes)
              : null,
          cardio_run_type:
            cardioDone && workoutForm.cardio_type === "running" ? workoutForm.cardio_run_type || null : null,
          notes: workoutForm.notes.trim() || null,
          exercises: loggedLift
            ? draftExercises.map((draft) => {
                const setCount = Math.max(1, Number(draft.sets) || 1);
                const reps = Number(draft.reps) || 0;
                const weight = draft.weight ? Number(draft.weight) : null;
                return {
                  exercise_name: draft.name,
                  sets: Array.from({ length: setCount }, () => ({ reps, weight })),
                };
              })
            : [],
        }),
      });
      if (!response.ok) {
        const text = await response.text();
        setWorkoutError(
          extractErrorMessage(text, `Couldn't ${isEditing ? "update" : "add"} this workout. Please check the fields and try again.`)
        );
        return;
      }
      setWorkoutSuccess(`Workout ${isEditing ? "updated" : "logged"} for ${workoutForm.name}.`);
      rememberName(workoutForm.name);
      setWorkoutForm(resetWorkoutForm());
      setDraftExercises([]);
      setExerciseInput(emptyDraftExercise());
      setShowExerciseFields(false);
      setEditingWorkoutId(null);
      await loadWorkouts();
    } catch {
      setWorkoutError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  function editWorkout(entry: Workout) {
    setWorkoutError("");
    setWorkoutSuccess("");
    const loggedLift = entry.lift_split !== "rest";
    const logType: "" | "lift" | "cardio" | "both" | "rest" = loggedLift
      ? entry.cardio_done
        ? "both"
        : "lift"
      : entry.cardio_done
        ? "cardio"
        : "rest";
    setWorkoutForm({
      name: entry.name,
      date: entry.date,
      log_type: logType,
      lift_split: loggedLift ? entry.lift_split : "push",
      secondary_muscle_group: entry.secondary_muscle_group ?? "",
      cardio_type: entry.cardio_type ?? "",
      cardio_distance_miles: entry.cardio_distance_miles != null ? String(entry.cardio_distance_miles) : "",
      cardio_duration_minutes: entry.cardio_duration_minutes != null ? String(entry.cardio_duration_minutes) : "",
      cardio_run_type: entry.cardio_run_type ?? "",
      notes: entry.notes ?? "",
    });
    // Each draft exercise applies one rep/weight to every one of its sets, so
    // editing an exercise with per-set variation collapses it to its first set.
    setDraftExercises(
      entry.exercises.map((exercise) => ({
        name: exercise.exercise_name,
        sets: String(exercise.sets.length || 1),
        reps: String(exercise.sets[0]?.reps ?? 10),
        weight: exercise.sets[0]?.weight != null ? String(exercise.sets[0].weight) : "",
      }))
    );
    setExerciseInput(emptyDraftExercise());
    setShowExerciseFields(false);
    setEditingWorkoutId(entry.id);
    setView("dashboard");
  }

  function cancelEditWorkout() {
    setEditingWorkoutId(null);
    setWorkoutForm(resetWorkoutForm());
    setDraftExercises([]);
    setExerciseInput(emptyDraftExercise());
    setShowExerciseFields(false);
    setWorkoutError("");
  }

  async function deleteWorkout(id: number) {
    setConfirmDeleteWorkoutId(null);
    if (editingWorkoutId === id) {
      cancelEditWorkout();
    }
    await fetch(`${API_BASE}/workouts/${id}`, { method: "DELETE" });
    await loadWorkouts();
  }

  useEffect(() => {
    void loadWeights();
    void loadWorkouts();
  }, []);

  useEffect(() => {
    if (weightSuccess) {
      const timer = setTimeout(() => setWeightSuccess(""), 3000);
      return () => clearTimeout(timer);
    }
  }, [weightSuccess]);

  useEffect(() => {
    if (workoutSuccess) {
      const timer = setTimeout(() => setWorkoutSuccess(""), 3000);
      return () => clearTimeout(timer);
    }
  }, [workoutSuccess]);

  useEffect(() => {
    if (editingWeightId !== null) {
      weightFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [editingWeightId]);

  useEffect(() => {
    if (editingWorkoutId !== null) {
      workoutFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [editingWorkoutId]);

  const recentWeights = [...weights]
    .sort((a, b) => toSortableDate(b.date) - toSortableDate(a.date) || b.id - a.id)
    .slice(0, 5);

  const recentWorkouts = [...workouts]
    .sort((a, b) => toSortableDate(b.date) - toSortableDate(a.date) || b.id - a.id)
    .slice(0, 5);
  const allWeights = [...weights].sort(
    (a, b) => toSortableDate(b.date) - toSortableDate(a.date) || b.id - a.id,
  );
  const allWorkouts = [...workouts].sort(
    (a, b) => toSortableDate(b.date) - toSortableDate(a.date) || b.id - a.id,
  );

  const latestWeight = recentWeights[0]?.weight ?? null;
  const latestWorkoutSplit = recentWorkouts[0]?.lift_split ?? null;
  const now = new Date();
  // Current calendar week, Sunday through Saturday.
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6, 23, 59, 59, 999);
  const workoutsThisWeek = workouts.filter((w) => {
    const workoutDate = toDate(w.date);
    return workoutDate >= weekStart && workoutDate <= weekEnd;
  }).length;
  const weightsThisWeek = weights.filter((w) => {
    const d = toDate(w.date);
    return d >= weekStart && d <= weekEnd;
  });
  const avgWeightThisWeek =
    weightsThisWeek.length > 0
      ? weightsThisWeek.reduce((sum, w) => sum + w.weight, 0) / weightsThisWeek.length
      : null;
  const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const currentMonthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const workoutsThisMonth = countWorkoutsInRange(workouts, currentMonthStart, currentMonthEnd);
  const workoutStreaks = calculateWorkoutStreaks(workouts, now);
  const runningMilesThisWeek = sumRunningMiles(workouts, weekStart, weekEnd);
  const runningMilesThisMonth = sumRunningMiles(workouts, currentMonthStart, currentMonthEnd);
  const runningAvgPaceThisWeek = averageRunningPace(workouts, weekStart, weekEnd);
  const runningLongest = longestRunMiles(workouts);
  const runningWeekDays = buildRunningWeekDays(workouts, weekStart);
  const runningMaxDayMiles = Math.max(1, ...runningWeekDays.map((d) => d.miles));
  const lastWeekStart = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - 7);
  const lastWeekEnd = new Date(lastWeekStart.getFullYear(), lastWeekStart.getMonth(), lastWeekStart.getDate() + 6, 23, 59, 59, 999);
  const runningMilesLastWeek = sumRunningMiles(workouts, lastWeekStart, lastWeekEnd);
  const runningWeekChange = computeMileageWeekOverWeekChange(runningMilesThisWeek, runningMilesLastWeek);

  function renderMonthCalendar(monthDate: Date, workoutsForMonth: Workout[]) {
    const grid = buildMonthGrid(monthDate);
    const dayInfo = buildWorkoutDayInfo(workoutsForMonth);

    return (
      <div className="calendar">
        <div className="calendar-grid calendar-weekdays" aria-hidden="true">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className="calendar-grid" role="group" aria-label={`Training days in ${formatMonthLabel(monthDate)}`}>
          {grid.map((cell) => {
            if (!cell.date) {
              return <div key={cell.key} aria-hidden="true" />;
            }
            const status = describeDay(dayInfo.get(toDateKey(cell.date)));
            const isToday = cell.date.toDateString() === now.toDateString();
            const description = `${formatCalendarDay(cell.date)}: ${status.label}`;
            return (
              <div
                className={`day ${status.className}${isToday ? " day-today" : ""}`}
                key={cell.key}
                role="img"
                aria-label={description}
                title={description}
              >
                <span>{formatCalendarDay(cell.date)}</span>
              </div>
            );
          })}
        </div>
        {renderDayLegend()}
      </div>
    );
  }

  function renderDayLegend() {
    return (
      <div className="legend">
        <span>
          <i className="day day-lift" /> Lift
        </span>
        <span>
          <i className="day day-cardio" /> Cardio
        </span>
        <span>
          <i className="day day-both" /> Both
        </span>
      </div>
    );
  }

  if (view === "all_weights") {
    const itemsPerPage = 15;
    const totalPages = Math.ceil(allWeights.length / itemsPerPage);
    const paginatedWeights = allWeights.slice(weightsPage * itemsPerPage, (weightsPage + 1) * itemsPerPage);
    
    // Prepare chart data grouped by user
    const dateToUserWeights: Record<string, Record<string, number>> = {};
    [...allWeights].reverse().forEach((entry) => {
      if (!dateToUserWeights[entry.date]) {
        dateToUserWeights[entry.date] = {};
      }
      dateToUserWeights[entry.date][entry.name] = entry.weight;
    });
    
    const chartData: WeightChartRow[] = Object.entries(dateToUserWeights).map(([date, userWeights]) => ({
      date,
      ...userWeights,
    }));
    // Ensure chart data is in chronological order so lines connect correctly
    chartData.sort((a, b) => toSortableDate(a.date) - toSortableDate(b.date));
    
    // Get unique user names BEFORE using them in calculations
    const userNames = Array.from(new Set(allWeights.map((w) => w.name)));

    // Compute per-date average weight and 7-day moving average
    try {
      for (let i = 0; i < chartData.length; i++) {
        const row = chartData[i];
        // Calculate average of all user weights on this date
        const vals = userNames
          .map((n) => row[n])
          .filter((v) => typeof v === 'number' && !isNaN(v)) as number[];
        row.avg = vals.length > 0 ? vals.reduce((s, x) => s + x, 0) / vals.length : null;
      }

      // Compute 7-day moving average (or fewer days if less data exists)
      const windowSize = 7;
      for (let i = 0; i < chartData.length; i++) {
        const start = Math.max(0, i - (windowSize - 1));
        const slice = chartData
          .slice(start, i + 1)
          .map((r) => r.avg)
          .filter((v) => v != null) as number[];
        chartData[i].moving_avg = slice.length > 0 ? slice.reduce((s, x) => s + x, 0) / slice.length : null;
      }
    } catch (err) {
      console.warn('Error computing moving average:', err);
      // Gracefully continue without moving average if calculation fails
    }


    return (
      <main>
        <SiteHeader view={view} setView={setView} />
        <header className="page-header">
          <h1>Weight</h1>
          <p>{allWeights.length} entries logged</p>
        </header>

        <section className="panel">
          <h2>Trend</h2>
          <ResponsiveContainer width="100%" height={340}>
            <LineChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis
                dataKey="date"
                tick={CHART.tick}
                tickFormatter={(value: string) => formatShortDate(toDate(value))}
                minTickGap={48}
                stroke={CHART.grid}
                tickLine={false}
                tickMargin={10}
              />
              <YAxis
                domain={["dataMin - 5", "dataMax + 5"]}
                tick={CHART.tick}
                tickFormatter={(value: number) => String(Math.round(value))}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                {...CHART.tooltip}
                formatter={(value) => {
                  const numericValue =
                    typeof value === "number"
                      ? value
                      : Array.isArray(value) && typeof value[0] === "number"
                        ? value[0]
                        : null;
                  return numericValue !== null ? `${numericValue.toFixed(1)} lbs` : "-";
                }}
              />
              <Legend wrapperStyle={{ paddingTop: 16, fontSize: 13 }} iconType="plainline" />
              {userNames.map((userName, idx) => (
                <Line
                  key={userName}
                  type="monotone"
                  dataKey={userName}
                  stroke={CHART.people[idx % CHART.people.length]}
                  name={userName}
                  connectNulls={true}
                  dot={false}
                  strokeWidth={1.5}
                />
              ))}
              <Line
                type="monotone"
                dataKey="moving_avg"
                stroke={CHART.average}
                name="7-day average"
                strokeWidth={3}
                dot={false}
                connectNulls={true}
              />
            </LineChart>
          </ResponsiveContainer>
        </section>

        <div className="split">
          <section className="panel">
            <h2>By week</h2>
            <p className="panel-note">Average of every entry logged that week, last {WEEKS_OF_HISTORY} weeks.</p>
            {userNames.map((userName) => (
              <div className="person" key={userName}>
                {userNames.length > 1 ? <h3>{userName}</h3> : null}
                <table className="table">
                  <thead>
                    <tr>
                      <th>Week</th>
                      <th className="num">Average</th>
                      <th className="num">Entries</th>
                      <th className="num">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {computeWeightWeekOverWeekChange(buildWeightWeeklyBuckets(allWeights, userName, now)).map((bucket) => (
                      <tr key={bucket.key}>
                        <td>
                          {bucket.label}
                          {bucket.isCurrentWeek ? <span className="tag">so far</span> : null}
                        </td>
                        <td className="num">{bucket.average !== null ? bucket.average.toFixed(1) : "—"}</td>
                        <td className="num">{bucket.count > 0 ? bucket.count : "—"}</td>
                        <td className={`num${bucket.change === null ? " change-none" : ""}`}>{bucket.changeLabel}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </section>

          <section className="panel">
            <h2>By month</h2>
            <p className="panel-note">Last entry of each month against the month before.</p>
            {userNames.map((userName) => (
              <div className="person" key={userName}>
                {userNames.length > 1 ? <h3>{userName}</h3> : null}
                <table className="table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th className="num">Weight</th>
                      <th className="num">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {computeWeightMonthOverMonthChange(buildWeightMonthlyBuckets(allWeights, userName, now)).map((bucket) => (
                      <tr key={bucket.key}>
                        <td>
                          {bucket.label}
                          {bucket.isCurrentMonth ? <span className="tag">so far</span> : null}
                        </td>
                        <td className="num">{bucket.value !== null ? bucket.value.toFixed(1) : "—"}</td>
                        <td className={`num${bucket.change === null ? " change-none" : ""}`}>{bucket.changeLabel}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </section>
        </div>

        <section className="panel">
          <h2>All entries</h2>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Name</th>
                  <th className="num">Weight (lbs)</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {paginatedWeights.map((entry) => (
                  <tr key={entry.id}>
                    <td className="nowrap">{entry.date}</td>
                    <td>{entry.name}</td>
                    <td className="num">{entry.weight.toFixed(1)}</td>
                    <td>
                      <RowActions
                        confirming={confirmDeleteWeightId === entry.id}
                        onEdit={() => editWeight(entry)}
                        onAskDelete={() => setConfirmDeleteWeightId(entry.id)}
                        onConfirmDelete={() => void deleteWeight(entry.id)}
                        onCancelDelete={() => setConfirmDeleteWeightId(null)}
                      />
                    </td>
                  </tr>
                ))}
                {paginatedWeights.length === 0 ? (
                  <tr>
                    <td colSpan={4}>No weights logged yet.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <Pager page={weightsPage} total={totalPages} onChange={setWeightsPage} />
        </section>
      </main>
    );
  }

  if (view === "all_workouts") {
    const liftSplitLabels: Record<string, string> = {
      push: "Push",
      pull: "Pull",
      legs: "Legs",
      shoulders: "Shoulders",
      arms: "Arms",
      full_body: "Full body",
      rest: "Rest",
      other: "Other",
    };
    const liftSplitOrder = ["push", "pull", "legs", "shoulders", "arms", "full_body", "rest", "other"];
    const liftSplitCounts = liftSplitOrder.map((key) => {
      const count = allWorkouts.filter((workout) => workout.lift_split === key).length;
      return {
        key,
        label: liftSplitLabels[key] ?? key,
        count,
      };
    });
    const liftSplitMax = Math.max(1, ...liftSplitCounts.map((item) => item.count));

    const broadFocusCounts = [
      {
        label: "Upper",
        count: allWorkouts.filter((workout) =>
          ["push", "pull", "shoulders", "arms"].includes(workout.lift_split),
        ).length,
      },
      {
        label: "Lower",
        count: allWorkouts.filter((workout) => workout.lift_split === "legs").length,
      },
      {
        label: "Full body",
        count: allWorkouts.filter((workout) => workout.lift_split === "full_body").length,
      },
      {
        label: "Rest",
        count: allWorkouts.filter((workout) => workout.lift_split === "rest").length,
      },
      {
        label: "Other",
        count: allWorkouts.filter((workout) => workout.lift_split === "other").length,
      },
    ];

    // Days since each main split was last trained. Limited to the splits the
    // user actually runs; rest/other/arms/full_body are intentionally excluded.
    const recencySplits = ["push", "pull", "legs", "shoulders"];
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const msPerDay = 24 * 60 * 60 * 1000;
    const splitRecency = recencySplits
      .map((key) => {
        // allWorkouts is sorted newest-first, so the first match is the latest.
        const sessions = allWorkouts.filter((workout) => workout.lift_split === key);
        const last = sessions[0] ?? null;
        const daysAgo = last
          ? Math.max(
              0,
              Math.floor((startOfToday.getTime() - toDate(last.date).getTime()) / msPerDay),
            )
          : null;
        const tone =
          daysAgo === null || daysAgo > 7 ? "stale" : daysAgo > 3 ? "aging" : "fresh";
        return {
          key,
          label: liftSplitLabels[key] ?? key,
          daysAgo,
          lastDate: last?.date ?? null,
          total: sessions.length,
          tone,
        };
      })
      .sort((a, b) => (b.daysAgo ?? Infinity) - (a.daysAgo ?? Infinity));

    const monthlyTrendBuckets = buildMonthlyTrendBuckets(allWorkouts, now);
    const monthlyTrendData = computeMonthOverMonthChange(monthlyTrendBuckets);

    const itemsPerPage = 15;
    const totalWorkoutPages = Math.ceil(allWorkouts.length / itemsPerPage);
    const paginatedWorkouts = allWorkouts.slice(workoutsPage * itemsPerPage, (workoutsPage + 1) * itemsPerPage);

    return (
      <main>
        <SiteHeader view={view} setView={setView} />
        <header className="page-header">
          <h1>Workouts</h1>
          <p>{allWorkouts.length} workouts logged</p>
        </header>

        <div className="split">
          <section className="panel">
            <h2>Lift splits</h2>
            <p className="panel-note">How often each split has been trained, all time.</p>
            <ul className="bar-list">
              {liftSplitCounts.map((item) => (
                <li key={item.key}>
                  <span>{item.label}</span>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(item.count / liftSplitMax) * 100}%` }} />
                  </span>
                  <strong>{item.count}</strong>
                </li>
              ))}
            </ul>
          </section>

          <div className="stack">
            <section className="panel">
              <h2>Time since last lift</h2>
              <table className="table">
                <thead>
                  <tr>
                    <th>Split</th>
                    <th className="num">Days ago</th>
                    <th className="num">Last trained</th>
                    <th className="num">Sessions</th>
                  </tr>
                </thead>
                <tbody>
                  {splitRecency.map((row) => (
                    <tr key={row.key}>
                      <td>{row.label}</td>
                      <td className={`num recency-${row.tone}`}>
                        {row.daysAgo === null ? "Never" : row.daysAgo === 0 ? "Today" : row.daysAgo}
                      </td>
                      <td className="num nowrap">{row.lastDate ?? "—"}</td>
                      <td className="num">{row.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="panel">
              <h2>Focus</h2>
              <Readout
                items={broadFocusCounts.map((item) => ({
                  label: item.label,
                  value: item.count,
                  note: `${allWorkouts.length > 0 ? Math.round((item.count / allWorkouts.length) * 100) : 0}%`,
                }))}
              />
            </section>
          </div>
        </div>

        <section className="panel">
          <h2>By month</h2>
          <div className="split split-inner">
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={monthlyTrendData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid stroke={CHART.grid} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={CHART.tick}
                  tickFormatter={(value: string) => value.slice(0, 3)}
                  stroke={CHART.grid}
                  tickLine={false}
                  tickMargin={8}
                />
                <YAxis allowDecimals={false} tick={CHART.tick} axisLine={false} tickLine={false} />
                <Tooltip
                  {...CHART.tooltip}
                  cursor={{ fill: CHART.grid }}
                  formatter={(value, _name, item) => {
                    const count = Number(value);
                    const isCurrentMonth = Boolean(
                      (item?.payload as MonthlyTrendBucket | undefined)?.isCurrentMonth,
                    );
                    return [
                      `${count} workout${count === 1 ? "" : "s"}${isCurrentMonth ? " so far" : ""}`,
                      "Logged",
                    ];
                  }}
                />
                <Bar dataKey="count" fill={CHART.lift} radius={[3, 3, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>

            <table className="table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="num">Workouts</th>
                  <th className="num">Change</th>
                </tr>
              </thead>
              <tbody>
                {monthlyTrendData.map((bucket) => (
                  <tr key={bucket.key}>
                    <td>
                      {bucket.label}
                      {bucket.isCurrentMonth ? <span className="tag">so far</span> : null}
                    </td>
                    <td className="num">{bucket.count}</td>
                    <td className={`num ${changeClass(bucket.change)}`}>{bucket.changeLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <h2>Calendars</h2>
          {monthlyTrendBuckets.map((bucket) => {
            const liftCount = countLiftsInRange(allWorkouts, bucket.monthStart, bucket.monthEnd);
            const cardioCount = countCardioInRange(allWorkouts, bucket.monthStart, bucket.monthEnd);
            const isOpen = expandedMonth === bucket.key;
            return (
              <Disclosure
                key={bucket.key}
                title={bucket.label}
                meta={`${liftCount} lift${liftCount === 1 ? "" : "s"}, ${cardioCount} cardio`}
                open={isOpen}
                onToggle={() => setExpandedMonth(isOpen ? null : bucket.key)}
              >
                {renderMonthCalendar(
                  bucket.monthStart,
                  allWorkouts.filter((w) => {
                    const d = toDate(w.date);
                    return d >= bucket.monthStart && d <= bucket.monthEnd;
                  }),
                )}
              </Disclosure>
            );
          })}
        </section>

        <section className="panel">
          <h2>All entries</h2>
          <div className="table-scroll">
            <table className="table table-wide">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Name</th>
                  <th>Split</th>
                  <th>Secondary</th>
                  <th>Cardio</th>
                  <th>Exercises</th>
                  <th>Notes</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {paginatedWorkouts.map((entry) => (
                  <tr key={entry.id}>
                    <td className="nowrap">{entry.date}</td>
                    <td>{entry.name}</td>
                    <td className="nowrap">{formatLabel(entry.lift_split)}</td>
                    <td>{entry.secondary_muscle_group ? formatLabel(entry.secondary_muscle_group) : "—"}</td>
                    <td>{entry.cardio_done ? describeCardio(entry) : "—"}</td>
                    <td>
                      {entry.exercises.length > 0 ? (
                        <details className="exercises">
                          <summary>
                            {entry.exercises.length} exercise{entry.exercises.length > 1 ? "s" : ""}
                          </summary>
                          <ul>
                            {entry.exercises.map((exercise) => (
                              <li key={exercise.id}>{formatExerciseSummary(exercise)}</li>
                            ))}
                          </ul>
                        </details>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{entry.notes ?? "—"}</td>
                    <td>
                      <RowActions
                        confirming={confirmDeleteWorkoutId === entry.id}
                        onEdit={() => editWorkout(entry)}
                        onAskDelete={() => setConfirmDeleteWorkoutId(entry.id)}
                        onConfirmDelete={() => void deleteWorkout(entry.id)}
                        onCancelDelete={() => setConfirmDeleteWorkoutId(null)}
                      />
                    </td>
                  </tr>
                ))}
                {paginatedWorkouts.length === 0 ? (
                  <tr>
                    <td colSpan={8}>No workouts logged yet.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <Pager page={workoutsPage} total={totalWorkoutPages} onChange={setWorkoutsPage} />
        </section>
      </main>
    );
  }

  if (view === "running") {
    const runningWorkouts = allWorkouts.filter(isRun);
    const runningMonthlyBuckets = buildRunningMonthlyBuckets(workouts, now);
    const runningMaxMonthlyMiles = Math.max(1, ...runningMonthlyBuckets.map((b) => b.miles));
    const runningWeeklyBuckets = buildRunningWeeklyBuckets(allWorkouts, weekStart, RUNNING_WEEKS_SHOWN);
    const runningWeeklyAverage = averageWeeklyMiles(runningWeeklyBuckets);
    // Headroom above the tallest bar leaves space for its mileage label.
    const runningWeeklyScaleMax = Math.max(1, ...runningWeeklyBuckets.map((b) => b.miles)) * 1.2;
    const selectedWeek = runningWeeklyBuckets.find((b) => b.key === selectedRunningWeek) ?? null;
    const itemsPerPage = 15;
    const totalRunningPages = Math.max(1, Math.ceil(runningWorkouts.length / itemsPerPage));
    const paginatedRuns = runningWorkouts.slice(runningPage * itemsPerPage, (runningPage + 1) * itemsPerPage);

    return (
      <main>
        <SiteHeader view={view} setView={setView} />
        <header className="page-header">
          <h1>Running</h1>
          <p>
            {runningWorkouts.length} run{runningWorkouts.length === 1 ? "" : "s"} logged
          </p>
        </header>

        <Readout
          items={[
            {
              label: "This week",
              value: `${runningMilesThisWeek.toFixed(1)} mi`,
              note: <span className={changeClass(runningWeekChange.change)}>{runningWeekChange.changeLabel}</span>,
            },
            { label: "This month", value: `${runningMilesThisMonth.toFixed(1)} mi` },
            { label: "Average pace this week", value: runningAvgPaceThisWeek ?? "—" },
            { label: "Longest run", value: runningLongest > 0 ? `${runningLongest.toFixed(1)} mi` : "—" },
          ]}
        />

        <div className="split">
          <section className="panel">
            <h2>Weekly mileage</h2>
            <p className="panel-note">Last {RUNNING_WEEKS_SHOWN} weeks. Select a week to see its runs.</p>
            <div className="weekly-chart">
              {runningWeeklyBuckets.map((week) => {
                const isSelected = week.key === selectedWeek?.key;
                return (
                  <button
                    type="button"
                    key={week.key}
                    className={`week-col${week.isCurrentWeek ? " current" : ""}${isSelected ? " selected" : ""}`}
                    onClick={() => setSelectedRunningWeek(isSelected ? null : week.key)}
                    aria-expanded={isSelected}
                    aria-controls="week-detail"
                    aria-label={`Week of ${formatShortDate(week.weekStart)}${week.isCurrentWeek ? ", in progress" : ""}: ${week.miles.toFixed(1)} miles`}
                  >
                    <span className="week-plot">
                      <span className="week-value">{week.miles > 0 ? week.miles.toFixed(1) : "0"}</span>
                      <span
                        className="week-bar"
                        style={{ height: `${(week.miles / runningWeeklyScaleMax) * 100}%` }}
                      />
                    </span>
                    <span className="week-label">{week.label}</span>
                  </button>
                );
              })}
              {runningWeeklyAverage !== null ? (
                <div className="week-average-layer" aria-hidden="true">
                  <div
                    className="week-average-line"
                    style={{ bottom: `${(runningWeeklyAverage / runningWeeklyScaleMax) * 100}%` }}
                  />
                </div>
              ) : null}
            </div>
            <div className="legend">
              {runningWeeklyAverage !== null ? (
                <span>
                  <i className="swatch-average" /> Average {runningWeeklyAverage.toFixed(1)} mi a week
                </span>
              ) : null}
              <span>
                <i className="swatch-current" /> This week so far
              </span>
            </div>

            <div id="week-detail">
              {selectedWeek ? (
                <div className="week-detail">
                  <div className="week-detail-head">
                    <h3>
                      {formatShortDate(selectedWeek.weekStart)} to {formatShortDate(selectedWeek.weekEnd)}
                    </h3>
                    <span>
                      {selectedWeek.miles.toFixed(1)} mi, {selectedWeek.runs.length}{" "}
                      {selectedWeek.runs.length === 1 ? "run" : "runs"}
                    </span>
                  </div>
                  {selectedWeek.runs.length > 0 ? (
                    <ul className="entries">
                      {selectedWeek.runs.map((run) => {
                        const details = [
                          run.cardio_run_type ? RUN_TYPE_LABELS[run.cardio_run_type] ?? run.cardio_run_type : null,
                          run.cardio_duration_minutes ? `${run.cardio_duration_minutes} min` : null,
                          formatPace(run.cardio_distance_miles, run.cardio_duration_minutes),
                        ].filter(Boolean);
                        return (
                          <li key={run.id}>
                            <div className="entry-main">
                              <strong>{formatWeekdayDate(toDate(run.date))}</strong>
                              <strong>{run.cardio_distance_miles ? `${run.cardio_distance_miles} mi` : "—"}</strong>
                            </div>
                            {details.length > 0 ? <p>{details.join(", ")}</p> : null}
                            {run.notes ? <p>{run.notes}</p> : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="panel-note">No runs logged this week.</p>
                  )}
                </div>
              ) : null}
            </div>
          </section>

          <section className="panel">
            <h2>Monthly mileage</h2>
            <p className="panel-note">Last 6 months.</p>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={runningMonthlyBuckets} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid stroke={CHART.grid} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={CHART.tick}
                  tickFormatter={(value: string) => value.slice(0, 3)}
                  stroke={CHART.grid}
                  tickLine={false}
                  tickMargin={8}
                />
                <YAxis
                  tick={CHART.tick}
                  axisLine={false}
                  tickLine={false}
                  domain={[0, Math.ceil(runningMaxMonthlyMiles * 1.1)]}
                />
                <Tooltip
                  {...CHART.tooltip}
                  cursor={{ fill: CHART.grid }}
                  formatter={(value) => [`${Number(value)} mi`, "Miles"]}
                />
                <Bar dataKey="miles" fill={CHART.cardio} radius={[3, 3, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </section>
        </div>

        <section className="panel">
          <h2>All runs</h2>
          <div className="table-scroll">
            <table className="table table-wide">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Name</th>
                  <th className="num">Distance</th>
                  <th className="num">Duration</th>
                  <th className="num">Pace</th>
                  <th>Type</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRuns.map((entry) => (
                  <tr key={entry.id}>
                    <td className="nowrap">{entry.date}</td>
                    <td>{entry.name}</td>
                    <td className="num">{entry.cardio_distance_miles ? `${entry.cardio_distance_miles} mi` : "—"}</td>
                    <td className="num">{entry.cardio_duration_minutes ? `${entry.cardio_duration_minutes} min` : "—"}</td>
                    <td className="num">{formatPace(entry.cardio_distance_miles, entry.cardio_duration_minutes) ?? "—"}</td>
                    <td>{entry.cardio_run_type ? RUN_TYPE_LABELS[entry.cardio_run_type] ?? entry.cardio_run_type : "—"}</td>
                    <td>{entry.notes ?? "—"}</td>
                  </tr>
                ))}
                {paginatedRuns.length === 0 ? (
                  <tr>
                    <td colSpan={7}>No runs logged yet.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <Pager page={runningPage} total={totalRunningPages} onChange={setRunningPage} />
        </section>
      </main>
    );
  }

  const weekDayInfo = buildWorkoutDayInfo(workouts);
  const weekDays = Array.from(
    { length: 7 },
    (_, i) => new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i),
  );
  const workoutPace = formatPace(
    Number(workoutForm.cardio_distance_miles) || null,
    Number(workoutForm.cardio_duration_minutes) || null,
  );
  const loggingLift = workoutForm.log_type === "lift" || workoutForm.log_type === "both";
  const loggingCardio = workoutForm.log_type === "cardio" || workoutForm.log_type === "both";

  return (
    <main>
      <SiteHeader view={view} setView={setView} />
      <h1 className="visually-hidden">Home</h1>

      <div className="today">
        <section aria-labelledby="today-weight">
          <h2 id="today-weight">Latest weight</h2>
          <p className="today-weight">
            {latestWeight !== null ? latestWeight.toFixed(1) : "—"}
            {latestWeight !== null ? <span> lbs</span> : null}
          </p>
          <p className="today-note">
            {avgWeightThisWeek !== null
              ? `Averaging ${avgWeightThisWeek.toFixed(1)} lbs this week`
              : "No weight logged this week"}
          </p>
        </section>

        <section aria-labelledby="today-week">
          <div className="today-week-head">
            <h2 id="today-week">This week</h2>
            <p className="today-note">
              {workoutsThisWeek} workout{workoutsThisWeek === 1 ? "" : "s"}
              {latestWorkoutSplit ? `, last split ${formatLabel(latestWorkoutSplit).toLowerCase()}` : ""}
            </p>
          </div>
          <ol className="week-strip">
            {weekDays.map((day) => {
              const status = describeDay(weekDayInfo.get(toDateKey(day)));
              const isToday = day.toDateString() === now.toDateString();
              return (
                <li key={day.getDay()} aria-label={`${formatWeekdayDate(day)}: ${status.label}`}>
                  <span className="week-strip-name" aria-hidden="true">
                    {new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(day)}
                  </span>
                  <span className={`day ${status.className}${isToday ? " day-today" : ""}`} aria-hidden="true">
                    <span>{day.getDate()}</span>
                  </span>
                </li>
              );
            })}
          </ol>
          {renderDayLegend()}
        </section>
      </div>

      <div className="home-grid">
        <section className="panel home-weight">
          <div className="panel-head">
            <h2>{editingWeightId !== null ? "Edit weight" : "Log weight"}</h2>
            <button type="button" className="button-text" onClick={() => setView("all_weights")}>
              All entries
            </button>
          </div>
          <form onSubmit={onWeightSubmit} ref={weightFormRef}>
            <Field id="weight-name" label="Name">
              <input id="weight-name" value={weightForm.name} onChange={(e) => setWeightForm({ ...weightForm, name: e.target.value })} required />
            </Field>
            <Field id="weight-date" label="Date (mm-dd-yyyy)">
              <input id="weight-date" value={weightForm.date} onChange={(e) => setWeightForm({ ...weightForm, date: e.target.value })} required />
            </Field>
            <Field id="weight-value" label="Weight (lbs)" wide>
              <input id="weight-value" type="number" inputMode="decimal" step="0.1" value={weightForm.weight} onChange={(e) => setWeightForm({ ...weightForm, weight: e.target.value })} required />
            </Field>
            <div className="form-actions">
              <button type="submit" className="button-primary">
                {editingWeightId !== null ? "Update weight" : "Add weight"}
              </button>
              {editingWeightId !== null ? (
                <button type="button" className="button-quiet" onClick={cancelEditWeight}>
                  Cancel
                </button>
              ) : null}
            </div>
          </form>
          {weightError ? <p className="message message-error" role="alert">{weightError}</p> : null}
          {weightSuccess ? <p className="message message-success" role="status">{weightSuccess}</p> : null}

          <Disclosure
            title="Recent weight entries"
            open={showRecentWeights}
            onToggle={() => setShowRecentWeights((v) => !v)}
          >
            <ul className="entries">
              {recentWeights.map((entry) => (
                <li key={entry.id}>
                  <div className="entry-main">
                    <strong>{entry.weight.toFixed(1)} lbs</strong>
                    <span>{entry.date}</span>
                  </div>
                  <div className="entry-foot">
                    <p>{entry.name}</p>
                    <RowActions
                      confirming={confirmDeleteWeightId === entry.id}
                      onEdit={() => editWeight(entry)}
                      onAskDelete={() => setConfirmDeleteWeightId(entry.id)}
                      onConfirmDelete={() => void deleteWeight(entry.id)}
                      onCancelDelete={() => setConfirmDeleteWeightId(null)}
                    />
                  </div>
                </li>
              ))}
              {recentWeights.length === 0 ? <li>No weights logged yet.</li> : null}
            </ul>
          </Disclosure>
        </section>

        <section className="panel home-workout">
          <div className="panel-head">
            <h2>{editingWorkoutId !== null ? "Edit workout" : "Log workout"}</h2>
            <button type="button" className="button-text" onClick={() => setView("all_workouts")}>
              All entries
            </button>
          </div>
          <form onSubmit={onWorkoutSubmit} ref={workoutFormRef}>
            <Field id="workout-name" label="Name">
              <input id="workout-name" value={workoutForm.name} onChange={(e) => setWorkoutForm({ ...workoutForm, name: e.target.value })} required />
            </Field>
            <Field id="workout-date" label="Date (mm-dd-yyyy)">
              <input id="workout-date" value={workoutForm.date} onChange={(e) => setWorkoutForm({ ...workoutForm, date: e.target.value })} required />
            </Field>

            <fieldset className="field field-wide">
              <legend>What did you log today?</legend>
              <div className="segmented">
                {([
                  ["lift", "Lift"],
                  ["cardio", "Cardio"],
                  ["both", "Both"],
                  ["rest", "Rest"],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={workoutForm.log_type === key}
                    onClick={() => setWorkoutForm({ ...workoutForm, log_type: key })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>

            {loggingLift ? (
              <>
                <Field id="workout-split" label="Lift split">
                  <select id="workout-split" value={workoutForm.lift_split} onChange={(e) => setWorkoutForm({ ...workoutForm, lift_split: e.target.value })}>
                    <option value="push">Push</option>
                    <option value="pull">Pull</option>
                    <option value="legs">Legs</option>
                    <option value="shoulders">Shoulders</option>
                    <option value="arms">Arms</option>
                    <option value="full_body">Full body</option>
                    <option value="other">Other</option>
                  </select>
                </Field>
                <Field id="workout-secondary" label="Secondary muscle group">
                  <select id="workout-secondary" value={workoutForm.secondary_muscle_group ?? ""} onChange={(e) => setWorkoutForm({ ...workoutForm, secondary_muscle_group: e.target.value })}>
                    <option value="">None</option>
                    <option value="push">Push</option>
                    <option value="pull">Pull</option>
                    <option value="legs">Legs</option>
                    <option value="shoulders">Shoulders</option>
                    <option value="arms">Arms</option>
                    <option value="full_body">Full body</option>
                    <option value="other">Other</option>
                    <option value="biceps">Biceps</option>
                    <option value="triceps">Triceps</option>
                    <option value="core">Core</option>
                  </select>
                </Field>
              </>
            ) : null}

            {loggingCardio ? (
              <>
                <Field id="cardio-type" label="Cardio type" wide={workoutForm.cardio_type !== "running"}>
                  <select id="cardio-type" value={workoutForm.cardio_type} onChange={(e) => setWorkoutForm({ ...workoutForm, cardio_type: e.target.value })}>
                    <option value="">Select</option>
                    <option value="running">Running</option>
                    <option value="walking">Walking</option>
                    <option value="biking">Biking</option>
                    <option value="swimming">Swimming</option>
                    <option value="sports">Sports</option>
                    <option value="stair_master">Stair master</option>
                    <option value="other">Other</option>
                  </select>
                </Field>
                {workoutForm.cardio_type === "running" ? (
                  <Field id="run-type" label="Run type">
                    <select
                      id="run-type"
                      value={workoutForm.cardio_run_type}
                      onChange={(e) => setWorkoutForm({ ...workoutForm, cardio_run_type: e.target.value })}
                    >
                      <option value="">Select</option>
                      <option value="easy">Easy run</option>
                      <option value="long">Long run</option>
                      <option value="tempo">Tempo</option>
                      <option value="intervals">Intervals</option>
                      <option value="race">Race</option>
                      <option value="other">Other</option>
                    </select>
                  </Field>
                ) : null}
                <Field id="cardio-distance" label="Distance (miles)">
                  <input id="cardio-distance" type="number" inputMode="decimal" step="0.1" value={workoutForm.cardio_distance_miles} onChange={(e) => setWorkoutForm({ ...workoutForm, cardio_distance_miles: e.target.value })} />
                </Field>
                <Field id="cardio-duration" label="Duration (minutes)">
                  <input id="cardio-duration" type="number" inputMode="numeric" value={workoutForm.cardio_duration_minutes} onChange={(e) => setWorkoutForm({ ...workoutForm, cardio_duration_minutes: e.target.value })} />
                </Field>
                {workoutForm.cardio_type === "running" && workoutPace ? (
                  <p className="field-wide form-hint">Pace: {workoutPace}</p>
                ) : null}
              </>
            ) : null}

            <Field id="workout-notes" label="Notes (optional)" wide>
              <textarea
                id="workout-notes"
                placeholder="How did it feel? Weather, shoes, anything worth remembering."
                value={workoutForm.notes}
                onChange={(e) => setWorkoutForm({ ...workoutForm, notes: e.target.value })}
              />
            </Field>

            {loggingLift ? (
              <fieldset className="field field-wide">
                <legend>Exercises (optional)</legend>
                {draftExercises.length > 0 ? (
                  <ul className="entries draft-exercises">
                    {draftExercises.map((ex, i) => (
                      <li key={i}>
                        <span>
                          {ex.name}, {ex.sets} sets × {ex.reps} reps
                          {ex.weight ? ` @ ${ex.weight} lb` : ""}
                        </span>
                        <button
                          type="button"
                          className="button-text button-text-danger"
                          aria-label={`Remove ${ex.name}`}
                          onClick={() => removeDraftExercise(i)}
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {showExerciseFields ? (
                  <div className="exercise-fields">
                    <Field id="exercise-name" label="Exercise name" wide>
                      <input
                        id="exercise-name"
                        placeholder="e.g. Bench press"
                        value={exerciseInput.name}
                        onChange={(e) => setExerciseInput({ ...exerciseInput, name: e.target.value })}
                      />
                    </Field>
                    <Field id="exercise-sets" label="Sets">
                      <input
                        id="exercise-sets"
                        type="number"
                        min="1"
                        value={exerciseInput.sets}
                        onChange={(e) => setExerciseInput({ ...exerciseInput, sets: e.target.value })}
                      />
                    </Field>
                    <Field id="exercise-reps" label="Reps">
                      <input
                        id="exercise-reps"
                        type="number"
                        min="1"
                        value={exerciseInput.reps}
                        onChange={(e) => setExerciseInput({ ...exerciseInput, reps: e.target.value })}
                      />
                    </Field>
                    <Field id="exercise-weight" label="Weight (lb)">
                      <input
                        id="exercise-weight"
                        type="number"
                        step="0.5"
                        min="0"
                        placeholder="Optional"
                        value={exerciseInput.weight}
                        onChange={(e) => setExerciseInput({ ...exerciseInput, weight: e.target.value })}
                      />
                    </Field>
                  </div>
                ) : null}
                <div className="form-actions">
                  {showExerciseFields ? (
                    <button type="button" className="button-quiet" onClick={addDraftExercise}>
                      Add exercise
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={showExerciseFields ? "button-text" : "button-quiet"}
                    onClick={() => setShowExerciseFields((v) => !v)}
                  >
                    {showExerciseFields ? "Hide exercise fields" : "Log exercises"}
                  </button>
                </div>
              </fieldset>
            ) : null}

            <div className="form-actions">
              <button type="submit" className="button-primary">
                {editingWorkoutId !== null ? "Update workout" : "Add workout"}
              </button>
              {editingWorkoutId !== null ? (
                <button type="button" className="button-quiet" onClick={cancelEditWorkout}>
                  Cancel
                </button>
              ) : null}
            </div>
          </form>
          {workoutError ? <p className="message message-error" role="alert">{workoutError}</p> : null}
          {workoutSuccess ? <p className="message message-success" role="status">{workoutSuccess}</p> : null}

          <Disclosure
            title="Recent workouts"
            open={showRecentWorkouts}
            onToggle={() => setShowRecentWorkouts((v) => !v)}
          >
            <ul className="entries">
              {recentWorkouts.map((workout) => (
                <li key={workout.id}>
                  <div className="entry-main">
                    <strong>
                      {/* A cardio-only day is stored with a "rest" lift split. */}
                      {workout.lift_split === "rest" && workout.cardio_done ? "Cardio" : formatLabel(workout.lift_split)}
                      {workout.secondary_muscle_group ? ` and ${formatLabel(workout.secondary_muscle_group).toLowerCase()}` : ""}
                    </strong>
                    <span>{workout.date}</span>
                  </div>
                  {workout.cardio_done ? <p>{describeCardio(workout)}</p> : null}
                  {workout.notes ? <p>{workout.notes}</p> : null}
                  {workout.exercises.length > 0 ? (
                    <details className="exercises">
                      <summary>{workout.exercises.length} exercise{workout.exercises.length > 1 ? "s" : ""}</summary>
                      <ul>
                        {workout.exercises.map((exercise) => (
                          <li key={exercise.id}>{formatExerciseSummary(exercise)}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  <div className="entry-foot">
                    <p>{workout.name}</p>
                    <RowActions
                      confirming={confirmDeleteWorkoutId === workout.id}
                      onEdit={() => editWorkout(workout)}
                      onAskDelete={() => setConfirmDeleteWorkoutId(workout.id)}
                      onConfirmDelete={() => void deleteWorkout(workout.id)}
                      onCancelDelete={() => setConfirmDeleteWorkoutId(null)}
                    />
                  </div>
                </li>
              ))}
              {recentWorkouts.length === 0 ? <li>No workouts logged yet.</li> : null}
            </ul>
          </Disclosure>
        </section>

        <section className="panel home-progress">
          <h2>Progress</h2>
          <Disclosure
            title="Consistency"
            meta={`${workoutsThisMonth} this month`}
            open={showConsistencyInsights}
            onToggle={() => setShowConsistencyInsights((v) => !v)}
          >
            <Readout
              items={[
                { label: "This week", value: workoutsThisWeek },
                { label: "This month", value: workoutsThisMonth },
                { label: "Current streak", value: `${workoutStreaks.currentStreak} day${workoutStreaks.currentStreak === 1 ? "" : "s"}` },
                { label: "Longest streak", value: `${workoutStreaks.longestStreak} day${workoutStreaks.longestStreak === 1 ? "" : "s"}` },
              ]}
            />
            {renderMonthCalendar(
              now,
              workouts.filter((workout) => {
                const workoutDate = toDate(workout.date);
                return workoutDate >= currentMonthStart && workoutDate <= currentMonthEnd;
              }),
            )}
          </Disclosure>

          <Disclosure
            title="Running"
            meta={`${runningMilesThisWeek.toFixed(1)} mi this week`}
            open={showRunningInsights}
            onToggle={() => setShowRunningInsights((v) => !v)}
          >
            <Readout
              items={[
                { label: "This week", value: `${runningMilesThisWeek.toFixed(1)} mi` },
                { label: "This month", value: `${runningMilesThisMonth.toFixed(1)} mi` },
                { label: "Longest run", value: runningLongest > 0 ? `${runningLongest.toFixed(1)} mi` : "—" },
              ]}
            />
            <div className="daily-bars">
              {runningWeekDays.map((day) => (
                <div key={day.label}>
                  <span className="daily-value">{day.miles > 0 ? day.miles.toFixed(1) : ""}</span>
                  <span className="daily-plot">
                    <span style={{ height: `${(day.miles / runningMaxDayMiles) * 100}%` }} />
                  </span>
                  <span className="daily-label">{day.label}</span>
                </div>
              ))}
            </div>
          </Disclosure>
        </section>
      </div>
    </main>
  );
}

export default App;
