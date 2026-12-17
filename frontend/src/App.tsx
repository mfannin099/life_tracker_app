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

function BottomNav({ view, setView }: { view: AppView; setView: (view: AppView) => void }) {
  const tabs: { key: AppView; label: string; icon: ReactNode }[] = [
    {
      key: "dashboard",
      label: "Home",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 11.5 12 4l9 7.5" />
          <path d="M5.5 10v9a1 1 0 0 0 1 1h4v-5.5h3V20h4a1 1 0 0 0 1-1v-9" />
        </svg>
      ),
    },
    {
      key: "all_weights",
      label: "Weight",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 8.5v4l2.6 1.6" />
        </svg>
      ),
    },
    {
      key: "all_workouts",
      label: "Workouts",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6.5 7v10M17.5 7v10" />
          <path d="M3.5 10v4M20.5 10v4" />
          <path d="M6.5 12h11" />
        </svg>
      ),
    },
    {
      key: "running",
      label: "Running",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="14.5" cy="4.5" r="1.6" fill="currentColor" stroke="none" />
          <path d="M10.5 8.5 13 11l-1 4 3 4.5" />
          <path d="M13 11l4-1.5 2 2" />
          <path d="M9.5 12 6 14.5" />
          <path d="M12 15l-2.5 1.5-1 3.5" />
          <path d="M15 15l2 3.5" />
        </svg>
      ),
    },
  ];

  return (
    <nav className="bottom-nav">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          className={`bottom-nav-item${view === tab.key ? " active" : ""}`}
          onClick={() => setView(tab.key)}
        >
          {tab.icon}
          <span>{tab.label}</span>
        </button>
      ))}
    </nav>
  );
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
      setWeightSuccess(`✓ Weight ${isEditing ? "updated" : "added"} for ${weightForm.name}!`);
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
      setWorkoutSuccess(`✓ Workout ${isEditing ? "updated" : "logged"} for ${workoutForm.name}!`);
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
    const monthLabel = formatMonthLabel(monthDate);

    return (
      <div className="workout-heatmap">
        <div className="workout-heatmap-legend">
          <span className="legend-swatch legend-swatch-lift">Lift</span>
          <span className="legend-swatch legend-swatch-cardio">Cardio</span>
          <span className="legend-swatch legend-swatch-split">Lift + Cardio</span>
          <span className="legend-swatch legend-swatch-inactive">Rest / none</span>
        </div>
        <div className="calendar-weekdays" aria-hidden="true">
          <span>Sun</span>
          <span>Mon</span>
          <span>Tue</span>
          <span>Wed</span>
          <span>Thu</span>
          <span>Fri</span>
          <span>Sat</span>
        </div>
        <div className="calendar-grid" role="grid" aria-label={`Workout heatmap for ${monthLabel}`}>
          {grid.map((cell) => {
            if (!cell.date) {
              return <div className="calendar-cell calendar-cell-empty" key={cell.key} aria-hidden="true" />;
            }

            const dayKey = `${String(cell.date.getMonth() + 1).padStart(2, "0")}-${String(
              cell.date.getDate(),
            ).padStart(2, "0")}-${cell.date.getFullYear()}`;
            const info = dayInfo.get(dayKey);
            const hasLift = info?.lift ?? false;
            const hasCardio = info?.cardio ?? false;
            const isToday = cell.date.toDateString() === now.toDateString();

            let statusClass = "calendar-cell-inactive";
            let statusLabel = "rest / no activity";
            if (hasLift && hasCardio) {
              statusClass = "calendar-cell-split";
              statusLabel = "lift + cardio";
            } else if (hasLift) {
              statusClass = "calendar-cell-active";
              statusLabel = "lift workout";
            } else if (hasCardio) {
              statusClass = "calendar-cell-cardio";
              statusLabel = "cardio only";
            }

            return (
              <div
                className={["calendar-cell", statusClass, isToday ? "calendar-cell-today" : ""]
                  .filter(Boolean)
                  .join(" ")}
                key={cell.key}
                role="gridcell"
                aria-label={`${formatCalendarDay(cell.date)}: ${statusLabel}`}
                title={`${formatCalendarDay(cell.date)}: ${statusLabel}`}
              >
                <span className="calendar-day-number">{formatCalendarDay(cell.date)}</span>
              </div>
            );
          })}
        </div>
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
    const colors = ["#38bdf8", "#818cf8", "#c084fc", "#f472b6", "#fb923c", "#4ade80"];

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
        <BottomNav view={view} setView={setView} />
        <header className="page-header">
          <h1>All Weight Entries</h1>
          <p>Complete history of recorded weights.</p>
        </header>
        <section className="section">
          <button type="button" className="ghost" onClick={() => setView("dashboard")}>
            Back to Dashboard
          </button>

          <div style={{ marginTop: "20px", marginBottom: "30px" }}>
            <h3 style={{ marginTop: 0 }}>Weight Trend</h3>
            <ResponsiveContainer width="100%" height={400}>
              <LineChart data={chartData} margin={{ top: 5, right: 30, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#333338" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 13, fill: "#a8a8af" }}
                  angle={-45}
                  textAnchor="end"
                  height={80}
                  stroke="#333338"
                />
                <YAxis
                  domain={['dataMin - 5', 'dataMax + 5']}
                  tick={{ fontSize: 12, fill: "#a8a8af" }}
                  stroke="#333338"
                  label={{ value: 'Weight (lbs)', angle: -90, position: 'insideLeft', fill: "#a8a8af" }}
                />
                <Tooltip
                  contentStyle={{ backgroundColor: '#212124', border: '1px solid #333338', borderRadius: '10px', color: '#f4f4f5' }}
                  labelStyle={{ color: '#f4f4f5' }}
                  formatter={(value) => {
                    const numericValue =
                      typeof value === "number"
                        ? value
                        : Array.isArray(value) && typeof value[0] === "number"
                          ? value[0]
                          : null;
                    return numericValue !== null ? numericValue.toFixed(1) : "-";
                  }}
                />
                <Legend
                  wrapperStyle={{ paddingTop: '20px', color: '#a8a8af' }}
                  iconType="line"
                />
                {userNames.map((userName, idx) => (
                  <Line
                    key={userName}
                    type="monotone"
                    dataKey={userName}
                    stroke={colors[idx % colors.length]}
                    name={userName}
                    connectNulls={true}
                    dot={false}
                    strokeWidth={2}
                  />
                ))}
                {/* 7-day moving average (orange line) */}
                <Line
                  type="monotone"
                  dataKey="moving_avg"
                  stroke="#fb923c"
                  name="7-day avg"
                  strokeWidth={3}
                  dot={false}
                  connectNulls={true}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <section className="workout-analytics">
            <div className="workout-analytics-header">
              <div>
                <span className="insights-kicker">Weekly Trends</span>
                <h3 style={{ margin: "6px 0 0" }}>Average weight per week (last {WEEKS_OF_HISTORY} weeks)</h3>
              </div>
            </div>

            <div className="workout-analytics-grid">
              {userNames.map((userName) => {
                const weeklyBuckets = buildWeightWeeklyBuckets(allWeights, userName, now);
                const weeklyTrendData = computeWeightWeekOverWeekChange(weeklyBuckets);
                return (
                  <article className="analytics-panel analytics-panel-wide" key={userName}>
                    <div className="analytics-panel-title">
                      <h4>{userName}</h4>
                      <span>Average of every entry logged that week</span>
                    </div>
                    <table className="recency-table">
                      <thead>
                        <tr>
                          <th>Week</th>
                          <th>Avg Weight (lbs)</th>
                          <th>Entries</th>
                          <th>vs Previous Week</th>
                        </tr>
                      </thead>
                      <tbody>
                        {weeklyTrendData.map((bucket) => (
                          <tr key={bucket.key}>
                            <td>
                              {bucket.label}
                              {bucket.isCurrentWeek ? " *" : ""}
                            </td>
                            <td>{bucket.average !== null ? bucket.average.toFixed(1) : "—"}</td>
                            <td>{bucket.count > 0 ? bucket.count : "—"}</td>
                            <td
                              className={
                                bucket.change === null
                                  ? "trend-change-neutral"
                                  : bucket.change > 0
                                    ? "trend-change-positive"
                                    : bucket.change < 0
                                      ? "trend-change-negative"
                                      : "trend-change-neutral"
                              }
                            >
                              {bucket.changeLabel}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </article>
                );
              })}
            </div>
            {userNames.length > 0 && (
              <p className="trend-partial-note">
                * Current week in progress — average reflects entries logged so far this week.
              </p>
            )}
          </section>

          <section className="workout-analytics">
            <div className="workout-analytics-header">
              <div>
                <span className="insights-kicker">Monthly Trends</span>
                <h3 style={{ margin: "6px 0 0" }}>Weight change per month (last 6 months)</h3>
              </div>
            </div>

            <div className="workout-analytics-grid">
              {userNames.map((userName) => {
                const buckets = buildWeightMonthlyBuckets(allWeights, userName, now);
                const trendData = computeWeightMonthOverMonthChange(buckets);
                return (
                  <article className="analytics-panel analytics-panel-wide" key={userName}>
                    <div className="analytics-panel-title">
                      <h4>{userName}</h4>
                      <span>End-of-month weight vs previous month</span>
                    </div>
                    <table className="recency-table">
                      <thead>
                        <tr>
                          <th>Month</th>
                          <th>Weight (lbs)</th>
                          <th>vs Previous Month</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trendData.map((bucket) => (
                          <tr key={bucket.key}>
                            <td>
                              {bucket.label}
                              {bucket.isCurrentMonth ? " *" : ""}
                            </td>
                            <td>{bucket.value !== null ? bucket.value.toFixed(1) : "—"}</td>
                            <td
                              className={
                                bucket.change === null
                                  ? "trend-change-neutral"
                                  : bucket.change > 0
                                    ? "trend-change-positive"
                                    : bucket.change < 0
                                      ? "trend-change-negative"
                                      : "trend-change-neutral"
                              }
                            >
                              {bucket.changeLabel}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </article>
                );
              })}
            </div>
            {userNames.length > 0 && (
              <p className="trend-partial-note">
                * Current month in progress — weight reflects the most recent entry through today, not a full
                month-end value.
              </p>
            )}
          </section>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Date</th>
                  <th>Weight (lbs)</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedWeights.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.name}</td>
                    <td>{entry.date}</td>
                    <td>{entry.weight}</td>
                    <td>
                      {confirmDeleteWeightId === entry.id ? (
                        <div className="table-row-actions">
                          <span>Delete?</span>
                          <button type="button" className="danger" onClick={() => void deleteWeight(entry.id)}>
                            Confirm
                          </button>
                          <button type="button" className="ghost" onClick={() => setConfirmDeleteWeightId(null)}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="table-row-actions">
                          <button type="button" className="ghost" onClick={() => editWeight(entry)}>
                            Edit
                          </button>
                          <button type="button" className="danger" onClick={() => setConfirmDeleteWeightId(entry.id)}>
                            Delete
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ marginTop: "20px", display: "flex", gap: "10px", justifyContent: "center", alignItems: "center" }}>
            <button
              type="button"
              className="ghost"
              onClick={() => setWeightsPage(Math.max(0, weightsPage - 1))}
              disabled={weightsPage === 0}
            >
              ← Previous
            </button>
            <span style={{ margin: "0 10px", fontSize: "0.9rem" }}>
              Page {weightsPage + 1} of {totalPages}
            </span>
            <button
              type="button"
              className="ghost"
              onClick={() => setWeightsPage(Math.min(totalPages - 1, weightsPage + 1))}
              disabled={weightsPage >= totalPages - 1}
            >
              Next →
            </button>
          </div>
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
      full_body: "Full Body",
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
        label: "Full Body",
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
        <BottomNav view={view} setView={setView} />
        <header className="page-header">
          <h1>All Workout Entries</h1>
          <p>Complete history of recorded workouts.</p>
        </header>
        <section className="section">
          <button type="button" className="ghost" onClick={() => setView("dashboard")}>
            Back to Dashboard
          </button>
          <section className="workout-analytics">
            <div className="workout-analytics-header">
              <div>
                <span className="insights-kicker">Workout Analytics</span>
                <h3 style={{ margin: "6px 0 0" }}>Training breakdown</h3>
              </div>
              <div className="analytics-summary-chip">
                <span>Total workouts</span>
                <strong>{allWorkouts.length}</strong>
              </div>
            </div>

            <div className="workout-analytics-grid">
              <article className="analytics-panel analytics-panel-wide">
                <div className="analytics-panel-title">
                  <h4>Lift Split Analysis</h4>
                  <span>Raw split counts and broader focus buckets</span>
                </div>

                <div className="analytics-list">
                  {liftSplitCounts.map((item) => (
                    <div className="analytics-row" key={item.key}>
                      <div className="analytics-row-label">
                        <span>{item.label}</span>
                        <strong>{item.count}</strong>
                      </div>
                      <div className="analytics-bar-track">
                        <div
                          className="analytics-bar-fill analytics-bar-fill-blue"
                          style={{ width: `${(item.count / liftSplitMax) * 100}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="focus-chip-row">
                  {broadFocusCounts.map((item) => (
                    <div className="focus-chip" key={item.label}>
                      <span>{item.label}</span>
                      <strong>{item.count}</strong>
                      <em>{allWorkouts.length > 0 ? Math.round((item.count / allWorkouts.length) * 100) : 0}%</em>
                    </div>
                  ))}
                </div>
              </article>

              <article className="analytics-panel analytics-panel-wide">
                <div className="analytics-panel-title">
                  <h4>Time Since Last Lift</h4>
                  <span>Days since each main split was last trained</span>
                </div>

                <table className="recency-table">
                  <thead>
                    <tr>
                      <th>Split</th>
                      <th>Days ago</th>
                      <th>Last trained</th>
                      <th>Sessions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {splitRecency.map((row) => (
                      <tr key={row.key}>
                        <td>
                          <span className={`recency-dot recency-dot-${row.tone}`} aria-hidden="true" />
                          {row.label}
                        </td>
                        <td>
                          {row.daysAgo === null
                            ? "Never"
                            : row.daysAgo === 0
                              ? "Today"
                              : `${row.daysAgo}d`}
                        </td>
                        <td>{row.lastDate ?? "—"}</td>
                        <td>{row.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </article>
            </div>
          </section>
          <section className="workout-analytics">
            <div className="workout-analytics-header">
              <div>
                <span className="insights-kicker">Monthly Trends</span>
                <h3 style={{ margin: "6px 0 0" }}>Workouts per month (last 6 months)</h3>
              </div>
            </div>

            <div style={{ marginTop: "14px", marginBottom: "20px" }}>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={monthlyTrendData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#333338" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#a8a8af" }} stroke="#333338" />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 12, fill: "#a8a8af" }}
                    stroke="#333338"
                    label={{ value: "Workouts", angle: -90, position: "insideLeft", fill: "#a8a8af" }}
                  />
                  <Tooltip
                    contentStyle={{ backgroundColor: "#212124", border: "1px solid #333338", borderRadius: "10px", color: "#f4f4f5" }}
                    labelStyle={{ color: "#f4f4f5" }}
                    formatter={(value, _name, item) => {
                      const count = Number(value);
                      const isCurrentMonth = Boolean(
                        (item?.payload as MonthlyTrendBucket | undefined)?.isCurrentMonth,
                      );
                      return [
                        `${count} workout${count === 1 ? "" : "s"}${isCurrentMonth ? " (partial month)" : ""}`,
                        "Count",
                      ];
                    }}
                  />
                  <Bar dataKey="count" fill="#38bdf8" radius={[4, 4, 0, 0]} maxBarSize={56} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <table className="recency-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Workouts</th>
                  <th>vs Previous Month</th>
                </tr>
              </thead>
              <tbody>
                {monthlyTrendData.map((bucket) => (
                  <tr key={bucket.key}>
                    <td>
                      {bucket.label}
                      {bucket.isCurrentMonth ? " *" : ""}
                    </td>
                    <td>{bucket.count}</td>
                    <td
                      className={
                        bucket.change === null
                          ? "trend-change-neutral"
                          : bucket.change > 0
                            ? "trend-change-positive"
                            : bucket.change < 0
                              ? "trend-change-negative"
                              : "trend-change-neutral"
                      }
                    >
                      {bucket.changeLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {monthlyTrendData.some((bucket) => bucket.isCurrentMonth) && (
              <p className="trend-partial-note">* Current month in progress — count reflects data through today.</p>
            )}
          </section>
          <section className="workout-month-breakdown">
            {monthlyTrendBuckets.map((bucket) => {
              const liftCount = countLiftsInRange(allWorkouts, bucket.monthStart, bucket.monthEnd);
              const cardioCount = countCardioInRange(allWorkouts, bucket.monthStart, bucket.monthEnd);
              const isOpen = expandedMonth === bucket.key;
              return (
                <div className="month-accordion-item" key={bucket.key}>
                  <button
                    type="button"
                    className="month-accordion-header"
                    onClick={() => setExpandedMonth(isOpen ? null : bucket.key)}
                    aria-expanded={isOpen}
                  >
                    <span>
                      {bucket.label}
                      {bucket.isCurrentMonth ? " *" : ""}
                    </span>
                    <span>
                      {liftCount} lift{liftCount === 1 ? "" : "s"} · {cardioCount} cardio
                    </span>
                    <span className="month-accordion-chevron">{isOpen ? "−" : "+"}</span>
                  </button>
                  {isOpen && (
                    <div className="month-accordion-body">
                      {renderMonthCalendar(
                        bucket.monthStart,
                        allWorkouts.filter((w) => {
                          const d = toDate(w.date);
                          return d >= bucket.monthStart && d <= bucket.monthEnd;
                        }),
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Date</th>
                  <th>Lift Split</th>
                  <th>Secondary</th>
                  <th>Cardio</th>
                  <th>Exercises</th>
                  <th>Notes</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedWorkouts.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.name}</td>
                    <td>{entry.date}</td>
                    <td>{entry.lift_split}</td>
                    <td>{entry.secondary_muscle_group ?? "-"}</td>
                    <td>
                      {entry.cardio_done
                        ? [
                            `${entry.cardio_type ?? "cardio"} (${entry.cardio_distance_miles ?? "-"} mi / ${entry.cardio_duration_minutes ?? "-"} min)`,
                            isRun(entry) ? formatPace(entry.cardio_distance_miles, entry.cardio_duration_minutes) : null,
                            entry.cardio_run_type ? RUN_TYPE_LABELS[entry.cardio_run_type] ?? entry.cardio_run_type : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : "No"}
                    </td>
                    <td>
                      {entry.exercises.length > 0 ? (
                        <details className="exercise-summary">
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
                        "-"
                      )}
                    </td>
                    <td>{entry.notes ?? "-"}</td>
                    <td>
                      {confirmDeleteWorkoutId === entry.id ? (
                        <div className="table-row-actions">
                          <span>Delete?</span>
                          <button type="button" className="danger" onClick={() => void deleteWorkout(entry.id)}>
                            Confirm
                          </button>
                          <button type="button" className="ghost" onClick={() => setConfirmDeleteWorkoutId(null)}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="table-row-actions">
                          <button type="button" className="ghost" onClick={() => editWorkout(entry)}>
                            Edit
                          </button>
                          <button type="button" className="danger" onClick={() => setConfirmDeleteWorkoutId(entry.id)}>
                            Delete
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ marginTop: "20px", display: "flex", gap: "10px", justifyContent: "center", alignItems: "center" }}>
            <button
              type="button"
              className="ghost"
              onClick={() => setWorkoutsPage(Math.max(0, workoutsPage - 1))}
              disabled={workoutsPage === 0}
            >
              ← Previous
            </button>
            <span style={{ margin: "0 10px", fontSize: "0.9rem" }}>
              Page {workoutsPage + 1} of {totalWorkoutPages}
            </span>
            <button
              type="button"
              className="ghost"
              onClick={() => setWorkoutsPage(Math.min(totalWorkoutPages - 1, workoutsPage + 1))}
              disabled={workoutsPage >= totalWorkoutPages - 1}
            >
              Next →
            </button>
          </div>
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
    const runningWeekChangeClass =
      runningWeekChange.change === null
        ? "trend-change-neutral"
        : runningWeekChange.change > 0
          ? "trend-change-positive"
          : runningWeekChange.change < 0
            ? "trend-change-negative"
            : "trend-change-neutral";

    const itemsPerPage = 15;
    const totalRunningPages = Math.max(1, Math.ceil(runningWorkouts.length / itemsPerPage));
    const paginatedRuns = runningWorkouts.slice(runningPage * itemsPerPage, (runningPage + 1) * itemsPerPage);

    return (
      <main>
        <BottomNav view={view} setView={setView} />
        <header className="page-header">
          <h1>Running</h1>
          <p>Pace, mileage, and trends over time.</p>
        </header>
        <section className="section">
          <button type="button" className="ghost" onClick={() => setView("dashboard")}>
            Back to Dashboard
          </button>

          <div className="cardio-kpi-grid" style={{ marginTop: "20px" }}>
            <div className="kpi-card">
              <span>Miles This Week</span>
              <strong>{runningMilesThisWeek.toFixed(1)}</strong>
              <small className={runningWeekChangeClass}>{runningWeekChange.changeLabel}</small>
            </div>
            <div className="kpi-card">
              <span>Miles This Month</span>
              <strong>{runningMilesThisMonth.toFixed(1)}</strong>
            </div>
            <div className="kpi-card">
              <span>Avg Pace</span>
              <strong>{runningAvgPaceThisWeek ?? "--"}</strong>
            </div>
            <div className="kpi-card">
              <span>Longest Run</span>
              <strong>{runningLongest > 0 ? `${runningLongest.toFixed(1)} mi` : "--"}</strong>
            </div>
          </div>

          <div className="cardio-weekly-strip">
            <div className="cardio-weekly-strip-head">
              <span>Weekly Mileage</span>
              <strong>Last {RUNNING_WEEKS_SHOWN} weeks</strong>
            </div>
            <div className="weekly-mileage-chart">
              {runningWeeklyBuckets.map((week) => {
                const isSelected = week.key === selectedWeek?.key;
                return (
                  <button
                    type="button"
                    key={week.key}
                    className={`weekly-mileage-col${week.isCurrentWeek ? " current" : ""}${isSelected ? " selected" : ""}`}
                    onClick={() => setSelectedRunningWeek(isSelected ? null : week.key)}
                    aria-expanded={isSelected}
                    aria-controls="weekly-mileage-detail"
                    aria-label={`Week of ${formatShortDate(week.weekStart)}${week.isCurrentWeek ? ", in progress" : ""}: ${week.miles.toFixed(1)} miles`}
                  >
                    <span className="weekly-mileage-plot">
                      <span className="weekly-mileage-value">{week.miles > 0 ? week.miles.toFixed(1) : "-"}</span>
                      <span
                        className="weekly-mileage-bar"
                        style={{ height: `${(week.miles / runningWeeklyScaleMax) * 100}%` }}
                      />
                    </span>
                    <span className="weekly-mileage-label">{week.label}</span>
                  </button>
                );
              })}
              {runningWeeklyAverage !== null ? (
                <div className="weekly-mileage-average-layer" aria-hidden="true">
                  <div
                    className="weekly-mileage-average-line"
                    style={{ bottom: `${(runningWeeklyAverage / runningWeeklyScaleMax) * 100}%` }}
                  />
                </div>
              ) : null}
            </div>
            <div className="cardio-weekly-strip-legend">
              {runningWeeklyAverage !== null ? (
                <span>
                  <i className="weekly-mileage-average-swatch" /> Avg {runningWeeklyAverage.toFixed(1)} mi/wk
                </span>
              ) : null}
              <span>
                <i className="weekly-mileage-current-swatch" /> This week so far
              </span>
            </div>

            <div id="weekly-mileage-detail" className="weekly-mileage-detail">
              {selectedWeek ? (
                <>
                  <div className="weekly-mileage-detail-head">
                    <strong>
                      {formatShortDate(selectedWeek.weekStart)} – {formatShortDate(selectedWeek.weekEnd)}
                    </strong>
                    <span>
                      {selectedWeek.miles.toFixed(1)} mi · {selectedWeek.runs.length}{" "}
                      {selectedWeek.runs.length === 1 ? "run" : "runs"}
                    </span>
                  </div>
                  {selectedWeek.runs.length > 0 ? (
                    <ul className="weekly-mileage-runs">
                      {selectedWeek.runs.map((run) => {
                        const details = [
                          run.cardio_run_type ? RUN_TYPE_LABELS[run.cardio_run_type] ?? run.cardio_run_type : null,
                          run.cardio_duration_minutes ? `${run.cardio_duration_minutes} min` : null,
                          formatPace(run.cardio_distance_miles, run.cardio_duration_minutes),
                        ].filter(Boolean);
                        return (
                          <li key={run.id}>
                            <div>
                              <strong>{formatWeekdayDate(toDate(run.date))}</strong>
                              {details.length > 0 ? <span>{details.join(" · ")}</span> : null}
                              {run.notes ? <span>{run.notes}</span> : null}
                            </div>
                            <strong>{run.cardio_distance_miles ? `${run.cardio_distance_miles} mi` : "-"}</strong>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p>No runs logged this week.</p>
                  )}
                </>
              ) : (
                <p>Tap a week to see its runs.</p>
              )}
            </div>
          </div>

          <div style={{ marginTop: "20px", marginBottom: "10px" }}>
            <h3 style={{ marginTop: 0 }}>Monthly Mileage</h3>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={runningMonthlyBuckets} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#333338" />
                <XAxis dataKey="label" stroke="#9fb0c9" fontSize={12} />
                <YAxis stroke="#9fb0c9" fontSize={12} domain={[0, Math.ceil(runningMaxMonthlyMiles * 1.1)]} />
                <Tooltip
                  contentStyle={{ background: "#18181b", border: "1px solid #333338", borderRadius: 8 }}
                  formatter={(value) => [`${Number(value)} mi`, "Miles"]}
                />
                <Bar dataKey="miles" fill="#fb923c" radius={[4, 4, 0, 0]} maxBarSize={56} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <h3>All Runs</h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Date</th>
                  <th>Distance</th>
                  <th>Duration</th>
                  <th>Pace</th>
                  <th>Run Type</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRuns.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.name}</td>
                    <td>{entry.date}</td>
                    <td>{entry.cardio_distance_miles ?? "-"} mi</td>
                    <td>{entry.cardio_duration_minutes ?? "-"} min</td>
                    <td>{formatPace(entry.cardio_distance_miles, entry.cardio_duration_minutes) ?? "-"}</td>
                    <td>{entry.cardio_run_type ? RUN_TYPE_LABELS[entry.cardio_run_type] ?? entry.cardio_run_type : "-"}</td>
                    <td>{entry.notes ?? "-"}</td>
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

          <div style={{ marginTop: "20px", display: "flex", gap: "10px", justifyContent: "center", alignItems: "center" }}>
            <button
              type="button"
              className="ghost"
              onClick={() => setRunningPage(Math.max(0, runningPage - 1))}
              disabled={runningPage === 0}
            >
              ← Previous
            </button>
            <span style={{ margin: "0 10px", fontSize: "0.9rem" }}>
              Page {runningPage + 1} of {totalRunningPages}
            </span>
            <button
              type="button"
              className="ghost"
              onClick={() => setRunningPage(Math.min(totalRunningPages - 1, runningPage + 1))}
              disabled={runningPage >= totalRunningPages - 1}
            >
              Next →
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main>
      <BottomNav view={view} setView={setView} />
      <header className="page-header">
        <h1>Fitness Tracker</h1>
        <p>Track your weight and workouts with a cleaner daily flow.</p>
      </header>

      <section className="summary-grid">
        <article className="summary-card">
          <span>Latest Weight</span>
          <strong>{latestWeight !== null ? `${latestWeight} lbs` : "--"}</strong>
        </article>
        <article className="summary-card">
          <span>Avg Weight This Week</span>
          <strong>{avgWeightThisWeek !== null ? `${avgWeightThisWeek.toFixed(1)} lbs` : "--"}</strong>
        </article>
        <article className="summary-card">
          <span>Workouts This Week</span>
          <strong>{workoutsThisWeek}</strong>
        </article>
        <article className="summary-card">
          <span>Last Split</span>
          <strong>{latestWorkoutSplit ?? "--"}</strong>
        </article>
      </section>

      <div className="layout">
        <section className="section">
          <h2>Weight Tracker</h2>
          <button type="button" className="ghost" onClick={() => setView("all_weights")}>
            View All Weights Table
          </button>
          <form onSubmit={onWeightSubmit} ref={weightFormRef}>
            <label>Name</label>
            <input value={weightForm.name} onChange={(e) => setWeightForm({ ...weightForm, name: e.target.value })} required />
            <label>Date (mm-dd-yyyy)</label>
            <input value={weightForm.date} onChange={(e) => setWeightForm({ ...weightForm, date: e.target.value })} required />
            <label>Weight (lbs)</label>
            <input type="number" step="0.1" value={weightForm.weight} onChange={(e) => setWeightForm({ ...weightForm, weight: e.target.value })} required />
            <button type="submit">{editingWeightId !== null ? "Update Weight" : "Add Weight"}</button>
            {editingWeightId !== null ? (
              <button type="button" className="ghost" onClick={cancelEditWeight}>
                Cancel Edit
              </button>
            ) : null}
          </form>
          {weightError ? <p className="error-text">{weightError}</p> : null}
          {weightSuccess ? <p className="success-text">{weightSuccess}</p> : null}

          <h3 className="recent-heading">
            <button
              type="button"
              className="recent-toggle"
              onClick={() => setShowRecentWeights((v) => !v)}
              aria-expanded={showRecentWeights}
            >
              <span>Recent Weight Entries</span>
              <span className="month-accordion-chevron" aria-hidden="true">{showRecentWeights ? "−" : "+"}</span>
            </button>
          </h3>
          {showRecentWeights
            ? recentWeights.map((entry) => (
                <div className="entry" key={entry.id}>
                  <div className="entry-top">
                    <strong>{entry.name}</strong>
                    <span>{entry.date}</span>
                  </div>
                  <p>{entry.weight} lbs</p>
                  {confirmDeleteWeightId === entry.id ? (
                    <div className="confirm-delete">
                      <span>Delete this entry?</span>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => {
                          void deleteWeight(entry.id);
                        }}
                      >
                        Confirm
                      </button>
                      <button type="button" className="ghost" onClick={() => setConfirmDeleteWeightId(null)}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="entry-actions">
                      <button type="button" className="ghost" onClick={() => editWeight(entry)}>
                        Edit
                      </button>
                      <button type="button" className="danger" onClick={() => setConfirmDeleteWeightId(entry.id)}>
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              ))
            : null}
        </section>

        <section className="section">
          <h2>Workout Tracker</h2>
          <button type="button" className="ghost" onClick={() => setView("all_workouts")}>
            View All Workouts Table
          </button>
          <section className="workout-insights" aria-label="Workout consistency summary">
            <button
              type="button"
              className="workout-insights-header workout-insights-toggle"
              onClick={() => setShowConsistencyInsights((v) => !v)}
              aria-expanded={showConsistencyInsights}
            >
              <div>
                <span className="insights-kicker">Workout Consistency</span>
                <h3 style={{ margin: "6px 0 0" }}>{formatMonthLabel(now)}</h3>
              </div>
              <div className="workout-insight-chip-group">
                <div className="workout-insight-chip">
                  <span>This week</span>
                  <strong>{workoutsThisWeek}</strong>
                </div>
                <span className="month-accordion-chevron">{showConsistencyInsights ? "−" : "+"}</span>
              </div>
            </button>

            {showConsistencyInsights ? (
              <>
                <div className="workout-stats-grid">
                  <article className="workout-stat-card">
                    <span>Workouts This Week</span>
                    <strong>{workoutsThisWeek}</strong>
                  </article>
                  <article className="workout-stat-card">
                    <span>Workouts This Month</span>
                    <strong>{workoutsThisMonth}</strong>
                  </article>
                  <article className="workout-stat-card">
                    <span>Current Streak</span>
                    <strong>{workoutStreaks.currentStreak} days</strong>
                  </article>
                  <article className="workout-stat-card">
                    <span>Longest Streak</span>
                    <strong>{workoutStreaks.longestStreak} days</strong>
                  </article>
                </div>

                {renderMonthCalendar(
                  now,
                  workouts.filter((workout) => {
                    const workoutDate = toDate(workout.date);
                    return workoutDate >= currentMonthStart && workoutDate <= currentMonthEnd;
                  }),
                )}
              </>
            ) : null}
          </section>

          <section className="workout-insights" aria-label="Running summary">
            <button
              type="button"
              className="workout-insights-header workout-insights-toggle"
              onClick={() => setShowRunningInsights((v) => !v)}
              aria-expanded={showRunningInsights}
            >
              <div>
                <span className="insights-kicker">Running</span>
                <h3 style={{ margin: "6px 0 0" }}>This Week</h3>
              </div>
              <div className="workout-insight-chip-group">
                <div className="workout-insight-chip">
                  <span>This week</span>
                  <strong>{runningMilesThisWeek.toFixed(1)} mi</strong>
                </div>
                <span className="month-accordion-chevron">{showRunningInsights ? "−" : "+"}</span>
              </div>
            </button>

            {showRunningInsights ? (
              <>
                <div className="cardio-kpi-grid">
                  <div className="kpi-card">
                    <span>Miles This Week</span>
                    <strong>{runningMilesThisWeek.toFixed(1)}</strong>
                  </div>
                  <div className="kpi-card">
                    <span>Miles This Month</span>
                    <strong>{runningMilesThisMonth.toFixed(1)}</strong>
                  </div>
                  <div className="kpi-card">
                    <span>Longest Run</span>
                    <strong>{runningLongest > 0 ? `${runningLongest.toFixed(1)} mi` : "--"}</strong>
                  </div>
                </div>

                <div className="cardio-weekly-strip">
                  <div className="cardio-weekly-strip-head">
                    <span>Daily Mileage</span>
                    <strong>{formatMonthLabel(now)}, this week</strong>
                  </div>
                  <div className="cardio-weekly-bars">
                    {runningWeekDays.map((day) => (
                      <div className="cardio-day" key={day.label}>
                        <span className="cardio-day-label">{day.label}</span>
                        <div className="cardio-day-bar-track">
                          <div
                            className="cardio-day-bar-fill"
                            style={{ height: `${(day.miles / runningMaxDayMiles) * 100}%` }}
                          />
                        </div>
                        <span className="cardio-day-meta">{day.miles > 0 ? day.miles.toFixed(1) : "-"}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : null}
          </section>

          <form onSubmit={onWorkoutSubmit} ref={workoutFormRef}>
            <label>Name</label>
            <input value={workoutForm.name} onChange={(e) => setWorkoutForm({ ...workoutForm, name: e.target.value })} required />
            <label>Date (mm-dd-yyyy)</label>
            <input value={workoutForm.date} onChange={(e) => setWorkoutForm({ ...workoutForm, date: e.target.value })} required />

            <label>What did you log today?</label>
            <div className="log-type-row">
              {([
                ["lift", "Lift"],
                ["cardio", "Cardio"],
                ["both", "Both"],
                ["rest", "Rest"],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`log-type-button${workoutForm.log_type === key ? " active" : ""}`}
                  onClick={() => setWorkoutForm({ ...workoutForm, log_type: key })}
                >
                  {label}
                </button>
              ))}
            </div>

            {workoutForm.log_type === "lift" || workoutForm.log_type === "both" ? (
              <>
                <label>Lift Split</label>
                <select value={workoutForm.lift_split} onChange={(e) => setWorkoutForm({ ...workoutForm, lift_split: e.target.value })}>
                  <option value="push">Push</option>
                  <option value="pull">Pull</option>
                  <option value="legs">Legs</option>
                  <option value="shoulders">Shoulders</option>
                  <option value="arms">Arms</option>
                  <option value="full_body">Full Body</option>
                  <option value="other">Other</option>
                </select>
                <label>Secondary Muscle Group</label>
                <select value={workoutForm.secondary_muscle_group ?? ""} onChange={(e) => setWorkoutForm({ ...workoutForm, secondary_muscle_group: e.target.value })}>
                  <option value="">None</option>
                  <option value="push">Push</option>
                  <option value="pull">Pull</option>
                  <option value="legs">Legs</option>
                  <option value="shoulders">Shoulders</option>
                  <option value="arms">Arms</option>
                  <option value="full_body">Full Body</option>
                  <option value="other">Other</option>
                  <option value="biceps">Biceps</option>
                  <option value="triceps">Triceps</option>
                  <option value="core">Core</option>
                </select>
              </>
            ) : null}

            {workoutForm.log_type === "cardio" || workoutForm.log_type === "both" ? (
              <>
                <label>Cardio Type</label>
                <select value={workoutForm.cardio_type} onChange={(e) => setWorkoutForm({ ...workoutForm, cardio_type: e.target.value })}>
                  <option value="">Select</option>
                  <option value="running">Running</option>
                  <option value="walking">Walking</option>
                  <option value="biking">Biking</option>
                  <option value="swimming">Swimming</option>
                  <option value="sports">Sports</option>
                  <option value="stair_master">Stair Master</option>
                  <option value="other">Other</option>
                </select>
                <label>Cardio Distance (miles)</label>
                <input type="number" step="0.1" value={workoutForm.cardio_distance_miles} onChange={(e) => setWorkoutForm({ ...workoutForm, cardio_distance_miles: e.target.value })} />
                <label>Cardio Duration (minutes)</label>
                <input type="number" value={workoutForm.cardio_duration_minutes} onChange={(e) => setWorkoutForm({ ...workoutForm, cardio_duration_minutes: e.target.value })} />
                {workoutForm.cardio_type === "running" ? (
                  <>
                    <label>Run Type</label>
                    <select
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
                    {formatPace(Number(workoutForm.cardio_distance_miles) || null, Number(workoutForm.cardio_duration_minutes) || null) ? (
                      <p className="form-hint">
                        Pace: {formatPace(Number(workoutForm.cardio_distance_miles) || null, Number(workoutForm.cardio_duration_minutes) || null)}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}

            <label>Notes (optional)</label>
            <textarea
              placeholder="How did it feel? Weather, shoes, anything worth remembering."
              value={workoutForm.notes}
              onChange={(e) => setWorkoutForm({ ...workoutForm, notes: e.target.value })}
            />

            {workoutForm.log_type === "lift" || workoutForm.log_type === "both" ? (
              <>
                <label>Exercises (optional)</label>
                {draftExercises.length > 0 ? (
                  <ul className="exercise-draft-list">
                    {draftExercises.map((ex, i) => (
                      <li key={i}>
                        <span>
                          {ex.name} — {ex.sets} sets × {ex.reps} reps
                          {ex.weight ? ` @ ${ex.weight} lb` : ""}
                        </span>
                        <button type="button" className="ghost" onClick={() => removeDraftExercise(i)}>
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <button type="button" className="ghost" onClick={() => setShowExerciseFields((v) => !v)}>
                  {showExerciseFields ? "− Hide exercise fields" : "+ Log exercises"}
                </button>
                {showExerciseFields ? (
                  <>
                    <label>Exercise Name</label>
                    <input
                      placeholder="e.g. Bench Press"
                      value={exerciseInput.name}
                      onChange={(e) => setExerciseInput({ ...exerciseInput, name: e.target.value })}
                    />
                    <label>Sets</label>
                    <input
                      type="number"
                      min="1"
                      value={exerciseInput.sets}
                      onChange={(e) => setExerciseInput({ ...exerciseInput, sets: e.target.value })}
                    />
                    <label>Reps</label>
                    <input
                      type="number"
                      min="1"
                      value={exerciseInput.reps}
                      onChange={(e) => setExerciseInput({ ...exerciseInput, reps: e.target.value })}
                    />
                    <label>Weight (lb, optional)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      placeholder="Optional"
                      value={exerciseInput.weight}
                      onChange={(e) => setExerciseInput({ ...exerciseInput, weight: e.target.value })}
                    />
                    <button type="button" className="ghost" onClick={addDraftExercise}>
                      + Add exercise
                    </button>
                  </>
                ) : null}
              </>
            ) : null}

            <button type="submit">{editingWorkoutId !== null ? "Update Workout" : "Add Workout"}</button>
            {editingWorkoutId !== null ? (
              <button type="button" className="ghost" onClick={cancelEditWorkout}>
                Cancel Edit
              </button>
            ) : null}
          </form>
          {workoutError ? <p className="error-text">{workoutError}</p> : null}
          {workoutSuccess ? <p className="success-text">{workoutSuccess}</p> : null}

          <h3 className="recent-heading">
            <button
              type="button"
              className="recent-toggle"
              onClick={() => setShowRecentWorkouts((v) => !v)}
              aria-expanded={showRecentWorkouts}
            >
              <span>Recent Workouts</span>
              <span className="month-accordion-chevron" aria-hidden="true">{showRecentWorkouts ? "−" : "+"}</span>
            </button>
          </h3>
          {showRecentWorkouts
            ? recentWorkouts.map((workout) => (
                <div className="entry" key={workout.id}>
                  <div className="entry-top">
                    <strong>{workout.name}</strong>
                    <span>{workout.date}</span>
                  </div>
                  <p>
                    {workout.lift_split}
                    {workout.secondary_muscle_group ? ` / ${workout.secondary_muscle_group}` : ""}
                  </p>
                  {workout.cardio_done ? (
                    <p className="entry-meta">
                      {workout.cardio_type ?? "cardio"}
                      {workout.cardio_distance_miles ? ` · ${workout.cardio_distance_miles} mi` : ""}
                      {workout.cardio_duration_minutes ? ` · ${workout.cardio_duration_minutes} min` : ""}
                      {isRun(workout) ? (() => {
                        const pace = formatPace(workout.cardio_distance_miles, workout.cardio_duration_minutes);
                        return pace ? ` · ${pace}` : "";
                      })() : ""}
                      {workout.cardio_run_type ? ` · ${RUN_TYPE_LABELS[workout.cardio_run_type] ?? workout.cardio_run_type}` : ""}
                    </p>
                  ) : null}
                  {workout.notes ? <p className="entry-notes">{workout.notes}</p> : null}
                  {workout.exercises.length > 0 ? (
                    <details className="exercise-summary">
                      <summary>{workout.exercises.length} exercise{workout.exercises.length > 1 ? "s" : ""}</summary>
                      <ul>
                        {workout.exercises.map((exercise) => (
                          <li key={exercise.id}>{formatExerciseSummary(exercise)}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  {confirmDeleteWorkoutId === workout.id ? (
                    <div className="confirm-delete">
                      <span>Delete this entry?</span>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => {
                          void deleteWorkout(workout.id);
                        }}
                      >
                        Confirm
                      </button>
                      <button type="button" className="ghost" onClick={() => setConfirmDeleteWorkoutId(null)}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="entry-actions">
                      <button type="button" className="ghost" onClick={() => editWorkout(workout)}>
                        Edit
                      </button>
                      <button type="button" className="danger" onClick={() => setConfirmDeleteWorkoutId(workout.id)}>
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              ))
            : null}
        </section>
      </div>
    </main>
  );
}

export default App;
