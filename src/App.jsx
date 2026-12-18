import Kindle, {
  KindleToast,
  KindleCheer,
  KindleCreated,
  KindleWarrior,
  KindleThinking,
  KindleStreak,
  KINDLE_MOODS,
  pickPose,
  pickStreakScene,
} from "./Kindle.jsx";
import { BADGE_CATALOG, BadgeCollection, BadgeUnlock } from "../scripts/Badges.jsx";
import StreakWeekProgress from "./StreakWeekProgress.jsx";
import { ChallengeCard, ChallengeScreen } from "./Challenge.jsx";
import NudgeButton from "./NudgeButton.jsx";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BarChart3,
  TrendingUp,
  Bell,
  CalendarDays,
  Check,
  CheckSquare2,
  Clock3,
  Heart,
  Laptop,
  Smartphone,
  Tablet,
  Download,
  Flame,
  House,
  LogOut,
  Menu,
  Minimize2,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  CornerUpLeft,
  Moon,
  Repeat,
  Search,
  Send,
  Settings,
  Share,
  Sun,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  UserRound,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Flag,
  Shield,
  Smile,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from "lucide-react";
import { createSupabaseApi, createSupabaseLive } from "./supabaseApi.js";
import { createSupabaseAuthClient } from "./supabaseAuth.js";
import { capturePageview, setAnalyticsConsent } from "./analytics.js";
import { shareProgressCard, socialShareUrl } from "./share.js";
import { emojiGroups } from "./emoji.js";

const GrowthPage = React.lazy(() => import("./Growth.jsx"));
const WeeklyPage = React.lazy(() =>
  import("./weekly.jsx").then((module) => ({ default: module.WeeklyPage })),
);
const CircleWeeklyPanel = React.lazy(() =>
  import("./weekly.jsx").then((module) => ({ default: module.CircleWeeklyPanel })),
);

//#region Shared helpers and UI
const ClockContext = createContext(Date.now());

function ClockProvider({ children }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <ClockContext.Provider value={tick}>{children}</ClockContext.Provider>;
}

function useClock() {
  return useContext(ClockContext);
}

const categories = [
  "Personal",
  "Work",
  "Learning",
  "Building",
  "Creative work",
  "Spiritual",
  "Health",
  "Fitness",
  "Relationships",
  "Family",
  "Finance",
  "Home & errands",
  "Self-care",
  "Community",
];
// A request can reach the server a moment before the login session is applied to the connection. That is not a real
// error, so these are retried quietly instead of being shown to the person using the app.
function isAuthError(error) {
  return (
    error?.status === 401 ||
    /unauthenticated|not authenticated/i.test(error?.message || "")
  );
}

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be full or blocked */
  }
}

function clearSavedData(userId) {
  try {
    localStorage.removeItem("kinda:boot");
    if (userId) localStorage.removeItem(`kinda:data:${userId}`);
  } catch {
    /* ignore */
  }
}

// The days an unfinished task has been moved away from, so past weekly reports stay honest.
function movedFromFor(task, newDate) {
  const list = task.movedFrom || [];
  if (
    task.done ||
    !task.dueDate ||
    task.dueDate === newDate ||
    list.includes(task.dueDate)
  )
    return list;
  return [...list, task.dueDate];
}

function useStableCallback(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback((...args) => ref.current(...args), []);
}

function categorySlug(name) {
  return String(name || "other")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const pages = [
  { id: "home", label: "Home", icon: House },
  { id: "tasks", label: "My Tasks", icon: CheckSquare2 },
  { id: "badges", label: "Badges", icon: Award },
  { id: "friends", label: "Friends", icon: Users },
  { id: "inbox", label: "Messages", icon: MessageCircle },
  { id: "circles", label: "Circles", icon: Users },
  { id: "activity", label: "Activity", icon: Heart },
  { id: "weekly", label: "Weekly", icon: BarChart3 },
  { id: "growth", label: "Growth", icon: TrendingUp },
  { id: "profile", label: "Profile", icon: UserRound },
  { id: "settings", label: "Settings", icon: Settings },
];
const avatarColorKeys = [
  "terracotta",
  "sand",
  "rose",
  "olive",
  "sky",
  "plum",
  "teal",
  "gold",
];
const avatarEmojis = [
  "🦊",
  "🐼",
  "🐯",
  "🦁",
  "🐸",
  "🐙",
  "🦄",
  "🐉",
  "🐧",
  "🦉",
  "🐢",
  "🐨",
  "🐰",
  "🐻",
  "🦋",
  "🐬",
  "👻",
  "👽",
  "🤖",
  "🌙",
  "⭐",
  "🔥",
  "🌸",
  "🍄",
];
const photoOne =
  "https://images.unsplash.com/photo-1521737711867-e3b97375f902?auto=format&fit=crop&w=1200&q=85";
const photoTwo =
  "https://images.unsplash.com/photo-1528605248644-14dd04022da1?auto=format&fit=crop&w=1000&q=85";

function localDate(value = new Date()) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// A task belongs to the day it is due, or the day it was created when it has no due date.
function taskDay(task) {
  return task.dueDate || localDate(task.createdAt || Date.now());
}

function dayLabel(value) {
  if (!value) return "No due date";
  const date = new Date(`${value}T12:00:00`);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (localDate(date) === localDate(today)) return "Today";
  if (localDate(date) === localDate(tomorrow)) return "Tomorrow";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
  }).format(date);
}

function taskDueHeading(value) {
  const date = new Date(`${value}T12:00:00`);
  const weekday = new Intl.DateTimeFormat("en", { weekday: "long" }).format(date);
  const label = dayLabel(value);
  return label === "Tomorrow" ? `Tomorrow · ${weekday}` : `${weekday}, ${label}`;
}

function initials(name) {
  return (name || "You")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function formatTime(totalSeconds) {
  const seconds = Math.max(0, totalSeconds);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function dateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

// Bump this key whenever the in-app release banner introduces a new update.
const WHATS_NEW_VERSION = "2026-12-03-social-messaging";
const PRODUCT_TOUR_VERSION = "guided-v2-interactive";
const whatsNew = [
  [
    "✦",
    "Your privacy, more clearly explained",
    "Read Kinda’s Terms, Privacy Notice, and Community Rules. Choose whether optional analytics are enabled, and see what the choice means before you decide.",
  ],
  [
    "ðŸ‘‹",
    "A clearer signup agreement",
    "New accounts confirm the Terms, Privacy Notice, and age requirements before continuing.",
  ],
  [
    "ðŸ“",
    "A legal and privacy center",
    "Find data controls, safety guidance, and privacy choices in one place.",
  ],
  [
    "📣",
    "Assign a task to the whole circle",
    "Circle owners can give everyone the same task and see who has finished it.",
  ],
  [
    "🔥",
    "Streaks need 2 completed tasks",
    "Complete at least 2 tasks each day. If you plan more than 2, complete at least half for the day to count.",
  ],
  [
    "😊",
    "Emojis in chat",
    "Tap the smiley beside the message box to add emojis, with your recent ones saved.",
  ],
  [
    "🏷️",
    "More categories",
    "Spiritual, Work, Fitness, Finance, Family, Self-care and more.",
  ],
  [
    "⚡",
    "Instant updates",
    "Adding, completing and moving tasks now respond immediately.",
  ],
  [
    "🎨",
    "A calmer, cleaner look",
    "Simpler lists, a dedicated focus mode and clearer navigation.",
  ],
];
const productTourSteps = [
  {
    selector: '[data-tour="home-new-task"]',
    title: "Let’s add your first task",
    text: "Click the highlighted button to open the task form.",
    action: "click",
  },
  {
    selector: '[data-tour="task-title"]',
    title: "Name one small thing",
    text: "Type a task you want to do. The pointer will move when you’re ready to save it.",
    action: "type",
  },
  {
    selector: '[data-tour="task-save"]',
    title: "Save it to your plan",
    text: "Click Add task. Kinda will save it and then show you where to get help planning.",
    action: "click",
  },
  {
    selector: '[data-tour="growth-nav"]',
    title: "Open Growth",
    text: "Click Growth to meet Kinda Intelligence and get a next step based on your goal.",
    action: "click",
  },
  {
    selector: '[data-tour="growth-coach"] .growth-coach-form',
    title: "Try Ask Kinda",
    text: "Ask what to focus on. Kinda can suggest a step and let you add it to your tasks.",
    action: "ask",
  },
];

const pushSupported =
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  Boolean(import.meta.env.VITE_VAPID_PUBLIC_KEY);
const googleSignInEnabled = true;

function urlBase64ToUint8Array(base64) {
  const padded = `${base64}${"=".repeat((4 - (base64.length % 4)) % 4)}`
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  return Uint8Array.from(window.atob(padded), (char) => char.charCodeAt(0));
}

function subscriptionBody(subscription) {
  const json = subscription.toJSON();
  return {
    endpoint: json.endpoint,
    p256dh: json.keys?.p256dh || "",
    auth: json.keys?.auth || "",
  };
}

const accents = [
  ["terracotta", "Terracotta", "#c25a2c"],
  ["plum", "Plum", "#8447a0"],
  ["teal", "Teal", "#25796f"],
  ["sky", "Sky", "#2f6fae"],
  ["olive", "Olive", "#66782c"],
  ["rose", "Rose", "#c24468"],
];

const LEGAL_VERSION = "2026-12-03";

function formatMinutes(total) {
  const minutes = Math.max(0, Math.round(Number(total) || 0));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 12
    ? "Good morning"
    : hour < 18
      ? "Good afternoon"
      : "Good evening";
}

function dueLabel(task, nowMs) {
  const today = localDate();
  const day = taskDay(task);
  if (task.done) return { text: dayLabel(task.dueDate), tone: "" };
  const gap = Math.round((Date.parse(day) - Date.parse(today)) / 86400000);
  if (gap < 0) return { text: `Overdue · ${-gap}d`, tone: "late" };
  if (gap === 0) {
    if (task.reminderTime) {
      const [hours, minutes] = task.reminderTime.split(":").map(Number);
      const now = new Date(nowMs);
      const diff =
        hours * 60 + minutes - (now.getHours() * 60 + now.getMinutes());
      if (diff > 0)
        return {
          text:
            diff < 60
              ? `In ${diff}m`
              : `In ${Math.floor(diff / 60)}h${diff % 60 ? ` ${diff % 60}m` : ""}`,
          tone: diff < 60 ? "soon" : "",
        };
      return { text: `Was due ${task.reminderTime}`, tone: "late" };
    }
    return { text: "Today", tone: "" };
  }
  return { text: gap === 1 ? "Tomorrow" : `In ${gap} days`, tone: "" };
}

function CountUp({ value }) {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  useEffect(() => {
    const from = fromRef.current;
    if (from === value) return undefined;
    const startedAt = performance.now();
    let frame;
    const step = (now) => {
      const progress = Math.min(1, (now - startedAt) / 650);
      const eased = 1 - Math.pow(1 - progress, 3);
      setShown(Math.round(from + (value - from) * eased));
      if (progress < 1) frame = requestAnimationFrame(step);
      else fromRef.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown}</>;
}

function ProgressRing({ percent, size = 76, stroke = 7, children }) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className="progress-ring" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
      >
        <circle
          className="ring-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={stroke}
          fill="none"
        />
        <circle
          className="ring-value"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={
            circumference * (1 - Math.min(100, Math.max(0, percent)) / 100)
          }
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="ring-label">{children}</span>
    </span>
  );
}

function SkeletonList({ rows = 3 }) {
  return (
    <div className="skeleton-list" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div className="skeleton-row" key={index}>
          <span className="skeleton skeleton-dot" />
          <div>
            <span className="skeleton skeleton-line" />
            <span className="skeleton skeleton-line short" />
          </div>
        </div>
      ))}
    </div>
  );
}

function FocusWheelColumn({ label, value, count, onChange }) {
  const wheelRef = useRef(null);
  const timerRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useLayoutEffect(() => {
    if (wheelRef.current) wheelRef.current.scrollTop = value * 40;
  }, [value]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  function handleScroll() {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const node = wheelRef.current;
      if (!node) return;
      const nextValue = Math.max(0, Math.min(count - 1, Math.round(node.scrollTop / 40)));
      onChangeRef.current(nextValue);
      node.scrollTo({ top: nextValue * 40, behavior: "smooth" });
    }, 90);
  }

  function choose(valueToChoose) {
    if (wheelRef.current) wheelRef.current.scrollTo({ top: valueToChoose * 40, behavior: "smooth" });
    onChange(valueToChoose);
  }

  function handleKeyDown(event) {
    let nextValue = value;
    if (event.key === "ArrowUp") nextValue -= 1;
    else if (event.key === "ArrowDown") nextValue += 1;
    else if (event.key === "PageUp") nextValue -= 5;
    else if (event.key === "PageDown") nextValue += 5;
    else if (event.key === "Home") nextValue = 0;
    else if (event.key === "End") nextValue = count - 1;
    else return;
    event.preventDefault();
    choose(Math.max(0, Math.min(count - 1, nextValue)));
  }

  return (
    <div className="focus-wheel-column">
      <span className="focus-wheel-label">{label}</span>
      <div className="focus-wheel-window">
        <div className="focus-wheel-list" role="listbox" aria-label={label} aria-activedescendant={`${label.toLowerCase()}-option-${value}`} tabIndex={0} ref={wheelRef} onScroll={handleScroll} onKeyDown={handleKeyDown}>
          <span className="focus-wheel-spacer" aria-hidden="true" />
          {Array.from({ length: count }, (_, index) => (
            <button className={`focus-wheel-option${index === value ? " selected" : ""}`} id={`${label.toLowerCase()}-option-${index}`} type="button" role="option" aria-selected={index === value} key={index} onClick={() => choose(index)}>
              {String(index).padStart(2, "0")}
            </button>
          ))}
          <span className="focus-wheel-spacer" aria-hidden="true" />
        </div>
        <span className="focus-wheel-selection" aria-hidden="true" />
      </div>
    </div>
  );
}

function FocusTimeField({ defaultValue = 25 }) {
  const initialValue = Math.max(1, Math.min(1440, Math.round(Number(defaultValue) || 25)));
  const [hours, setHours] = useState(Math.floor(initialValue / 60));
  const [minutes, setMinutes] = useState(initialValue % 60);
  const value = hours * 60 + minutes;

  function setDuration(total) {
    const safeTotal = Math.max(1, Math.min(1440, total));
    setHours(Math.floor(safeTotal / 60));
    setMinutes(safeTotal % 60);
  }

  useEffect(() => {
    const nextValue = Math.max(1, Math.min(1440, Math.round(Number(defaultValue) || 25)));
    setHours(Math.floor(nextValue / 60));
    setMinutes(nextValue % 60);
  }, [defaultValue]);

  return (
    <div className="focus-time-field">
      <div className="focus-time-heading"><span>Focus time</span><strong>{formatMinutes(value)}</strong></div>
      <input name="targetMinutes" type="hidden" value={value} />
      <div className="focus-wheel-picker" aria-label="Select focus duration">
        <FocusWheelColumn label="Hours" value={hours} count={25} onChange={(nextHours) => setDuration(nextHours * 60 + minutes)} />
        <span className="focus-wheel-unit" aria-hidden="true">h</span>
        <FocusWheelColumn label="Minutes" value={minutes} count={60} onChange={(nextMinutes) => setDuration(hours * 60 + nextMinutes)} />
        <span className="focus-wheel-unit" aria-hidden="true">m</span>
      </div>
      <div className="chip-row" aria-label="Popular focus times">
        {[15, 25, 45, 60, 90, 120].map((preset) => (
          <button type="button" key={preset} className={`chip ${value === preset ? "selected" : ""}`} aria-pressed={value === preset} onClick={() => setDuration(preset)}>
            {formatMinutes(preset)}
          </button>
        ))}
      </div>
    </div>
  );
}

function renderMessageContent(text, members, userId) {
  const names = members
    .filter((member) => member.name)
    .map((member) => member.name)
    .sort((a, b) => b.length - a.length);
  if (!names.length || !text.includes("@")) return text;
  const pattern = new RegExp(
    `(@(?:${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}))`,
    "g",
  );
  return text.split(pattern).map((part, index) => {
    if (!part.startsWith("@")) return part;
    const member = members.find((item) => `@${item.name}` === part);
    return (
      <span
        key={index}
        className={`mention ${member?.id === userId ? "mention-me" : ""}`}
      >
        {part}
      </span>
    );
  });
}

let soundEffectsPreferenceOverride = null;

function soundEffectsEnabled() {
  if (soundEffectsPreferenceOverride !== null)
    return soundEffectsPreferenceOverride;
  try {
    return localStorage.getItem("kinda:sound-effects") !== "off";
  } catch {
    return true;
  }
}

function InAppBanner({ banner, onOpen, onClose }) {
  return (
    <div className="in-app-banner" role="status" key={banner.id}>
      <button className="banner-main" onClick={onOpen}>
        {banner.avatarName ? (
          <Avatar name={banner.avatarName} avatar={banner.avatar} />
        ) : (
          <span className="banner-icon">
            <Bell size={15} />
          </span>
        )}
        <span>
          <b>{banner.title}</b>
          <small>{banner.body}</small>
        </span>
      </button>
      <button
        className="icon-quiet"
        onClick={onClose}
        aria-label="Dismiss notification"
      >
        <X size={14} />
      </button>
    </div>
  );
}

function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger,
  busy = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal title={title} onClose={onCancel}>
      <div className="confirm-body">{children}</div>
      <div className="reminder-actions">
        <button
          className={`button button-secondary ${danger ? "danger-button" : ""}`}
          onClick={onConfirm}
          disabled={busy}
        >
          {confirmLabel}
        </button>
        <button className="button button-primary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}

function OnboardingCard({ steps, onDismiss }) {
  const doneCount = steps.filter((step) => step.done).length;
  return (
    <section className="onboarding-card" aria-label="Getting started">
      <div className="onboarding-head">
        <div>
          <p className="eyebrow">START SMALL</p>
          <b>
            {doneCount} of {steps.length} done
          </b>
        </div>
        <button
          className="icon-quiet"
          onClick={onDismiss}
          aria-label="Hide getting started"
        >
          <X size={15} />
        </button>
      </div>
      <div className="summary-progress">
        <span style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      {steps.map((step) => (
        <div
          className={`onboarding-step ${step.done ? "done" : ""}`}
          key={step.id}
        >
          <span className="onboarding-check">
            {step.done && <Check size={12} />}
          </span>
          <span>{step.label}</span>
          {!step.done && (
            <button className="text-link" onClick={step.action}>
              {step.cta}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

function FocusMode({ task, onClose, onToggle, onDone, onExtend }) {
  const tick = useClock();
  const elapsed =
    task.elapsedSeconds +
    (task.timerStartedAt
      ? Math.max(0, Math.floor((tick - Date.parse(task.timerStartedAt)) / 1000))
      : 0);
  const total = task.targetMinutes * 60;
  const remaining = Math.max(0, total - elapsed);
  const running = Boolean(task.timerStartedAt);
  const chimed = useRef(false);
  useEffect(() => {
    if (remaining === 0 && !chimed.current) {
      chimed.current = true;
      playChime();
    }
    if (remaining > 0) chimed.current = false;
  }, [remaining]);
  const percent = total ? Math.min(100, (elapsed / total) * 100) : 0;
  return (
    <div
      className={`focus-mode ${running ? "running" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Focus mode"
    >
      <button
        className="focus-minimize icon-quiet"
        onClick={onClose}
        aria-label="Minimize focus mode"
      >
        <Minimize2 size={18} />
      </button>
      <p className="eyebrow">
        {remaining === 0 ? "TIME’S UP" : running ? "FOCUSING" : "PAUSED"}
      </p>
      <ProgressRing percent={percent} size={280} stroke={9}>
        <span className="focus-time">{formatTime(remaining)}</span>
        <small>{formatMinutes(task.targetMinutes)} session</small>
      </ProgressRing>
      <h2>{task.title}</h2>
      <div className="focus-actions">
        {remaining > 0 && (
          <button className="button button-primary" onClick={onToggle}>
            {running ? (
              <>
                <Pause size={15} /> Pause
              </>
            ) : (
              <>
                <Play size={15} /> Resume
              </>
            )}
          </button>
        )}
        <button className="button button-secondary" onClick={() => onExtend(5)}>
          <Plus size={15} /> 5 min
        </button>
        <button className="button button-secondary" onClick={onDone}>
          <Check size={15} /> Done
        </button>
      </div>
    </div>
  );
}

const kindleVoiceBase = "/Kindle%20voice/";
const WEEK_COMPLETE_SOUND_FILE = "Streak week complete sound.mp3";
const kindleVoiceFiles = {
  thumbs: "Nailed it.mp3",
  peace: "peace out task.mp3",
  dab: "too easy.mp3",
  pump: "Yes let's go.mp3",
  flex: "Strong work.mp3",
  spin: "Whoa, look at you go.mp3",
  salute: "Task complete, boss.mp3",
  clap: "Bravo bravo.mp3",
  shimmy: "Do the done dance.mp3",
  wave: "Strong work.mp3",
  taskAdded: "Task added! you've got this.mp3",
  oneLeft: "Just one left you've got this.mp3",
};

const kindleAudioElements = new Map();
let activeKindlePlayback = null;

function stopKindlePlayback() {
  if (!activeKindlePlayback) return;
  const playback = activeKindlePlayback;
  window.clearTimeout(playback.voiceTimer);
  playback.sound.pause();
  playback.voice?.pause();
  activeKindlePlayback = null;
}

function getKindleAudio(file) {
  let audio = kindleAudioElements.get(file);
  if (!audio) {
    audio = new Audio(
      `${kindleVoiceBase}${encodeURIComponent(file)}`,
    );
    audio.preload = "auto";
    kindleAudioElements.set(file, audio);
    audio.load();
  }
  return audio;
}

function preloadKindleSound() {
  getKindleAudio("sound.mp3");
  getKindleAudio(WEEK_COMPLETE_SOUND_FILE);
  const preloadVoices = () => {
    [...new Set(Object.values(kindleVoiceFiles))].forEach(getKindleAudio);
  };
  if ("requestIdleCallback" in window) {
    const idleId = window.requestIdleCallback(preloadVoices, { timeout: 3000 });
    return () => window.cancelIdleCallback(idleId);
  }
  const timer = window.setTimeout(preloadVoices, 1200);
  return () => window.clearTimeout(timer);
}

function playKindleMoment(voiceKey, soundFile = "sound.mp3") {
  if (!soundEffectsEnabled()) return;
  try {
    if (activeKindlePlayback) {
      window.clearTimeout(activeKindlePlayback.voiceTimer);
      activeKindlePlayback.sound.pause();
      activeKindlePlayback.voice?.pause();
    }
    const sound = getKindleAudio(soundFile);
    sound.volume = 0.85;
    const voice = voiceKey ? getKindleAudio(kindleVoiceFiles[voiceKey]) : null;
    const playback = { sound, voice, voiceTimer: null, voiceStarted: false };
    activeKindlePlayback = playback;
    const startVoice = () => {
      if (playback.voiceStarted || !voiceKey || activeKindlePlayback !== playback) return;
      playback.voiceStarted = true;
      window.clearTimeout(playback.voiceTimer);
      voice.currentTime = 0;
      voice.onended = () => {
        if (activeKindlePlayback === playback) activeKindlePlayback = null;
      };
      voice.onerror = () => {
        if (activeKindlePlayback === playback) activeKindlePlayback = null;
      };
      voice.play().catch(() => {
        if (activeKindlePlayback === playback) activeKindlePlayback = null;
      });
    };
    const scheduleVoice = () => {
      if (!Number.isFinite(sound.duration) || sound.duration <= 0) return;
      const delay = Math.max(0, sound.duration - sound.currentTime - 0.3);
      window.clearTimeout(playback.voiceTimer);
      playback.voiceTimer = window.setTimeout(startVoice, delay * 1000);
    };
    sound.onloadedmetadata = scheduleVoice;
    sound.ontimeupdate = scheduleVoice;
    sound.onended = voiceKey ? startVoice : () => {
      if (activeKindlePlayback === playback) activeKindlePlayback = null;
    };
    sound.onerror = voiceKey ? startVoice : () => {
      if (activeKindlePlayback === playback) activeKindlePlayback = null;
    };
    sound.currentTime = 0;
    sound.play().catch(startVoice);
    scheduleVoice();
  } catch {
    /* Audio is optional; never block task actions. */
  }
}

function playKindleWeekComplete() {
  playKindleMoment(null, WEEK_COMPLETE_SOUND_FILE);
}

function playChime() {
  playKindleMoment(null);
}

function voiceForPose(pose) {
  return kindleVoiceFiles[pose] ? pose : "flex";
}

function ReminderDialog({ reminder, onDismiss, onDone }) {
  return (
    <Modal
      title="Reminder"
      subtitle={
        reminder.reminderTime ? `Set for ${reminder.reminderTime}` : "It’s time"
      }
      onClose={onDismiss}
    >
      <div className="reminder-body">
        <span className="reminder-bell">
          <Bell size={22} />
        </span>
        <h3>{reminder.title}</h3>
        {reminder.description && <p>{reminder.description}</p>}
      </div>
      <div className="reminder-actions">
        <button className="button button-primary" onClick={onDone}>
          <Check size={15} /> Mark done
        </button>
        <button className="button button-secondary" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </Modal>
  );
}

function KindaLoader({ message = "Getting things ready…" }) {
  return (
    <div className="kinda-loader" role="status" aria-label="Loading Kinda">
      <div className="kinda-loader-word" aria-hidden="true">
        {"kinda".split("").map((letter, index) => (
          <i key={index} style={{ "--i": index }}>
            {letter}
          </i>
        ))}
        <i className="kinda-loader-dot" style={{ "--i": 5 }}>
          .
        </i>
      </div>
      {message && <p>{message}</p>}
    </div>
  );
}

function useInstall() {
  const [deferred, setDeferred] = useState(
    () => window.__kindaInstallPrompt || null,
  );
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const onReady = () => setDeferred(window.__kindaInstallPrompt || null);
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener("kinda:install", onReady);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("kinda:install", onReady);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  const userAgent = navigator.userAgent;
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const isIOS =
    /iphone|ipad|ipod/i.test(userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const iosSafari = isIOS && !/crios|fxios|edgios/i.test(userAgent);
  async function install() {
    if (!deferred) return;
    deferred.prompt();
    try {
      await deferred.userChoice;
    } catch {
      /* ignore */
    }
    window.__kindaInstallPrompt = null;
    setDeferred(null);
  }
  return {
    canPrompt: Boolean(deferred),
    install,
    standalone: standalone || installed,
    isIOS,
    iosSafari,
  };
}

function InstallCard({ variant = "banner" }) {
  const { canPrompt, install, standalone, isIOS, iosSafari } = useInstall();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return (
        Date.now() -
          Number(localStorage.getItem("kinda:install-dismissed") || 0) <
        7 * 24 * 60 * 60 * 1000
      );
    } catch {
      return false;
    }
  });
  const instructions = isIOS ? (
    iosSafari ? (
      <>
        Tap <Share size={13} /> Share, then <b>Add to Home Screen</b>.
      </>
    ) : (
      <>
        Open this page in <b>Safari</b>, then tap Share and{" "}
        <b>Add to Home Screen</b>.
      </>
    )
  ) : (
    "Open your browser menu and choose Install app or Add to Home Screen."
  );
  if (variant === "row") {
    return (
      <div className="settings-row">
        <span>
          <b>Install Kinda</b>
          <small>
            {standalone
              ? "Kinda is installed on this device."
              : canPrompt
                ? "Add Kinda to your home screen for a full-screen app."
                : instructions}
          </small>
        </span>
        {standalone ? (
          <span>Installed</span>
        ) : (
          canPrompt && (
            <button
              className="button button-secondary small-button"
              onClick={install}
            >
              <Download size={13} /> Install
            </button>
          )
        )}
      </div>
    );
  }
  if (standalone || dismissed || (!canPrompt && !isIOS)) return null;
  return (
    <section className="install-card" role="region" aria-label="Install Kinda">
      <span className="install-icon">
        <Download size={17} />
      </span>
      <div>
        <b>Get Kinda on your phone</b>
        <p>
          {canPrompt
            ? "Install it for a full-screen app, faster loading and notifications."
            : instructions}
        </p>
      </div>
      {canPrompt && (
        <button
          className="button button-primary small-button"
          onClick={install}
        >
          Install
        </button>
      )}
      <button
        className="icon-quiet"
        aria-label="Dismiss"
        onClick={() => {
          try {
            localStorage.setItem("kinda:install-dismissed", String(Date.now()));
          } catch {
            /* ignore */
          }
          setDismissed(true);
        }}
      >
        <X size={15} />
      </button>
    </section>
  );
}

function WhatsNewBanner({ onClose, onTry }) {
  const title = "More ways to show up for your people";
  const text = "Explore direct and circle chats, find friends, and see how a shared task keeps your friendship streak going.";
  return (
    <aside className="release-banner" aria-label="New in Kinda" aria-live="polite">
      <span className="release-banner-mark" aria-hidden="true"><MessageCircle size={20} /></span>
      <div className="release-banner-copy">
        <small>NEW IN KINDA</small>
        <b>{title}</b>
        <p>{text}</p>
      </div>
      <button className="button button-primary small-button" type="button" onClick={onTry}>
        Take a tour <ArrowRight size={15} />
      </button>
      <button className="icon-quiet release-banner-close" type="button" onClick={onClose} aria-label="Dismiss update">
        <X size={16} />
      </button>
    </aside>
  );
}

function SocialUpdatesDemo({ onClose }) {
  const [tab, setTab] = useState("direct");
  const [selectedCircle, setSelectedCircle] = useState("");
  const [query, setQuery] = useState("");
  const [invited, setInvited] = useState(false);
  const [checkIns, setCheckIns] = useState(4);
  const [streakCelebrating, setStreakCelebrating] = useState(false);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState([
    { from: "friend", text: "How did your focus session go?" },
    { from: "you", text: "Finished my reading task. Feeling good about it!" },
  ]);
  const people = ["Jennifer", "Sister Esther", "Zik"];
  const matches = people.filter((name) => name.toLowerCase().includes(query.toLowerCase()));
  const sendDemoMessage = (event) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content) return;
    setMessages((current) => [...current, { from: "you", text: content }]);
    setDraft("");
  };

  return (
    <Modal title="A closer look at Messages & Friends" subtitle="Tap through this interactive preview. Messages and streaks are examples; nothing is sent or saved." onClose={onClose} className="social-demo-modal">
      <div className="social-demo-tabs" role="tablist" aria-label="Social feature demo">
        {[["direct", "Direct chat"], ["circles", "Circles"], ["friends", "Friends & streaks"]].map(([id, label]) => <button type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)} key={id}>{label}</button>)}
      </div>
      {tab === "direct" && <section className="social-demo-screen" role="tabpanel">
        <header className="social-demo-chat-head"><span className="social-demo-avatar">J</span><span><b>Jennifer</b><small>Friend</small></span><span className="social-demo-streak"><Flame size={15} /> {checkIns} <small>day streak</small></span></header>
        <div className="social-demo-messages" aria-live="polite">
          <div className={`social-demo-streak-event${streakCelebrating ? " is-celebrating" : ""}`}><Flame size={16} /><span><b>{streakCelebrating ? "Streak extended! You both showed up." : "You both kept your streak!"}</b><small>One completed task each today</small></span></div>
          {messages.map((message, index) => <p className={`social-demo-bubble ${message.from}`} key={`${index}-${message.text}`}>{message.text}</p>)}
        </div>
        <form className="social-demo-compose" onSubmit={sendDemoMessage}><input aria-label="Demo message" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a message..." /><button type="submit" className="button button-primary" aria-label="Send demo message"><Send size={17} /></button></form>
        <button className="social-demo-task" type="button" onClick={() => { setCheckIns((value) => value + 1); setStreakCelebrating(true); window.setTimeout(() => setStreakCelebrating(false), 1400); }}><Check size={15} /> Preview a shared task and streak celebration</button>
      </section>}
      {tab === "circles" && <section className="social-demo-screen" role="tabpanel"><div className="social-demo-circle-layout">
        <nav className="social-demo-circle-list" aria-label="Choose a circle"><b>Your circles</b>{["Sunday check-in", "Study buddies"].map((name) => <button type="button" className={selectedCircle === name ? "selected" : ""} onClick={() => setSelectedCircle(name)} key={name}><Users size={15} />{name}</button>)}</nav>
        <div className="social-demo-circle-content">{selectedCircle ? <><b>{selectedCircle}</b><small>3 friends · Circle chat</small><div className="social-demo-streak-event"><MessageCircle size={16} /><span><b>Circle chat is ready</b><small>Jennifer: Finished my task for today. Anyone else?</small></span></div><p className="social-demo-bubble">Nice work! I just checked in too.</p></> : <div className="social-demo-circle-empty"><Users size={23} /><b>Choose a circle to open its chat</b><small>Your circles list appears first.</small></div>}</div>
      </div></section>}
      {tab === "friends" && <section className="social-demo-screen" role="tabpanel">
        <div className="social-demo-friends-head"><span><small>YOUR PEOPLE</small><b>Friends</b></span><label><Search size={16} /><input aria-label="Search demo friends" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search friends" /></label></div>
        <div className="social-demo-friend-list">{matches.length ? matches.map((name) => <div className="social-demo-friend" key={name}><span className="social-demo-avatar">{name[0]}</span><span><b>{name}</b><small>Friend</small></span><button type="button" className="button button-secondary small-button" onClick={() => setInvited(true)}>{invited ? "Invite sent" : "Start a streak"}</button></div>) : <p className="social-demo-no-results">No friends match that search.</p>}</div>
        <div className="social-demo-streak-note"><Flame size={17} /><span><b>One task keeps it going</b><small>Complete any task each day. Your shared streak appears in chat and grows together.</small></span></div>
        <small className="social-demo-footnote">Example friends and streak. This preview does not contact anyone.</small>
      </section>}
    </Modal>
  );
}

function ProductTour({ stepIndex, onSkip, menuOpen, taskTourSaving }) {
  const [targetRect, setTargetRect] = useState(null);
  const [cardPosition, setCardPosition] = useState(null);
  const cardRef = useRef(null);
  const step = productTourSteps[stepIndex];
  const mobileNavigationStep = stepIndex === 3 && window.innerWidth <= 780;
  const selector = mobileNavigationStep && !menuOpen
    ? '[data-tour="mobile-menu"]'
    : step.selector;
  const stepText = taskTourSaving && stepIndex === 2
    ? "Saving your first task. One moment…"
    : mobileNavigationStep && !menuOpen
      ? "Click the menu button. Then choose Growth from the menu."
      : step.text;

  useLayoutEffect(() => {
    let retryTimer;
    let frame;
    let cancelled = false;
    setTargetRect(null);
    setCardPosition(null);
    const update = () => {
      if (cancelled) return;
      const target = document.querySelector(selector);
      if (!target) {
        retryTimer = window.setTimeout(update, 120);
        return;
      }
      const rect = target.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        target.scrollIntoView({ block: "nearest", behavior: "smooth" });
        retryTimer = window.setTimeout(update, 220);
      }
      setTargetRect({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
    };
    frame = window.requestAnimationFrame(update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(retryTimer);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [selector]);

  useLayoutEffect(() => {
    if (!targetRect || !cardRef.current) {
      setCardPosition(null);
      return;
    }
    const card = cardRef.current.getBoundingClientRect();
    const width = card.width;
    const left = Math.max(16, Math.min(window.innerWidth - width - 16, targetRect.left + targetRect.width / 2 - width / 2));
    const below = targetRect.top + targetRect.height + 18;
    const top = below + card.height <= window.innerHeight - 16
      ? below
      : Math.max(16, targetRect.top - card.height - 18);
    const arrowLeft = Math.max(18, Math.min(width - 18, targetRect.left + targetRect.width / 2 - left));
    setCardPosition({ left, top, arrowLeft, arrow: top > targetRect.top ? "above" : "below" });
  }, [targetRect, stepIndex]);

  useEffect(() => {
    const target = document.querySelector(selector);
    if (target && target.matches("button, input, select, textarea")) {
      target.focus({ preventScroll: true });
    }
  }, [selector]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") onSkip();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onSkip]);

  return createPortal(
    <div className="product-tour-layer">
      {targetRect ? (() => {
        const top = Math.max(0, targetRect.top - 7);
        const left = Math.max(0, targetRect.left - 7);
        const width = Math.min(window.innerWidth - left, targetRect.width + 14);
        const height = Math.min(window.innerHeight - top, targetRect.height + 14);
        return <>
          <div className="product-tour-shade" style={{ top: 0, left: 0, width: "100vw", height: top }} />
          <div className="product-tour-shade" style={{ top, left: 0, width: left, height }} />
          <div className="product-tour-shade" style={{ top, left: left + width, width: window.innerWidth - left - width, height }} />
          <div className="product-tour-shade" style={{ top: top + height, left: 0, width: "100vw", height: window.innerHeight - top - height }} />
          <div className="product-tour-spotlight" style={{ top, left, width, height }} />
        </>;
      })() : <div className="product-tour-shade full" />}
      <section
        ref={cardRef}
        className={`product-tour-card ${cardPosition?.arrow || "centered"}`}
        style={cardPosition ? {
          left: cardPosition.left,
          top: cardPosition.top,
          "--tour-arrow-left": `${cardPosition.arrowLeft}px`,
        } : undefined}
        role="region"
        aria-live="polite"
        aria-label="Guided tour"
        aria-labelledby="product-tour-title"
        aria-describedby="product-tour-copy"
      >
        <div className="product-tour-progress">STEP {stepIndex + 1} OF {productTourSteps.length}</div>
        <h2 id="product-tour-title">{step.title}</h2>
        <p id="product-tour-copy">{stepText}</p>
        <small className="product-tour-instruction">
          {taskTourSaving && stepIndex === 2
            ? "Saving…"
            : step.action === "type"
              ? "Type in the highlighted field to continue."
              : step.action === "ask"
                ? "Ask a question, then click Ask to finish."
                : mobileNavigationStep && !menuOpen
                  ? "Your next pointer appears in the menu."
                  : "Click the highlighted control to continue."}
        </small>
        <div className="product-tour-actions">
          <button className="text-link" type="button" onClick={onSkip}>Skip tour</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

let toastTimeout = 0;

//#endregion Shared helpers and UI
//#region Workspace app and navigation
function WorkspaceApp({ authClient, client }) {
  const api = useMemo(() => {
    const base = createSupabaseApi(client);
    return async (path, options = {}) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await base(path, options);
        } catch (error) {
          if (!isAuthError(error) || attempt >= 3) throw error;
          try {
            await authClient.token();
          } catch {
            /* try again anyway */
          }
          await new Promise((resolve) =>
            window.setTimeout(resolve, [350, 900, 1800][attempt]),
          );
        }
      }
    };
  }, [client, authClient]);
  const live = useMemo(() => createSupabaseLive(client, api), [client, api]);
  const { data: authSession, isPending: authPending } = authClient.useSession();
  const inviteTokenFromUrl =
    window.location.pathname.match(/^\/join\/([A-Za-z0-9_-]{32,})\/?$/)?.[1] ||
    "";
  const cachedBoot = useMemo(() => {
    if (
      inviteTokenFromUrl ||
      /reset-password|[?&]token=/.test(
        window.location.pathname + window.location.search,
      )
    )
      return null;
    const saved = readJson("kinda:boot");
    return saved?.user?.id ? saved : null;
  }, []);
  const bootVerified = useRef(!cachedBoot);
  const [user, setUser] = useState(cachedBoot?.user || null);
  const [screen, setScreen] = useState(
    cachedBoot
      ? "dashboard"
      : inviteTokenFromUrl
        ? "invite"
        : window.location.pathname.includes("reset-password") ||
            new URLSearchParams(window.location.search).has("reset-password") ||
            new URLSearchParams(window.location.search).has("token")
          ? "reset"
          : window.location.hash === "#login"
            ? "login"
            : window.location.hash === "#signup"
              ? "signup"
              : "landing",
  );
  const [inviteToken, setInviteToken] = useState(inviteTokenFromUrl);
  const [invitePreview, setInvitePreview] = useState(null);
  const [inviteError, setInviteError] = useState("");
  const widgetLaunchRequested = useRef(
    new URLSearchParams(window.location.search).get("page") === "tasks",
  );
  const [page, setPage] = useState(() =>
    new URLSearchParams(window.location.search).get("page") === "tasks"
      ? "tasks"
      : "home",
  );
  const [inboxInitialMode, setInboxInitialMode] = useState("direct");
  const [loading, setLoading] = useState(!cachedBoot);
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const legalAcceptanceSync = useRef(false);
  const [tasks, setTasks] = useState([]);
  const serverTasksRef = useRef([]);
  const opsRef = useRef([]);
  const opCounter = useRef(0);
  const taskCompletionRevision = useRef(0);
  const taskCompletionQueue = useRef(new Map());
  const streakCelebrationDate = useRef(null);
  // Server data plus any changes that are still on their way. Pending changes are re-applied on top of every
  // live update, so a task never flickers back to its old state while a request is in flight.
  const renderTasks = useCallback(() => {
    let list = serverTasksRef.current;
    for (const op of opsRef.current) {
      if (op.type === "patch")
        list = list.map((task) =>
          task.id === op.taskId ? { ...task, ...op.patch } : task,
        );
      else if (op.type === "remove")
        list = list.filter((task) => task.id !== op.taskId);
      else if (
        op.type === "create" &&
        !list.some(
          (task) =>
            task.title === op.task.title &&
            Math.abs(task.createdAt - op.task.createdAt) < 8000,
        )
      )
        list = [op.task, ...list];
    }
    setTasks(list);
  }, []);
  const applyServerTasks = useCallback(
    (data) => {
      serverTasksRef.current = data;
      renderTasks();
    },
    [renderTasks],
  );
  const stageOp = useCallback(
    (op) => {
      op.id = ++opCounter.current;
      opsRef.current = [...opsRef.current, op];
      renderTasks();
      return op.id;
    },
    [renderTasks],
  );
  const settleOps = useCallback(
    (ids, serverTask, removedId) => {
      opsRef.current = opsRef.current.filter((op) => !ids.includes(op.id));
      if (serverTask)
        serverTasksRef.current = serverTasksRef.current.some(
          (task) => task.id === serverTask.id,
        )
          ? serverTasksRef.current.map((task) =>
              task.id === serverTask.id ? serverTask : task,
            )
          : [serverTask, ...serverTasksRef.current];
      if (removedId)
        serverTasksRef.current = serverTasksRef.current.filter(
          (task) => task.id !== removedId,
        );
      renderTasks();
    },
    [renderTasks],
  );
  const resetTasks = useCallback(() => {
    serverTasksRef.current = [];
    opsRef.current = [];
    setTasks([]);
  }, []);
  const refreshTasks = useCallback(async () => {
    const latest = await api(`/tasks?tz=${new Date().getTimezoneOffset()}`);
    applyServerTasks(latest);
    setTasksLoaded(true);
    return latest;
  }, [api, applyServerTasks]);
  const [assignments, setAssignments] = useState([]);
  const [assignDialog, setAssignDialog] = useState(false);
  const [assignmentToDelete, setAssignmentToDelete] = useState(null);
  const completeTask = useStableCallback((task, done) =>
    updateTask(task, "complete", { done }),
  );
  const editTask = useStableCallback((task) => setTaskDialog({ task }));
  const timerTask = useStableCallback((task, action) =>
    handleTimer(task, action),
  );
  const removeTask = useStableCallback((task) => deleteTask(task));
  const moveTomorrow = useStableCallback((task) => setMoveTomorrowTarget(task));
  const [friends, setFriends] = useState([]);
  const [directUnreadCount, setDirectUnreadCount] = useState(0);
  const [incomingFriendRequestCount, setIncomingFriendRequestCount] = useState(0);
  const [groups, setGroups] = useState([]);
  const [activeGroup, setActiveGroup] = useState(null);
  const [messagesByGroup, setMessagesByGroup] = useState({});
  const [goalsByGroup, setGoalsByGroup] = useState({});
  const [typingByGroup, setTypingByGroup] = useState({});
  const [nudges, setNudges] = useState([]);
  const [streak, setStreak] = useState(null);
  const [recap, setRecap] = useState(null);
  const [activityLoaded, setActivityLoaded] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [chatDivider, setChatDivider] = useState(null);
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("kinda:theme") || "system";
    } catch {
      return "system";
    }
  });
  const [soundEnabled, setSoundEnabled] = useState(soundEffectsEnabled);
  const updateSoundEnabled = (enabled) => {
    soundEffectsPreferenceOverride = enabled;
    if (!enabled) stopKindlePlayback();
    setSoundEnabled(enabled);
  };
  const [notifPermission, setNotifPermission] = useState(
    typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission,
  );
  const typingSentRef = useRef(0);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [showSocialDemo, setShowSocialDemo] = useState(false);
  const [showProfileSetup, setShowProfileSetup] = useState(false);
  const [productTourStep, setProductTourStep] = useState(-1);
  const [taskTourSaving, setTaskTourSaving] = useState(false);
  const tourInitializedUserRef = useRef(null);
  const [showOnboardingSurvey, setShowOnboardingSurvey] = useState(false);
  const [reminderQueue, setReminderQueue] = useState([]);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [friendsLoaded, setFriendsLoaded] = useState(false);
  const [memberToRemove, setMemberToRemove] = useState(null);
  const [weeklyGroup, setWeeklyGroup] = useState(null);
  const [justDoneId, setJustDoneId] = useState(null);
  const [focusTaskId, setFocusTaskId] = useState(null);
  const [banner, setBanner] = useState(null);
  const [leaveTarget, setLeaveTarget] = useState(null);
  const [moveTomorrowTarget, setMoveTomorrowTarget] = useState(null);
  const [moveTomorrowBusy, setMoveTomorrowBusy] = useState(false);
  const [onboardingHidden, setOnboardingHidden] = useState(() => {
    try {
      return localStorage.getItem("kinda:onboarding-dismissed") === "1";
    } catch {
      return false;
    }
  });
  const [accent, setAccent] = useState(() => {
    try {
      return localStorage.getItem("kinda:accent") || "terracotta";
    } catch {
      return "terracotta";
    }
  });
  const bannerSeen = useRef({});
  const nudgeSeenId = useRef(null);
  const [pushOn, setPushOn] = useState(false);
  const [activity, setActivity] = useState([]);
  const [friendSearch, setFriendSearch] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [friendSearchLoading, setFriendSearchLoading] = useState(false);
  const [profile, setProfile] = useState(cachedBoot?.user || null);
  const [friendProfileLoading, setFriendProfileLoading] = useState(false);
  const friendProfileRequestRef = useRef(0);
  const [taskDialog, setTaskDialog] = useState(null);
  const [warrior, setWarrior] = useState(null);
  const challengeCompletionInFlight = useRef(new Set());
  const challengeCompletionShown = useRef(new Set());
  const challengeApi = {
    get: (groupId) => api(`/groups/${groupId}/challenge?tz=${new Date().getTimezoneOffset()}`),
    create: (groupId, values) =>
      api(`/groups/${groupId}/challenge`, { method: "POST", body: JSON.stringify(values) }),
    join: (groupId, challengeId) =>
      api(`/groups/${groupId}/challenge/join?challengeId=${encodeURIComponent(challengeId)}`, { method: "POST", body: "{}" }),
    leave: (groupId, challengeId) =>
      api(`/groups/${groupId}/challenge/leave?challengeId=${encodeURIComponent(challengeId)}`, { method: "POST", body: "{}" }),
    remove: (groupId, challengeId) =>
      api(`/groups/${groupId}/challenge?challengeId=${encodeURIComponent(challengeId)}`, { method: "DELETE" }),
  };
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== "n" && event.key !== "N") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      const tag = target && target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (target && target.isContentEditable)) return;
      if (document.querySelector("[role=\"dialog\"]")) return;
      event.preventDefault();
      const quick = document.getElementById("quick-add");
      if (quick) quick.focus();
      else setTaskDialog({ task: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Like an app: every page opens at the top, never where the last one was scrolled.
  useEffect(() => {
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
    window.scrollTo({ top: 0 });
    document.querySelector(".main-area")?.scrollTo?.({ top: 0 });
    document.querySelectorAll(".page-content").forEach((el) => el.scrollTo?.({ top: 0 }));
  }, [page]);
  const [friendDialog, setFriendDialog] = useState(false);
  const [circleDialog, setCircleDialog] = useState(false);
  const [inviteLinks, setInviteLinks] = useState({});
  const [profileEditing, setProfileEditing] = useState(false);
  const [chatMobileOpen, setChatMobileOpen] = useState(false);
  const [newMessage, setNewMessage] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const sendingMessageRef = useRef(false);
  const [filter, setFilter] = useState("Today");
  const [toast, setToastRaw] = useState(null);
  // Every message goes through here so it always clears itself, and the
  // "live updates" connection notice (the app already refreshes every minute
  // without it) is never shown.
  const setToast = (message, action = null) => {
    const text = String(message || "");
    window.clearTimeout(toastTimeout);
    if (!text) {
      setToastRaw(null);
      return;
    }
    if (/live updates could not connect/i.test(text)) return;
    setToastRaw({ message: text, action });
    toastTimeout = window.setTimeout(
      () => setToastRaw(null),
      action ? 7000 : 3500,
    );
  };
  const [celebrationType, setCelebrationType] = useState(null);
  const [kindleToast, setKindleToast] = useState(null);
  const [kindleCheer, setKindleCheer] = useState(null);
  const [kindleCreated, setKindleCreated] = useState(null);
  const [celebrationStreak, setCelebrationStreak] = useState(null);
  const [badgeData, setBadgeData] = useState(null);
  const [badgeLoading, setBadgeLoading] = useState(false);
  const [badgeQueue, setBadgeQueue] = useState([]);
  const badgeUserIdRef = useRef(user?.id);
  badgeUserIdRef.current = user?.id;
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return undefined;
    const onServiceWorkerMessage = (event) => {
      const { notification, type } = event.data || {};
      if (type === "kinda-widget-open-tasks") {
        widgetLaunchRequested.current = true;
        setPage("tasks");
        setMenuOpen(false);
        setChatMobileOpen(false);
        return;
      }
      if (type !== "kinda-push" || !notification) return;
      if (notification.kind === "nudge") {
        if (!badgeUserIdRef.current) return;
        setBanner({
          id: notification.nudgeId || `nudge-${Date.now()}`,
          kind: "nudge",
          avatarName: notification.senderName,
          title: notification.title || "Someone just nudged you to do your tasks",
          body: notification.body || "Take a look at your circle task.",
        });
        return;
      }
      if (notification.kind === "streak-risk") {
        setKindleToast({
          key: Date.now(),
          mood: "sleepy",
          title: notification.title,
          text: notification.body,
          duration: 7000,
          variant: "streak-risk",
        });
        return;
      }
      if (notification.kind === "challenge-complete") {
        if (!badgeUserIdRef.current) return;
        const challengeId = String(notification.challengeId || "");
        if (
          challengeId &&
          (challengeCompletionInFlight.current.has(challengeId) ||
            challengeCompletionShown.current.has(challengeId))
        ) return;
        setKindleToast({
          key: Date.now(),
          mood: "proud",
          title: notification.title || "Challenge complete",
          text: notification.body || "You completed every day of your challenge.",
          duration: 7000,
        });
      }
    };
    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage);
    return () => navigator.serviceWorker.removeEventListener(
      "message",
      onServiceWorkerMessage,
    );
  }, []);
  const seenDoneRef = useRef(null);
  const [leaderboardGroupId, setLeaderboardGroupId] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [seen, setSeen] = useState({ chat: {}, activity: null, shared: null });
  const messages = messagesByGroup[activeGroup?.id] || [];
  const sharedTasks = goalsByGroup[activeGroup?.id] || [];
  const incoming = useMemo(() => {
    const chat = {};
    const shared = [];
    Object.entries(messagesByGroup).forEach(([id, list]) => {
      chat[id] = list
        .filter((message) => message.senderId !== user?.id)
        .map((message) => message.createdAt);
    });
    Object.entries(goalsByGroup).forEach(([id, list]) =>
      list.forEach((task) => {
        if (task.ownerId !== user?.id) shared.push(`${id}:${task.id}`);
      }),
    );
    return { chat, shared };
  }, [messagesByGroup, goalsByGroup, user?.id]);
  const groupIds = groups.map((group) => group.id).join(",");
  const groupMemberIds = [
    ...new Set([
      user?.id,
      ...groups.flatMap((group) => group.members.map((member) => member.id)),
    ].filter(Boolean)),
  ].join(",");
  const friendIds = friends.map((friend) => friend.id).join(",");
  const groupRealtimeKey = groups
    .map((group) => `${group.id}:${group.members.map((member) => member.id).sort().join(",")}`)
    .join("|");
  const activeMemberIds = activeGroup?.members.map((member) => member.id).join(",") || "";
  const activityIds = activity.map((item) => item.id).join(",");

  const loadWorkspace = useCallback(async () => {
    const taskRequest = api(`/tasks?tz=${new Date().getTimezoneOffset()}&includeChallengeTasks=1`).then((taskData) => {
      applyServerTasks(taskData);
      setTasksLoaded(true);
    });
    const friendRequest = api("/friends").then((friendData) => {
      setFriends(friendData);
      setFriendsLoaded(true);
    });
    const groupRequest = api("/groups").then((groupData) => {
      setGroups(groupData);
      setGroupsLoaded(true);
      setActiveGroup((current) =>
        groupData.find((group) => group.id === current?.id) ||
        groupData[0] ||
        null,
      );
    });
    await Promise.all([taskRequest, friendRequest, groupRequest]);
  }, [api, applyServerTasks]);

  const loadActivity = useCallback(async () => {
    setActivity(await api("/activity"));
    setActivityLoaded(true);
  }, [api]);

  const loadStreak = useCallback(async () => {
    const value = await api(
      `/streak?tz=${new Date().getTimezoneOffset()}`,
      { cache: "no-store" },
    );
    setStreak(value);
    return value;
  }, [api]);

  const loadBadgeCollection = useCallback(async () => {
    const requestedUserId = user?.id;
    setBadgeLoading(true);
    try {
      const data = await api("/badges/evaluate", {
        method: "POST",
        body: JSON.stringify({ tzOffset: new Date().getTimezoneOffset() }),
      });
      if (badgeUserIdRef.current === requestedUserId) {
        setBadgeData(data);
        const unlocked = (data.newlyUnlocked || [])
          .map((badge) => BADGE_CATALOG.find((item) => item.id === badge.id))
          .filter(Boolean);
        if (unlocked.length) {
          setBadgeQueue((current) => {
            const queuedIds = new Set(current.map((badge) => badge.id));
            return [
              ...current,
              ...unlocked.filter((badge) => !queuedIds.has(badge.id)),
            ];
          });
        }
      }
      return data;
    } finally {
      if (badgeUserIdRef.current === requestedUserId) setBadgeLoading(false);
    }
  }, [api, user?.id]);

  useEffect(() => {
    setBadgeData(null);
    setBadgeQueue([]);
    setBadgeLoading(false);
  }, [user?.id]);

  const syncCircleTask = useCallback((task, remove = false) => {
    if (!task?.id) return;
    const circleIds = remove || !Array.isArray(task.groupIds)
      ? []
      : [...new Set(task.groupIds.map(String))];
    const circleTask = {
      id: task.id,
      ownerId: task.ownerId || user?.id,
      ownerName: task.ownerName || profile?.name || "Member",
      title: task.title,
      category: task.category,
      dueDate: task.dueDate || null,
      createdAt: task.createdAt || Date.now(),
      done: Boolean(task.done),
    };
    setGoalsByGroup((current) => {
      const next = { ...current };
      const allCircleIds = new Set([...Object.keys(current), ...circleIds]);
      for (const circleId of allCircleIds) {
        const list = current[circleId] || [];
        if (!circleIds.includes(circleId)) {
          if (list.some((item) => item.id === task.id)) {
            next[circleId] = list.filter((item) => item.id !== task.id);
          }
          continue;
        }
        const previous = list.find((item) => item.id === task.id);
        const updated = {
          ...previous,
          ...circleTask,
          ownerName: task.ownerName || previous?.ownerName || circleTask.ownerName,
        };
        next[circleId] = [...list.filter((item) => item.id !== task.id), updated]
          .sort((left, right) => right.createdAt - left.createdAt);
      }
      return next;
    });
  }, [profile?.name, user?.id]);

  const refreshCircleGoals = useCallback(async (circleIds) => {
    const ids = [...new Set((circleIds || []).map(String))];
    const results = await Promise.all(ids.map(async (id) => [
      id,
      await api(`/groups/${id}/goals`),
    ]));
    setGoalsByGroup((current) => ({
      ...current,
      ...Object.fromEntries(results),
    }));
  }, [api]);

  useEffect(() => {
    if (
      !user || authPending || !authSession?.user ||
      authSession.user.id !== user.id
    ) return undefined;
    let cancelled = false;
    Promise.all([loadWorkspace(), loadActivity(), loadStreak()]).catch((error) => {
      if (!cancelled && !isAuthError(error)) setToast(error.message);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id, authPending, authSession?.user?.id, loadWorkspace, loadActivity, loadStreak]);

  useEffect(() => {
    if (inviteToken) {
      api(`/invites/${inviteToken}`)
        .then(setInvitePreview)
        .catch((error) => setInviteError(error.message));
    }
  }, [inviteToken, api]);

  useEffect(() => {
    if (authPending) return;
    const account = authSession?.user;
    if (!account) {
      if (user && bootVerified.current) {
        setLoading(false);
        return;
      }
      clearSavedData(user?.id);
      setUser(null);
      setProfile(null);
      resetTasks();
      setFriends([]);
      setGroups([]);
      setActiveGroup(null);
      setMessagesByGroup({});
      setGoalsByGroup({});
      setTypingByGroup({});
      setNudges([]);
      setStreak(null);
      setActivityLoaded(false);
      setActivity([]);
      let returnedFromGoogle = false;
      try {
        const startedAt = Number(localStorage.getItem("kinda:google-auth-pending"));
        returnedFromGoogle = startedAt > 0 && Date.now() - startedAt < 30 * 60 * 1000;
        localStorage.removeItem("kinda:google-auth-pending");
      } catch {
        /* private browsing may block local storage */
      }
      if (returnedFromGoogle) {
        const callbackParams = new URLSearchParams(window.location.hash.slice(1));
        const callbackQuery = new URLSearchParams(window.location.search);
        const callbackError = callbackParams.get("error_description") || callbackQuery.get("error_description");
        setScreen("login");
        setAuthError(callbackError || "Google returned without signing you in. Check that this app URL is allowed in Supabase Auth > URL Configuration, then try again.");
        const cleanUrl = new URL(window.location.href);
        ["code", "flow_id", "error", "error_code", "error_description"].forEach((key) => cleanUrl.searchParams.delete(key));
        cleanUrl.hash = "";
        window.history.replaceState({}, "", `${cleanUrl.pathname}${cleanUrl.search}`);
      } else {
        setScreen((current) => (current === "dashboard" ? "landing" : current));
      }
      setLoading(false);
      return;
    }
    let cancelled = false;
    authClient
      .token()
      .then(() => api("/me"))
      .then((value) => {
        if (!cancelled) {
          bootVerified.current = true;
          try { localStorage.removeItem("kinda:google-auth-pending"); } catch { /* ignore */ }
          writeJson("kinda:boot", { user: value });
          setUser(value);
          setProfile(value);
          const recoveringPassword = new URLSearchParams(window.location.search).has("reset-password")
            || new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery";
          setScreen(recoveringPassword ? "reset" : "dashboard");
          setLoading(false);
        }
      })
      .catch((error) => {
        if (cancelled) return;
        if (isAuthError(error)) {
          // The server still rejects the session after several tries, so it has really expired.
          clearSavedData(user?.id);
          setUser(null);
          setProfile(null);
          setScreen("login");
          setLoading(false);
          return;
        }
        setLoading(false);
        if (!user) setScreen("login");
        setToast(`Your cloud session could not be verified: ${error.message}`);
      });
    if (inviteToken) {
      authClient
        .token()
        .then(() => api(`/invites/${inviteToken}/join`, { method: "POST" }))
        .then((joined) => {
          if (cancelled) return;
          setToast(`You joined ${joined.name}.`);
          window.history.replaceState(null, "", "/");
          setInviteToken("");
        })
        .catch((error) => {
          if (!cancelled && !isAuthError(error)) setToast(error.message);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [authPending, authSession?.user?.id, inviteToken, api, authClient]);

  useEffect(() => {
    if (authPending || !authSession?.user?.id || legalAcceptanceSync.current) return;
    let pending;
    try { pending = JSON.parse(localStorage.getItem("kinda:pending-legal-acceptance") || "null"); }
    catch { pending = null; }
    if (!pending?.version || !pending?.acceptedAt || Date.now() - Date.parse(pending.acceptedAt) > 30 * 60 * 1000) {
      if (pending) localStorage.removeItem("kinda:pending-legal-acceptance");
      return;
    }
    legalAcceptanceSync.current = true;
    authClient.updateUserMetadata({ legal_terms_version: pending.version, legal_accepted_at: pending.acceptedAt })
      .then(({ error }) => {
        if (!error) localStorage.removeItem("kinda:pending-legal-acceptance");
        else legalAcceptanceSync.current = false;
      })
      .catch(() => { legalAcceptanceSync.current = false; });
  }, [authPending, authSession?.user?.id, authClient]);

  useEffect(() => {
    if (user && bootVerified.current) writeJson("kinda:boot", { user });
  }, [user]);

  useEffect(() => {
    if (screen === "invite" || inviteTokenFromUrl) return;
    capturePageview({ page, screen }).catch(() => {});
  }, [page, screen]);

  useEffect(() => {
    setTasksLoaded(false);
    setGroupsLoaded(false);
    setFriendsLoaded(false);
    if (!user) return;
    const saved = readJson(`kinda:data:${user.id}`);
    if (!saved) return;
    applyServerTasks(saved.tasks || []);
    setTasksLoaded(true);
    setGroups(saved.groups || []);
    setActiveGroup(saved.groups?.[0] || null);
    setGroupsLoaded(true);
    setFriends(saved.friends || []);
    setFriendsLoaded(true);
    setActivity(saved.activity || []);
    setActivityLoaded(true);
    // Show the last known streak immediately, then replace it with the fresh
    // server calculation requested alongside the rest of the workspace.
    setStreak(saved.streak || null);
    setNudges(saved.nudges || []);
  }, [user?.id]);

  useEffect(() => {
    if (!user || authPending || !authSession?.user) return undefined;
    let errorShown = false;
    const onError = (error) => {
      if (isAuthError(error)) return;
      if (!errorShown) {
        errorShown = true;
        setToast(error.message);
      }
    };
    const memberKey = (group) =>
      group.members
        .map((member) => member.id + member.avatar + (member.role || ""))
        .join(",");
    const subscribe = () => [
      live(
        "/tasks",
        (data) => {
          applyServerTasks(data);
          setTasksLoaded(true);
        },
        onError,
        { initialRefresh: false },
      ),
      live(
        "/friends",
        (data) => {
          setFriends(data);
          setFriendsLoaded(true);
        },
        onError,
        { initialRefresh: false, friendIds: friendIds ? friendIds.split(",") : [] },
      ),
      live(
        "/groups",
        (groupData) => {
          setGroups(groupData);
          setGroupsLoaded(true);
          setActiveGroup((current) => {
            const refreshed = groupData.find(
              (group) => group.id === current?.id,
            );
            if (!refreshed) return groupData[0] || null;
            if (
              memberKey(current) === memberKey(refreshed) &&
              current.name === refreshed.name &&
              current.taskCount === refreshed.taskCount &&
              current.doneCount === refreshed.doneCount &&
              current.myRole === refreshed.myRole
            )
              return current;
            return refreshed;
          });
        },
        onError,
        {
          initialRefresh: false,
          circleIds: groupIds ? groupIds.split(",") : [],
          memberIds: groupMemberIds ? groupMemberIds.split(",") : [],
        },
      ),
      live("/inbox", (rows) => setDirectUnreadCount((rows || []).filter((row) => row.unread).length), onError),
      live("/friend-requests", (rows) => setIncomingFriendRequestCount((rows || []).filter((row) => row.direction === "received").length), onError),
      live("/nudges", setNudges, onError),
      live(
        `/streak?tz=${new Date().getTimezoneOffset()}`,
        setStreak,
        onError,
        { initialRefresh: false },
      ),
    ];
    const unsubs = subscribe();
    return () => unsubs.forEach((stop) => stop());
  }, [
    user?.id,
    live,
    authPending,
    authSession?.user?.id,
    groupIds,
    groupMemberIds,
    friendIds,
  ]);

  useEffect(() => {
    if (!user || authPending || !authSession?.user) return undefined;
    return live(
      "/activity",
      (data) => {
        setActivity(data);
        setActivityLoaded(true);
      },
      (error) => {
        if (!isAuthError(error)) setToast(error.message);
      },
      {
        initialRefresh: false,
        friendIds: friendIds ? friendIds.split(",") : [],
        activityIds: activityIds ? activityIds.split(",") : [],
      },
    );
  }, [
    user?.id,
    authPending,
    authSession?.user?.id,
    live,
    friendIds,
    activityIds,
  ]);

  useEffect(() => {
    if (!user?.id || authPending) {
      setShowOnboardingSurvey(false);
      return undefined;
    }
    let cancelled = false;
    api("/onboarding-survey")
      .then(({ completed }) => {
        if (!cancelled && !completed) setShowOnboardingSurvey(true);
      })
      .catch((error) => {
        if (!cancelled) {
          notify(
            `Could not check the optional welcome questions: ${error.message}`,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, authPending, api]);

  async function saveOnboardingSurvey(answer) {
    await api("/onboarding-survey", {
      method: "POST",
      body: JSON.stringify(answer),
    });
    setShowOnboardingSurvey(false);
  }

  useEffect(() => {
    if (!user || !tasksLoaded) return undefined;
    const timer = window.setTimeout(() => {
      writeJson(`kinda:data:${user.id}`, {
        savedAt: Date.now(),
        tasks: serverTasksRef.current.slice(0, 400),
        groups,
        friends,
        activity: activity.slice(0, 30),
        streak,
        nudges: nudges.slice(0, 10),
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [user?.id, tasks, groups, friends, activity, streak, nudges, tasksLoaded]);

  useEffect(() => {
    if (!user || !groupIds) {
      setMessagesByGroup({});
      setGoalsByGroup({});
      return undefined;
    }
    const unsubs = groupIds.split(",").flatMap((id) => [
      live(
        `/groups/${id}/messages`,
        (data) => setMessagesByGroup((current) => ({
          ...current,
          [id]: Array.isArray(data)
            ? data.filter((message) => message && typeof message === "object" && message.id)
            : [],
        })),
        () => {},
      ),
      live(
        `/groups/${id}/goals`,
        (data) => setGoalsByGroup((current) => ({ ...current, [id]: data })),
        () => {},
        {
          memberIds: groups.find((group) => group.id === id)?.members.map((member) => member.id) || [],
        },
      ),
    ]);
    return () => unsubs.forEach((stop) => stop());
  }, [user?.id, groupIds, groupRealtimeKey, live]);

  useEffect(() => {
    if (!user?.id) {
      seenDoneRef.current = null;
      return;
    }
    const previous = seenDoneRef.current;
    const next = {};
    let fresh = null;
    for (const [groupId, list] of Object.entries(goalsByGroup)) {
      const items = Array.isArray(list) ? list : [];
      next[groupId] = new Set(items.filter((item) => item.done).map((item) => item.id));
      if (previous && previous[groupId] && !fresh) {
        fresh = items.find(
          (item) => item.done && item.ownerId !== user.id && !previous[groupId].has(item.id),
        );
      }
    }
    seenDoneRef.current = next;
    if (fresh) {
      const name = String(fresh.ownerName || "Someone").split(" ")[0];
      setKindleToast({ key: Date.now(), mood: "cheer", text: `${name} just finished one!` });
    }
  }, [goalsByGroup, user?.id]);

  useEffect(() => {
    if (!user || !["chat", "inbox"].includes(page) || !activeGroup || !chatMobileOpen)
      return undefined;
    const id = activeGroup.id;
    return live(
      `/groups/${id}/typing`,
      (data) =>
        setTypingByGroup((current) => {
          const previous = current[id] || [];
          return {
            ...current,
            [id]: data.map((row) => {
              const old = previous.find(
                (item) =>
                  item.userId === row.userId &&
                  item.updatedAt === row.updatedAt,
              );
              return { ...row, receivedAt: old ? old.receivedAt : Date.now() };
            }),
          };
        }),
      () => {},
    );
  }, [user?.id, page, activeGroup?.id, chatMobileOpen, live]);

  useEffect(() => {
    if (!user || page !== "circles" || !activeGroup) {
      setAssignments([]);
      return undefined;
    }
    setAssignments([]);
    return live(
      `/groups/${activeGroup.id}/assignments`,
      setAssignments,
      () => {},
      { memberIds: activeMemberIds ? activeMemberIds.split(",") : [] },
    );
  }, [user?.id, page, activeGroup?.id, activeMemberIds, live]);

  useEffect(() => {
    if (!user || page !== "circles" || !activeGroup) {
      setRecap(null);
      return undefined;
    }
    setRecap(null);
    return live(
      `/groups/${activeGroup.id}/recap`,
      setRecap,
      () => {},
      { memberIds: activeMemberIds ? activeMemberIds.split(",") : [] },
    );
  }, [user?.id, page, activeGroup?.id, activeMemberIds, live]);

  // ---- Notification badges ----
  useEffect(() => {
    if (!user) {
      setSeen({ chat: {}, activity: null, shared: null });
      return;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(`kinda:seen:${user.id}`));
      setSeen(
        saved
          ? {
              chat: saved.chat || {},
              activity: saved.activity ?? null,
              shared: saved.shared ?? null,
            }
          : { chat: {}, activity: null, shared: null },
      );
    } catch {
      /* ignore */
    }
  }, [user?.id]);

  useEffect(() => {
    if (user)
      try {
        localStorage.setItem(`kinda:seen:${user.id}`, JSON.stringify(seen));
      } catch {
        /* ignore */
      }
  }, [seen, user?.id]);

  useEffect(() => {
    if (!user) return;
    setSeen((current) => {
      const next = { ...current, chat: { ...current.chat } };
      let changed = false;
      Object.entries(incoming.chat).forEach(([id, times]) => {
        if (next.chat[id] === undefined) {
          next.chat[id] = times[times.length - 1] || "";
          changed = true;
        }
      });
      if (
        next.shared === null &&
        groups.length &&
        Object.keys(goalsByGroup).length >= groups.length
      ) {
        next.shared = incoming.shared;
        changed = true;
      }
      if (next.activity === null && activityLoaded) {
        next.activity = activity[0]?.createdAt || "";
        changed = true;
      }
      return changed ? next : current;
    });
  }, [
    incoming,
    groups.length,
    goalsByGroup,
    activity,
    activityLoaded,
    user?.id,
  ]);

  const seenRef = useRef(seen);
  seenRef.current = seen;
  useEffect(() => {
    if (!["chat", "inbox"].includes(page) || !activeGroup || !chatMobileOpen) return;
    setChatDivider({
      groupId: activeGroup.id,
      time: seenRef.current.chat[activeGroup.id] ?? null,
    });
  }, [page, activeGroup?.id, chatMobileOpen]);

  useEffect(() => {
    if (!user) return;
    if (page === "activity" && nudges.some((item) => !item.seen))
      api("/nudges/seen", { method: "POST", body: "{}" }).catch(() => {});
    if (page === "activity" && activity[0]) {
      setSeen((current) =>
        current.activity === activity[0].createdAt
          ? current
          : { ...current, activity: activity[0].createdAt },
      );
    }
    if (page === "circles" && incoming.shared.length) {
      setSeen((current) =>
        (current.shared || []).join("|") === incoming.shared.join("|")
          ? current
          : { ...current, shared: incoming.shared },
      );
    }
    if (
      ["chat", "inbox"].includes(page) &&
      activeGroup &&
      chatMobileOpen
    ) {
      const fromOthers = messages
        .filter((message) => message.senderId !== user.id)
        .map((message) => message.createdAt);
      const latest = [...(incoming.chat[activeGroup.id] || []), ...fromOthers]
        .sort()
        .pop();
      if (latest)
        setSeen((current) =>
          (current.chat[activeGroup.id] || "") >= latest
            ? current
            : {
                ...current,
                chat: { ...current.chat, [activeGroup.id]: latest },
              },
        );
    }
  }, [
    page,
    activity,
    nudges,
    incoming,
    messages,
    activeGroup?.id,
    chatMobileOpen,
    user?.id,
  ]);

  useEffect(() => {
    if (!user || !["circles", "friends"].includes(page) || friendSearch.trim().length < 2) {
      setSearchResults([]);
      return undefined;
    }
    let cancelled = false;
    setFriendSearchLoading(true);
    const timeout = window.setTimeout(() => {
      api(`/friends/search?q=${encodeURIComponent(friendSearch.trim())}`)
        .then((results) => {
          if (!cancelled) setSearchResults(results);
        })
        .catch((error) => {
          if (!cancelled && !isAuthError(error)) setToast(error.message);
        })
        .finally(() => {
          if (!cancelled) setFriendSearchLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [user, page, friendSearch]);

  const unreadCircleMessages = Object.entries(incoming.chat).reduce(
      (total, [id, times]) =>
        total +
        times.filter((time) => time > (seen.chat[id] ?? "\uffff")).length,
      0,
    );
  const badges = {
    chat: unreadCircleMessages,
    activity:
      (seen.activity === null || !user
        ? 0
        : activity.filter(
            (item) =>
              item.actorId !== user.id && item.createdAt > seen.activity,
          ).length) + nudges.filter((item) => !item.seen).length,
    circles:
      unreadCircleMessages + (seen.shared === null ? 0 : incoming.shared.filter((key) => !seen.shared.includes(key)).length),
    friends: incomingFriendRequestCount,
    inbox: directUnreadCount,
    // Only what is still open for today. Counting every overdue task ever made
    // inflated this number with old and repeating tasks.
    tasks: tasks.filter(
      (task) => !task.done && taskDay(task) === localDate(),
    ).length,
  };
  const totalBadges = badges.inbox + badges.friends + badges.activity + badges.circles;
  const doneTasks = tasks.filter((task) => task.done);
  const openTasks = tasks.filter((task) => !task.done);
  const todayKey = localDate();
  const upcomingEnd = new Date();
  upcomingEnd.setDate(upcomingEnd.getDate() + 3);
  const upcomingEndKey = localDate(upcomingEnd);
  const todayTasks = tasks.filter((task) => taskDay(task) === todayKey);
  useEffect(() => {
    if (!user || !tasksLoaded || !streak || !("serviceWorker" in navigator))
      return undefined;
    const doneCount = todayTasks.filter((task) => task.done).length;
    const totalCount = todayTasks.length;
    const needed = Math.max(
      0,
      Number(streak.needed) ||
        Math.max(
          (Number(streak.minTasks) || 2) - totalCount,
          Math.ceil(totalCount * ((Number(streak.percent) || 50) / 100)) - doneCount,
        ),
    );
    let cancelled = false;
    navigator.serviceWorker.ready.then((registration) => {
      if (cancelled) return;
      const worker = registration.active || navigator.serviceWorker.controller;
      worker?.postMessage({
        type: "kinda-widget-update",
        data: {
          streak: Number(streak.current) || 0,
          best: Number(streak.best) || 0,
          done: doneCount,
          total: totalCount,
          needed,
          minTasks: Number(streak.minTasks) || 2,
          doneToday: Boolean(streak.doneToday),
          signedIn: true,
          date: todayKey,
          week: `${(streak.week || []).filter((day) => day.qualified).length} / 7 days this week`,
          updatedAt: Date.now(),
        },
      });
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.id, tasksLoaded, tasks, streak, todayKey]);
  const recentPastDayKeys = Array.from({ length: 3 }, (_, index) => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - index - 1);
    return localDate(date);
  });
  const recentPastTasks = tasks.filter((task) =>
    [taskDay(task), ...(task.movedFrom || [])].some((day) => recentPastDayKeys.includes(day)),
  );
  const olderOpenTasks = tasks.filter(
    (task) => !task.done && taskDay(task) < recentPastDayKeys[recentPastDayKeys.length - 1],
  );
  const sharedTasksToday = sharedTasks.filter(
    (task) => taskDay(task) === todayKey,
  );
  const viewGroups = groups.map((group) => {
    const list = goalsByGroup[group.id] || [];
    const todays = list.filter((task) => taskDay(task) === todayKey);
    return {
      ...group,
      taskCount: todays.length,
      doneCount: todays.filter((task) => task.done).length,
      members: group.members.map((member) => {
        const mine = todays.filter((task) => task.ownerId === member.id);
        return {
          ...member,
          taskCount: mine.length,
          doneCount: mine.filter((task) => task.done).length,
        };
      }),
    };
  });
  const onboardingSteps = [
    {
      id: "task",
      label: "Add one small task",
      cta: "Add task",
      done: tasks.length > 0,
      action: () => setTaskDialog({ task: null }),
    },
    {
      id: "invite",
      label: "Bring someone into your circle",
      cta: "Invite",
      done: groups.some((group) => group.memberCount > 1) || friends.length > 0,
      action: () => navigate("circles"),
    },
  ];
  const focusTask = tasks.find((task) => task.id === focusTaskId && !task.done);
  const viewActiveGroup =
    viewGroups.find((group) => group.id === activeGroup?.id) || activeGroup;
  const filteredTasks = useMemo(() => {
    if (filter === "Completed") return doneTasks;
    if (filter === "Earlier") return olderOpenTasks;
    if (filter === "Upcoming")
      return openTasks.filter(
        (task) => task.dueDate && task.dueDate > todayKey &&
          task.dueDate <= upcomingEndKey,
      );
    if (filter === "No date") return openTasks.filter((task) => !task.dueDate);
    return todayTasks;
  }, [filter, doneTasks, openTasks, todayTasks, olderOpenTasks, todayKey, upcomingEndKey]);

  useEffect(() => {
    document.title =
      user && totalBadges > 0
        ? `(${totalBadges}) Kinda — grow together`
        : "Kinda — grow together";
  }, [totalBadges, user?.id]);

  const previousAlerts = useRef({ chat: 0, nudges: 0 });
  useEffect(() => {
    const unseenNudges = nudges.filter((item) => !item.seen).length;
    const latestUnseenNudge = nudges.find((item) => !item.seen);
    const growingChat = badges.chat > previousAlerts.current.chat;
    const growingNudges = unseenNudges > previousAlerts.current.nudges;
    previousAlerts.current = { chat: badges.chat, nudges: unseenNudges };
    if (
      user && document.hidden && notifPermission === "granted" &&
      (growingChat || (growingNudges && !pushOn))
    ) {
      try {
        new Notification(
          growingNudges && !pushOn
            ? `${latestUnseenNudge?.fromName || "A circle member"} just nudged you to do your tasks`
            : "Kinda",
          {
          body: growingNudges && !pushOn
            ? latestUnseenNudge?.taskTitle || "Your circle is cheering you on."
            : "You have new messages in your circles.",
          icon: "/icon-192.png",
          },
        );
      } catch {
        /* ignore */
      }
    }
  }, [badges.chat, nudges, notifPermission, pushOn, user?.id]);

  useEffect(() => {
    if (!user) return undefined;
    const check = () => {
      const now = new Date();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      tasks.forEach((task) => {
        if (task.done || !task.reminderTime || task.dueDate !== localDate())
          return;
        const [hours, minutes] = task.reminderTime.split(":").map(Number);
        const late = nowMinutes - (hours * 60 + minutes);
        if (late < 0 || late > 180) return;
        const key = `kinda:reminded:${task.id}:${task.dueDate}:${task.reminderTime}`;
        try {
          if (localStorage.getItem(key)) return;
          localStorage.setItem(key, "1");
        } catch {
          return;
        }
        setReminderQueue((queue) =>
          queue.some((item) => item.id === task.id) ? queue : [...queue, task],
        );
        playChime();
      });
    };
    check();
    const timer = window.setInterval(check, 15000);
    return () => window.clearInterval(timer);
  }, [user?.id, tasks]);

  useEffect(() => {
    const root = document.documentElement;
    if (accent && accent !== "terracotta")
      root.setAttribute("data-accent", accent);
    else root.removeAttribute("data-accent");
    try {
      localStorage.setItem("kinda:accent", accent);
    } catch {
      /* ignore */
    }
  }, [accent]);

  useEffect(() => {
    soundEffectsPreferenceOverride = soundEnabled;
    try {
      localStorage.setItem(
        "kinda:sound-effects",
        soundEnabled ? "on" : "off",
      );
    } catch {
      /* Sound preferences are optional. */
    }
  }, [soundEnabled]);

  useEffect(() => {
    if (!("setAppBadge" in navigator)) return;
    try {
      if (user && totalBadges > 0) navigator.setAppBadge(totalBadges);
      else navigator.clearAppBadge();
    } catch {
      /* app badges are optional */
    }
  }, [totalBadges, user?.id]);

  useEffect(() => {
    if (!user) return;
    Object.entries(messagesByGroup).forEach(([groupId, list]) => {
      const last = list[list.length - 1];
      if (bannerSeen.current[groupId] === undefined) {
        bannerSeen.current[groupId] = last?.id ?? null;
        return;
      }
      if (!last || last.id === bannerSeen.current[groupId]) return;
      bannerSeen.current[groupId] = last.id;
      if (last.senderId === user.id) return;
      const viewing =
        ["chat", "inbox"].includes(page) &&
        activeGroup?.id === groupId &&
        chatMobileOpen;
      if (viewing || document.hidden) return;
      const group = groups.find((item) => item.id === groupId);
      const mentioned = (last.mentions || []).includes(user.id);
      setBanner({
        id: last.id,
        kind: "chat",
        groupId,
        avatarName: last.senderName,
        avatar: last.senderAvatar,
        title: `${mentioned ? "Mentioned by " : ""}${last.senderName} · ${group?.name || "Circle"}`,
        body: last.content,
      });
    });
  }, [messagesByGroup]);

  useEffect(() => {
    if (!user) return;
    const latest = nudges[0];
    if (!latest) return;
    if (nudgeSeenId.current === null) {
      nudgeSeenId.current = latest.id;
      return;
    }
    if (latest.id === nudgeSeenId.current) return;
    nudgeSeenId.current = latest.id;
    if (!document.hidden && !latest.seen)
      setBanner({
        id: latest.id,
        kind: "nudge",
        avatarName: latest.fromName,
        avatar: latest.fromAvatar,
        title: `${latest.fromName} just nudged you to do your tasks`,
        body: latest.taskTitle,
      });
  }, [nudges]);

  useEffect(() => {
    if (!banner) return undefined;
    const timer = window.setTimeout(() => setBanner(null), 6500);
    return () => window.clearTimeout(timer);
  }, [banner?.id]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "light" || theme === "dark")
      root.setAttribute("data-theme", theme);
    else root.removeAttribute("data-theme");
    try {
      localStorage.setItem("kinda:theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    if (!user?.id) {
      tourInitializedUserRef.current = null;
      return;
    }
    if (!tasksLoaded) return;
    if (user.usernameConflict) {
      tourInitializedUserRef.current = user.id;
      setProductTourStep(-1);
      setShowWhatsNew(false);
      setShowProfileSetup(true);
      return;
    }
    if (tourInitializedUserRef.current === user.id) return;
    try {
      const tourKey = `kinda:product-tour:${user.id}:${PRODUCT_TOUR_VERSION}`;
      const releaseKey = `kinda:whatsnew:${user.id}`;
      const profileSetupKey = `kinda:profile-setup-dismissed:${user.id}`;
      const profileSetupDismissed = localStorage.getItem(profileSetupKey) === "1";
      if ((!user.username || user.usernameConflict) && (!profileSetupDismissed || user.usernameConflict)) {
        tourInitializedUserRef.current = user.id;
        setProductTourStep(-1);
        setShowWhatsNew(false);
        setShowProfileSetup(true);
        return;
      }
      // Prefer the app profile field, but Supabase Auth's session is the
      // source of truth and is available before the updated /me function ships.
      const createdAt = Date.parse(user.createdAt || authSession?.user?.created_at || "");
      const accountAge = Date.now() - createdAt;
      const isNewAccount = Number.isFinite(createdAt) && accountAge >= -60 * 60 * 1000 && accountAge <= 30 * 86400000;
      const firstUseDataReady = groupsLoaded && friendsLoaded;
      const hasPriorUse = tasks.length > 0 || friends.length > 0 || groups.some((group) => group.memberCount > 1);
      if (!isNewAccount && !firstUseDataReady) return;
      const shouldShowTour = isNewAccount || !hasPriorUse;
      tourInitializedUserRef.current = user.id;
      if (shouldShowTour && localStorage.getItem(tourKey) !== "done") {
        setPage("home");
        setShowWhatsNew(false);
        setProductTourStep(0);
      } else {
        setProductTourStep(-1);
        setShowWhatsNew(localStorage.getItem(releaseKey) !== WHATS_NEW_VERSION);
      }
    } catch {
      setProductTourStep(-1);
      setShowWhatsNew(true);
    }
  }, [
    user?.id,
    user?.createdAt,
    user?.username,
    user?.usernameConflict,
    showProfileSetup,
    authSession?.user?.created_at,
    tasksLoaded,
    groupsLoaded,
    friendsLoaded,
    tasks.length,
    friends.length,
    groups.some((group) => group.memberCount > 1),
  ]);

  function closeWhatsNew() {
    setShowWhatsNew(false);
    try {
      if (user?.id) localStorage.setItem(`kinda:whatsnew:${user.id}`, WHATS_NEW_VERSION);
    } catch {
      /* ignore */
    }
  }

  function finishProductTour() {
    setProductTourStep(-1);
    try {
      if (user?.id) {
        localStorage.setItem(`kinda:product-tour:${user.id}:${PRODUCT_TOUR_VERSION}`, "done");
        localStorage.setItem(`kinda:whatsnew:${user.id}`, WHATS_NEW_VERSION);
      }
    } catch {
      /* The tour remains dismissible for this session if storage is unavailable. */
    }
  }


  useEffect(() => {
    if (!user || !pushSupported) return;
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        setPushOn(Boolean(subscription));
        if (subscription && Notification.permission === "granted") {
          api("/push/subscribe", {
            method: "POST",
            body: JSON.stringify(subscriptionBody(subscription)),
          }).catch(() => {});
        }
      })
      .catch(() => {});
  }, [user?.id]);

  async function enablePush() {
    try {
      const permission = await Notification.requestPermission();
      setNotifPermission(permission);
      if (permission !== "granted") {
        notify(
          "Notifications are blocked. Allow them in your browser settings.",
        );
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ||
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(
            import.meta.env.VITE_VAPID_PUBLIC_KEY,
          ),
        }));
      await api("/push/subscribe", {
        method: "POST",
        body: JSON.stringify(subscriptionBody(subscription)),
      });
      setPushOn(true);
      notify("Push notifications are on.");
    } catch (error) {
      notify(error.message || "Couldn't turn on push notifications.");
    }
  }

  async function disablePush() {
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await api("/push/unsubscribe", {
          method: "POST",
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setPushOn(false);
      notify("Push notifications are off.");
    } catch (error) {
      notify(error.message || "Couldn't turn off push notifications.");
    }
  }

  async function dropPushOnServer() {
    if (!pushSupported) return;
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription)
      await api("/push/unsubscribe", {
        method: "POST",
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
  }

  function notify(message) {
    const text = String(message || "");
    if (/unauthenticated|not authenticated/i.test(text)) return;
    // Live-update connection notices fire once per open screen and the app
    // already falls back to refreshing every minute, so they only add noise.
    setToast(message);
  }

  function navigate(nextPage) {
    setPage(nextPage);
    if (nextPage !== "inbox") setInboxInitialMode("direct");
    if (productTourStep === 3 && nextPage === "growth") setProductTourStep(4);
    setMenuOpen(false);
    setChatMobileOpen(false);
    if (nextPage === "badges")
      loadBadgeCollection().catch((error) => notify(error.message));
    if (nextPage === "activity")
      loadActivity().catch((error) => notify(error.message));
    if (nextPage === "profile") {
      api("/me")
        .then(setProfile)
        .catch((error) => notify(error.message));
      loadBadgeCollection().catch((error) => notify(error.message));
    }
  }

  async function submitAuth(event) {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    setAuthBusy(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "").trim();
    const password = String(form.get("password") || "");
    const confirmPassword = String(form.get("confirmPassword") || "");
    const name = String(form.get("name") || "").trim();

    try {
      if (screen === "forgot") {
        const response = await authClient.requestPasswordReset({
          email,
          redirectTo: `${window.location.origin}/?reset-password=1`,
        });
        if (response.error)
          throw new Error(
            response.error.message || "Could not request a password reset.",
          );
        setAuthNotice(
          "If an account exists for that email, a password reset link will arrive shortly.",
        );
        return;
      }

      if (screen === "reset") {
        if (password.length < 8)
          throw new Error("Your password must be at least 8 characters.");
        if (password !== confirmPassword)
          throw new Error("The passwords do not match.");
        // Supabase consumes either its hash token or PKCE code into a session
        // before this form is submitted. Checking only `#type=recovery` breaks
        // PKCE links, which return with a `?code=...` query instead.
        const response = await authClient.resetPassword({ newPassword: password });
        if (response.error)
          throw new Error(
            response.error.message || "Could not reset your password.",
          );
        await authClient.signOut();
        clearSavedData(user?.id);
        setUser(null);
        setProfile(null);
        window.history.replaceState(null, "", "/");
        setAuthNotice(
          "Your password has been reset. Log in with your new password.",
        );
        setScreen("login");
        return;
      }

      const legalAccepted = form.get("acceptLegal") === "on";
      if (screen === "signup" && !legalAccepted) {
        throw new Error("Please agree to the Terms and confirm your age before creating an account.");
      }
      const payload = {
        name,
        email,
        password,
        legalVersion: LEGAL_VERSION,
        legalAcceptedAt: new Date().toISOString(),
      };
      const response =
        screen === "signup"
          ? await authClient.signUp.email(payload)
          : await authClient.signIn.email({ email, password });
      if (response.error)
        throw new Error(
          response.error.message || "Could not sign in. Please try again.",
        );
      const account = response.data?.user;
      if (!account)
        throw new Error(
          "Sign-in completed without an account. Please try again.",
        );
      if (screen === "signup" && !response.data?.session) {
        setAuthNotice("Check your email to confirm your account, then log in.");
        setScreen("login");
        return;
      }
      await authClient.token();
      setPage(widgetLaunchRequested.current ? "tasks" : "home");
      widgetLaunchRequested.current = false;
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    try {
      await dropPushOnServer().catch(() => {});
      const response = await authClient.signOut();
      if (response.error)
        throw new Error(
          response.error.message || "Could not log out. Please try again.",
        );
      clearSavedData(user?.id);
      widgetLaunchRequested.current = false;
      if ("serviceWorker" in navigator)
        navigator.serviceWorker.controller?.postMessage({ type: "kinda-widget-clear" });
      setUser(null);
      setProfile(null);
      resetTasks();
      setFriends([]);
      setGroups([]);
      setActiveGroup(null);
      setMessagesByGroup({});
      setGoalsByGroup({});
      setTypingByGroup({});
      setNudges([]);
      setStreak(null);
      setActivityLoaded(false);
      setActivity([]);
      setScreen("landing");
      setPage("home");
    } catch (error) {
      notify(error.message);
    }
  }

  async function submitGoogleAuth(legalAccepted = false) {
    setAuthError("");
    if (!legalAccepted) {
      setAuthError("Please accept the Terms and confirm your age before continuing with Google.");
      return;
    }
    setAuthBusy(true);
    try {
      localStorage.setItem("kinda:google-auth-pending", String(Date.now()));
      localStorage.setItem("kinda:pending-legal-acceptance", JSON.stringify({ version: LEGAL_VERSION, acceptedAt: new Date().toISOString() }));
      const response = await authClient.signIn.social({
        provider: "google",
        // Use a stable callback URL instead of copying transient query/hash
        // parameters that may not match Supabase's redirect allow-list.
        callbackURL: `${window.location.origin}/`,
      });
      if (response.error)
        throw new Error(
          response.error.message || "Could not sign in with Google.",
        );
    } catch (error) {
      localStorage.removeItem("kinda:google-auth-pending");
      localStorage.removeItem("kinda:pending-legal-acceptance");
      setAuthError(error.message || "Could not sign in with Google.");
      setAuthBusy(false);
    }
  }

  async function saveTask(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      title: String(form.get("title") || "").trim(),
      description: String(form.get("description") || "").trim(),
      groupIds: form.getAll("groupIds").map(String),
      sharedWith: form.getAll("sharedWith").map(String),
      dueDate: String(form.get("dueDate") || "") || null,
      priority: String(form.get("priority") || "normal"),
      category: String(form.get("category") || "Personal"),
      visibility: String(
        form.get("visibility") ||
          (form.getAll("sharedWith").length
            ? "friends"
            : taskDialog?.task?.sharedWith?.length
              ? "private"
              : taskDialog?.task?.visibility || "private"),
      ),
      targetMinutes: Math.min(
        1440,
        Math.max(1, Math.round(Number(form.get("targetMinutes")) || 25)),
      ),
      repeat: String(form.get("repeat") || "none"),
      applyTo: String(form.get("applyTo") || "one"),
      reminderTime: String(form.get("reminderTime") || ""),
      tzOffset: new Date().getTimezoneOffset(),
    };
    if (!body.sharedWith.length) delete body.sharedWith;
    if (!body.title || body.title.length > 120) {
      notify("Task titles must be 1–120 characters.");
      return;
    }
    const editing = taskDialog?.task;
    const guidedTourCreation = productTourStep === 2 && !editing;
    if (guidedTourCreation) setTaskTourSaving(true);
    else setTaskDialog(null);
    if (editing) {
      const { tzOffset, ...rest } = body;
      const patch = { ...rest, movedFrom: movedFromFor(editing, rest.dueDate) };
      const optimistic = { ...editing, ...patch };
      const affectedCircleIds = [
        ...(editing.groupIds || []),
        ...(optimistic.groupIds || []),
      ];
      const opId = stageOp({ type: "patch", taskId: editing.id, patch });
      syncCircleTask(optimistic);
      try {
        const updated = await api(`/tasks/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        settleOps([opId], updated);
        syncCircleTask(updated);
        refreshTasks().catch((error) => notify(error.message));
      } catch (error) {
        settleOps([opId]);
        syncCircleTask(editing);
        refreshTasks().catch(() => {});
        refreshCircleGoals(affectedCircleIds).catch(() => {});
        notify(error.message);
      }
      return;
    }
    const { tzOffset, ...fields } = body;
    const draft = {
      id: `tmp-${Date.now()}`,
      ...fields,
      elapsedSeconds: 0,
      timerStartedAt: null,
      done: false,
      createdAt: Date.now(),
      assignmentId: null,
      assignedByName: null,
    };
    const opId = stageOp({ type: "create", task: draft });
    syncCircleTask(draft);
    try {
      const created = await api("/tasks", {
        method: "POST",
        body: JSON.stringify(body),
      });
      settleOps([opId], created);
      if (guidedTourCreation) {
        setTaskTourSaving(false);
        setTaskDialog(null);
        setProductTourStep(3);
      } else {
        setKindleCreated({ key: Date.now(), pose: pickPose() });
        playKindleMoment("taskAdded");
      }
      syncCircleTask(draft, true);
      syncCircleTask(created);
      refreshTasks().catch((error) => notify(error.message));
      if (body.visibility === "friends")
        loadActivity().catch((error) => notify(error.message));
    } catch (error) {
      settleOps([opId]);
      syncCircleTask(draft, true);
      refreshTasks().catch(() => {});
      refreshCircleGoals(draft.groupIds).catch(() => {});
      if (guidedTourCreation) setTaskTourSaving(false);
      notify(error.message);
    }
  }

  async function updateTask(task, action, body = {}) {
    const completionRevision = action === "complete"
      ? ++taskCompletionRevision.current
      : null;
    const now = Date.now();
    const previousStreak = Number(streak?.current) || 0;
    const sharedGroupIds = task.groupIds || [];
    const leadsGroup = (group) => {
      const members = group?.members || [];
      const me = members.find((member) => member.id === user.id);
      return Boolean(
        me &&
        me.doneCount > 0 &&
        members.every(
          (member) => member.id === user.id || me.doneCount > member.doneCount,
        ),
      );
    };
    const openTodayAfter = tasks.filter(
      (item) => item.id !== task.id && !item.done && taskDay(item) === localDate(),
    ).length;
    const wasLeading = sharedGroupIds.some((groupId) =>
      leadsGroup(groups.find((group) => group.id === groupId)),
    );
    const elapsedNow = task.timerStartedAt
      ? Math.max(0, Math.floor((now - Date.parse(task.timerStartedAt)) / 1000))
      : 0;
    let patch = {};
    if (action === "complete") {
      patch = {
        done: Boolean(body.done),
        elapsedSeconds: task.elapsedSeconds + elapsedNow,
        timerStartedAt: null,
      };
      if (body.done && !task.done) {
        setJustDoneId(task.id);
        window.setTimeout(
          () =>
            setJustDoneId((current) => (current === task.id ? null : current)),
          1100,
        );
      }
    } else if (action === "start") {
      patch = {
        timerStartedAt: task.timerStartedAt || new Date(now).toISOString(),
      };
    } else if (action === "stop") {
      patch = {
        elapsedSeconds: task.elapsedSeconds + elapsedNow,
        timerStartedAt: null,
      };
    }
    const optimisticTask = { ...task, ...patch };
    const opIds = [stageOp({ type: "patch", taskId: task.id, patch })];
    syncCircleTask(optimisticTask);
    if (action === "start") {
      tasks.forEach((item) => {
        if (item.id === task.id || !item.timerStartedAt || item.done) return;
        const elapsed = Math.max(
          0,
          Math.floor((now - Date.parse(item.timerStartedAt)) / 1000),
        );
        opIds.push(
          stageOp({
            type: "patch",
            taskId: item.id,
            patch: {
              elapsedSeconds: item.elapsedSeconds + elapsed,
              timerStartedAt: null,
            },
          }),
        );
      });
    }

    const willFinishAllTasks =
      action === "complete" &&
      body.done &&
      !task.done &&
      tasks.length > 0 &&
      tasks.every((item) => item.id === task.id || item.done);
    const completesTask = action === "complete" && body.done && !task.done;
    const finishesChallengeDay = Boolean(
      completesTask &&
        task.challengeId &&
        !tasks.some(
          (other) =>
            other.id !== task.id &&
            other.challengeId === task.challengeId &&
            taskDay(other) === localDate() &&
            !other.done,
        ),
    );
    const todayKey = localDate();
    const shouldCelebrateStreak = Boolean(
      completesTask &&
      !willFinishAllTasks &&
      streak &&
      !streak.doneToday &&
      streakCelebrationDate.current !== todayKey
    );
    let streakCelebrationScene = null;
    let streakCelebrationStarted = false;
    if (shouldCelebrateStreak) {
      streakCelebrationDate.current = todayKey;
      streakCelebrationScene = pickStreakScene(Math.max(1, previousStreak + 1));
      setCelebrationStreak({
        to: Math.max(1, previousStreak + 1),
        scene: streakCelebrationScene,
        week: streak.week || [],
      });
      setKindleCheer(null);
      setCelebrationType("streak");
      streakCelebrationStarted = true;
    }
    if (completesTask) {
      if (willFinishAllTasks) {
        setCelebrationType("tasks");
        playKindleMoment("pump");
      } else if (finishesChallengeDay) {
        setWarrior({
          scene: "fire",
          title: "Today complete!",
          line: "You finished all of today’s challenge tasks.",
        });
        playKindleMoment("flex");
      } else {
        const pose = pickPose();
        const hasOneLeft = openTodayAfter === 1;
        setKindleCheer({
          key: Date.now(),
          pose,
          text: hasOneLeft
            ? "Just one left. You’ve got this!"
            : pose === "wave"
              ? "Strong work."
              : undefined,
        });
        playKindleMoment(hasOneLeft ? "oneLeft" : voiceForPose(pose));
      }
    }

    try {
      let updated;
      if (action === "complete" && body.done && task.challengeId) {
        challengeCompletionInFlight.current.add(String(task.challengeId));
      }
      const requestBody = action === "complete" && body.done
        ? { ...body, tzOffset: new Date().getTimezoneOffset() }
        : body;
      const sendTaskAction = async () => {
        try {
          return await api(`/tasks/${task.id}/${action}`, {
            method: "POST",
            body: JSON.stringify(requestBody),
          });
        } catch (firstError) {
          if (
            firstError.status !== 401 &&
            !/unauthenticated|not authenticated/i.test(firstError.message || "")
          )
            throw firstError;
          await authClient.token();
          return api(`/tasks/${task.id}/${action}`, {
            method: "POST",
            body: JSON.stringify(requestBody),
          });
        }
      };
      const previousCompletion = action === "complete"
        ? taskCompletionQueue.current.get(task.id)
        : null;
      const taskActionRequest = previousCompletion
        ? previousCompletion.catch(() => {}).then(sendTaskAction)
        : sendTaskAction();
      if (action === "complete")
        taskCompletionQueue.current.set(task.id, taskActionRequest);
      try {
        updated = await taskActionRequest;
      } finally {
        if (
          action === "complete" &&
          taskCompletionQueue.current.get(task.id) === taskActionRequest
        ) taskCompletionQueue.current.delete(task.id);
        if (task.challengeId) {
          challengeCompletionInFlight.current.delete(String(task.challengeId));
        }
      }
      settleOps(opIds, updated);
      syncCircleTask(updated);
      refreshTasks().catch((error) => notify(error.message));
      const completesFullChallenge = Boolean(updated.challengeCompleted);
      if (completesFullChallenge) {
        const challengeId = String(task.challengeId);
        challengeCompletionShown.current.add(challengeId);
        setKindleToast(null);
        setKindleCheer(null);
        setCelebrationType(null);
        setWarrior({
          scene: "fire",
          title: "Challenge complete!",
          line: `${updated.challengeTitle || "Your challenge"} is complete. You finished every daily task.`,
        });
        playKindleMoment("flex");
      }
      const isLatestTaskCompletion = completionRevision === taskCompletionRevision.current;
      if (
        action === "complete" &&
        updated.done &&
        isLatestTaskCompletion &&
        !completesFullChallenge &&
        !willFinishAllTasks &&
        !streak?.doneToday &&
        !streakCelebrationStarted
      ) {
        streakCelebrationScene = pickStreakScene(Math.max(1, previousStreak + 1));
        setCelebrationStreak({
          to: Math.max(1, previousStreak + 1),
          scene: streakCelebrationScene,
          week: streak?.week || [],
        });
        setCelebrationType("streak");
        streakCelebrationStarted = true;
      }
      if (action === "complete") {
        if (updated.done) {
          loadActivity().catch((error) => notify(error.message));
          loadBadgeCollection()
            .catch((error) => notify(`Couldn’t check your badge progress: ${error.message}`));
        }
        const isLatestCompletion =
          completionRevision === taskCompletionRevision.current;
        let nextCelebration =
          !completesFullChallenge &&
          isLatestCompletion && updated.done && willFinishAllTasks
            ? "tasks"
            : null;
        try {
          const nextStreak = await api(
            `/streak?tz=${new Date().getTimezoneOffset()}`,
            { cache: "no-store" },
          );
          const isCurrentStreak = isLatestCompletion;
          if (isCurrentStreak) setStreak(nextStreak);
          if (
            isCurrentStreak &&
            updated.done &&
            !completesFullChallenge &&
            !nextCelebration &&
            nextStreak.doneToday &&
            nextStreak.current > previousStreak
          )
            nextCelebration = "streak";
          if (nextCelebration === "streak") {
            setCelebrationStreak({
              to: Number(nextStreak.current) || 1,
              scene: streakCelebrationScene || pickStreakScene(Number(nextStreak.current) || 1),
              week: nextStreak.week,
            });
            if (!streakCelebrationStarted) setCelebrationType("streak");
          }
        } catch (error) {
          notify(error.message);
        }
        if (
          updated.done &&
          sharedGroupIds.length &&
          completionRevision === taskCompletionRevision.current
        ) {
          try {
            const nextGroups = await api("/groups");
            setGroups(nextGroups);
            const isLeading = sharedGroupIds.some((groupId) =>
              leadsGroup(nextGroups.find((group) => group.id === groupId)),
            );
            if (!nextCelebration && !wasLeading && isLeading)
              nextCelebration = "leaderboard";
          } catch (error) {
            notify(error.message);
          }
        }
        const isLatestCompletionAfterRefresh =
          completionRevision === taskCompletionRevision.current;
        if (
          isLatestCompletionAfterRefresh &&
          !completesFullChallenge &&
          nextCelebration === "leaderboard"
        )
          setCelebrationType(nextCelebration);
        if (isLatestCompletionAfterRefresh && nextCelebration) {
          setKindleToast(null);
          setKindleCheer(null);
        }
      }
    } catch (error) {
      if (action === "complete") {
        try {
          // A request can commit on the server even if its response is interrupted.
          // Reconcile before rolling back the optimistic checkbox state.
          const latest = await api("/tasks");
          const confirmed = latest.find((item) => item.id === task.id);
          if (confirmed && confirmed.done === Boolean(body.done)) {
            settleOps(opIds, confirmed);
            syncCircleTask(confirmed);
            if (confirmed.done) loadActivity().catch(() => {});
            const streakRevision = api.revision?.();
            api(`/streak?tz=${new Date().getTimezoneOffset()}`, { cache: "no-store" })
              .then((latestStreak) => {
                if (
                  completionRevision === taskCompletionRevision.current &&
                  (streakRevision == null || streakRevision === api.revision?.())
                )
                  setStreak(latestStreak);
              })
              .catch(() => {});
            return;
          }
        } catch {
          // Fall through to the normal rollback when the server cannot be checked.
        }
      }
      if (streakCelebrationStarted && streakCelebrationDate.current === todayKey) {
        streakCelebrationDate.current = null;
        setCelebrationType((current) => current === "streak" ? null : current);
      }
      settleOps(opIds);
      syncCircleTask(task);
      refreshTasks().catch(() => {});
      refreshCircleGoals(sharedGroupIds).catch(() => {});
      notify(error.message);
    }
  }

  async function patchTask(task, overrides = {}) {
    return api(`/tasks/${task.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: task.title,
        description: task.description || "",
        category: task.category,
        dueDate: task.dueDate,
        priority: task.priority,
        visibility: task.visibility,
        targetMinutes: task.targetMinutes,
        repeat: task.repeat || "none",
        reminderTime: task.reminderTime || "",
        tzOffset: new Date().getTimezoneOffset(),
        groupIds: task.groupIds || [],
        ...overrides,
      }),
    });
  }

  async function extendFocus(task, minutes) {
    const targetMinutes = Math.min(1440, task.targetMinutes + minutes);
    const opId = stageOp({
      type: "patch",
      taskId: task.id,
      patch: { targetMinutes },
    });
    try {
      settleOps([opId], await patchTask(task, { targetMinutes }));
      refreshTasks().catch((error) => notify(error.message));
    } catch (error) {
      settleOps([opId]);
      notify(error.message);
    }
  }

  function handleTimer(task, action) {
    updateTask(task, action);
    if (action === "start") setFocusTaskId(task.id);
  }

  async function leaveCircle(group) {
    try {
      await api(`/groups/${group.id}/leave`, { method: "POST", body: "{}" });
      setLeaveTarget(null);
      notify(`You left ${group.name}.`);
    } catch (error) {
      setLeaveTarget(null);
      notify(error.message);
    }
  }

  async function moveToToday(list, targetDate, label = "today") {
    const movable = list;
    if (!movable.length) return;
    const dueDate = typeof targetDate === "string" ? targetDate : localDate();
    const staged = movable.map((task) => ({
      task,
      opId: stageOp({
        type: "patch",
        taskId: task.id,
        patch: { dueDate, movedFrom: movedFromFor(task, dueDate) },
      }),
    }));
    staged.forEach(({ task }) =>
      syncCircleTask({
        ...task,
        dueDate,
        movedFrom: movedFromFor(task, dueDate),
      }),
    );
    notify(
      movable.length === 1
        ? `Moved to ${label}.`
        : `Moved ${movable.length} tasks to ${label}.`,
    );
    await Promise.all(
      staged.map(async ({ task, opId }) => {
        try {
          const updated = await patchTask(task, { dueDate });
          settleOps([opId], updated);
          syncCircleTask(updated);
        } catch (error) {
          settleOps([opId]);
          syncCircleTask(task);
          refreshCircleGoals(task.groupIds).catch(() => {});
          notify(error.message);
        }
      }),
    );
    refreshTasks().catch((error) => notify(error.message));
  }

  async function confirmMoveTomorrow() {
    const task = moveTomorrowTarget;
    if (!task) return;
    setMoveTomorrowBusy(true);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dueDate = localDate(tomorrow);
    const moved = {
      ...task,
      dueDate,
      movedFrom: movedFromFor(task, dueDate),
    };
    const opId = stageOp({
      type: "patch",
      taskId: task.id,
      patch: { dueDate, movedFrom: moved.movedFrom },
    });
    syncCircleTask(moved);
    try {
      const updated = await patchTask(task, { dueDate });
      settleOps([opId], updated);
      syncCircleTask(updated);
      refreshTasks().catch((error) => notify(error.message));
      setMoveTomorrowTarget(null);
      setToast(`Moved “${task.title}” to tomorrow.`, {
        label: "Undo",
        onClick: () => undoTomorrowMove(task, updated),
      });
    } catch (error) {
      settleOps([opId]);
      syncCircleTask(task);
      refreshCircleGoals(task.groupIds).catch(() => {});
      setMoveTomorrowTarget(null);
      notify(error.message);
    } finally {
      setMoveTomorrowBusy(false);
    }
  }

  async function undoTomorrowMove(original, moved) {
    setToast("");
    const movedFrom = original.movedFrom || [];
    const restored = { ...moved, dueDate: original.dueDate, movedFrom };
    const opId = stageOp({
      type: "patch",
      taskId: original.id,
      patch: { dueDate: original.dueDate, movedFrom },
    });
    syncCircleTask(restored);
    try {
      const updated = await patchTask(moved, {
        dueDate: original.dueDate,
        movedFrom,
        restoreMovedFrom: true,
      });
      settleOps([opId], updated);
      syncCircleTask(updated);
      refreshTasks().catch((error) => notify(error.message));
      notify("Move undone.");
    } catch (error) {
      settleOps([opId]);
      syncCircleTask(moved);
      refreshCircleGoals(moved.groupIds).catch(() => {});
      notify(error.message);
    }
  }

  async function deleteTask(task) {
    if (task.assignmentId) {
      notify(
        "This task was assigned by your circle owner, so it can't be deleted.",
      );
      return;
    }
    const opId = stageOp({ type: "remove", taskId: task.id });
    syncCircleTask(task, true);
    notify("Task deleted.");
    try {
      await api(`/tasks/${task.id}`, { method: "DELETE" });
      settleOps([opId], null, task.id);
      refreshTasks().catch((error) => notify(error.message));
    } catch (error) {
      settleOps([opId]);
      syncCircleTask(task);
      refreshTasks().catch(() => {});
      refreshCircleGoals(task.groupIds).catch(() => {});
      notify(error.message);
    }
  }

  async function changeAdmin(group, member, admin) {
    try {
      await api(
        `/groups/${group.id}/members/${encodeURIComponent(member.id)}/admin`,
        { method: "POST", body: JSON.stringify({ admin }) },
      );
      notify(
        admin
          ? `${member.name} is now an admin.`
          : `${member.name} is no longer an admin.`,
      );
    } catch (error) {
      notify(error.message);
    }
  }

  async function removeMember() {
    const { group, member } = memberToRemove;
    setMemberToRemove(null);
    try {
      await api(
        `/groups/${group.id}/members/${encodeURIComponent(member.id)}`,
        { method: "DELETE" },
      );
      notify(`${member.name} was removed from ${group.name}.`);
    } catch (error) {
      notify(error.message);
    }
  }

  async function saveAssignment(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      title: String(form.get("title") || "").trim(),
      description: String(form.get("description") || "").trim(),
      category: String(form.get("category") || "Personal"),
      dueDate: String(form.get("dueDate") || "") || null,
      priority: String(form.get("priority") || "normal"),
      targetMinutes: Math.min(
        1440,
        Math.max(1, Math.round(Number(form.get("targetMinutes")) || 25)),
      ),
      includeSelf: form.get("includeSelf") === "on",
      assigneeIds: form.getAll("assigneeIds").map(String),
    };
    if (!body.assigneeIds.length) delete body.assigneeIds;
    if (!body.title || body.title.length > 120) {
      notify("Task titles must be 1–120 characters.");
      return;
    }
    try {
      const result = await api(`/groups/${activeGroup.id}/assignments`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setAssignDialog(false);
      notify(
        `Assigned to ${result.assigned} ${result.assigned === 1 ? "member" : "members"}.`,
      );
    } catch (error) {
      notify(error.message);
    }
  }

  async function deleteAssignment(assignment) {
    try {
      await api(`/assignments/${assignment.id}`, { method: "DELETE" });
      setAssignmentToDelete(null);
      notify("Assigned task removed for everyone.");
    } catch (error) {
      setAssignmentToDelete(null);
      notify(error.message);
    }
  }

  async function addFriend(target) {
    try {
      const payload = typeof target === "string" ? { email: target } : target;
      const added = await api("/friend-requests", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      await Promise.all([loadWorkspace(), loadActivity()]);
      setSearchResults((current) =>
        current.map((person) =>
          person.id === added.id ? { ...person, requestStatus: "sent" } : person,
        ),
      );
      notify(`Friend request sent to ${added.name}.`);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.message };
    }
  }

  async function createCircle(name) {
    try {
      const circle = await api("/groups", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setGroups((current) => [...current, circle]);
      setActiveGroup(circle);
      setCircleDialog(false);
      notify(`${circle.name} created.`);
    } catch (error) {
      notify(error.message);
      throw error;
    }
  }

  async function addCircleMember(group, friend) {
    try {
      await api(`/groups/${group.id}/members`, {
        method: "POST",
        body: JSON.stringify({ userId: friend.id }),
      });
      await loadWorkspace();
      notify(`${friend.name} added to ${group.name}.`);
    } catch (error) {
      notify(error.message);
    }
  }

  async function createInviteLink(group) {
    try {
      const invitation = await api(`/groups/${group.id}/invite`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const link = `${window.location.origin}/join/${invitation.token}`;
      setInviteLinks((current) => ({ ...current, [group.id]: link }));
      notify("Invite link ready. It works for 7 days.");
    } catch (error) {
      notify(error.message);
    }
  }

  async function revokeInviteLink(group) {
    try {
      await api(`/groups/${group.id}/invite/revoke`, {
        method: "POST",
        body: "{}",
      });
      setInviteLinks((current) => {
        const next = { ...current };
        delete next[group.id];
        return next;
      });
      notify("Invite link revoked.");
    } catch (error) {
      notify(error.message);
    }
  }

  async function nudgeTask(task) {
    try {
      await api(`/tasks/${task.id}/nudge`, { method: "POST", body: "{}" });
      notify(`Nudge sent to ${task.ownerName}.`);
      return true;
    } catch (error) {
      notify(error.message);
      return false;
    }
  }

  async function nudgeFriendshipStreak(streakId) {
    return api(`/friendship-streaks/${streakId}/nudge`, {
      method: "POST",
      body: "{}",
    });
  }

  async function copyInviteLink(group) {
    const link = inviteLinks[group.id];
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      notify("Circle invite link copied.");
    } catch (error) {
      notify(
        `Couldn't copy the link. Select and copy it manually: ${error.message}`,
      );
    }
  }

  async function openFriend(person) {
    const requestId = ++friendProfileRequestRef.current;
    setProfile(null);
    setFriendProfileLoading(true);
    setPage("circles");
    try {
      const nextProfile = await api(`/friends/${person.id}/profile`, { cache: "no-store" });
      if (requestId === friendProfileRequestRef.current) setProfile(nextProfile);
    } catch (error) {
      if (requestId === friendProfileRequestRef.current) notify(error.message);
    } finally {
      if (requestId === friendProfileRequestRef.current) setFriendProfileLoading(false);
    }
  }

  async function reactToActivity(item, emoji = "❤️") {
    try {
      const response = await api(`/activity/${item.id}/react`, {
        method: "POST",
        body: JSON.stringify({ emoji }),
      });
      setActivity((current) =>
        current.map((entry) =>
          entry.id === item.id ? { ...entry, ...response } : entry,
        ),
      );
    } catch (error) {
      notify(error.message);
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      let avatar = String(form.get("avatar") || "");
      const currentAvatarPath = avatarStoragePath(user.avatar);
      const avatarImage = form.get("avatarImage");
      if (avatarImage instanceof File && avatarImage.size > 0) {
        const compressedImage = await compressAvatarImage(avatarImage);
        const path = `${user.id}/${crypto.randomUUID()}.jpg`;
        const { error: uploadError } = await client.storage
          .from(AVATAR_BUCKET)
          .upload(path, compressedImage, {
            cacheControl: "31536000",
            contentType: "image/jpeg",
            upsert: false,
          });
        if (uploadError) throw uploadError;
        avatar = `photo:${path}`;
      }

      const updated = await api("/profile", {
        method: "PATCH",
        body: JSON.stringify({
          name: String(form.get("name") || "").trim(),
          username: String(form.get("username") || "").trim(),
          bio: String(form.get("bio") || "").trim(),
          avatar,
        }),
      });
      setProfile(updated);
      setUser(updated);
      setProfileEditing(false);

      const nextAvatarPath = avatarStoragePath(updated.avatar);
      if (currentAvatarPath && currentAvatarPath !== nextAvatarPath) {
        const { error: removeError } = await client.storage
          .from(AVATAR_BUCKET)
          .remove([currentAvatarPath]);
        if (removeError) {
          console.error("Could not remove the previous profile photo", removeError);
          notify("Profile saved, but the previous photo could not be removed.");
          return;
        }
      }
      notify("Profile saved.");
    } catch (error) {
      notify(error.message);
    }
  }

  function finishProfileSetup(updated) {
    setUser(updated);
    setProfile(updated);
    writeJson("kinda:boot", { user: updated });
    setShowProfileSetup(false);
    tourInitializedUserRef.current = null;
    notify("Your profile is ready. People can find you by your username.");
  }

  function deferProfileSetup() {
    try {
      localStorage.setItem(`kinda:profile-setup-dismissed:${user?.id}`, "1");
    } catch {
      /* profile settings remain available if storage is blocked */
    }
    setShowProfileSetup(false);
    tourInitializedUserRef.current = null;
  }

  async function editMessage(message, content) {
    try {
      await api(`/messages/${message.id}`, {
        method: "PATCH",
        body: JSON.stringify({ content }),
      });
    } catch (error) {
      notify(error.message);
    }
  }

  async function deleteMessage(message) {
    try {
      await api(`/messages/${message.id}`, { method: "DELETE" });
    } catch (error) {
      notify(error.message);
    }
  }

  function handleTyping() {
    if (!activeGroup || Date.now() - typingSentRef.current < 2500) return;
    typingSentRef.current = Date.now();
    api(`/groups/${activeGroup.id}/typing`, {
      method: "POST",
      body: "{}",
    }).catch(() => {});
  }

  async function exportMyData() {
    try {
      const data = await api("/export");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "kinda-export.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      notify(error.message);
    }
  }

  async function deleteAccount(confirm) {
    try {
      await api("/account/delete", {
        method: "POST",
        body: JSON.stringify({ confirm }),
      });
      try {
        await authClient.signOut();
      } catch {
        /* account is already gone */
      }
      try {
        localStorage.removeItem(`kinda:seen:${user.id}`);
      } catch {
        /* ignore */
      }
      clearSavedData(user.id);
      widgetLaunchRequested.current = false;
      if ("serviceWorker" in navigator)
        navigator.serviceWorker.controller?.postMessage({ type: "kinda-widget-clear" });
      setUser(null);
      setProfile(null);
      resetTasks();
      setFriends([]);
      setGroups([]);
      setActiveGroup(null);
      setActivity([]);
      setScreen("landing");
      setPage("home");
    } catch (error) {
      notify(error.message);
    }
  }

  async function shareStreakCard() {
    if (!streak) return;
    try {
      await shareProgressCard({
        kind: "streak",
        title: `${streak.current} day streak`,
        headline: "A flame well kept",
        subtitle: `${user.name} · Kinda streak collection`,
        filename: `kinda-streak-${streak.current}.png`,
        mood: "celebrate",
        displayValue: streak.current,
        displayLabel: "day streak",
        stats: [
          { value: `${streak.best} days`, label: "personal best" },
          {
            value: streak.doneToday
              ? "Saved"
              : `${streak.needed} ${streak.needed === 1 ? "task" : "tasks"} to go`,
            label: "today's checkpoint",
          },
        ],
      });
    } catch (error) {
      notify(error.message || "Couldn't share the streak card.");
    }
  }

  async function shareBadgeCard(badge) {
    try {
      await shareProgressCard({
        kind: "badge",
        title: `${badge.name} badge`,
        headline: badge.name,
        subtitle: `${badge.category} · Kinda keepsake`,
        ribbonText: "BADGE UNLOCKED",
        filename: `kinda-badge-${badge.id}.png`,
        mood: badge.mood,
        mark: badge.mark,
        stats: [{ value: badge.criteria, label: "earned for" }],
      });
    } catch (error) {
      notify(error.message || "Couldn't share the badge.");
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const content = newMessage.trim();
    if (!activeGroup || !content || sendingMessageRef.current) return;
    const groupId = activeGroup.id;
    sendingMessageRef.current = true;
    setSendingMessage(true);
    try {
      await api(`/groups/${groupId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          content,
          replyTo: replyTo?.id,
          mentions: (activeGroup.members || [])
            .filter(
              (member) =>
                member.id !== user.id && content.includes(`@${member.name}`),
            )
            .map((member) => member.id),
        }),
      });
      setReplyTo(null);
      setNewMessage("");
    } catch (error) {
      notify(error.message);
    } finally {
      sendingMessageRef.current = false;
      setSendingMessage(false);
    }
  }

  if (loading) return <KindaLoader />;
  if (screen === "invite" && !user)
    return (
      <InviteScreen
        invitation={invitePreview}
        error={inviteError}
        onSignup={() => setScreen("signup")}
        onLogin={() => setScreen("login")}
        onHome={() => {
          setInviteToken("");
          setScreen("landing");
          window.history.replaceState(null, "", "/");
        }}
      />
    );
  if (screen === "landing" && !user)
    return (
      <Landing
        onStart={() => setScreen("signup")}
        onLogin={() => setScreen("login")}
      />
    );
  if (
    ["signup", "login", "forgot", "reset"].includes(screen) &&
    (!user || screen === "reset")
  ) {
    return (
      <AuthScreen
        mode={screen}
        setMode={(next) => {
          setAuthError("");
          setAuthNotice("");
          setScreen(next);
        }}
        onSubmit={submitAuth}
        onGoogle={submitGoogleAuth}
        googleEnabled={googleSignInEnabled}
        error={authError}
        notice={authNotice}
        busy={authBusy}
        inviteName={invitePreview?.name}
      />
    );
  }

  const activeTimer = tasks.find((task) => task.timerStartedAt && !task.done);
  const activePage = pages.find((item) => item.id === page) || pages[0];
  return (
    <ClockProvider>
      <main className={`app-shell ${menuOpen ? "menu-open" : ""}`}>
        <aside className="sidebar">
          <button
            className="wordmark wordmark-button"
            onClick={() => navigate("home")}
          >
            kinda<span className="wordmark-flame"><Kindle mood="happy" size={22} /></span>
          </button>
          <nav className="side-nav" aria-label="Main navigation">
            {[
              ["Plan", ["home", "tasks", "weekly", "growth"]],
              ["Together", ["friends", "inbox", "circles", "activity"]],
              ["You", ["profile", "badges", "settings"]],
            ].map(([heading, ids]) => (
              <div className="nav-group" key={heading}>
                <p className="side-label">{heading}</p>
                {ids.map((id) => {
                  const { label, icon: Icon } = pages.find(
                    (item) => item.id === id,
                  );
                  return (
                    <button
                      key={id}
                      className={`nav-item ${page === id ? "active" : ""}`}
                      data-tour={id === "growth" ? "growth-nav" : undefined}
                      aria-current={page === id ? "page" : undefined}
                      onClick={() => navigate(id)}
                      title={label}
                    >
                      <Icon size={18} />
                      <span>{label}</span>
                      {badges[id] > 0 && (
                        <i
                          key={badges[id]}
                          className="nav-badge"
                          aria-label={`${badges[id]} new`}
                        >
                          {badges[id] > 99 ? "99+" : badges[id]}
                        </i>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <div className="sidebar-friends">
            <div className="side-section-heading">
              <span>YOUR CIRCLES</span>
              <button
                className="icon-quiet"
                onClick={() => setCircleDialog(true)}
                aria-label="Create circle"
              >
                <Plus size={15} />
              </button>
            </div>
            {groups.slice(0, 5).map((group, index) => (
              <button
                className="friend-mini"
                key={group.id}
                onClick={() => {
                  setActiveGroup(group);
                  navigate("circles");
                }}
              >
                <Avatar name={group.name} index={index} />
                <span>{group.name}</span>
              </button>
            ))}
            {!groups.length && (
              <p className="sidebar-empty">Create a circle for your people.</p>
            )}
            <button
              className="sidebar-add-friend"
              onClick={() => setCircleDialog(true)}
            >
              <Plus size={14} /> Create circle
            </button>
          </div>
          <div className="sidebar-bottom">
            <div className="profile-mini">
              <Avatar name={user.name} index={-1} avatar={user.avatar} />
              <button
                className="profile-name"
                onClick={() => navigate("profile")}
              >
                {user.name}
                <small>View profile</small>
              </button>
              <button
                className="icon-quiet signout-icon"
                onClick={signOut}
                aria-label="Log out"
              >
                <LogOut size={15} />
              </button>
            </div>
          </div>
        </aside>

        <button
          className="drawer-backdrop"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
        />

        <section className="main-area">
          <header className="mobile-topbar">
            <button
              className="menu-button"
              data-tour="mobile-menu"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={20} />
              {totalBadges > 0 && <i className="nav-dot" />}
            </button>
            <span className="wordmark">
              kinda<span className="wordmark-flame"><Kindle mood="happy" size={22} /></span>
            </span>
            {Number(streak?.current) > 0 && (
              <span className="topbar-streak" title="Your streak">
                <Flame size={14} aria-hidden="true" /> {streak.current}
              </span>
            )}
          </header>
          {showWhatsNew && !reminderQueue[0] && (
            <WhatsNewBanner
              onClose={closeWhatsNew}
              onTry={() => {
                closeWhatsNew();
                setShowSocialDemo(true);
              }}
            />
          )}
          {showSocialDemo && <SocialUpdatesDemo onClose={() => setShowSocialDemo(false)} />}
          {page === "home" && (
            <HomePage
              onDelete={removeTask}
              onMoveTomorrow={moveTomorrow}
              onQuickAdd={async (event) => {
                const form = event.currentTarget;
                event.preventDefault();
                await saveTask({ preventDefault() {}, currentTarget: form });
                form.reset();
              }}
              user={user}
              todayTasks={todayTasks}
              planTasks={tasks}
              onMoveToToday={moveToToday}
              leaderboardGroupId={leaderboardGroupId ?? groups[0]?.id}
              onSelectLeaderboardGroup={setLeaderboardGroupId}
              activity={activity.slice(0, 4)}
              groups={viewGroups}
              onCreate={(dueDate) => {
                setTaskDialog({ task: null, dueDate });
                if (productTourStep === 0) setProductTourStep(1);
              }}
              onEdit={editTask}
              onComplete={completeTask}
              onTimer={timerTask}
              onReact={reactToActivity}
              onPage={navigate}
              onCircle={(group) => {
                setActiveGroup(group);
                navigate("circles");
              }}
              onCreateCircle={() => setCircleDialog(true)}
              streak={streak}
              loaded={tasksLoaded}
              justDoneId={justDoneId}
              onboarding={
                onboardingHidden ||
                !(tasksLoaded && groupsLoaded && friendsLoaded) ||
                onboardingSteps.every((step) => step.done)
                  ? null
                  : onboardingSteps
              }
              onShareStreak={shareStreakCard}
              onDismissOnboarding={() => {
                setOnboardingHidden(true);
                try {
                  localStorage.setItem("kinda:onboarding-dismissed", "1");
                } catch {
                  /* ignore */
                }
              }}
            />
          )}
          {page === "tasks" && (
            <TasksPage
              loaded={tasksLoaded}
              justDoneId={justDoneId}
              tasks={filteredTasks}
              recentTasks={recentPastTasks}
              todayPool={todayTasks}
              onMoveToToday={moveToToday}
              filter={filter}
              setFilter={setFilter}
              onCreate={() => setTaskDialog({ task: null })}
              onEdit={editTask}
              onComplete={completeTask}
              onTimer={timerTask}
              onDelete={removeTask}
            />
          )}
          {page === "friends" && (
            <FriendsPage
              friends={friends}
              groups={viewGroups}
              activity={activity}
              user={user}
              query={friendSearch}
              setQuery={setFriendSearch}
              results={searchResults}
              searchLoading={friendSearchLoading}
              requestApi={api}
              onNudgeStreak={nudgeFriendshipStreak}
              onAdd={addFriend}
              onRequestsChanged={async () => {
                await Promise.all([loadWorkspace(), loadActivity()]);
              }}
              onOpen={openFriend}
              onShareTask={(friend) => setTaskDialog({ task: null, sharedWith: [friend.id] })}
              onOpenCircles={() => navigate("circles")}
              onReact={reactToActivity}
              onNotify={notify}
            />
          )}
          {page === "inbox" && (
            <InboxPage
              api={api}
              client={client}
              friends={friends}
              user={user}
              onNotify={notify}
              initialMode={inboxInitialMode}
              circleChat={{
                groups,
                activeGroup,
                user,
                setActiveGroup: (group) => { setActiveGroup(group); setChatMobileOpen(true); },
                messages,
                value: newMessage,
                setValue: setNewMessage,
                onSend: sendMessage,
                sending: sendingMessage,
                mobileOpen: chatMobileOpen,
                onMobileBack: () => setChatMobileOpen(false),
                onInvite: () => setCircleDialog(true),
                typingNames: (typingByGroup[activeGroup?.id] || []).filter((row) => Date.now() - row.receivedAt < 5000).map((row) => row.name),
                replyTo,
                onReply: setReplyTo,
                onCancelReply: () => setReplyTo(null),
                onEdit: editMessage,
                onDelete: deleteMessage,
                onTyping: handleTyping,
                dividerTime: chatDivider && chatDivider.groupId === activeGroup?.id ? chatDivider.time : null,
              }}
            />
          )}
          {page === "circles" && (
            <CirclesPage
              groups={viewGroups}
              activeGroup={viewActiveGroup}
              onSelect={setActiveGroup}
              sharedTasks={sharedTasksToday}
              earlierCount={sharedTasks.length - sharedTasksToday.length}
              friends={friends}
              onShareTask={(friend) => setTaskDialog({ task: null, sharedWith: [friend.id] })}
              query={friendSearch}
              setQuery={setFriendSearch}
              results={searchResults}
              searchLoading={friendSearchLoading}
              inviteLink={activeGroup ? inviteLinks[activeGroup.id] : null}
              profile={profile?.id !== user.id ? profile : null}
              profileLoading={friendProfileLoading}
              user={user}
              onAdd={async (person) => {
                const result = await addFriend(person);
                if (result.ok) await loadActivity();
                return result;
              }}
              requestApi={api}
              onRequestsChanged={async () => {
                await Promise.all([loadWorkspace(), loadActivity()]);
              }}
              onInvite={() => document.getElementById("people-search-input")?.focus()}
              onOpen={openFriend}
              onCloseProfile={() => { friendProfileRequestRef.current += 1; setFriendProfileLoading(false); setProfile(null); }}
              onCreateCircle={() => setCircleDialog(true)}
              onAddMember={addCircleMember}
              onCreateInvite={createInviteLink}
              onCopyInvite={copyInviteLink}
              onCreateTask={() =>
                setTaskDialog({
                  task: null,
                  groupIds: activeGroup ? [activeGroup.id] : [],
                })
              }
              onOpenChat={() => { setInboxInitialMode("circles"); navigate("inbox"); setChatMobileOpen(true); }}
              onOpenInbox={() => { setInboxInitialMode("direct"); navigate("inbox"); }}
              challengeApi={challengeApi}
              onChallengeChanged={() => refreshTasks().catch(() => {})}
              onWarrior={setWarrior}
              onNotify={notify}
              recap={recap}
              onNudge={nudgeTask}
              onRevokeInvite={revokeInviteLink}
              onLeave={setLeaveTarget}
              assignments={assignments}
              onAssign={() => setAssignDialog(true)}
              onDeleteAssignment={setAssignmentToDelete}
              onSetAdmin={changeAdmin}
              onRemoveMember={(group, member) =>
                setMemberToRemove({ group, member })
              }
              onWeeklyReport={setWeeklyGroup}
            />
          )}
          {page === "activity" && (
            <ActivityPage
              activity={activity}
              nudges={nudges}
              userId={user.id}
              onReact={reactToActivity}
              onFindPeople={() => navigate("circles")}
            />
          )}
          {page === "chat" && (
            <ChatPage
              groups={groups}
              activeGroup={activeGroup}
              setActiveGroup={(group) => {
                setActiveGroup(group);
                setChatMobileOpen(true);
              }}
              messages={messages}
              user={user}
              value={newMessage}
              setValue={setNewMessage}
              onSend={sendMessage}
              sending={sendingMessage}
              friends={friends}
              mobileOpen={chatMobileOpen}
              onMobileBack={() => setChatMobileOpen(false)}
              onInvite={() => setCircleDialog(true)}
              typingNames={(typingByGroup[activeGroup?.id] || [])
                .filter((row) => Date.now() - row.receivedAt < 5000)
                .map((row) => row.name)}
              replyTo={replyTo}
              onReply={setReplyTo}
              onCancelReply={() => setReplyTo(null)}
              onEdit={editMessage}
              onDelete={deleteMessage}
              onTyping={handleTyping}
              dividerTime={
                chatDivider && chatDivider.groupId === activeGroup?.id
                  ? chatDivider.time
                  : null
              }
            />
          )}
          {page === "growth" && (
            <React.Suspense fallback={<p className="quiet-empty">Loading your patterns…</p>}>
              <GrowthPage
                tasks={tasks}
                userId={user?.id}
                streak={streak}
                onMoveTomorrow={moveTomorrow}
                onCompleteTask={(task) => completeTask(task, true)}
                onStartTask={(task) => timerTask(task, "start")}
                onCreateTask={(title) => setTaskDialog({ task: null, dueDate: localDate(), initialTitle: title })}
                onTourComplete={productTourStep === 4 ? finishProductTour : undefined}
                api={api}
              />
            </React.Suspense>
          )}
          {page === "badges" && (
            <BadgeCollection
              data={badgeData}
              loading={badgeLoading}
              onShareBadge={shareBadgeCard}
            />
          )}
          {page === "weekly" && (
            <React.Suspense fallback={<p className="quiet-empty">Loading your weekly report…</p>}>
              <WeeklyPage tasks={tasks} userName={user.name} onError={notify} api={api} />
            </React.Suspense>
          )}
          {page === "profile" && (
            <ProfilePage
              user={profile || user}
              friends={friends}
              streak={streak}
              badgeData={badgeData}
              badgeLoading={badgeLoading}
              onBadges={() => navigate("badges")}
              editing={profileEditing}
              setEditing={setProfileEditing}
              onSave={saveProfile}
              onFriend={openFriend}
            />
          )}
          {page === "settings" && (
            <SettingsPage
              user={user}
              api={api}
              onError={notify}
              onSignOut={signOut}
              theme={theme}
              setTheme={setTheme}
              notifPermission={notifPermission}
              onEnableNotifications={() =>
                Notification.requestPermission().then(setNotifPermission)
              }
              onExport={exportMyData}
              onDelete={deleteAccount}
              pushOn={pushOn}
              onTogglePush={() => (pushOn ? disablePush() : enablePush())}
              onWhatsNew={() => setShowWhatsNew(true)}
              accent={accent}
              setAccent={setAccent}
              soundEnabled={soundEnabled}
              onSoundEnabledChange={updateSoundEnabled}
            />
          )}
        </section>

        {taskDialog && (
          <TaskDialog
            task={taskDialog.task}
            initialDueDate={taskDialog.dueDate}
            initialTitle={taskDialog.initialTitle}
            tourStep={productTourStep}
            saveBusy={taskTourSaving}
            onTourTitleEntered={() => setProductTourStep(2)}
            groups={groups}
            friends={friends}
            initialGroupIds={taskDialog.groupIds}
            initialSharedWith={taskDialog.sharedWith}
            onClose={() => {
              if (taskTourSaving) return;
              setTaskDialog(null);
              if (productTourStep === 1 || productTourStep === 2) setProductTourStep(0);
            }}
            onSave={saveTask}
          />
        )}
        {assignDialog && activeGroup && (
          <AssignDialog
            group={viewActiveGroup || activeGroup}
            userId={user.id}
            onClose={() => setAssignDialog(false)}
            onSubmit={saveAssignment}
          />
        )}
        {assignmentToDelete && (
          <ConfirmDialog
            title="Remove this assigned task?"
            confirmLabel="Remove for everyone"
            danger
            onConfirm={() => deleteAssignment(assignmentToDelete)}
            onCancel={() => setAssignmentToDelete(null)}
          >
            <p>
              “{assignmentToDelete.title}” will be removed from every member’s
              list, including anything they have already completed.
            </p>
          </ConfirmDialog>
        )}
        {memberToRemove && (
          <ConfirmDialog
            title={`Remove ${memberToRemove.member.name}?`}
            confirmLabel="Remove from circle"
            danger
            onConfirm={removeMember}
            onCancel={() => setMemberToRemove(null)}
          >
            <p>
              {memberToRemove.member.name} will lose access to{" "}
              {memberToRemove.group.name}’s chat and tasks, and any tasks
              assigned to them here will be removed. They can only come back
              with a new invite.
            </p>
          </ConfirmDialog>
        )}
        {weeklyGroup && (
          <Modal
            title="Circle weekly report"
            subtitle={weeklyGroup.name}
            onClose={() => setWeeklyGroup(null)}
          >
            <React.Suspense fallback={<p className="quiet-empty">Loading circle report…</p>}>
              <CircleWeeklyPanel
                fetchWeek={(weekStart) =>
                  api(
                    `/groups/${weeklyGroup.id}/weekly?week=${weekStart}&tz=${new Date().getTimezoneOffset()}`,
                  )
                }
                onError={notify}
              />
            </React.Suspense>
          </Modal>
        )}
        {circleDialog && (
          <CircleDialog
            onClose={() => setCircleDialog(false)}
            onSubmit={createCircle}
          />
        )}
        {banner && (
          <InAppBanner
            banner={banner}
            onClose={() => setBanner(null)}
            onOpen={() => {
              const target = banner;
              setBanner(null);
              if (target.kind === "chat") {
                const group = groups.find((item) => item.id === target.groupId);
                if (group) setActiveGroup(group);
                navigate("inbox");
                setChatMobileOpen(true);
              } else navigate("activity");
            }}
          />
        )}
        {focusTask && (
          <FocusMode
            task={focusTask}
            onClose={() => setFocusTaskId(null)}
            onToggle={() =>
              updateTask(focusTask, focusTask.timerStartedAt ? "stop" : "start")
            }
            onDone={() => {
              updateTask(focusTask, "complete", { done: true });
              setFocusTaskId(null);
            }}
            onExtend={(minutes) => extendFocus(focusTask, minutes)}
          />
        )}
        {leaveTarget && (
          <ConfirmDialog
            title={`Leave ${leaveTarget.name}?`}
            confirmLabel="Leave circle"
            danger
            onConfirm={() => leaveCircle(leaveTarget)}
            onCancel={() => setLeaveTarget(null)}
          >
            <p>
              You’ll stop seeing this circle’s chat and tasks, and the tasks you
              shared with it will be removed from the circle.
              {leaveTarget.ownerId === user.id
                ? " Ownership passes to the member who has been here longest."
                : ""}
            </p>
          </ConfirmDialog>
        )}
        {moveTomorrowTarget && (
          <ConfirmDialog
            title="Move this task to tomorrow?"
            confirmLabel={moveTomorrowBusy ? "Moving…" : "Move to tomorrow"}
            busy={moveTomorrowBusy}
            onConfirm={confirmMoveTomorrow}
            onCancel={() => setMoveTomorrowTarget(null)}
          >
            <p>
              “{moveTomorrowTarget.title}” will move to tomorrow. You’ll be able
              to undo it right afterward.
            </p>
          </ConfirmDialog>
        )}
        {reminderQueue[0] && (
          <ReminderDialog
            reminder={reminderQueue[0]}
            onDismiss={() => setReminderQueue((queue) => queue.slice(1))}
            onDone={() => {
              const task = reminderQueue[0];
              setReminderQueue((queue) => queue.slice(1));
              updateTask(task, "complete", { done: true });
            }}
          />
        )}
        {productTourStep >= 0 && !reminderQueue[0] && (
          <ProductTour
            stepIndex={productTourStep}
            onSkip={finishProductTour}
            menuOpen={menuOpen}
            taskTourSaving={taskTourSaving}
          />
        )}
        {kindleToast && !celebrationType && !kindleCheer && !kindleCreated && (
          <KindleToast toast={kindleToast} onDone={() => setKindleToast(null)} />
        )}
        {kindleCheer && !celebrationType && !kindleCreated && (
          <KindleCheer cheer={kindleCheer} onDone={() => setKindleCheer(null)} />
        )}
        {warrior && (
          <KindleWarrior
            scene={warrior.scene}
            title={warrior.title}
            line={warrior.line}
            onDone={() => setWarrior(null)}
          />
        )}
        {kindleCreated && (
          <KindleCreated created={kindleCreated} onDone={() => setKindleCreated(null)} />
        )}
        {celebrationType && (
          <CelebrationDialog
            type={celebrationType}
            streakInfo={celebrationStreak}
            onWeekCompleteReveal={playKindleWeekComplete}
            onShareStreak={shareStreakCard}
            onClose={() => setCelebrationType(null)}
          />
        )}
        {badgeQueue[0] &&
          !celebrationType &&
          !kindleCheer &&
          !kindleCreated &&
          !kindleToast &&
          !warrior && (
            <BadgeUnlock
              badge={badgeQueue[0]}
              onShown={playChime}
              onShare={shareBadgeCard}
              onDone={() => setBadgeQueue((current) => current.slice(1))}
            />
          )}
        {showProfileSetup && user && (
          <ProfileSetupModal
            user={user}
            api={api}
            onComplete={finishProfileSetup}
            onLater={deferProfileSetup}
          />
        )}
        {showOnboardingSurvey && !showProfileSetup && productTourStep < 0 && tourInitializedUserRef.current === user?.id && (
          <OnboardingSurvey
            onSubmit={saveOnboardingSurvey}
            onSkip={() => saveOnboardingSurvey({ skipped: true })}
          />
        )}
        {toast && (
          <div className={`toast ${toast.action ? "toast-with-action" : ""}`} role="status">
            <span className="toast-mark">
              <Check size={15} />
            </span>
            <span className="toast-message">{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                className="toast-action"
                onClick={toast.action.onClick}
              >
                {toast.action.label}
              </button>
            )}
          </div>
        )}
        {!taskDialog && (page === "home" || page === "tasks") && (
          <button
            type="button"
            className="fab-add"
            aria-label="New task"
            onClick={() => setTaskDialog({ task: null })}
          >
            <Plus size={24} />
          </button>
        )}
        {activeTimer && (
          <RunningTimer
            task={activeTimer}
            onOpen={() => setFocusTaskId(activeTimer.id)}
          />
        )}
      </main>
    </ClockProvider>
  );
}

//#endregion Workspace app and navigation
//#region Shared reusable components
function RunningTimer({ task, onOpen }) {
  const tick = useClock();
  const remaining =
    task.targetMinutes * 60 -
    task.elapsedSeconds -
    Math.max(0, Math.floor((tick - Date.parse(task.timerStartedAt)) / 1000));
  return (
    <button
      className="running-timer"
      aria-live="off"
      onClick={onOpen}
      aria-label="Open focus mode"
    >
      <span className="timer-live-dot" />
      <Clock3 size={14} />
      <span>{formatTime(remaining)}</span>
      <small>{task.title}</small>
    </button>
  );
}

const AVATAR_BUCKET = "profile-avatars";
const AVATAR_INPUT_MAX_BYTES = 12 * 1024 * 1024;
const AVATAR_OUTPUT_MAX_BYTES = 1024 * 1024;
const AVATAR_MAX_DIMENSION = 512;
const AVATAR_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function avatarStoragePath(value) {
  const match = /^photo:([0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg)$/i.exec(
    String(value || ""),
  );
  return match?.[1] || "";
}

function avatarImageSource(value) {
  const avatar = String(value || "");
  if (avatar.startsWith("blob:")) return avatar;
  const path = avatarStoragePath(avatar);
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, "");
  return path && supabaseUrl
    ? `${supabaseUrl}/storage/v1/object/public/${AVATAR_BUCKET}/${path}`
    : "";
}

async function compressAvatarImage(file) {
  if (!AVATAR_IMAGE_TYPES.includes(file.type.toLowerCase())) {
    throw new Error("Choose a JPG, PNG, or WebP image.");
  }
  if (file.size > AVATAR_INPUT_MAX_BYTES) {
    throw new Error("Choose an image smaller than 12 MB.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = objectUrl;
      });
    } catch {
      throw new Error("This image could not be opened. Try another photo.");
    }
    if (
      !image.naturalWidth ||
      !image.naturalHeight ||
      image.naturalWidth * image.naturalHeight > 40_000_000
    ) {
      throw new Error("Choose a photo with dimensions under 40 megapixels.");
    }

    const scale = Math.min(
      1,
      AVATAR_MAX_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not process this image.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.82, 0.68, 0.54]) {
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (result) =>
            result
              ? resolve(result)
              : reject(new Error("Your browser could not compress this image.")),
          "image/jpeg",
          quality,
        );
      });
      if (blob.size <= AVATAR_OUTPUT_MAX_BYTES) return blob;
    }
    throw new Error("This image is still too large after compression. Try another photo.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function parseAvatar(value) {
  const [color, emoji = ""] = String(value || "").split("|");
  return avatarColorKeys.includes(color) ? { color, emoji } : null;
}

function Avatar({ name, index = 0, large = false, avatar }) {
  const custom = parseAvatar(avatar);
  const imageSource = avatarImageSource(avatar);
  const colors = [
    "avatar-terracotta",
    "avatar-sand",
    "avatar-rose",
    "avatar-olive",
  ];
  const color = custom
    ? `avatar-c-${custom.color}`
    : index < 0
      ? "avatar-self"
      : colors[index % colors.length];
  return (
    <span
      className={`avatar ${color} ${large ? "avatar-large" : ""} ${custom?.emoji ? "avatar-emoji" : ""}`}
    >
      {imageSource ? (
        <img src={imageSource} alt="" decoding="async" />
      ) : (
        custom?.emoji || initials(name)
      )}
    </span>
  );
}

function AvatarPicker({ name, defaultValue }) {
  const start = parseAvatar(defaultValue);
  const [color, setColor] = useState(start?.color || "terracotta");
  const [emoji, setEmoji] = useState(start?.emoji || "");
  const [avatarValue, setAvatarValue] = useState(
    defaultValue || `${start?.color || "terracotta"}|${start?.emoji || ""}`,
  );
  const [photoPreview, setPhotoPreview] = useState(() =>
    avatarImageSource(defaultValue),
  );
  const [photoError, setPhotoError] = useState("");
  const fileInput = useRef(null);

  useEffect(() => {
    if (!photoPreview.startsWith("blob:")) return undefined;
    return () => URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  function choosePreset(nextColor, nextEmoji) {
    setColor(nextColor);
    setEmoji(nextEmoji);
    setAvatarValue(`${nextColor}|${nextEmoji}`);
    setPhotoPreview("");
    setPhotoError("");
    if (fileInput.current) fileInput.current.value = "";
  }

  function choosePhoto(event) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    if (!AVATAR_IMAGE_TYPES.includes(file.type.toLowerCase())) {
      setPhotoError("Choose a JPG, PNG, or WebP image.");
      event.currentTarget.value = "";
      setPhotoPreview(avatarImageSource(avatarValue));
      return;
    }
    if (file.size > AVATAR_INPUT_MAX_BYTES) {
      setPhotoError("Choose an image smaller than 12 MB.");
      event.currentTarget.value = "";
      setPhotoPreview(avatarImageSource(avatarValue));
      return;
    }
    setPhotoError("");
    setPhotoPreview(URL.createObjectURL(file));
  }

  return (
    <div className="avatar-picker">
      <input type="hidden" name="avatar" value={avatarValue} />
      <div className="avatar-picker-preview">
        <Avatar name={name} avatar={photoPreview || avatarValue} large />
        <span>
          {photoPreview
            ? "Photo preview"
            : "Pick a color and a character, or add a photo"}
        </span>
      </div>
      <div className="avatar-upload-row">
        <label className="button button-secondary avatar-upload">
          Choose a photo
          <input
            ref={fileInput}
            type="file"
            name="avatarImage"
            accept="image/jpeg,image/png,image/webp"
            aria-label="Choose a profile photo"
            onChange={choosePhoto}
          />
        </label>
        <span className="avatar-upload-note">
          JPG, PNG, or WebP. Automatically resized to 512 px and compressed.
        </span>
        {photoError && (
          <p className="form-error" role="alert">
            {photoError}
          </p>
        )}
      </div>
      <div className="avatar-preset-panel">
        <div className="avatar-choice-section">
          <span id="avatar-color-label" className="avatar-choice-label">
            Color
          </span>
          <div
            className="avatar-swatches"
            role="radiogroup"
            aria-labelledby="avatar-color-label"
          >
            {avatarColorKeys.map((key) => (
              <button
                type="button"
                key={key}
                role="radio"
                aria-checked={!photoPreview && color === key}
                aria-label={key}
                className={`swatch avatar-c-${key} ${!photoPreview && color === key ? "selected" : ""}`}
                onClick={() => choosePreset(key, emoji)}
              />
            ))}
          </div>
        </div>
        <div className="avatar-choice-section">
          <span id="avatar-character-label" className="avatar-choice-label">
            Character
          </span>
          <div
            className="avatar-emoji-grid"
            role="radiogroup"
            aria-labelledby="avatar-character-label"
          >
            <button
              type="button"
              role="radio"
              aria-checked={!photoPreview && emoji === ""}
              className={`emoji-option emoji-initials ${!photoPreview && emoji === "" ? "selected" : ""}`}
              onClick={() => choosePreset(color, "")}
            >
              Aa
            </button>
            {avatarEmojis.map((item) => (
              <button
                type="button"
                key={item}
                role="radio"
                aria-checked={!photoPreview && emoji === item}
                className={`emoji-option ${!photoPreview && emoji === item ? "selected" : ""}`}
                onClick={() => choosePreset(color, item)}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function GroupLeaderboard({
  group,
  userId,
  compact = false,
  onOpen,
  onSelectGroup,
  groups = [],
}) {
  const members = [...(group.members || [])].sort(
    (left, right) =>
      right.doneCount - left.doneCount || left.name.localeCompare(right.name),
  );
  let currentRank = 0;
  let previousDone = null;
  const allRanked = members.map((member, index) => {
    if (member.doneCount !== previousDone) currentRank = index + 1;
    previousDone = member.doneCount;
    return { ...member, rank: currentRank };
  });
  const ranked = compact ? allRanked.slice(0, 3) : allRanked;

  return (
    <section
      className={`leaderboard-card ${compact ? "leaderboard-compact" : ""}`}
    >
      <div className="section-title-row">
        <div>
          <p className="eyebrow">{compact ? "CIRCLE STANDINGS" : group.name}</p>
          <h2>
            <Trophy size={17} /> Today’s leaderboard
          </h2>
        </div>
        <div className="leaderboard-actions">
          {groups.length > 1 && onSelectGroup && (
            <select
              aria-label="Leaderboard circle"
              value={group.id}
              onChange={(event) => onSelectGroup(event.target.value)}
            >
              {groups.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
          {onOpen && (
            <button className="text-link" onClick={onOpen}>
              {compact ? "Open circle" : "Circle tasks"}{" "}
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      </div>
      {!compact && ranked.length >= 2 && (
        <div className="podium" role="img" aria-label="Top three in this circle today">
          {[1, 0, 2].filter((slot) => ranked[slot]).map((slot) => {
            const member = ranked[slot];
            return (
              <div className={`podium-slot podium-${slot + 1}`} key={member.id}>
                {slot === 0 && <Trophy size={22} className="podium-trophy" />}
                <Avatar name={member.name} avatar={member.avatar} large={slot === 0} />
                <b>{member.id === userId ? "You" : member.name.split(" ")[0]}</b>
                <small>{member.doneCount} done</small>
                <div className="podium-block"><span>{slot + 1}</span></div>
              </div>
            );
          })}
        </div>
      )}
      {ranked.length ? (
        <ol className="leaderboard-list">
          {(!compact && ranked.length >= 2 ? ranked.slice(3) : ranked).map((member) => (
            <li
              className={`leaderboard-row ${member.rank === 1 ? "leaderboard-first" : ""}`}
              key={member.id}
            >
              <span className="leaderboard-rank">
                {member.rank === 1 ? (
                  <Trophy size={15} />
                ) : member.rank === 2 ? (
                  <span aria-label="Runner-up">🥈</span>
                ) : (
                  `#${member.rank}`
                )}
              </span>
              <Avatar name={member.name} avatar={member.avatar} />
              <span className="leaderboard-person">
                <b>
                  {member.name}
                  {member.id === userId ? " (you)" : ""}
                </b>
                <small>
                  {member.id === group.ownerId
                    ? "Circle owner"
                    : member.rank === 1
                      ? "Leading the way"
                      : member.rank === 2
                        ? "Runner-up"
                        : "Keep it going"}
                </small>
              </span>
              <strong>
                {member.doneCount}
                <small>/{member.taskCount} done</small>
              </strong>
            </li>
          ))}
        </ol>
      ) : (
        <p className="quiet-empty">
          Invite people to your circle to start a leaderboard.
        </p>
      )}
      {members.length > ranked.length && (
        <p className="leaderboard-more">
          Showing the top {ranked.length} of {members.length} members.
        </p>
      )}
    </section>
  );
}

function CelebrationDialog({
  type,
  streakInfo,
  onClose,
  onWeekCompleteReveal,
  onShareStreak,
}) {
  if (type === "streak" && streakInfo) {
    const weekComplete =
      streakInfo.week?.length === 7 &&
      streakInfo.week.every((day) => day.qualified);
    return createPortal(
      <div
        className="celebration-backdrop kd-streak-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <section
          className={`kd-streak-card${weekComplete ? " is-week-complete" : ""}`}
          role="dialog"
          aria-modal="true"
          aria-label={weekComplete ? "Perfect week complete" : "Streak continued"}
        >
          <div className="kd-streak-content">
            <KindleStreak
              to={streakInfo.to}
              scene={streakInfo.scene}
              week={streakInfo.week}
              onWeekCompleteReveal={onWeekCompleteReveal}
            />
            <button type="button" className="kd-share" onClick={onShareStreak}>
              <Share size={16} strokeWidth={2.5} />
              Share this streak
            </button>
            <button className="kd-go" onClick={onClose}>
              Keep going
            </button>
          </div>
        </section>
      </div>,
      document.body,
    );
  }
  const celebration =
    type === "streak"
      ? {
          eyebrow: "STREAK CONTINUED",
          title: "You kept the rhythm.",
          body: "Today counts toward your streak. Small, steady progress adds up.",
        }
      : type === "leaderboard"
        ? {
            eyebrow: "TOP OF YOUR CIRCLE",
            title: "You’re leading today.",
            body: "Your circle can see the progress you’ve made. Keep cheering each other on.",
          }
        : {
            eyebrow: "YOU DID IT",
            title: "Every task, done.",
            body: "You showed up and finished what you set out to do. Take a moment to celebrate—you earned it.",
          };
  return (
    <div
      className="celebration-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="celebration-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="celebration-title"
      >
        <div className="celebration-confetti" aria-hidden="true">
          {Array.from({ length: 16 }, (_, index) => (
            <span key={index} style={{ "--confetti-index": index }} />
          ))}
        </div>
        <div className="celebration-kindle-stage">
          <span className="celebration-kindle-aura" aria-hidden="true" />
          <Kindle
            mood={type === "leaderboard" ? "cheer" : "celebrate"}
            size={128}
            animate
            className="celebration-kindle"
          />
        </div>
        <p className="eyebrow">{celebration.eyebrow}</p>
        <h2 id="celebration-title">{celebration.title}</h2>
        <p>{celebration.body}</p>
        <button className="button button-primary" onClick={onClose}>
          Keep going <ArrowRight size={15} />
        </button>
      </section>
    </div>
  );
}

function PageHeader({ eyebrow, title, description, action }) {
  const label =
    typeof eyebrow === "string" &&
    eyebrow.length > 1 &&
    eyebrow === eyebrow.toUpperCase()
      ? eyebrow.charAt(0) + eyebrow.slice(1).toLowerCase()
      : eyebrow;
  return (
    <header className="page-header">
      <div>
        {label && <p className="eyebrow">{label}</p>}
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {action}
    </header>
  );
}

function HelpTip({ title, children }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (box.current && !box.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <span className="help-tip" ref={box}>
      <button
        type="button"
        className="help-tip-button"
        aria-label={`How this works: ${title}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        ?
      </button>
      {open && (
        <span className="help-tip-card" role="note">
          <b>{title}</b>
          {children}
        </span>
      )}
    </span>
  );
}

const HELP_ITEMS = [
  [
    "What counts for my streak?",
    "A day counts when you complete at least 2 tasks. If you plan more than 2, complete at least half. Today can still be saved until the day ends.",
  ],
  [
    "Why did my streak end?",
    "A past day had fewer than 2 completed tasks, or you completed less than half of 3 or more planned tasks. Start again today and the count builds back up.",
  ],
  [
    "What does moved mean?",
    "If you move a task to another day, it counts as not done on the day you first planned it. It shows up on the new day too, where finishing it counts.",
  ],
  [
    "How do repeating tasks work?",
    "A repeating task makes its next copy for you. Pick every day, weekdays, every week, or choose the exact days you want, like Monday, Wednesday and Friday.",
  ],
  [
    "What are circles?",
    "A circle is a small group that shares tasks. Owners and admins can assign one task to everyone, and the leaderboard shows who has finished the most today.",
  ],
  [
    "What do others in my circle see?",
    "Only the tasks you choose to share with a circle. Everything else stays on your own list.",
  ],
  [
    "Who is Kindle?",
    "Kindle is your flame. He cheers when you finish a task and grows with your streak.",
  ],
];

function HelpSection() {
  return (
    <section className="settings-section">
      <div className="section-title-row">
        <div>
          <p className="eyebrow">HELP</p>
          <h2>How Kinda works</h2>
        </div>
      </div>
      <div className="help-list">
        {HELP_ITEMS.map(([question, answer]) => (
          <details key={question}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function StreakLine({ streak, done, total, onShare }) {
  const threshold = Number(streak.percent) || 50;
  const minTasks = Number(streak.minTasks) || 2;
  const current = Number(streak.current) || 0;
  const reached = total >= minTasks &&
    done >= Math.max(minTasks, Math.ceil((total * threshold) / 100));
  const needed = Math.max(
    0,
    Math.max(minTasks, Math.ceil((total * threshold) / 100)) - done,
  );
  const atRisk = !reached && current > 0 && new Date().getHours() >= 18;
  const lost = current === 0 && Number(streak.best) > 0 &&
    done === 0 && total >= minTasks;
  let mood = "happy";
  if (reached) mood = "proud";
  else if (atRisk) mood = "sleepy";
  else if (lost) mood = "sad";
  else if (total >= minTasks && needed === 1) mood = "enc";
  let message;
  if (atRisk)
    message = `${needed || minTasks - total} more to keep your ${current}-day streak.`;
  else if (lost)
    message = "A fresh start today.";
  else if (reached)
    message = "Today’s goal reached.";
  else if (atRisk && total < minTasks && done >= total)
    message = `Add and complete ${minTasks - total} more task${minTasks - total === 1 ? "" : "s"} to keep your ${current}-day streak.`;
  else if (total < minTasks)
    message = `Plan at least ${minTasks} tasks and complete them to reach today’s goal.`;
  else if (atRisk)
    message = `${needed} more to keep your ${current}-day streak.`;
  else if (done === 0)
    message = "Start with one small task.";
  else if (needed === 1)
    message = "One more to go.";
  else
    message = `${needed} more to reach today’s goal.`;
  return (
    <div className="streak-line">
      <span className="streak-kindle">
        <Kindle mood={mood} size={34} animate={mood !== "sleepy" && mood !== "sad"} />
      </span>
      <b>{current > 0 ? `${current}-day streak` : "Start a streak"}</b>
      <HelpTip title="How streaks work">
        <span>
          Complete at least {minTasks} tasks. If you plan more than {minTasks},
          complete at least {threshold}%. Today stays open until the day ends.
        </span>
      </HelpTip>
      <span role="status">{message}</span>
      {current > 0 && (
        <button
          type="button"
          className="streak-share"
          onClick={onShare}
          aria-label="Share your streak"
          title="Share your streak"
        >
          <Share size={15} />
        </button>
      )}
      <StreakWeekProgress week={streak.week} />
    </div>
  );
}

// A past, unfinished repeating task doesn't need "Move to today" when today's
// copy of it is already on the list.
function hasCurrentCopy(task, pool) {
  if (!pool?.length || task.done) return false;
  const title = String(task.title || "").trim().toLowerCase();
  return pool.some(
    (other) =>
      other.id !== task.id &&
      taskDay(other) === localDate() &&
      ((task.seriesId && other.seriesId === task.seriesId) ||
        (task.repeat &&
          task.repeat !== "none" &&
          other.repeat &&
          other.repeat !== "none" &&
          String(other.title || "").trim().toLowerCase() === title)),
  );
}

function EarlierDays({ tasks, onMove, onShowAll, current = [] }) {
  const [open, setOpen] = useState(false);
  const movable = tasks.filter((task) => !task.done && !hasCurrentCopy(task, current));
  const days = [...new Set(tasks.map(taskDay))]
    .sort((left, right) => right.localeCompare(left))
    .map((day) => ({
      day,
      done: tasks.filter((task) => taskDay(task) === day && task.done),
      unfinished: tasks.filter((task) => taskDay(task) === day && !task.done),
    }));
  return (
    <section
      className="earlier-days"
      aria-label="Tasks from the previous three days"
    >
      <div className="earlier-bar">
        <button
          className="earlier-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDown size={15} className={open ? "open" : ""} />
          <b>Tasks from the previous 3 days ({tasks.length})</b>
        </button>
        {movable.length > 0 && (
          <button className="text-link" onClick={() => onMove(movable)}>
            Move {movable.length === 1 ? "it" : "all"} to today
          </button>
        )}
      </div>
      {open && (
        <div className="earlier-list">
          {days.map(({ day, done, unfinished }) => (
            <section className="earlier-day-group" key={day}>
              <h4>{dayLabel(day)}</h4>
              {done.length > 0 && (
                <div className="earlier-status-group">
                  <small className="eyebrow">COMPLETED</small>
                  {done.map((task) => (
                    <div className="earlier-row" key={task.id}>
                      <span>
                        <b>{task.title}</b>
                        <small>Done at {task.completedAt ? dateTime(task.completedAt) : "time unavailable"}{task.assignmentId ? " · Assigned" : ""}</small>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {unfinished.length > 0 && (
                <div className="earlier-status-group">
                  <small className="eyebrow">NOT COMPLETED</small>
                  {unfinished.map((task) => (
                    <div className="earlier-row" key={task.id}>
                      <span>
                        <b>{task.title}</b>
                        <small>{task.assignmentId ? "Assigned · not completed" : "Not completed"}</small>
                      </span>
                      {hasCurrentCopy(task, current)
                        ? <small>Already on today’s list</small>
                        : <button className="text-link" onClick={() => onMove([task])}>Move to today</button>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
          <button className="text-link" onClick={onShowAll}>
            See all earlier tasks
          </button>
        </div>
      )}
    </section>
  );
}

//#endregion Shared reusable components
//#region Home and tasks
function HomePage({
  onDelete,
  onMoveTomorrow,
  onQuickAdd,
  user,
  todayTasks,
  planTasks,
  activity,
  groups,
  leaderboardGroupId,
  onSelectLeaderboardGroup,
  onCreate,
  onEdit,
  onComplete,
  onTimer,
  onReact,
  onPage,
  onCircle,
  onCreateCircle,
  streak,
  earlier = [],
  onMoveToToday,
  onShowEarlier,
  loaded = true,
  justDoneId,
  onboarding,
  onDismissOnboarding,
  onShareStreak,
}) {
  const today = localDate();
  const [dismissedYesterdayPromptFor, setDismissedYesterdayPromptFor] = useState(() => {
    try {
      return localStorage.getItem("kinda:yesterday-prompt-dismissed") || "";
    } catch {
      return "";
    }
  });
  const dismissYesterdayPrompt = () => {
    setDismissedYesterdayPromptFor(today);
    try {
      localStorage.setItem("kinda:yesterday-prompt-dismissed", today);
    } catch {
      /* Keep the dismissal for this Home visit if storage is unavailable. */
    }
  };
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = localDate(yesterdayDate);
  const tasksForToday = planTasks.filter((task) => taskDay(task) === today);
  const yesterdayTasks = planTasks.filter(
    (task) => !task.done && taskDay(task) === yesterday &&
      !hasCurrentCopy(task, todayTasks),
  );
  const done = tasksForToday.filter((task) => task.done).length;
  const total = tasksForToday.length;
  const completion = total ? Math.round((done / total) * 100) : 0;
  const remainingTasks = total - done;
  const todayDone = todayTasks.filter((task) => task.done).length;
  const taskGroups = tasksForToday.reduce((list, task) => {
    const category = task.category || "Personal";
    let group = list.find((item) => item.category === category);
    if (!group) {
      group = { category, tasks: [] };
      list.push(group);
    }
    group.tasks.push(task);
    return list;
  }, []);
  const collaboratorsFor = (task) => {
    const members = new Map();
    groups
      .filter((group) => task.groupIds?.includes(group.id))
      .flatMap((group) => group.members || [])
      .forEach((member) => {
        if (member.id !== user.id) members.set(member.id, member);
      });
    return Array.from(members.values()).slice(0, 3);
  };
  const activeLeaderboard =
    groups.find((group) => group.id === leaderboardGroupId) ||
    groups[0] ||
    null;
  return (
    <div className="page-content home-page">
      <PageHeader
        title={`${greeting()}, ${user.name.split(/\s+/)[0]}`}
        action={
          <button
            className="button button-primary home-new-task"
            data-tour="home-new-task"
            onClick={() => onCreate(today)}
          >
            <Plus size={16} /> New task
          </button>
        }
      />
      <InstallCard />
      {onboarding && (
        <OnboardingCard steps={onboarding} onDismiss={onDismissOnboarding} />
      )}
      <div className="home-grid">
        <section className="home-tasks" data-tour="home-tasks">
          <div className="section-title-row">
            <h2>Tasks</h2>
            <button className="text-link" onClick={() => onPage("tasks")}>
              All tasks <ArrowRight size={15} />
            </button>
          </div>
          {onQuickAdd && (
            <form className="quick-add" onSubmit={onQuickAdd}>
              <Plus size={16} aria-hidden="true" />
              <input
                id="quick-add"
                name="title"
                maxLength={120}
                placeholder="Add a task"
                aria-label={`Add a task for ${dayLabel(today)}`}
                autoComplete="off"
                required
              />
              <input type="hidden" name="dueDate" value={today} />
            </form>
          )}
          {loaded && yesterdayTasks.length > 0 && dismissedYesterdayPromptFor !== today && (
            <section className="yesterday-carryover" aria-label="Unfinished tasks from yesterday">
              <div className="yesterday-carryover-heading">
                <b>From yesterday</b>
                <button type="button" className="yesterday-carryover-dismiss" onClick={dismissYesterdayPrompt}>
                  Not now
                </button>
                <span>
                  You didn’t finish {yesterdayTasks.length === 1 ? "this task" : "these tasks"} yesterday.
                  Would you like to move {yesterdayTasks.length === 1 ? "it" : "them"} to today?
                </span>
              </div>
              <div className="yesterday-carryover-list">
                {yesterdayTasks.map((task) => (
                  <div className="yesterday-carryover-row" key={task.id}>
                    <span title={task.title}>{task.title}</span>
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => onMoveToToday?.([task], today, "today")}
                      aria-label={`Move ${task.title} to today`}
                    >
                      Move to today <ArrowRight size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
          {earlier.length > 0 && (
            <EarlierDays
              tasks={earlier}
              current={todayTasks}
              onMove={onMoveToToday}
              onShowAll={onShowEarlier}
            />
          )}
          {!loaded ? (
            <SkeletonList />
          ) : tasksForToday.length ? (
            <div className="home-plan-groups">
              {taskGroups.map(({ category, tasks: groupTasks }) => {
                const groupDone = groupTasks.filter((task) => task.done).length;
                const groupProgress = Math.round((groupDone / groupTasks.length) * 100);
                return (
                  <section className="home-plan-group" key={category}>
                    <div className="home-plan-group-head">
                      <h3>{category}</h3>
                      <span>{groupDone}/{groupTasks.length}</span>
                    </div>
                    <div
                      className="home-plan-progress"
                      role="progressbar"
                      aria-label={`${category} progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={groupProgress}
                    >
                      <span style={{ width: `${groupProgress}%` }} />
                    </div>
                    <div className="task-list">
                      {groupTasks.map((task) => (
                        <TaskRow
                          key={task.id}
                          task={task}
                          hideToday
                          hideCategory
                          collaborators={collaboratorsFor(task)}
                          justDone={justDoneId === task.id}
                          onComplete={onComplete}
                          onTimer={onTimer}
                          onEdit={onEdit}
                          onDelete={onDelete}
                          onMoveTomorrow={onMoveTomorrow}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <EmptyTasks
              onCreate={() => onCreate(today)}
              title="Nothing planned."
              compact
            />
          )}
        </section>
        <aside className="home-sidebar">
          {!loaded ? (
            <section className="day-glance" aria-hidden="true">
              <span className="skeleton skeleton-ring" />
              <div className="glance-copy">
                <span className="skeleton skeleton-line" />
                <span className="skeleton skeleton-line short" />
              </div>
            </section>
          ) : (
            <section
              className="day-glance"
              aria-label={`Progress for ${dayLabel(today)}`}
            >
              <ProgressRing percent={completion} size={76} stroke={7}>
                <Kindle mood={completion >= 100 ? "proud" : "happy"} size={36} animate />
              </ProgressRing>
              <div className="glance-copy">
                <b>{done} / {total} done</b>
                <span>
                  {total === 0
                    ? "Your day is open."
                    : completion === 100
                      ? "All done."
                      : `${remainingTasks} left.`}
                </span>
              </div>
              {streak &&
                (Number(streak.current) > 0 ||
                  Number(streak.best) > 0 ||
                  todayTasks.length > 0) && (
                  <StreakLine
                    streak={streak}
                    done={streak.todayDone ?? todayDone}
                    total={streak.todayTotal ?? todayTasks.length}
                    onShare={onShareStreak}
                  />
                )}
            </section>
          )}
          <aside className="home-social">
          <section className="home-feed">
            <div className="section-title-row">
              <h2>Circle activity</h2>
              <button
                className="icon-quiet"
                onClick={() => onPage("activity")}
                aria-label="See all activity"
              >
                <ArrowRight size={16} />
              </button>
            </div>
            {activity.length ? (
              <ActivityList
                items={activity}
                userId={user.id}
                onReact={onReact}
                compact
              />
            ) : (
              <p className="quiet-empty">
                Activity will appear here when people in your circles and
                friends share a task or finish one.
              </p>
            )}
          </section>
          <section className="home-friends">
            <div className="section-title-row">
              <h2>Circles</h2>
              <button
                className="icon-quiet"
                onClick={onCreateCircle}
                aria-label="Create circle"
              >
                <Plus size={16} />
              </button>
            </div>
            {groups.length ? (
              <div className="friend-list">
                {groups.slice(0, 4).map((group, index) => (
                  <button
                    className="friend-card"
                    key={group.id}
                    onClick={() => onCircle(group)}
                  >
                    <Avatar name={group.name} index={index} />
                    <span>
                      <b>{group.name}</b>
                      <small>
                        {group.memberCount}{" "}
                        {group.memberCount === 1 ? "member" : "members"} ·{" "}
                        {group.taskCount}{" "}
                        {group.taskCount === 1 ? "task" : "tasks"} today
                      </small>
                    </span>
                    <ArrowRight size={14} />
                  </button>
                ))}
              </div>
            ) : (
              <p className="quiet-empty">
                Create a circle to share progress with your people.{" "}
                <button onClick={onCreateCircle}>Create a circle</button>
              </p>
            )}
          </section>
          {activeLeaderboard && (
            <GroupLeaderboard
              group={activeLeaderboard}
              userId={user.id}
              onOpen={() => onCircle(activeLeaderboard)}
              onSelectGroup={onSelectLeaderboardGroup}
              groups={groups}
              compact
            />
          )}
          </aside>
        </aside>
      </div>
    </div>
  );
}

function TasksPage({
  tasks,
  recentTasks = [],
  todayPool = [],
  onMoveToToday,
  filter,
  setFilter,
  onCreate,
  onEdit,
  onComplete,
  onTimer,
  onDelete,
  loaded = true,
  justDoneId,
}) {
  const tasksByDueDate = filter === "Upcoming"
    ? tasks.reduce((groups, task) => {
      const date = task.dueDate || "";
      groups.set(date, [...(groups.get(date) || []), task]);
      return groups;
    }, new Map())
    : null;

  return (
    <div className="page-content">
      <PageHeader
        title="Tasks"
        action={
          <button className="button button-primary tasks-new-task" onClick={onCreate}>
            <Plus size={16} /> New task
          </button>
        }
      />
      <div className="task-filters" role="tablist" aria-label="Filter tasks">
        {["Today", "Earlier", "Upcoming", "Completed", "No date"].map(
          (item) => (
            <button
              role="tab"
              aria-selected={filter === item}
              className={filter === item ? "filter-active" : ""}
              key={item}
              onClick={() => setFilter(item)}
            >
              {item}
            </button>
          ),
        )}
      </div>
      {filter === "Earlier" && recentTasks.length > 0 && (
        <TaskHistory tasks={recentTasks} current={todayPool} onMove={onMoveToToday} />
      )}
      {!loaded ? (
        <SkeletonList rows={4} />
      ) : tasks.length ? (
        <section className="task-list task-list-page">
          {filter === "Upcoming"
            ? [...tasksByDueDate.entries()]
              .sort(([first], [second]) => first.localeCompare(second))
              .map(([date, dayTasks]) => (
                <section className="task-day-group" key={date}>
                  <header className="task-day-heading">
                    <h2>{taskDueHeading(date)}</h2>
                    <span>{dayTasks.length} {dayTasks.length === 1 ? "task" : "tasks"}</span>
                  </header>
                  <div className="task-list">
                    {dayTasks.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        justDone={justDoneId === task.id}
                        onComplete={onComplete}
                        onTimer={onTimer}
                        onEdit={onEdit}
                        onDelete={onDelete}
                      />
                    ))}
                  </div>
                </section>
              ))
            : tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                justDone={justDoneId === task.id}
                onComplete={onComplete}
                onTimer={onTimer}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            ))}
        </section>
      ) : (
        <EmptyTasks
          onCreate={onCreate}
          title={
            filter === "Completed"
              ? "No completed tasks yet."
              : filter === "Upcoming"
                ? "Nothing coming up."
                : filter === "Earlier"
                  ? "Nothing left over."
                  : "A clear page."
          }
        />
      )}
    </div>
  );
}

function TaskHistory({ tasks, onMove, current = [] }) {
  const history = tasks.flatMap((task) => {
    const days = [...new Set([taskDay(task), ...(task.movedFrom || [])])]
      .filter((day) => day < localDate());
    return days.map((day) => ({ task, day }));
  });
  const days = [...new Set(history.map((entry) => entry.day))]
    .sort((a, b) => b.localeCompare(a))
    .map((day) => ({
      day,
      // A task that was moved on from this day is shown as moved, not as
      // unfinished, so "Move to today" only appears for tasks still stuck here.
      done: history.filter((entry) => entry.day === day && taskDay(entry.task) === day && entry.task.done).map((entry) => entry.task),
      unfinished: history.filter((entry) => entry.day === day && taskDay(entry.task) === day && !entry.task.done).map((entry) => entry.task),
      moved: history.filter((entry) => entry.day === day && taskDay(entry.task) !== day).map((entry) => entry.task),
    }));
  return (
    <section className="task-history" aria-label="Tasks from the previous three days">
      <div className="section-title-row"><h2>Previous 3 days</h2></div>
      {days.map(({ day, done, unfinished, moved }) => (
        <section className="earlier-day-group" key={day}>
          <h4>{dayLabel(day)}</h4>
          {done.length > 0 && <div className="earlier-status-group">
            <small className="eyebrow">COMPLETED</small>
            {done.map((task) => <div className="earlier-row" key={task.id}>
              <span><b>{task.title}</b><small>Done at {task.completedAt ? dateTime(task.completedAt) : "time unavailable"}</small></span>
            </div>)}
          </div>}
          {moved.length > 0 && <div className="earlier-status-group">
            <small className="eyebrow">MOVED</small>
            {moved.map((task) => <div className="earlier-row" key={task.id}>
              <span><b>{task.title}</b><small>Moved to {dayLabel(taskDay(task))}{task.done ? " · done" : ""}</small></span>
            </div>)}
          </div>}
          {unfinished.length > 0 && <div className="earlier-status-group">
            <small className="eyebrow">NOT COMPLETED</small>
            {unfinished.map((task) => <div className="earlier-row" key={task.id}>
              <span><b>{task.title}</b><small>{task.assignmentId ? "Assigned · not completed" : "Not completed"}</small></span>
              {hasCurrentCopy(task, current)
                ? <small>Already on today’s list</small>
                : <button className="text-link" onClick={() => onMove(unfinished.filter((item) => item.id === task.id))}>Move to today</button>}
            </div>)}
          </div>}
        </section>
      ))}
    </section>
  );
}

function RunningReadout({ task }) {
  const tick = useClock();
  const elapsed =
    task.elapsedSeconds +
    Math.max(0, Math.floor((tick - Date.parse(task.timerStartedAt)) / 1000));
  return (
    <span className="focus-live">
      {formatTime(Math.max(0, task.targetMinutes * 60 - elapsed))}
    </span>
  );
}

const TaskRow = React.memo(function TaskRow({
  task,
  onComplete,
  onTimer,
  onEdit,
  onDelete,
  justDone,
  hideToday = false,
  hideCategory = false,
  collaborators = [],
  onMoveTomorrow,
}) {
  const locked = Boolean(task.assignmentId);
  const canDelete = Boolean(onDelete) && !locked;
  const due = dueLabel(task, Date.now());
  const running = Boolean(task.timerStartedAt);
  const left = Math.max(0, task.targetMinutes * 60 - task.elapsedSeconds);
  const [dx, setDx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const drag = useRef(null);
  function down(event) {
    if (event.pointerType !== "touch" || event.target.closest("button")) return;
    drag.current = { x: event.clientX, y: event.clientY, locked: false };
  }
  function move(event) {
    const current = drag.current;
    if (!current) return;
    const moveX = event.clientX - current.x;
    const moveY = event.clientY - current.y;
    if (!current.locked) {
      if (Math.abs(moveY) > 10 && Math.abs(moveY) > Math.abs(moveX)) {
        drag.current = null;
        setDx(0);
        return;
      }
      if (Math.abs(moveX) < 8) return;
      current.locked = true;
    }
    setDx(
      Math.max(
        canDelete ? -110 : 0,
        Math.min(130, (revealed ? -88 : 0) + moveX),
      ),
    );
  }
  function up() {
    const current = drag.current;
    drag.current = null;
    if (!current || !current.locked) return;
    if (dx > 90) {
      onComplete(task, !task.done);
      setDx(0);
      setRevealed(false);
    } else if (canDelete && dx < -60) {
      setRevealed(true);
      setDx(-88);
    } else {
      setRevealed(false);
      setDx(0);
    }
  }
  return (
    <div className="task-swipe">
      <div className="swipe-bg swipe-bg-done" aria-hidden="true">
        <Check size={16} /> {task.done ? "Reopen" : "Done"}
      </div>
      {canDelete && (
        <button
          className="swipe-bg swipe-bg-delete"
          onClick={() => onDelete(task)}
          tabIndex={revealed ? 0 : -1}
        >
          <Trash2 size={16} /> Delete
        </button>
      )}
      <article
        className={`task-row priority-${task.priority} ${task.done ? "task-complete" : ""} ${justDone ? "task-pop" : ""} ${dx ? "dragging" : ""}`}
        style={
          dx
            ? {
                transform: `translateX(${dx}px)`,
                transition: drag.current?.locked ? "none" : undefined,
              }
            : undefined
        }
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <button
          className={`task-check ${task.done ? "checked" : ""}`}
          aria-label={
            task.done ? `Reopen ${task.title}` : `Complete ${task.title}`
          }
          aria-pressed={task.done}
          onClick={() => onComplete(task, !task.done)}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              className="check-path"
              d="M3.5 8.5l3 3 6-6.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {justDone && (
            <span className="spark-burst" aria-hidden="true">
              {Array.from({ length: 8 }, (_, index) => (
                <i key={index} style={{ "--a": `${index * 45}deg` }} />
              ))}
            </span>
          )}
        </button>
        <div className="task-main">
          <h3>
            {onEdit && !locked ? (
              <button className="task-title" onClick={() => onEdit(task)}>
                {task.title}
              </button>
            ) : (
              task.title
            )}
          </h3>
          <div className="task-meta">
            {!hideCategory && (
              <span className="task-cat" data-cat={categorySlug(task.category)}>
                {task.category}
              </span>
            )}
            {task.challengeId && (
              <>
                <span className="challenge-tag">
                  <Target size={11} /> Challenge
                </span>
                {onEdit && !locked && (
                  <button
                    type="button"
                    className="challenge-share-action"
                    onClick={() => onEdit(task)}
                    aria-label={task.groupIds?.length ? "Edit circle sharing" : "Share challenge task to a circle"}
                    title={task.groupIds?.length ? "Edit circle sharing" : "Share to circle"}
                  >
                    <Share size={12} />
                    {task.groupIds?.length ? "Edit sharing" : "Share to circle"}
                  </button>
                )}
              </>
            )}
            {task.reminderTime && (
              <span className="task-reminder-time" title="Reminder">
                <Bell size={11} /> {task.reminderTime}
              </span>
            )}
            {!(hideToday && due.text === "Today") && (
              <span className={`due ${due.tone}`}>{due.text}</span>
            )}
            {task.priority === "high" && !task.done && (
              <span className="meta-flag">
                <Flag size={12} /> High
              </span>
            )}
            {task.groupIds?.length > 0 && (
              <span className="meta-icon" title="Shared with a circle">
                <Users size={12} />
                <span className="sr-only">Shared with a circle</span>
              </span>
            )}
            {collaborators.length > 0 && (
              <span
                className="task-collaborators"
                aria-label={`Shared with ${collaborators.map((member) => member.name).join(", ")}`}
              >
                {collaborators.map((member, index) => (
                  <Avatar
                    key={member.id}
                    name={member.name}
                    avatar={member.avatar}
                    index={index}
                  />
                ))}
              </span>
            )}
            {task.repeat && task.repeat !== "none" && (
              <span className="meta-icon" title="Repeats">
                <Repeat size={12} />
                <span className="sr-only">Repeats</span>
              </span>
            )}
            {locked && (
              <span className="meta-assigned">
                Assigned by {task.assignedByName || "your circle owner"}
              </span>
            )}
          </div>
          {onMoveTomorrow && !locked && !task.done && (
            <button
              type="button"
              className="move-tomorrow-action"
              onClick={() => onMoveTomorrow(task)}
            >
              <ArrowRight size={13} /> Move to tomorrow
            </button>
          )}
        </div>
        <div className="task-side">
          <div className="task-actions">
            {onEdit && !locked && (
              <button
                className="icon-quiet task-action"
                onClick={() => onEdit(task)}
                aria-label="Edit task"
              >
                <Pencil size={14} />
              </button>
            )}
            {canDelete && (
              <button
                className="icon-quiet task-action"
                onClick={() => onDelete(task)}
                aria-label="Delete task"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
          {!task.done &&
            onTimer &&
            (running ? (
              <button
                className="focus-chip running"
                onClick={() => onTimer(task, "stop")}
                aria-label="Pause focus"
              >
                <Pause size={13} />
                <RunningReadout task={task} />
              </button>
            ) : (
              <button
                className="focus-chip"
                onClick={() => onTimer(task, "start")}
                aria-label={`Start focus, ${formatMinutes(task.targetMinutes)}`}
              >
                <Play size={13} />
                {task.elapsedSeconds > 0
                  ? `${formatMinutes(Math.ceil(left / 60))} left`
                  : formatMinutes(task.targetMinutes)}
              </button>
            ))}
        </div>
      </article>
    </div>
  );
});

function EmptyTasks({
  onCreate,
  title = "Start with one thing.",
  compact = false,
}) {
  return (
    <div className={`empty-tasks ${compact ? "empty-compact" : ""}`}>
      <span className="empty-spark">✳</span>
      <h3>{title}</h3>
      <p>Add a small step when you’re ready.</p>
      <button className="text-link" onClick={onCreate}>
        <Plus size={15} /> Add task
      </button>
    </div>
  );
}

//#endregion Home and tasks
//#region Friends, circles and activity
function InboxPage({ api, client, friends = [], user, onNotify, circleChat, initialMode = "direct" }) {
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [olderMessagesLoading, setOlderMessagesLoading] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [replyTarget, setReplyTarget] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [friendStreaks, setFriendStreaks] = useState([]);
  const [value, setValue] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [typingNames, setTypingNames] = useState([]);
  const [mode, setMode] = useState(initialMode);
  const [inboxSearch, setInboxSearch] = useState("");
  const channelRef = useRef(null);
  const composerRef = useRef(null);
  const typingTimerRef = useRef(null);
  const messageLoadRef = useRef(0);
  const messageCacheRef = useRef(new Map());
  const messageMoreRef = useRef(new Map());
  const messageScrollRef = useRef(null);
  const optimisticConversationIdsRef = useRef(new Set());
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const loadFriendStreaks = useCallback(async () => {
    const rows = await api("/friendship-streaks", { cache: "no-store" });
    setFriendStreaks(Array.isArray(rows) ? rows : []);
  }, [api]);

  const active = conversations.find((item) => item.id === activeId) || null;
  const visibleConversations = conversations.filter((item) =>
    `${item.person?.name || ""} ${item.person?.username || ""} ${item.lastMessage?.content || ""}`
      .toLowerCase().includes(inboxSearch.trim().toLowerCase()),
  );
  const visibleFriends = friends.filter((friend) =>
    `${friend.name || ""} ${friend.username || ""}`
      .toLowerCase().includes(inboxSearch.trim().toLowerCase()),
  );

  const loadInbox = useCallback(async () => {
    const rows = await api("/inbox", { cache: "no-store" });
    const rowIds = new Set(rows.map((row) => row.id));
    optimisticConversationIdsRef.current.forEach((id) => {
      if (rowIds.has(id)) optimisticConversationIdsRef.current.delete(id);
    });
    setConversations((current) => {
      const optimisticRows = current.filter((item) => item.optimistic && !rows.some((row) => row.id === item.id));
      return [...rows, ...optimisticRows];
    });
    const openId = activeIdRef.current;
    if (openId && !rowIds.has(openId) && !optimisticConversationIdsRef.current.has(openId)) setActiveId("");
  }, [api]);

  const loadMessages = useCallback(async (conversationId) => {
    if (!conversationId) return;
    const requestId = ++messageLoadRef.current;
    if (!messageCacheRef.current.has(conversationId)) setMessagesLoading(true);
    try {
      const rows = await api(`/conversations/${conversationId}/messages?limit=40`, { cache: "no-store" });
      if (requestId !== messageLoadRef.current) return;
      const normalized = Array.isArray(rows) ? rows : [];
      const existing = messageCacheRef.current.get(conversationId) || [];
      const latestIds = new Set(normalized.map((item) => item.id));
      const oldestTimestamp = Date.parse(normalized[0]?.createdAt || 0);
      const cachedOlder = existing.filter((item) =>
        !latestIds.has(item.id) && item.id && Date.parse(item.createdAt) < oldestTimestamp,
      );
      const combined = [...cachedOlder, ...normalized];
      messageCacheRef.current.set(conversationId, combined);
      const hasMore = normalized.length === 40 || cachedOlder.length > 0;
      messageMoreRef.current.set(conversationId, hasMore);
      if (activeIdRef.current === conversationId) {
        setHasMoreMessages(hasMore);
        setMessages(combined);
      }
      api(`/conversations/${conversationId}/read`, { method: "POST", body: "{}" }).catch(() => {});
      setConversations((current) => current.map((item) => item.id === conversationId ? { ...item, unread: false } : item));
    } finally {
      if (requestId === messageLoadRef.current) setMessagesLoading(false);
    }
  }, [api]);

  async function loadOlderMessages() {
    if (!activeId || olderMessagesLoading || !hasMoreMessages) return;
    const conversationId = activeId;
    const current = messageCacheRef.current.get(conversationId) || messages;
    const oldest = current[0];
    if (!oldest?.createdAt || !oldest?.id) return;
    const list = messageScrollRef.current;
    const oldHeight = list?.scrollHeight || 0;
    const oldTop = list?.scrollTop || 0;
    setOlderMessagesLoading(true);
    try {
      const params = new URLSearchParams({ before: oldest.createdAt, beforeId: oldest.id, limit: "40" });
      const olderRows = await api(`/conversations/${conversationId}/messages?${params.toString()}`, { cache: "no-store" });
      const rows = Array.isArray(olderRows) ? olderRows : [];
      const existingIds = new Set(current.map((item) => item.id));
      const merged = [...rows.filter((item) => !existingIds.has(item.id)), ...current];
      messageCacheRef.current.set(conversationId, merged);
      messageMoreRef.current.set(conversationId, rows.length === 40);
      if (activeIdRef.current === conversationId) {
        setMessages(merged);
        setHasMoreMessages(rows.length === 40);
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
          if (list) list.scrollTop = list.scrollHeight - oldHeight + oldTop;
        }));
      }
    } catch (error) {
      onNotify?.(error.message || "Could not load earlier messages.");
    } finally {
      setOlderMessagesLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadInbox().catch((error) => {
      if (!cancelled) onNotify?.(error.message || "Could not load your inbox.");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [loadInbox]);

  useEffect(() => {
    loadFriendStreaks().catch((error) => onNotify?.(error.message || "Could not load friendship streaks."));
  }, [loadFriendStreaks, onNotify]);

  useEffect(() => {
    if (!activeId) { messageLoadRef.current += 1; setMessages([]); setMessagesLoading(false); setHasMoreMessages(false); setReplyTarget(null); setEditingMessage(null); return; }
    loadMessages(activeId).catch((error) => onNotify?.(error.message || "Could not load this conversation."));
  }, [activeId, loadMessages]);

  useEffect(() => {
    if (!activeId || messagesLoading) return;
    const list = messageScrollRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [activeId, messagesLoading]);

  useEffect(() => {
    if (!client || !activeId || !user?.id) return undefined;
    const channel = client.channel(`direct:${activeId}`, { config: { presence: { key: user.id } } });
    channelRef.current = channel;
    const refreshTyping = () => {
      const state = channel.presenceState();
      const names = Object.values(state).flat().filter((presence) => presence.userId !== user.id && presence.typing).map((presence) => presence.name).filter(Boolean);
      setTypingNames([...new Set(names)]);
    };
    channel
      .on("postgres_changes", { event: "*", schema: "public", table: "direct_messages", filter: `conversation_id=eq.${activeId}` }, (payload) => {
        loadMessages(activeId).catch(() => {});
        if (payload.new?.message_type === "streak") loadFriendStreaks().catch(() => {});
      })
      .on("presence", { event: "sync" }, refreshTyping)
      .on("presence", { event: "join" }, refreshTyping)
      .on("presence", { event: "leave" }, refreshTyping)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") channel.track({ userId: user.id, name: user.name || "Your friend", typing: false }).catch(() => {});
      });
    return () => {
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
      channelRef.current = null;
      setTypingNames([]);
      client.removeChannel(channel);
    };
  }, [client, activeId, user?.id, user?.name, loadMessages, loadFriendStreaks]);

  function handleComposerChange(event) {
    const nextValue = event.target.value;
    setValue(nextValue);
    const channel = channelRef.current;
    if (!channel || !user?.id) return;
    channel.track({ userId: user.id, name: user.name || "Your friend", typing: Boolean(nextValue.trim()) }).catch(() => {});
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      channel.track({ userId: user.id, name: user.name || "Your friend", typing: false }).catch(() => {});
    }, 1800);
  }

  function insertDirectEmoji(emoji) {
    const input = composerRef.current;
    const start = input?.selectionStart ?? value.length;
    const end = input?.selectionEnd ?? value.length;
    setValue(value.slice(0, start) + emoji + value.slice(end));
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }

  function openConversation(conversation) {
    if (!conversation?.id) return;
    setReplyTarget(null);
    setEditingMessage(null);
    setValue("");
    const cached = messageCacheRef.current.get(conversation.id);
    if (cached) {
      setMessages(cached);
      setHasMoreMessages(Boolean(messageMoreRef.current.get(conversation.id)));
      setMessagesLoading(false);
    } else if (conversation.lastMessage) {
      const lastMessage = conversation.lastMessage;
      setMessages([{
        id: lastMessage.id || `preview-${conversation.id}`,
        conversationId: conversation.id,
        senderId: lastMessage.senderId,
        senderName: lastMessage.senderId === user?.id ? "You" : conversation.person?.name || "Friend",
        senderAvatar: lastMessage.senderId === user?.id ? user?.avatar || "" : conversation.person?.avatar || "",
        content: lastMessage.content,
        createdAt: lastMessage.createdAt,
        type: lastMessage.type || "user",
        edited: Boolean(lastMessage.edited),
        deleted: Boolean(lastMessage.deleted),
        reactions: [],
        preview: true,
      }]);
      setHasMoreMessages(false);
      setMessagesLoading(true);
    } else {
      setMessages([]);
      setHasMoreMessages(false);
      setMessagesLoading(true);
    }
    setActiveId(conversation.id);
  }

  async function startConversation(friend) {
    try {
      const conversation = await api("/conversations", {
        method: "POST",
        body: JSON.stringify({ friendId: friend.id }),
      });
      optimisticConversationIdsRef.current.add(conversation.id);
      const existingConversation = conversations.find((item) => item.id === conversation.id);
      const row = { ...conversation, person: friend, lastMessage: existingConversation?.lastMessage || null, unread: false, optimistic: true };
      setConversations((current) => [
        row,
        ...current.filter((item) => item.id !== conversation.id),
      ]);
      openConversation(row);
      loadInbox().catch(() => {});
    } catch (error) { onNotify?.(error.message || "Could not start this conversation."); }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const content = value.trim();
    if (!content || !activeId || sending) return;
    const conversationId = activeId;
    if (editingMessage) {
      const target = editingMessage;
      const previousContent = target.content;
      const updateEdited = (items, nextContent, edited) => items.map((item) =>
        item.id === target.id ? { ...item, content: nextContent, edited, pending: !edited } : item,
      );
      messageCacheRef.current.set(conversationId, updateEdited(
        messageCacheRef.current.get(conversationId) || messages,
        content,
        false,
      ));
      if (activeIdRef.current === conversationId) setMessages((items) => updateEdited(items, content, false));
      setSending(true);
      try {
        await api(`/direct-messages/${target.id}`, {
          method: "PATCH",
          body: JSON.stringify({ content }),
        });
        messageCacheRef.current.set(conversationId, updateEdited(
          messageCacheRef.current.get(conversationId) || [], content, true,
        ));
        if (activeIdRef.current === conversationId) {
          setMessages((items) => updateEdited(items, content, true));
          setEditingMessage(null);
          setValue("");
        }
      } catch (error) {
        messageCacheRef.current.set(conversationId, updateEdited(
          messageCacheRef.current.get(conversationId) || [], previousContent, true,
        ));
        if (activeIdRef.current === conversationId) setMessages((items) => updateEdited(items, previousContent, true));
        if (activeIdRef.current === conversationId) setValue(content);
        onNotify?.(error.message || "Could not edit the message.");
      } finally {
        setSending(false);
      }
      return;
    }
    const pendingReplyTarget = replyTarget;
    const optimisticId = `pending-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
    const optimisticMessage = {
      id: optimisticId,
      conversationId,
      senderId: user?.id,
      senderName: user?.name || "You",
      senderAvatar: user?.avatar || "",
      content,
      createdAt: new Date().toISOString(),
      edited: false,
      deleted: false,
      type: "user",
      reactions: [],
      replyTo: pendingReplyTarget ? {
        id: pendingReplyTarget.id,
        senderName: pendingReplyTarget.senderName || "Friend",
        content: pendingReplyTarget.content,
      } : null,
      pending: true,
    };
    if (activeIdRef.current === conversationId) {
      setMessages((current) => [...current, optimisticMessage]);
      window.requestAnimationFrame(() => {
        const list = messageScrollRef.current;
        if (list) list.scrollTop = list.scrollHeight;
      });
    }
    messageCacheRef.current.set(conversationId, [
      ...(messageCacheRef.current.get(conversationId) || messages),
      optimisticMessage,
    ]);
    setValue("");
    setReplyTarget(null);
    setSending(true);
    try {
      const message = await api(`/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ content, replyTo: optimisticMessage.replyTo?.id || null }),
      });
      const confirmedMessage = {
        ...message,
        id: message.id || optimisticId,
        conversationId: message.conversationId || message.conversation_id || conversationId,
        senderId: message.senderId || message.sender_id || user?.id,
        senderName: message.senderName || user?.name || "You",
        senderAvatar: message.senderAvatar || user?.avatar || "",
        createdAt: message.createdAt || message.created_at || optimisticMessage.createdAt,
        replyTo: optimisticMessage.replyTo,
        reactions: message.reactions || [],
      };
      messageCacheRef.current.set(conversationId,
        (messageCacheRef.current.get(conversationId) || []).map((item) => item.id === optimisticId ? confirmedMessage : item),
      );
      if (activeIdRef.current === conversationId) setMessages((current) => current.map((item) => item.id === optimisticId ? confirmedMessage : item));
      setConversations((current) => {
        const conversation = current.find((item) => item.id === conversationId);
        if (!conversation) return current;
        const updated = {
          ...conversation,
          lastMessage: { content: confirmedMessage.content, senderId: confirmedMessage.senderId, type: confirmedMessage.type, createdAt: confirmedMessage.createdAt },
          lastMessageAt: confirmedMessage.createdAt,
        };
        return [updated, ...current.filter((item) => item.id !== conversationId)];
      });
    } catch (error) {
      messageCacheRef.current.set(conversationId,
        (messageCacheRef.current.get(conversationId) || []).filter((item) => item.id !== optimisticId),
      );
      if (activeIdRef.current === conversationId) {
        setMessages((current) => current.filter((item) => item.id !== optimisticId));
        setValue((current) => current || content);
        setReplyTarget(pendingReplyTarget);
      }
      onNotify?.(error.message || "Could not send the message.");
    }
    finally { setSending(false); }
  }

  async function toggleReaction(message, emoji) {
    const mine = (message.reactions || []).some((reaction) => reaction.user_id === user?.id && reaction.emoji === emoji);
    try {
      await api(`/direct-messages/${message.id}/reactions${mine ? `?emoji=${encodeURIComponent(emoji)}` : ""}`, {
        method: mine ? "DELETE" : "POST",
        body: mine ? undefined : JSON.stringify({ emoji }),
      });
      await loadMessages(activeId);
    } catch (error) { onNotify?.(error.message || "Could not update the reaction."); }
  }

  function startReply(message) {
    setEditingMessage(null);
    setReplyTarget(message);
    composerRef.current?.focus();
  }

  function startEdit(message) {
    setReplyTarget(null);
    setEditingMessage(message);
    setValue(message.content || "");
    window.requestAnimationFrame(() => composerRef.current?.focus());
  }

  function renderDirectMessage(message) {
    if (message.type === "streak") return <article className="inbox-streak-event" key={message.id}>
      <div className="inbox-streak-celebration"><span className="inbox-streak-flame"><Flame size={20} fill="currentColor" /></span><p>{message.content}</p></div>
      <time>{dateTime(message.createdAt)}</time>
    </article>;
    const mine = message.senderId === user?.id;
    return <article className={`inbox-message ${mine ? "mine" : ""} ${message.pending ? "pending" : ""}`} key={message.id}>
      {message.replyTo && <div className="inbox-reply-preview"><b>{message.replyTo.senderName || "Message"}</b><span>{message.replyTo.content}</span></div>}
      <p className="inbox-message-text">{message.content}</p>
      <div className="inbox-message-tools">
        <div className="inbox-message-reactions">{["❤️", "🔥", "👏", "🎉", "💪"].map((emoji) => {
          const count = (message.reactions || []).filter((reaction) => reaction.emoji === emoji).length;
          const mineReaction = (message.reactions || []).some((reaction) => reaction.user_id === user?.id && reaction.emoji === emoji);
          return count || mineReaction ? <button className={mineReaction ? "active" : ""} key={emoji} onClick={() => toggleReaction(message, emoji)}>{emoji}{count > 1 ? ` ${count}` : ""}</button> : null;
        })}<button className="add-reaction" aria-label="Add reaction" onClick={() => toggleReaction(message, "❤️")}>+</button></div>
        <div className="inbox-message-actions">
          <button type="button" onClick={() => startReply(message)} aria-label="Reply to message">Reply</button>
          {mine && !message.pending && !message.deleted && <button type="button" onClick={() => startEdit(message)} aria-label="Edit message">Edit</button>}
        </div>
      </div>
      <time>{message.pending ? "Sending…" : dateTime(message.createdAt)}{message.edited ? " · edited" : ""}</time>
    </article>;
  }

  function streakWith(personId) {
    return friendStreaks.find((streak) => streak.status === "active" &&
      (streak.members || []).some((member) => member.user_id === personId && member.status === "accepted"));
  }

  return (
    <div className="page-content inbox-page">
      <div className={`message-mode-tabs ${mode === "circles" ? "circles-active" : "direct-active"}`} role="tablist" aria-label="Message type">
        <button role="tab" aria-selected={mode === "direct"} className={mode === "direct" ? "active" : ""} onClick={() => { setMode("direct"); circleChat?.onMobileBack?.(); }}>Direct</button>
        <button
          role="tab"
          aria-selected={mode === "circles"}
          className={mode === "circles" ? "active" : ""}
          onClick={() => {
            setMode("circles");
            circleChat?.onMobileBack?.();
          }}
        >
          Circles
        </button>
      </div>
      {mode === "circles" && circleChat ? <div className="unified-circle-chat"><ChatPage {...circleChat} /></div> : null}
      <div className={`inbox-direct-view ${mode === "direct" || !circleChat ? "is-active" : "is-hidden"}`}>
      {mode === "direct" || !circleChat ? <>
      <header className="inbox-head"><h1>Messages</h1></header>
      <div className={`inbox-layout ${activeId ? "has-active" : ""}`}>
        <aside className="inbox-list" aria-label="Conversations">
          <div className="inbox-list-title"><h2>Conversations</h2><span>{conversations.length}</span></div>
          <label className="inbox-search"><Search size={16} aria-hidden="true" /><input type="search" value={inboxSearch} onChange={(event) => setInboxSearch(event.target.value)} placeholder="Search messages or people" aria-label="Search messages or people" /></label>
          {loading ? <div className="inbox-loading-list" role="status" aria-label="Loading conversations"><SkeletonList rows={4} /></div> : visibleConversations.length ? visibleConversations.map((conversation) => {
            const streak = streakWith(conversation.person.id);
            return <button className={`inbox-conversation ${activeId === conversation.id ? "selected" : ""}`} key={conversation.id} onClick={() => openConversation(conversation)}>
              <Avatar name={conversation.person.name} avatar={conversation.person.avatar} />
              <span><b>{conversation.person.name}</b><small>{conversation.lastMessage?.type === "streak" ? "You both kept a streak 🔥" : conversation.lastMessage?.content || "Start a conversation"}</small></span>
              {streak && <span className="inbox-streak-pill" aria-label={`${streak.current_days || 0} day friendship streak`}><Flame size={14} aria-hidden="true" />{streak.current_days || 0}</span>}
              {conversation.unread && <i aria-label="Unread message" />}
            </button>;
          }) : <div className="inbox-empty"><p>{conversations.length ? "No chats match your search." : "No private conversations yet."}</p><small>Search for a friend below to start one.</small></div>}
          {friends.length > 0 && <div className="inbox-friends"><p>{inboxSearch.trim() ? "People" : "Start a new conversation"}</p>{(inboxSearch.trim() ? visibleFriends : visibleFriends.slice(0, 6)).map((friend) => <button key={friend.id} onClick={() => startConversation(friend)}><Avatar name={friend.name} avatar={friend.avatar} /><span><b>{friend.name}</b><small>{friend.username ? `@${friend.username}` : "Friend"}</small></span><Plus size={16} /></button>)}{inboxSearch.trim() && !visibleFriends.length && <small>No friends match that search.</small>}</div>}
        </aside>
        <section className="inbox-conversation-panel">
          {active ? <>
            <header className="inbox-conversation-head"><button className="mobile-inbox-back" type="button" onClick={() => setActiveId("")} aria-label="Back to conversations"><ArrowLeft size={18} /></button><Avatar name={active.person.name} avatar={active.person.avatar} large /><div><h2>{active.person.name}</h2><p>{active.person.username ? `@${active.person.username}` : "Friend"}</p></div>{streakWith(active.person.id) && <span className="inbox-streak-pill inbox-streak-pill-header" aria-label={`${streakWith(active.person.id).current_days || 0} day friendship streak`}><Flame size={16} aria-hidden="true" />{streakWith(active.person.id).current_days || 0}<small>day streak</small></span>}</header>
            <div className="inbox-messages" aria-live="polite" ref={messageScrollRef}>
              {hasMoreMessages && <button className="inbox-load-earlier" type="button" disabled={olderMessagesLoading} onClick={loadOlderMessages}>{olderMessagesLoading ? "Loading earlier messages…" : "Load earlier messages"}</button>}
              {messagesLoading && !messages.length ? <div className="inbox-empty conversation-empty"><MessageCircle size={20} /><p>Opening conversation…</p></div> : messages.length ? messages.map(renderDirectMessage) : <div className="inbox-empty conversation-empty"><h3>Say hello</h3><p>A thoughtful check-in is a good place to start.</p></div>}
              {messagesLoading && messages.length > 0 && <p className="inbox-history-loading" aria-live="polite">Loading the conversation…</p>}
            </div>
            {typingNames.length > 0 && <p className="inbox-typing" aria-live="polite">{typingNames.join(", ")} {typingNames.length === 1 ? "is" : "are"} typing…</p>}
            <form className="inbox-composer" onSubmit={sendMessage}>
              {(replyTarget || editingMessage) && <div className="inbox-compose-context">
                <span>{editingMessage ? "Editing your message" : `Replying to ${replyTarget.senderName || "message"}`}</span>
                <p>{editingMessage?.content || replyTarget?.content}</p>
                <button type="button" onClick={() => {
                  if (editingMessage) setValue("");
                  setEditingMessage(null);
                  setReplyTarget(null);
                }} aria-label="Cancel reply or edit">Cancel</button>
              </div>}
              <EmojiPicker onPick={insertDirectEmoji} />
              <input ref={composerRef} value={value} onChange={handleComposerChange} placeholder={editingMessage ? "Update your message" : `Message ${active.person.name}`} maxLength={2000} aria-label={editingMessage ? "Edit message" : `Message ${active.person.name}`} />
              <button className="button button-primary" aria-label={editingMessage ? "Save edited message" : "Send message"} title={editingMessage ? "Save edited message" : "Send message"} disabled={!value.trim() || sending} type="submit"><Send size={15} /><span>{editingMessage ? "Save" : "Send"}</span></button>
            </form>
          </> : <div className="inbox-empty conversation-empty"><MessageCircle size={24} /><h3>Your private inbox</h3><p>Select a conversation or start one with a friend.</p></div>}
        </section>
      </div>
      </> : null}
      </div>
    </div>
  );
}

function FriendSelect({ friends = [], value, onChange, label }) {
  const selected = friends.find((friend) => friend.id === value);
  const selectedIndex = selected ? friends.indexOf(selected) : 0;
  return (
    <label className="growth-field growth-friend-field">
      <span>{label}</span>
      <span className={`growth-friend-control${selected ? " has-selection" : ""}`}>
        {selected ? <Avatar name={selected.name} index={selectedIndex} avatar={selected.avatar} /> : <span className="growth-friend-placeholder-icon"><Users size={18} aria-hidden="true" /></span>}
        <span className="growth-friend-value">{selected?.name || "Choose a friend"}</span>
        <ChevronDown size={17} aria-hidden="true" />
        <select value={value || ""} onChange={(event) => onChange(event.target.value)} aria-label={label}>
          <option value="">Choose a friend</option>
          {friends.map((friend) => <option key={friend.id} value={friend.id}>{friend.name}</option>)}
        </select>
      </span>
    </label>
  );
}

function FriendsPage({
  friends = [],
  groups = [],
  activity = [],
  user,
  query,
  setQuery,
  results = [],
  searchLoading,
  requestApi,
  onNudgeStreak,
  onAdd,
  onRequestsChanged,
  onOpen,
  onShareTask,
  onOpenCircles,
  onReact,
  onNotify,
}) {
  const [requests, setRequests] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [streaks, setStreaks] = useState([]);
  const [sharedGoals, setSharedGoals] = useState([]);
  const [streakForm, setStreakForm] = useState({ friendId: "", purpose: "General accountability" });
  const [streakFriendSearch, setStreakFriendSearch] = useState("");
  const [goalForm, setGoalForm] = useState({ title: "", targetValue: "7", unit: "check-ins", friendIds: [] });
  const [socialBusy, setSocialBusy] = useState(false);
  const [nudgeBusyId, setNudgeBusyId] = useState(null);
  const [friendFilter, setFriendFilter] = useState("");

  useEffect(() => {
    if (!requestApi || !user?.id) return undefined;
    let cancelled = false;
    requestApi("/friend-requests").then((rows) => {
      if (!cancelled) setRequests(rows);
    }).catch((error) => {
      if (!cancelled) onNotify?.(error.message || "Could not load friend requests.");
    });
    return () => { cancelled = true; };
  }, [requestApi, user?.id]);

  const loadSharedGrowth = useCallback(async () => {
    if (!requestApi || !user?.id) return;
    const [nextStreaks, nextGoals] = await Promise.all([
      requestApi("/friendship-streaks"),
      requestApi("/shared-goals"),
    ]);
    setStreaks(nextStreaks || []);
    setSharedGoals(nextGoals || []);
  }, [requestApi, user?.id]);

  useEffect(() => {
    loadSharedGrowth().catch((error) => onNotify?.(error.message || "Could not load shared progress."));
  }, [loadSharedGrowth, onNotify]);

  async function createStreak(event) {
    event.preventDefault();
    if (!streakForm.friendId || socialBusy) return;
    setSocialBusy(true);
    try {
      await requestApi("/friendship-streaks", { method: "POST", body: JSON.stringify({ ...streakForm, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
      setStreakForm({ friendId: "", purpose: "General accountability" });
      setStreakFriendSearch("");
      await loadSharedGrowth();
      onNotify?.("Friendship streak invitation sent.");
    } catch (error) { onNotify?.(error.message || "Could not start the friendship streak."); }
    finally { setSocialBusy(false); }
  }

  async function updateStreak(streak, action) {
    setSocialBusy(true);
    try { await requestApi(`/friendship-streaks/${streak.id}`, { method: "PATCH", body: JSON.stringify({ action }) }); await loadSharedGrowth(); }
    catch (error) { onNotify?.(error.message || "Could not update the friendship streak."); }
    finally { setSocialBusy(false); }
  }

  async function nudgeStreak(streak, friendName) {
    if (nudgeBusyId === streak.id) return;
    setNudgeBusyId(streak.id);
    try {
      const result = await onNudgeStreak(streak.id);
      await loadSharedGrowth();
      onNotify?.(result?.alreadySent ? `You already nudged ${friendName} today.` : `Nudge sent to ${friendName}.`);
    } catch (error) {
      onNotify?.(error.message || "Could not send that streak nudge.");
    } finally {
      setNudgeBusyId(null);
    }
  }

  async function createGoal(event) {
    event.preventDefault();
    if (!goalForm.title.trim() || !goalForm.friendIds.length || socialBusy) return;
    setSocialBusy(true);
    try { await requestApi("/shared-goals", { method: "POST", body: JSON.stringify({ ...goalForm, targetValue: Number(goalForm.targetValue) }) }); setGoalForm({ title: "", targetValue: "7", unit: "check-ins", friendIds: [] }); await loadSharedGrowth(); onNotify?.("Shared goal created."); }
    catch (error) { onNotify?.(error.message || "Could not create the shared goal."); }
    finally { setSocialBusy(false); }
  }

  async function contribute(goal) {
    setSocialBusy(true);
    try { await requestApi(`/shared-goals/${goal.id}/contribute`, { method: "POST", body: JSON.stringify({ amount: 1 }) }); await loadSharedGrowth(); onNotify?.("Your contribution is saved."); }
    catch (error) { onNotify?.(error.message || "Could not update the shared goal."); }
    finally { setSocialBusy(false); }
  }

  async function updateRequest(request, action) {
    setBusyId(request.id);
    try {
      await requestApi(`/friend-requests/${request.id}`, {
        method: "PATCH",
        body: JSON.stringify({ action }),
      });
      setRequests((current) => current.filter((item) => item.id !== request.id));
      if (action === "accept") await onRequestsChanged?.();
    } catch (error) {
      onNotify?.(error.message || "Could not update this request.");
    } finally {
      setBusyId(null);
    }
  }

  async function addPerson(person) {
    try {
      const result = await onAdd({ friendId: person.id });
      if (!result?.ok) throw new Error(result?.message || "Could not send the friend request.");
      setQuery("");
      await onRequestsChanged?.();
    } catch (error) {
      onNotify?.(error.message || "Could not send the friend request.");
    }
  }

  const circlePeople = groups.reduce((total, group) =>
    total + (group.members || []).filter((member) => member.id !== user?.id).length, 0);
  const recentActivity = activity.slice(0, 5);
  const visibleFriends = friends.filter((friend) => {
    const needle = friendFilter.trim().toLocaleLowerCase();
    return !needle || `${friend.name || ""} ${friend.username || ""}`.toLocaleLowerCase().includes(needle);
  });
  const visibleStreakFriends = friends.filter((friend) => {
    const search = streakFriendSearch.trim().toLowerCase().replace(/^@/, "");
    return !search || `${friend.name || ""} ${friend.username || ""}`.toLowerCase().includes(search);
  });

  return (
    <div className="page-content friends-hub">
      <header className="friends-hub-head">
        <div>
          <h1>Friends</h1>
          <p>Your people, their progress, and a simple way to keep showing up.</p>
        </div>
      </header>

      <div className="friends-hub-grid">
        <section className="friends-panel shared-growth-panel">
          <div className="section-title-row"><div><p className="eyebrow">GROWING TOGETHER</p><h2>Shared progress</h2></div><span className="panel-count">{streaks.length + sharedGoals.length}</span></div>
          <div className="shared-growth-columns">
            <div>
              <h3>Friendship streaks</h3>
              <p className="growth-rule-note">You both complete one task a day to keep your streak going.</p>
              {streaks.length ? streaks.map((streak) => {
                const streakDay = new Intl.DateTimeFormat("en-CA", { timeZone: streak.timezone || "UTC" }).format(new Date());
                const mine = (streak.checkins || []).some((item) => item.user_id === user?.id && item.local_day === streakDay);
                const otherCheckedIn = (streak.checkins || []).some((item) => item.user_id !== user?.id && item.local_day === streakDay);
                const ownMembership = (streak.members || []).find((member) => member.user_id === user?.id);
                const friendMember = (streak.members || []).find((member) => member.user_id !== user?.id);
                const friendName = friendMember?.profile?.name || "your friend";
                const needsMyAcceptance = streak.status === "pending" && ownMembership?.status === "invited";
                const waitingForFriend = streak.status === "pending" && ownMembership?.status === "accepted";
                const todayProgress = mine && otherCheckedIn
                  ? "You both checked in today"
                  : mine
                    ? `${friendName} hasn't checked in today`
                    : otherCheckedIn
                      ? `You haven't checked in today · ${friendName} has`
                      : "Neither of you has checked in today";
                const streakStatus = streak.status === "active"
                  ? "Active"
                  : needsMyAcceptance
                    ? "Streak invitation"
                    : waitingForFriend
                      ? "Waiting for response"
                      : streak.status === "paused"
                        ? "Paused"
                        : streak.status === "ended"
                          ? "Ended"
                          : "Invitation pending";
                return <article className="friend-hub-row friendship-streak-item" key={streak.id}>
                  <Avatar name={friendName} avatar={friendMember?.profile?.avatar} />
                  <span className="friendship-streak-copy">
                    <b>{friendName}</b>
                    <small>{streak.purpose}</small>
                    <span className={`friendship-status-pill status-${streak.status}`}>{streakStatus}</span>
                    {streak.status === "active" && <small className="friendship-today-progress">{todayProgress}</small>}
                  </span>
                  <div className="friend-request-actions friendship-streak-actions">
                    {needsMyAcceptance ? <>
                      <button className="button button-primary small-button" disabled={socialBusy} onClick={() => updateStreak(streak, "accept")}>Accept</button>
                      <button className="text-link" disabled={socialBusy} onClick={() => updateStreak(streak, "decline")}>Decline</button>
                    </> : waitingForFriend ? <button className="text-link" disabled={socialBusy} onClick={() => updateStreak(streak, "cancel")}>Cancel</button> : streak.status === "active" ? <>
                      <span className="friend-streak-current"><Flame size={15} aria-hidden="true" />{streak.current_days || 0} days</span>
                      {mine && !otherCheckedIn && (streak.nudgeSentToday
                        ? <span className="people-request-status">Nudge sent</span>
                        : <button className="button button-secondary small-button" disabled={nudgeBusyId === streak.id} onClick={() => nudgeStreak(streak, friendName)}><Send size={13} /> {nudgeBusyId === streak.id ? "Sending..." : "Nudge"}</button>)}
                      <button className="text-link" disabled={socialBusy} onClick={() => updateStreak(streak, "pause")}>Pause</button>
                    </> : streak.status === "paused" ? <button className="button button-secondary small-button" disabled={socialBusy} onClick={() => updateStreak(streak, "resume")}>Resume</button> : null}
                  </div>
                </article>;
              }) : <p className="quiet-empty">No shared streaks yet.</p>}
              {friends.length > 0 && <details className="growth-start friendship-streak-start"><summary>Start a friendship streak</summary><p className="growth-rule-note">Search for a friend, select them, then send the invite. Any completed task counts as a daily check-in.</p><form onSubmit={createStreak}>
                <label className="people-search streak-friend-search"><Search size={17} aria-hidden="true" /><input type="search" value={streakFriendSearch} onChange={(event) => setStreakFriendSearch(event.target.value)} placeholder="Search your friends" aria-label="Search friends to start a streak" /></label>
                <div className="streak-friend-options">
                  {visibleStreakFriends.length ? visibleStreakFriends.map((friend, index) => <button className={`streak-friend-option${streakForm.friendId === friend.id ? " selected" : ""}`} type="button" aria-pressed={streakForm.friendId === friend.id} key={friend.id} onClick={() => setStreakForm((current) => ({ ...current, friendId: friend.id }))}>
                    <Avatar name={friend.name} index={index} avatar={friend.avatar} /><span><b>{friend.name}</b><small>{friend.username ? `@${friend.username}` : "Friend"}</small></span>{streakForm.friendId === friend.id && <span className="streak-friend-selected">Selected</span>}
                  </button>) : <p className="quiet-empty">No friends match that search.</p>}
                </div>
                <button className="button button-secondary small-button streak-send-invite" disabled={!streakForm.friendId || socialBusy}>{socialBusy ? "Sending…" : "Send streak invite"}</button>
              </form></details>}
            </div>
            <div>
              <h3>Shared goals</h3>
              {sharedGoals.length ? sharedGoals.map((goal) => <article className="growth-item" key={goal.id}><div><b>{goal.title}</b><small>{goal.current_value} / {goal.target_value} {goal.unit} · {goal.status}</small></div><button className="button button-primary small-button" disabled={socialBusy || goal.status === "completed"} onClick={() => contribute(goal)}>+1</button></article>) : <p className="quiet-empty">No shared goals yet.</p>}
              {friends.length > 0 && <details className="growth-start"><summary>Start a shared goal</summary><form className="inline-growth-form" onSubmit={createGoal}><label className="growth-field"><span>Goal name</span><input type="text" value={goalForm.title} onChange={(event) => setGoalForm((current) => ({ ...current, title: event.target.value }))} placeholder="New shared goal" aria-label="Shared goal title" maxLength={160} /></label><label className="growth-field growth-target-field"><span>Target</span><input type="number" min="1" value={goalForm.targetValue} onChange={(event) => setGoalForm((current) => ({ ...current, targetValue: event.target.value }))} aria-label="Goal target" /></label><FriendSelect friends={friends} value={goalForm.friendIds[0] || ""} onChange={(friendId) => setGoalForm((current) => ({ ...current, friendIds: friendId ? [friendId] : [] }))} label="Choose a friend for this goal" /><button className="button button-secondary small-button" disabled={!goalForm.title.trim() || !goalForm.friendIds.length || socialBusy}>Create</button></form></details>}
            </div>
          </div>
        </section>
        <section className="friends-panel friends-list-panel">
          <div className="section-title-row">
            <div><p className="eyebrow">YOUR PEOPLE</p><h2>Friends</h2></div>
            <span className="panel-count">{friends.length} {friends.length === 1 ? "person" : "people"}</span>
          </div>
          <label className="people-search friends-search friends-list-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" value={friendFilter} onChange={(event) => setFriendFilter(event.target.value)} placeholder="Search your friends" aria-label="Search your friends" />
            {friendFilter && <button type="button" className="friends-clear-search" onClick={() => setFriendFilter("")} aria-label="Clear friend search">×</button>}
          </label>
          <div className="friend-hub-rows">
            {visibleFriends.length ? visibleFriends.map((friend, index) => (
              <div className="friend-hub-row" key={friend.id}>
                <Avatar name={friend.name} index={index} avatar={friend.avatar} />
                <button className="friend-hub-person" onClick={() => onOpen(friend)}><b>{friend.name}</b><small>{friend.username ? `@${friend.username}` : "Friend"}</small></button>
                <button className="button button-secondary small-button" onClick={() => onShareTask(friend)}>Share a task</button>
              </div>
            )) : friends.length ? <div className="friends-empty compact"><h3>No friends match that search</h3><p>Try another name or username.</p></div> : <div className="friends-empty"><h3>Your people will appear here</h3><p>Search for someone below to connect and share progress together.</p></div>}
          </div>
          <div className="friend-search-details">
            <div className="friend-discovery-heading"><div><p className="eyebrow">GROW YOUR CIRCLE</p><h3>Find someone new</h3></div></div>
            <label className="people-search friends-search">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by name or @username"
                aria-label="Find someone by name or username"
              />
            </label>
            {!query.trim() && <p className="friend-search-hint">Search by name or @username to find people on Kinda.</p>}
            {query.trim().length >= 2 && (
              <div className="friends-search-results" aria-live="polite">
                {searchLoading ? <p className="quiet-empty">Looking for people…</p> : results.length ? results.map((person, index) => (
                  <div className="friend-hub-row" key={person.id}>
                    <Avatar name={person.name} index={index} avatar={person.avatar} />
                    <span><b>{person.name}</b><small>{person.username ? `@${person.username}` : "Kinda member"}</small></span>
                    {person.isFriend ? <span className="people-request-status">Connected</span> : person.requestStatus ? <span className="people-request-status">Request {person.requestStatus}</span> : <button className="button button-secondary small-button" onClick={() => addPerson(person)}><Plus size={13} /> Add</button>}
                  </div>
                )) : <p className="quiet-empty">No people found for “{query.trim()}”.</p>}
              </div>
            )}
          </div>
        </section>

        <section className="friends-panel requests-panel">
          <div className="section-title-row"><div><p className="eyebrow">CONNECTIONS</p><h2>Friend requests</h2></div><span className="panel-count">{requests.length}</span></div>
          {requests.length ? requests.map((request) => (
            <div className="friend-hub-row" key={request.id}>
              <Avatar name={request.person?.name || "Kinda member"} index={0} avatar={request.person?.avatar} />
              <span><b>{request.person?.name || "Kinda member"}</b><small>{request.direction === "received" ? "Wants to grow together" : "Waiting for approval"}</small></span>
              {request.direction === "received" ? <div className="friend-request-actions"><button className="button button-primary small-button" disabled={busyId === request.id} onClick={() => updateRequest(request, "accept")}>Accept</button><button className="text-link" disabled={busyId === request.id} onClick={() => updateRequest(request, "decline")}>Decline</button></div> : <button className="text-link" disabled={busyId === request.id} onClick={() => updateRequest(request, "cancel")}>Cancel</button>}
            </div>
          )) : <div className="friends-empty compact"><h3>No open requests</h3><p>New connections will show up here.</p></div>}
        </section>

        <section className="friends-panel moments-panel">
          <div className="section-title-row"><div><p className="eyebrow">RECENT MOMENTS</p><h2>What your people are doing</h2></div></div>
          {recentActivity.length ? <ActivityList items={recentActivity} userId={user?.id} onReact={onReact} compact /> : <div className="friends-empty compact"><h3>Your shared progress starts here</h3><p>When friends share a task update, it will appear in this space.</p></div>}
        </section>
      </div>
    </div>
  );
}

function CirclesPage({
  groups,
  activeGroup,
  onSelect,
  sharedTasks,
  friends,
  onShareTask,
  query,
  setQuery,
  results,
  searchLoading,
  inviteLink,
  profile,
  profileLoading = false,
  user,
  onAdd,
  onRequestsChanged,
  requestApi,
  onInvite,
  onOpen,
  onCloseProfile,
  onCreateCircle,
  onAddMember,
  onCreateInvite,
  onCopyInvite,
  onCreateTask,
  onOpenChat,
  onOpenInbox,
  recap,
  onNudge,
  onRevokeInvite,
  earlierCount = 0,
  onLeave,
  assignments = [],
  onAssign,
  onDeleteAssignment,
  onSetAdmin,
  onRemoveMember,
  onWeeklyReport,
  challengeApi,
  onChallengeChanged,
  onWarrior,
  onNotify,
}) {
  const [circleTab, setCircleTab] = useState("today");
  const [friendRequests, setFriendRequests] = useState([]);
  const [requestBusyId, setRequestBusyId] = useState(null);
  const [circleScreen, setCircleScreen] = useState(false);
  const [circleMenu, setCircleMenu] = useState(false);
  const [openMembers, setOpenMembers] = useState({});
  const [challenges, setChallenges] = useState([]);
  const [challengeOpenId, setChallengeOpenId] = useState(null);
  const [challengeForm, setChallengeForm] = useState(false);
  const [challengeBusy, setChallengeBusy] = useState(false);
  const activeGroupId = activeGroup?.id;
  const challengeCacheKey = user?.id && activeGroupId
    ? `kinda:challenge:${user.id}:${activeGroupId}`
    : null;
  const challenge = challenges.find((item) => item.id === challengeOpenId) || null;
  useEffect(() => {
    if (!user?.id || !requestApi) return undefined;
    let cancelled = false;
    const loadFriendRequests = () => requestApi("/friend-requests")
      .then((rows) => {
        if (!cancelled) setFriendRequests(rows);
      }).catch((error) => {
        if (!cancelled) onNotify?.(error.message || "Could not load friend requests.");
      });
    loadFriendRequests();
    const interval = window.setInterval(loadFriendRequests, 45_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [user?.id, requestApi]);
  async function updateFriendRequest(request, action) {
    setRequestBusyId(request.id);
    try {
      await requestApi(`/friend-requests/${request.id}`, {
        method: "PATCH",
        body: JSON.stringify({ action }),
      });
      setFriendRequests((current) => current.filter((item) => item.id !== request.id));
      if (action === "accept") await onRequestsChanged?.();
    } catch (error) {
      onNotify?.(error.message || "Could not update this request.");
    } finally {
      setRequestBusyId(null);
    }
  }
  async function sendFriendRequest(person) {
    const result = await onAdd({ friendId: person.id });
    if (result?.ok) {
      setFriendRequests((current) => [{
        id: `local-${person.id}`,
        direction: "sent",
        person,
      }, ...current.filter((request) => request.person?.id !== person.id)]);
    } else onNotify?.(result?.message || "Could not send the friend request.");
    return result;
  }
  useEffect(() => {
    setChallengeOpenId(null);
    if (!activeGroupId || !challengeApi || !challengeCacheKey) {
      setChallenges([]);
      return undefined;
    }
    // Reuse the circle's challenges while their fresh progress loads.
    const cached = readJson(challengeCacheKey);
    setChallenges(Array.isArray(cached) ? cached : cached ? [cached] : []);
    let cancelled = false;
    challengeApi
      .get(activeGroupId)
      .then((result) => {
        if (cancelled) return;
        const nextChallenges = Array.isArray(result.challenges)
          ? result.challenges
          : result.challenge ? [result.challenge] : [];
        setChallenges(nextChallenges);
        writeJson(challengeCacheKey, nextChallenges);
      })
      .catch((error) => {
        if (!cancelled) {
          onNotify?.(`Couldn't load this circle's challenge: ${error.message}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeGroupId, user?.id]);
  async function runChallenge(request, warriorLine) {
    setChallengeBusy(true);
    try {
      const result = await request();
      setChallenges((current) => {
        let next;
        if (Array.isArray(result.challenges)) next = result.challenges;
        else if (result.removedId) {
          next = current.filter((item) => item.id !== result.removedId);
        } else if (result.challenge) {
          next = [
            result.challenge,
            ...current.filter((item) => item.id !== result.challenge.id),
          ].sort((first, second) => second.startsOn.localeCompare(first.startsOn));
        } else next = current;
        if (challengeCacheKey) writeJson(challengeCacheKey, next);
        return next;
      });
      onChallengeChanged?.();
      if (warriorLine) {
        onWarrior?.({ scene: "go", title: "Let’s go!", line: warriorLine });
      }
      return true;
    } catch (error) {
      onNotify?.(error.message || "Something went wrong.");
      return false;
    } finally {
      setChallengeBusy(false);
    }
  }
  const openChallenge = (item) => {
    setChallengeOpenId(item.id);
    window.scrollTo({ top: 0 });
    try {
      const key = `kinda-ready-${item.id}`;
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, "1");
        onWarrior?.({ scene: "ready", title: "Ready for battle", line: item.title });
      }
    } catch (_error) {
      // Private browsing can block storage; the screen still opens.
    }
  };
  const openCircle = (group) => {
    onSelect(group);
    setCircleScreen(true);
    window.scrollTo({ top: 0 });
    document.querySelector(".main-area, main")?.scrollTo?.({ top: 0 });
  };
  const myRole =
    activeGroup?.myRole ||
    (activeGroup?.ownerId === user.id ? "owner" : "member");
  const canManage = myRole === "owner" || myRole === "admin";
  const memberTaskGroups = (activeGroup?.members || []).map((member) => {
    const memberTasks = sharedTasks.filter(
      (task) => task.ownerId === member.id,
    );
    const done = memberTasks.filter((task) => task.done).length;
    return {
      member,
      tasks: memberTasks,
      done,
      percent: memberTasks.length
        ? Math.round((done / memberTasks.length) * 100)
        : 0,
    };
  });
  if (profileLoading && !profile) return <div className="page-content profile-page friend-profile-loading" aria-busy="true">
    <button className="back-link" onClick={onCloseProfile}><ArrowLeft size={15} /> Circles</button>
    <section className="profile-hero"><div className="profile-hero-copy"><p className="eyebrow">YOUR PEOPLE</p><h1>Loading profile…</h1><p className="profile-hero-bio">Fetching their profile and shared progress.</p></div><div className="profile-hero-art"><span className="skeleton skeleton-avatar" /></div></section>
    <section className="profile-shared"><SkeletonList rows={4} /></section>
  </div>;
  if (profile)
    return (
      <div className="page-content profile-page friend-profile-page">
        <button className="back-link" onClick={onCloseProfile}>
          <ArrowLeft size={15} /> Circles
        </button>
        <section className="profile-hero">
          <div className="profile-hero-copy">
            <p className="eyebrow">YOUR PEOPLE</p>
            <h1>{profile.name}</h1>
            <p className="profile-hero-bio">{profile.bio || "Keeping things moving, one task at a time."}</p>
            {profile.username && <span className="profile-hero-email">@{profile.username}</span>}
            <div className="friend-profile-actions">
              <button className="button button-primary small-button" onClick={() => { onCloseProfile(); onOpenInbox?.(); }}><MessageCircle size={14} /> Open messages</button>
              <button className="button button-secondary small-button" onClick={async () => { try { await requestApi("/encouragements", { method: "POST", body: JSON.stringify({ recipientId: profile.id, kind: "keep_going" }) }); onNotify?.("Encouragement sent."); } catch (error) { onNotify?.(error.message || "Could not send encouragement."); } }}><Heart size={14} /> Encourage</button>
            </div>
          </div>
          <div className="profile-hero-art"><Avatar name={profile.name} index={1} large avatar={profile.avatar} /></div>
        </section>
        <section className="profile-overview" aria-label={`${profile.name}'s shared progress`}>
          <article className="profile-stat-card profile-stat-streak"><span className="profile-stat-icon"><Flame size={21} /></span><div><strong>{(profile.sharedStreaks || []).filter((item) => item.status === "active").length}</strong><span>active streaks</span></div></article>
          <article className="profile-stat-card profile-stat-badges"><span className="profile-stat-icon"><TrendingUp size={21} /></span><div><strong>{(profile.sharedGoals || []).length}</strong><span>shared goals</span></div></article>
          <article className="profile-stat-card profile-stat-friends"><span className="profile-stat-icon"><Users size={21} /></span><div><strong>{profile.friendCount || 0}</strong><span>your people</span></div></article>
        </section>
        <section className="profile-shared friend-growth-profile">
          <div className="section-title-row"><div><p className="eyebrow">GROWING TOGETHER</p><h2>Shared progress</h2></div></div>
          <div className="friend-profile-grid">
            <div><h3>Streaks</h3>{profile.sharedStreaks?.length ? profile.sharedStreaks.map((streak) => <p key={streak.id}><b>{streak.purpose}</b><small>{streak.activity} · {streak.status}</small></p>) : <p className="quiet-empty">No shared streaks yet.</p>}</div>
            <div><h3>Goals</h3>{profile.sharedGoals?.length ? profile.sharedGoals.map((goal) => <p key={goal.id}><b>{goal.title}</b><small>{goal.current_value} / {goal.target_value} {goal.unit}</small></p>) : <p className="quiet-empty">No shared goals yet.</p>}</div>
            <div><h3>Milestones</h3>{profile.milestones?.length ? profile.milestones.slice(0, 5).map((milestone) => <p key={milestone.id}><b>{milestone.kind.replaceAll("_", " ")}</b><small>{dateTime(milestone.achieved_at)}</small></p>) : <p className="quiet-empty">Your first shared milestone is waiting.</p>}</div>
          </div>
        </section>
        <section className="profile-shared">
          <div className="section-title-row"><div><p className="eyebrow">FRIEND-SHARED PROGRESS</p><h2>Tasks</h2></div></div>
          {profile.tasks?.length ? <div className="task-list">{profile.tasks.map((task, index) => <article className={`shared-task-row ${task.done ? "task-complete" : ""}`} key={`${task.title}-${index}`}>
            <span className={`task-check ${task.done ? "checked" : ""}`}>{task.done && <Check size={14} />}</span>
            <div><h3>{task.title}</h3><p>{task.category} <span>·</span> {dayLabel(task.dueDate)}{task.done && <b> · Done</b>}</p></div>
          </article>)}</div> : <p className="quiet-empty">No friend-shared tasks. Circle tasks are shared with their members.</p>}
        </section>
      </div>
    );
  return (
    <div className={`page-content circles-page ${circleScreen ? "show-circle" : ""}`}>
      <header className="circles-head">
        <h1>Circles</h1>
        <button className="button button-primary" onClick={onCreateCircle}>
          <Plus size={16} /> New circle
        </button>
      </header>
      <div className="circles-layout">
        <div className="circles-side">
          <div className="circles-list">
            {groups.length ? (
              groups.map((group, index) => {
                const doneToday = (group.members || []).reduce(
                  (sum, member) => sum + (Number(member.doneCount) || 0),
                  0,
                );
                return (
                  <button
                    className={`circle-tile ${activeGroup?.id === group.id ? "selected" : ""}`}
                    key={group.id}
                    onClick={() => openCircle(group)}
                  >
                    <Avatar name={group.name} index={index} />
                    <span>
                      <b>{group.name}</b>
                      <small>
                        {group.memberCount}{" "}
                        {group.memberCount === 1 ? "member" : "members"}
                        {group.members ? ` · ${doneToday} done today` : ""}
                      </small>
                    </span>
                    <ChevronRight size={18} />
                  </button>
                );
              })
            ) : (
              <p className="quiet-empty">
                Create a circle to share tasks and progress with your people.
              </p>
            )}
          </div>
          <section className="people-section">
            <div className="people-head">
              <h2>Your people</h2>
              <button className="button button-secondary small-button" onClick={onInvite}>
                <Plus size={14} /> Find people
              </button>
            </div>
            <label className="people-search">
              <Search size={17} aria-hidden="true" />
              <input
                id="people-search-input"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search name or @username"
                autoComplete="off"
                aria-label="Search people by name or username"
              />
            </label>
            {query.trim().length >= 2 && (
              <div className="people-suggestions" aria-live="polite">
                {searchLoading ? (
                  <p className="quiet-empty">Looking for people…</p>
                ) : results.length ? results.map((person, index) => {
                  const status = person.isFriend
                    ? "Connected"
                    : person.requestStatus === "sent" ? "Request sent"
                    : person.requestStatus === "received" ? "Request received"
                    : null;
                  return (
                    <div className="people-suggestion" key={person.id}>
                      <Avatar name={person.name} index={index} avatar={person.avatar} />
                      <span className="people-suggestion-name">
                        <b>{person.name}</b>
                        <small>{person.username ? `@${person.username}` : "Kinda member"}</small>
                      </span>
                      {status === "Request received" ? (
                        <button className="button button-primary small-button" onClick={() => {
                          const request = friendRequests.find((item) => item.direction === "received" && item.person?.id === person.id);
                          if (request) updateFriendRequest(request, "accept");
                        }}>Accept</button>
                      ) : status ? (
                        <span className="people-request-status">{status}</span>
                      ) : (
                        <button className="button button-secondary small-button" onClick={() => sendFriendRequest(person)}>
                          <Plus size={13} /> Add
                        </button>
                      )}
                    </div>
                  );
                }) : (
                  <p className="quiet-empty">No people found for “{query.trim()}”. Try a name or username.</p>
                )}
              </div>
            )}
            {friendRequests.length > 0 && (
              <div className="friend-requests">
                <h3>Friend requests</h3>
                {friendRequests.map((request) => (
                  <div className="people-suggestion" key={request.id}>
                    <Avatar name={request.person?.name || "Kinda member"} index={0} avatar={request.person?.avatar} />
                    <span className="people-suggestion-name">
                      <b>{request.person?.name || "Kinda member"}</b>
                      <small>{request.direction === "received" ? "Wants to connect" : "Waiting for their approval"}</small>
                    </span>
                    {request.direction === "received" ? (
                      <div className="friend-request-actions">
                        <button className="button button-primary small-button" disabled={requestBusyId === request.id} onClick={() => updateFriendRequest(request, "accept")}>Accept</button>
                        <button className="text-link" disabled={requestBusyId === request.id} onClick={() => updateFriendRequest(request, "decline")}>Decline</button>
                      </div>
                    ) : (
                      <button className="text-link" disabled={requestBusyId === request.id} onClick={() => updateFriendRequest(request, "cancel")}>Cancel</button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {friends.length ? (
              <div className="people-card">
                {friends.map((friend, index) => (
                  <div className="people-row" key={friend.id}>
                    <Avatar name={friend.name} index={index} avatar={friend.avatar} />
                    <button className="people-name" onClick={() => onOpen(friend)}>
                      {friend.name}
                    </button>
                    <button className="text-link" onClick={() => onShareTask(friend)}>
                      Share a task
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="quiet-empty">Add a friend to share tasks with them directly.</p>
            )}
          </section>
        </div>
        {activeGroup && (
          <section className="circle-detail">
            {challengeOpenId && challenge ? (
              <ChallengeScreen
                challenge={challenge}
                Avatar={Avatar}
                busy={challengeBusy}
                onNudge={onNudge}
                onBack={() => setChallengeOpenId(null)}
                onJoin={() =>
                  runChallenge(() => challengeApi.join(activeGroup.id, challenge.id), challenge.title)
                }
                onLeave={() => runChallenge(() => challengeApi.leave(activeGroup.id, challenge.id))}
                onDelete={async () => {
                  if (
                    !window.confirm(
                      "Delete this challenge? Unfinished challenge tasks are removed for everyone. Finished ones stay in your history.",
                    )
                  ) {
                    return;
                  }
                  const ok = await runChallenge(() => challengeApi.remove(activeGroup.id, challenge.id));
                  if (ok) setChallengeOpenId(null);
                }}
              />
            ) : (
              <>
            <header className="cd-top">
              <button
                type="button"
                className="cd-back"
                onClick={() => setCircleScreen(false)}
                aria-label="Back to circles"
              >
                <ArrowLeft size={22} />
              </button>
              <Avatar
                name={activeGroup.name}
                index={Math.max(0, groups.findIndex((group) => group.id === activeGroup.id))}
              />
              <div className="cd-title">
                <h2>{activeGroup.name}</h2>
                <p>{activeGroup.memberNames}</p>
              </div>
              <div className="cd-menu">
                <button
                  type="button"
                  className="cd-icon"
                  aria-label="More options"
                  aria-expanded={circleMenu}
                  onClick={() => setCircleMenu((value) => !value)}
                >
                  <MoreHorizontal size={20} />
                </button>
                {circleMenu && (
                  <>
                    <button
                      type="button"
                      className="cd-scrim"
                      aria-label="Close menu"
                      onClick={() => setCircleMenu(false)}
                    />
                    <div className="cd-pop" role="menu">
                      {canManage && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setCircleMenu(false);
                            onWeeklyReport(activeGroup);
                          }}
                        >
                          <FileText size={15} /> Weekly report
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        className="danger"
                        onClick={() => {
                          setCircleMenu(false);
                          onLeave(activeGroup);
                        }}
                      >
                        <LogOut size={15} /> Leave circle
                      </button>
                    </div>
                  </>
                )}
              </div>
            </header>
            <div className="cd-actions">
              <button className="button button-primary" onClick={onCreateTask}>
                <Plus size={16} /> Post a task
              </button>
              <button className="button button-secondary" onClick={onOpenChat}>
                <MessageCircle size={16} /> Chat
              </button>
            </div>
            <div className="circle-tabs" role="tablist" aria-label="Circle sections">
              <span
                className="circle-tabs-pill"
                aria-hidden="true"
                style={{ "--i": ["today", "board", "members"].indexOf(circleTab) }}
              />
              {[
                ["today", "Today"],
                ["board", "Leaderboard"],
                ["members", "Members"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={circleTab === key}
                  className={circleTab === key ? "active" : ""}
                  onClick={() => setCircleTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {circleTab === "today" && (
              <>
                {challenges.map((circleChallenge) => (
                  <ChallengeCard
                    key={circleChallenge.id}
                    challenge={circleChallenge}
                    busy={challengeBusy}
                    onOpen={() => openChallenge(circleChallenge)}
                    onJoin={() =>
                      runChallenge(
                        () => challengeApi.join(activeGroup.id, circleChallenge.id),
                        circleChallenge.title,
                      )
                    }
                  />
                ))}
                {canManage &&
                  challengeApi && (
                    <button
                      type="button"
                      className="ch-start"
                      onClick={() => setChallengeForm(true)}
                    >
                      <Target size={16} />
                      {challenges.some((item) => item.status === "active")
                        ? "Start another challenge"
                        : "Start a challenge"}
                    </button>
                  )}
                <div className="cd-section-head">
                  <h3>Circle tasks</h3>
                </div>
                {memberTaskGroups.length ? (
                  <div className="member-task-groups">
                    {memberTaskGroups.map(({ member, tasks: memberTasks, done }) => {
                      const open = openMembers[member.id] ?? member.id === user.id;
                      return (
                        <section className="member-task-group" key={member.id}>
                          <button
                            type="button"
                            className="mtg-head"
                            aria-expanded={open}
                            onClick={() =>
                              setOpenMembers((current) => ({ ...current, [member.id]: !open }))
                            }
                          >
                            <Avatar name={member.name} avatar={member.avatar} />
                            <span>
                              <b>{member.id === user.id ? "You" : member.name}</b>
                              <small>
                                {done} of {memberTasks.length} done
                              </small>
                            </span>
                            <ChevronDown size={18} className={open ? "open" : ""} />
                          </button>
                          {open && (
                            <div className="mtg-body">
                              {memberTasks.length ? (
                              <div className="task-list">
                                {memberTasks.map((task) => (
                                  <article
                                    className={`shared-task-row ${task.done ? "task-complete" : ""}`}
                                    key={`${task.ownerId}-${task.id}`}
                                  >
                                    <span
                                      className={`task-check ${task.done ? "checked" : ""}`}
                                    >
                                      {task.done && <Check size={14} />}
                                    </span>
                                    <div>
                                      <h4>{task.title}</h4>
                                      <p>
                                        {task.category} ·{" "}
                                        {dayLabel(task.dueDate)}
                                        {task.done && <b> · Done</b>}
                                      </p>
                                    </div>
                                    {task.ownerId !== user.id &&
                                      !task.done && (
                                        <NudgeButton onClick={() => onNudge(task)} />
                                      )}
                                  </article>
                                ))}
                              </div>
                            ) : (
                              <p className="quiet-empty">
                                No tasks shared by this member yet.
                              </p>
                            )}
                            </div>
                          )}
                        </section>
                      );
                    })}
                  </div>
                ) : (
                  <p className="quiet-empty">
                    No tasks shared here yet. Post one to get started.
                  </p>
                )}
                <AssignmentsSection
                  assignments={assignments}
                  canManage={canManage}
                  onAssign={onAssign}
                  onDelete={onDeleteAssignment}
                />
              </>
            )}
            {circleTab === "board" && (
              <>
                <GroupLeaderboard group={activeGroup} userId={user.id} />
                {recap && (
                  <div className="circle-recap">
                    <p className="eyebrow">THIS WEEK</p>
                    <b>
                      {recap.total} {recap.total === 1 ? "task" : "tasks"}{" "}
                      finished together
                    </b>
                    {recap.top && (
                      <span>
                        <Flame size={13} /> {recap.top.name} led with{" "}
                        {recap.top.completed}
                      </span>
                    )}
                    <div className="recap-members">
                      {recap.members.map((member) => (
                        <span key={member.id}>
                          <Avatar name={member.name} avatar={member.avatar} />
                          {member.completed}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
            {circleTab === "members" && (
                              <div className="circle-members">
                  <div className="section-title-row">
                    <div>
                      <p className="eyebrow">THE PEOPLE</p>
                      <h3>Members</h3>
                    </div>
                    <span>{activeGroup.memberCount}</span>
                  </div>
                  <div className="circle-member-list">
                    {activeGroup.members?.map((member, index) => (
                      <MemberRow
                        key={member.id}
                        member={member}
                        index={index}
                        you={member.id === user.id}
                        myRole={myRole}
                        onSetAdmin={(admin) =>
                          onSetAdmin(activeGroup, member, admin)
                        }
                        onRemove={() => onRemoveMember(activeGroup, member)}
                      />
                    ))}
                  </div>
                  {canManage && (
                    <div className="circle-invite">
                      <p>
                        Invite existing members directly, or send this link to
                        anyone—even before they create an account. Links expire
                        after 7 days.
                      </p>
                      <div>
                        {friends
                          .filter(
                            (friend) =>
                              !activeGroup.members?.some(
                                (member) => member.id === friend.id,
                              ),
                          )
                          .map((friend, index) => (
                            <button
                              className="button button-secondary small-button"
                              key={friend.id}
                              onClick={() => onAddMember(activeGroup, friend)}
                            >
                              <Plus size={13} />
                              {friend.name}
                            </button>
                          ))}
                        <button className="text-link" onClick={onInvite}>
                          <Plus size={14} /> Find people
                        </button>
                        <button
                          className="button button-secondary small-button"
                          onClick={() => onCreateInvite(activeGroup)}
                        >
                          <Plus size={13} />
                          {inviteLink
                            ? "Replace invite link"
                            : "Create invite link"}
                        </button>
                      </div>
                      {inviteLink && (
                        <div className="circle-invite-link">
                          <input
                            aria-label="Circle invite link"
                            readOnly
                            value={inviteLink}
                          />
                          <button
                            className="button button-primary small-button"
                            onClick={() => onCopyInvite(activeGroup)}
                          >
                            Copy link
                          </button>
                          <a
                            className="button button-secondary small-button"
                            href={socialShareUrl(
                              "whatsapp",
                              `Join ${activeGroup.name} on Kinda`,
                              inviteLink,
                            )}
                            target="_blank"
                            rel="noreferrer"
                          >
                            WhatsApp
                          </a>
                          <a
                            className="button button-secondary small-button"
                            href={socialShareUrl(
                              "x",
                              `Join my Kinda circle: ${activeGroup.name}`,
                              inviteLink,
                            )}
                            target="_blank"
                            rel="noreferrer"
                          >
                            X
                          </a>
                          <button
                            className="button button-secondary small-button"
                            onClick={() => onRevokeInvite(activeGroup)}
                          >
                            Revoke
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
            )}
              </>
            )}
          </section>
        )}
      </div>
      {challengeForm && (
        <ChallengeDialog
          onClose={() => setChallengeForm(false)}
          onSave={(values) =>
            runChallenge(
              () => challengeApi.create(activeGroup.id, values),
              values.title,
            )
          }
        />
      )}
    </div>
  );
}

function ChallengeDialog({ onClose, onSave }) {
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const ok = await onSave({
      title: String(form.get("title") || ""),
      intro: String(form.get("intro") || ""),
      days: Number(days),
      tasks: String(form.get("tasks") || "").split("\n"),
    });
    setBusy(false);
    if (ok) onClose();
  }
  return (
    <Modal
      title="New challenge"
      subtitle="Everyone in the circle can join. You set the daily plan."
      onClose={onClose}
    >
      <form className="modal-form" onSubmit={submit}>
        <label>
          Name
          <input name="title" maxLength={60} placeholder="Quiet Mornings" required />
        </label>
        <label>
          What it’s about
          <textarea
            name="intro"
            rows={3}
            maxLength={500}
            minLength={10}
            placeholder="Seven days of starting slowly. Pray, read a little, and write one line before you open your phone."
            required
          />
        </label>
        <div className="repeat-days">
          <small className="repeat-preview">How long</small>
          <div className="repeat-shortcuts">
            {[7, 14, 30].map((count) => (
              <button
                type="button"
                key={count}
                aria-pressed={days === count}
                className={days === count ? "on" : ""}
                onClick={() => setDays(count)}
              >
                {count} days
              </button>
            ))}
          </div>
          <label className="challenge-duration-input">
            Or choose a duration
            <span>
              <input
                type="number"
                min={3}
                max={60}
                required
                value={days}
                onChange={(event) => {
                  const value = event.target.value;
                  setDays(value === "" ? "" : Number(value));
                }}
                aria-label="Challenge duration in days"
              />
              days
            </span>
          </label>
          {(days === "" || days < 3 || days > 60) && (
            <small className="repeat-preview">Choose between 3 and 60 days.</small>
          )}
        </div>
        <label>
          Each day, everyone does
          <textarea
            name="tasks"
            rows={4}
            placeholder={"Pray for 10 minutes\nRead one chapter\nWrite one line"}
            required
          />
          <small className="repeat-preview">One task per line, up to 8.</small>
        </label>
        <button className="button button-primary full-button" disabled={busy}>
          {busy ? "Starting…" : "Start challenge"}
        </button>
      </form>
    </Modal>
  );
}

function MemberRow({ member, index, you, myRole, onSetAdmin, onRemove }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (box.current && !box.current.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const isOwnerRow = member.role === "owner";
  const canPromote = myRole === "owner" && !you && !isOwnerRow;
  const canRemove =
    !you &&
    !isOwnerRow &&
    (myRole === "owner" || (myRole === "admin" && member.role !== "admin"));
  return (
    <div className="circle-member" ref={box}>
      <Avatar name={member.name} index={index} avatar={member.avatar} />
      <span className="circle-member-name">
        {member.name}
        {you ? " (you)" : ""}
      </span>
      {isOwnerRow && <small className="role-badge owner">Owner</small>}
      {member.role === "admin" && (
        <small className="role-badge">
          <Shield size={11} /> Admin
        </small>
      )}
      {(canPromote || canRemove) && (
        <span className="member-menu">
          <button
            className="icon-quiet"
            aria-label={`Manage ${member.name}`}
            aria-expanded={open}
            aria-haspopup="menu"
            onClick={() => setOpen((value) => !value)}
          >
            <MoreHorizontal size={16} />
          </button>
          {open && (
            <div className="member-menu-list" role="menu">
              {canPromote && (
                <button
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onSetAdmin(member.role !== "admin");
                  }}
                >
                  {member.role === "admin" ? "Remove admin" : "Make admin"}
                </button>
              )}
              {canRemove && (
                <button
                  role="menuitem"
                  className="danger"
                  onClick={() => {
                    setOpen(false);
                    onRemove();
                  }}
                >
                  Remove from circle
                </button>
              )}
            </div>
          )}
        </span>
      )}
    </div>
  );
}

function AssignmentsSection({ assignments, canManage, onAssign, onDelete }) {
  const [showFinished, setShowFinished] = useState(false);
  // Finished work moves out of the way: a member's own finished tasks, or an
  // assignment everyone has completed (for owners and admins).
  const isFinished = (item) =>
    canManage ? item.total > 0 && item.doneCount === item.total : item.mineDone === true;
  const activeItems = assignments.filter((item) => !isFinished(item));
  const finishedItems = assignments.filter(isFinished);
  return (
    <section
      className="assignments"
      aria-label="Tasks assigned to the whole circle"
    >
      <div className="section-title-row">
        <div>
          <p className="eyebrow">For everyone</p>
          <h3>Circle tasks</h3>
        </div>
        {canManage && (
          <button
            className="button button-secondary small-button"
            onClick={onAssign}
          >
            <Plus size={14} /> Assign a task
          </button>
        )}
      </div>
      {activeItems.length ? (
        <div className="assignment-list">
          {activeItems.map((item) => {
            const percent = item.total
              ? Math.round((item.doneCount / item.total) * 100)
              : 0;
            return (
              <article className="assignment" key={item.id}>
                <div className="assignment-head">
                  <div>
                    <h4>{item.title}</h4>
                    <p>
                      {item.category} · {dayLabel(item.dueDate)} · Assigned by{" "}
                      {item.createdByName}
                    </p>
                  </div>
                  {canManage ? (
                    <button
                      className="icon-quiet"
                      onClick={() => onDelete(item)}
                      aria-label={`Remove ${item.title}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : (
                    item.mineDone !== null && (
                      <span
                        className={`assignment-state ${item.mineDone ? "done" : ""}`}
                      >
                        {item.mineDone ? "You finished this" : "On your list"}
                      </span>
                    )
                  )}
                </div>
                {item.description && (
                  <p className="assignment-note">{item.description}</p>
                )}
                <div className="assignment-progress">
                  <span>
                    {item.doneCount} of {item.total} done
                  </span>
                  <div className="summary-progress">
                    <span style={{ width: `${percent}%` }} />
                  </div>
                </div>
                {canManage && item.members.length > 0 && (
                  <ul className="assignment-members">
                    {item.members.map((member) => (
                      <li key={member.id} className={member.done ? "done" : ""}>
                        <Avatar name={member.name} avatar={member.avatar} />
                        <span>{member.name}</span>
                        <b>{member.done ? "Done" : "Not yet"}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <p className="quiet-empty">
          {assignments.length
            ? "All caught up. Nothing is waiting on you."
            : canManage
              ? "Assign one task to everyone in this circle, then see who has finished it."
              : "Your circle owner has not assigned any tasks yet."}
        </p>
      )}
      {finishedItems.length > 0 && (
        <div className="assignment-finished">
          <button
            type="button"
            className="button button-secondary small-button"
            aria-expanded={showFinished}
            onClick={() => setShowFinished((open) => !open)}
          >
            {showFinished ? "Hide" : "Show"} finished ({finishedItems.length})
          </button>
          {showFinished && (
            <ul className="assignment-members">
              {finishedItems.map((item) => (
                <li key={item.id} className="done">
                  <span>{item.title}</span>
                  <b>{canManage ? "Everyone done" : "You finished this"}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function AssignDialog({ group, userId, onClose, onSubmit }) {
  const members = group.members || [];
  const [submitting, setSubmitting] = useState(false);
  const [more, setMore] = useState(false);
  const [mode, setMode] = useState("everyone");
  const [picked, setPicked] = useState([]);
  const everyone = members.filter((member) => member.id !== userId).length;
  const count = mode === "everyone" ? everyone : picked.length;
  const toggle = (id) =>
    setPicked((list) =>
      list.includes(id) ? list.filter((item) => item !== id) : [...list, id],
    );
  const submit = async (event) => {
    setSubmitting(true);
    try {
      await onSubmit(event);
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <Modal
      title="Assign a task"
      subtitle={`It will appear on the chosen members' lists in ${group.name}, and you can track who finishes it.`}
      onClose={onClose}
    >
      <form className="modal-form" onSubmit={submit}>
        <label>
          Task
          <input
            name="title"
            autoFocus
            placeholder="What needs doing?"
            required
            maxLength="120"
          />
        </label>
        <fieldset className="assign-audience">
          <legend>Who is it for?</legend>
          <label className="audience-option">
            <input
              type="radio"
              name="audience"
              value="everyone"
              checked={mode === "everyone"}
              onChange={() => setMode("everyone")}
            />
            <span>
              <b>Everyone</b>
              <small>
                {everyone} {everyone === 1 ? "member" : "members"}
              </small>
            </span>
          </label>
          <label className="audience-option">
            <input
              type="radio"
              name="audience"
              value="choose"
              checked={mode === "choose"}
              onChange={() => setMode("choose")}
            />
            <span>
              <b>Choose people</b>
              <small>Pick one or more members</small>
            </span>
          </label>
          {mode === "choose" && (
            <div className="audience-list">
              {members.map((member) => (
                <label className="audience-person" key={member.id}>
                  <input
                    type="checkbox"
                    name="assigneeIds"
                    value={member.id}
                    checked={picked.includes(member.id)}
                    onChange={() => toggle(member.id)}
                  />
                  <Avatar name={member.name} avatar={member.avatar} />
                  <span>
                    {member.name}
                    {member.id === userId ? " (you)" : ""}
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
        <div className="form-grid">
          <label>
            Due date
            <input name="dueDate" type="date" defaultValue={localDate()} />
          </label>
          <label>
            Priority
            <select name="priority" defaultValue="normal">
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="low">Low</option>
            </select>
          </label>
        </div>
        <button
          type="button"
          className="more-toggle"
          aria-expanded={more}
          onClick={() => setMore((value) => !value)}
        >
          <ChevronDown size={15} className={more ? "open" : ""} />{" "}
          {more ? "Fewer options" : "More options"}
          <small>Details, category, focus time</small>
        </button>
        <div className="more-fields" hidden={!more}>
          <label>
            Details <span className="optional-label">Optional</span>
            <textarea
              name="description"
              rows="2"
              maxLength="500"
              placeholder="Anything they need to know"
            />
          </label>
          <div className="form-grid">
            <label>
              Category
              <select name="category" defaultValue="Personal">
                {categories.map((category) => (
                  <option key={category}>{category}</option>
                ))}
              </select>
            </label>
          </div>
          <FocusTimeField defaultValue={25} />
        </div>
        {mode === "everyone" && (
          <label className="check-line">
            <input type="checkbox" name="includeSelf" />{" "}
            <span>Add it to my list too</span>
          </label>
        )}
        <button
          className="button button-primary full-button"
          type="submit"
          disabled={count === 0 || submitting}
        >
          {submitting ? "Assigning…" : `Assign to ${count} ${count === 1 ? "person" : "people"}`}{" "}
          {!submitting && <ArrowRight size={15} />}
        </button>
      </form>
    </Modal>
  );
}

function ActivityPage({ activity, nudges = [], userId, onReact, onFindPeople }) {
  return (
    <div className="page-content">
      <PageHeader
        eyebrow="GOOD THINGS, NOT SCORES"
        title="Activity"
        description="A quiet look at what your friends are working on."
      />
      {nudges.length > 0 && (
        <section className="nudge-list">
          <p className="eyebrow">GENTLE NUDGES</p>
          {nudges.slice(0, 5).map((nudge) => (
            <article
              className={`nudge-item ${nudge.seen ? "" : "nudge-new"}`}
              key={nudge.id}
            >
              <Avatar name={nudge.fromName} avatar={nudge.fromAvatar} />
              <p>
                {nudge.kind === "friendship_streak" ? <>
                  <b>{nudge.fromName}</b> cheered you on to keep your <strong>shared streak</strong> going.
                </> : <>
                  <b>{nudge.fromName}</b> nudged you about{" "}
                  <strong>{nudge.taskTitle}</strong>
                </>}
              </p>
              <small>{dateTime(nudge.createdAt)}</small>
            </article>
          ))}
        </section>
      )}
      {activity.length ? (
        <ActivityList items={activity} userId={userId} onReact={onReact} />
      ) : (
        nudges.length === 0 && (
          <div className="page-empty">
            <Heart size={22} />
            <h2>Nothing new just yet.</h2>
            <p>
              Add friends, then set a task to “Friends” when you create it. Shared
              tasks and completions will show up here.
            </p>
            <button className="button button-primary" onClick={onFindPeople}>
              <Users size={15} /> Find people
            </button>
          </div>
        )
      )}
    </div>
  );
}

const reactionOptions = ["❤️", "🔥", "👏", "🎉", "💪"];

function ReactionPicker({ onPick }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="reaction-picker">
      <button
        className="reaction-chip reaction-add"
        onClick={() => setOpen((value) => !value)}
        aria-label="Add reaction"
        aria-expanded={open}
      >
        <Plus size={13} />
      </button>
      {open && (
        <span className="reaction-options">
          {reactionOptions.map((emoji) => (
            <button
              key={emoji}
              className="reaction-chip"
              onClick={() => {
                onPick(emoji);
                setOpen(false);
              }}
              aria-label={`React ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

function ActivityList({ items, userId, onReact, compact = false }) {
  return (
    <div className={`activity-list ${compact ? "activity-list-compact" : ""}`}>
      {items.map((item, index) => (
        <article className="activity-item" key={item.id}>
          <Avatar
            name={item.actorName}
            index={index}
            avatar={item.actorAvatar}
          />
          <div className="activity-copy">
            <p>
              <b>{item.actorId === userId ? "You" : item.actorName}</b>{" "}
              {item.type === "completed" ? "completed" : "added a task"}{" "}
              <strong>{item.taskTitle}</strong>
            </p>
            <small>{dateTime(item.createdAt)}</small>
            <div className="reaction-bar">
              {(item.reactions || []).map((reaction) => (
                <button
                  key={reaction.emoji}
                  className={`reaction-chip ${reaction.mine ? "reacted" : ""}`}
                  onClick={() => onReact(item, reaction.emoji)}
                  aria-label={`${reaction.emoji} ${reaction.count}`}
                >
                  {reaction.emoji}
                  <span>{reaction.count}</span>
                </button>
              ))}
              <ReactionPicker onPick={(emoji) => onReact(item, emoji)} />
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

function EmojiPicker({ onPick }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(0);
  const [recent, setRecent] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("kinda:recent-emoji") || "[]");
    } catch {
      return [];
    }
  });
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (box.current && !box.current.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const groups = recent.length
    ? [{ name: "Recent", icon: "🕘", emojis: recent }, ...emojiGroups]
    : emojiGroups;
  function pick(emoji) {
    onPick(emoji);
    const next = [emoji, ...recent.filter((item) => item !== emoji)].slice(
      0,
      16,
    );
    setRecent(next);
    try {
      localStorage.setItem("kinda:recent-emoji", JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }
  return (
    <div className="emoji-picker" ref={box}>
      <button
        type="button"
        className="icon-quiet emoji-toggle"
        aria-label="Add emoji"
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
          setTab(0);
        }}
      >
        <Smile size={19} />
      </button>
      {open && (
        <div className="emoji-popover" role="dialog" aria-label="Emoji picker">
          <div className="emoji-tabs" role="tablist">
            {groups.map((group, index) => (
              <button
                type="button"
                role="tab"
                aria-selected={index === tab}
                aria-label={group.name}
                title={group.name}
                key={group.name}
                className={index === tab ? "active" : ""}
                onClick={() => setTab(index)}
              >
                {group.icon}
              </button>
            ))}
          </div>
          <div className="emoji-grid">
            {(groups[tab] || groups[0]).emojis.map((emoji) => (
              <button type="button" key={emoji} onClick={() => pick(emoji)}>
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

//#endregion Circles and activity
//#region Chat, profile, and settings
function ChatPage({
  groups = [],
  activeGroup,
  setActiveGroup,
  messages,
  user,
  value,
  setValue,
  onSend,
  sending,
  mobileOpen,
  onMobileBack,
  onInvite,
  typingNames = [],
  replyTo,
  onReply,
  onCancelReply,
  onEdit,
  onDelete,
  onTyping,
  dividerTime,
}) {
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState("");
  const composeRef = useRef(null);
  const messagesRef = useRef(null);
  const stickRef = useRef(true);
  const chatGroup = activeGroup;
  const chatGroups = Array.isArray(groups)
    ? groups.filter((group) => group && group.id)
    : [];
  const chatMessages = Array.isArray(messages)
    ? messages.filter((message) => message && message.id)
    : [];
  const lastMessage = chatMessages[chatMessages.length - 1];
  // Opening a chat (or switching circles) jumps straight to the newest message; after that the view only follows
  // new messages while you are already near the bottom, or when the new message is yours.
  useLayoutEffect(() => {
    stickRef.current = true;
  }, [chatGroup?.id, mobileOpen]);
  useLayoutEffect(() => {
    const node = messagesRef.current;
    if (!node || !(stickRef.current || lastMessage?.senderId === user?.id))
      return undefined;
    node.scrollTop = node.scrollHeight;
    const frame = window.requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    chatMessages.length,
    lastMessage?.id,
    chatGroup?.id,
    mobileOpen,
    dividerTime,
  ]);
  // Things that appear a moment later (the "new messages" line, emoji, avatars) must not leave the view short of the bottom.
  useEffect(() => {
    const node = messagesRef.current;
    if (!node) return undefined;
    const observer = new MutationObserver(() => {
      if (stickRef.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [chatGroup?.id, mobileOpen]);
  function onMessagesScroll(event) {
    const node = event.currentTarget;
    stickRef.current =
      node.scrollHeight - node.scrollTop - node.clientHeight < 140;
  }
  function insertEmoji(emoji) {
    const input = composeRef.current;
    const start = input?.selectionStart ?? value.length;
    const end = input?.selectionEnd ?? value.length;
    setValue(value.slice(0, start) + emoji + value.slice(end));
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }
  const dividerIndex =
    dividerTime === null || dividerTime === undefined
      ? -1
      : chatMessages.findIndex(
          (message) =>
            message.senderId !== user?.id && message.createdAt > dividerTime,
        );
  const members = chatGroup?.members || [];
  const mentionMatch = value.match(/(^|\s)@([^\s@]*)$/);
  const suggestions = mentionMatch
    ? members
        .filter(
          (member) =>
            member?.id !== user?.id &&
            member?.name &&
            member.name.toLowerCase().includes(mentionMatch[2].toLowerCase()),
        )
        .slice(0, 5)
    : [];
  return (
    <div className="page-content chat-page">
      {!chatGroup && (
        <PageHeader
          eyebrow="YOUR CIRCLES"
          title="Choose a circle"
          description="Pick a circle to open its conversation."
        />
      )}
      <div className={`chat-layout ${chatGroup ? "chat-selected" : "chat-picker"} ${mobileOpen ? "chat-open" : ""}`}>
        <aside className="conversation-list">
          <div className="conversation-heading">
            <h2>Your circles</h2>
            <button
              className="icon-quiet"
              onClick={onInvite}
              aria-label="Create circle"
            >
              <Plus size={16} />
            </button>
          </div>
          {chatGroups.length ? (
            chatGroups.map((group, index) => (
              <button
                key={group.id}
                className={`conversation-item ${chatGroup?.id === group.id ? "selected" : ""}`}
                onClick={() => setActiveGroup(group)}
              >
                <Avatar name={group.name} index={index} />
                <span>
                  <b>{group.name}</b>
                  <small>{group.memberNames}</small>
                </span>
              </button>
            ))
          ) : (
            <div className="conversation-empty">
              <p>Your chats start with a circle.</p>
              <button className="text-link" onClick={onInvite}>
                <Plus size={14} /> Create circle
              </button>
            </div>
          )}
        </aside>
        <section className="chat-conversation">
          {chatGroup ? (
            <>
              <header className="chat-header">
                <button
                  className="chat-back"
                  onClick={onMobileBack}
                  aria-label="Back to circles"
                >
                  <ArrowLeft size={18} />
                </button>
                <Avatar name={chatGroup.name} />
                <h2>{chatGroup.name}</h2>
              </header>
              <div
                className="chat-messages"
                aria-live="polite"
                ref={messagesRef}
                onScroll={onMessagesScroll}
              >
                {chatMessages.length ? (
                chatMessages.map((message, index) => {
                    if (!message || typeof message !== "object" || !message.id) return null;
                    const mine = message.senderId === user?.id;
                    const previous = chatMessages[index - 1];
                    const grouped =
                      previous &&
                      previous.senderId === message.senderId &&
                      index !== dividerIndex &&
                      Date.parse(message.createdAt) -
                        Date.parse(previous.createdAt) <
                        5 * 60 * 1000;
                    const mentionsMe = (message.mentions || []).includes(
                      user?.id,
                    );
                    return (
                      <React.Fragment key={message.id}>
                        {index === dividerIndex && (
                          <div className="chat-divider">
                            <span>New messages</span>
                          </div>
                        )}
                        <article
                          className={`chat-message ${mine ? "chat-mine" : ""} ${grouped ? "chat-grouped" : ""} ${mentionsMe ? "mentions-me" : ""}`}
                        >
                          {grouped ? (
                            <span className="avatar-spacer" />
                          ) : (
                            <Avatar
                              name={message.senderName}
                              avatar={message.senderAvatar}
                            />
                          )}
                          <div className="message-body">
                            {!grouped && (
                              <b>{mine ? "You" : message.senderName}</b>
                            )}
                            <div className="message-bubble">
                              {message.replyTo && (
                                <blockquote className="message-reply">
                                  <b>{message.replyTo.senderName}</b>
                                  <span>{message.replyTo.content}</span>
                                </blockquote>
                              )}
                              {editingId === message.id ? (
                                <form
                                  className="message-edit"
                                  onSubmit={async (event) => {
                                    event.preventDefault();
                                    if (editValue.trim()) {
                                      await onEdit(message, editValue);
                                      setEditingId(null);
                                    }
                                  }}
                                >
                                  <input
                                    value={editValue}
                                    onChange={(event) =>
                                      setEditValue(event.target.value)
                                    }
                                    maxLength={1000}
                                    autoFocus
                                    aria-label="Edit message"
                                  />
                                  <button className="text-link" type="submit">
                                    Save
                                  </button>
                                  <button
                                    className="text-link"
                                    type="button"
                                    onClick={() => setEditingId(null)}
                                  >
                                    Cancel
                                  </button>
                                </form>
                              ) : (
                                <p>
                                  {renderMessageContent(
                                    message.content,
                                    members,
                                    user?.id,
                                  )}
                                </p>
                              )}
                            </div>
                            <small>
                              {dateTime(message.createdAt)}
                              {message.edited && " · edited"}
                            </small>
                            <div className="message-actions">
                              <button
                                onClick={() => onReply(message)}
                                aria-label="Reply"
                              >
                                <CornerUpLeft size={13} />
                              </button>
                              {mine && (
                                <>
                                  <button
                                    onClick={() => {
                                      setEditingId(message.id);
                                      setEditValue(message.content);
                                    }}
                                    aria-label="Edit message"
                                  >
                                    <Pencil size={13} />
                                  </button>
                                  <button
                                    onClick={() => onDelete(message)}
                                    aria-label="Delete message"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </article>
                      </React.Fragment>
                    );
                  })
                ) : (
                  <div className="chat-empty">
                    <MessageCircle size={22} />
                    <h3>Start the conversation</h3>
                    <p>Say hello or share a small win with your circle.</p>
                  </div>
                )}
              </div>
              <div className="typing-indicator" aria-live="polite">
                {typingNames.length > 0 &&
                  `${typingNames.join(", ")} ${typingNames.length > 1 ? "are" : "is"} typing…`}
              </div>
              {replyTo && (
                <div className="reply-bar">
                  <span>
                    Replying to <b>{replyTo.senderName}</b>:{" "}
                    {replyTo.content.slice(0, 70)}
                  </span>
                  <button
                    type="button"
                    onClick={onCancelReply}
                    aria-label="Cancel reply"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
              {suggestions.length > 0 && (
                <div
                  className="mention-list"
                  role="listbox"
                  aria-label="Mention someone"
                >
                  {suggestions.map((member) => (
                    <button
                      type="button"
                      role="option"
                      key={member.id}
                      onClick={() =>
                        setValue(
                          value.replace(
                            /(^|\s)@([^\s@]*)$/,
                            `$1@${member.name} `,
                          ),
                        )
                      }
                    >
                      <Avatar name={member.name} avatar={member.avatar} />
                      <span>{member.name}</span>
                    </button>
                  ))}
                </div>
              )}
              <form className="chat-compose" onSubmit={onSend}>
                <EmojiPicker onPick={insertEmoji} />
                <input
                  ref={composeRef}
                  value={value}
                  onChange={(event) => {
                    setValue(event.target.value);
                    if (event.target.value) onTyping();
                  }}
                  placeholder="Write a message…"
                  aria-label="Write a message"
                  maxLength={1000}
                  disabled={sending}
                />
                <button
                  className="chat-send"
                  type="submit"
                  aria-label="Send message"
                  title="Send"
                  disabled={!value.trim() || sending}
                >
                  <Send size={18} />
                </button>
              </form>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}

function ProfilePage({
  user,
  friends,
  streak,
  badgeData,
  badgeLoading,
  onBadges,
  editing,
  setEditing,
  onSave,
  onFriend,
}) {
  const [showFullPhoto, setShowFullPhoto] = useState(false);
  const profilePhotoButton = useRef(null);
  const profilePhoto = avatarImageSource(user.avatar);
  const earnedBadges = (badgeData?.badges || [])
    .flatMap((earned) => {
      const badge = BADGE_CATALOG.find((item) => item.id === earned.id);
      return badge ? [{ ...badge, earnedAt: earned.earnedAt }] : [];
    })
    .slice(-4)
    .reverse();
  const badgeCount = badgeData
    ? (badgeData.badges || []).filter((earned) =>
      BADGE_CATALOG.some((badge) => badge.id === earned.id)
    ).length
    : null;

  const closeFullPhoto = () => {
    setShowFullPhoto(false);
    window.requestAnimationFrame(() => profilePhotoButton.current?.focus());
  };

  useEffect(() => {
    if (!showFullPhoto) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") closeFullPhoto();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showFullPhoto]);

  return (
    <div className="page-content profile-page">
      <section className="profile-hero">
        <div className="profile-hero-copy">
          <p className="eyebrow">YOUR KINDA SPACE</p>
          <h1>{user.name}</h1>
          <p className="profile-hero-bio">
            {user.bio || "A little progress, a lot of possibility."}
          </p>
          <span className="profile-hero-email">{user.email}</span>
          {!editing && (
            <button
              className="button button-secondary profile-edit-button"
              onClick={() => setEditing(true)}
            >
              <Pencil size={14} /> Edit profile
            </button>
          )}
        </div>
        <div className="profile-hero-art">
          {profilePhoto ? (
            <button
              ref={profilePhotoButton}
              className="profile-photo-button"
              type="button"
              onClick={() => setShowFullPhoto(true)}
              aria-label={`View ${user.name}'s profile picture`}
            >
              <Avatar name={user.name} index={-1} large avatar={user.avatar} />
            </button>
          ) : (
            <Avatar name={user.name} index={-1} large avatar={user.avatar} />
          )}
        </div>
      </section>
      {editing && (
        <form className="profile-edit-form" onSubmit={onSave}>
          <AvatarPicker name={user.name} defaultValue={user.avatar} />
          <label>
            Display name
            <input
              name="name"
              defaultValue={user.name}
              required
              minLength="2"
              maxLength="60"
            />
          </label>
          <label>
            Username
            <input
              name="username"
              defaultValue={user.username || ""}
              minLength="3"
              maxLength="20"
              pattern="@?[A-Za-z0-9_]{3,20}"
              placeholder="your_name"
              autoCapitalize="none"
              autoCorrect="off"
              aria-describedby="profile-username-help"
            />
            <small id="profile-username-help">People can find you with this. Use 3–20 letters, numbers, or underscores.</small>
          </label>
          <label>
            Short bio
            <textarea
              name="bio"
              defaultValue={user.bio || ""}
              maxLength="240"
              rows="3"
              placeholder="A few words about you"
            />
          </label>
          <div className="profile-edit-actions">
            <button className="button button-primary" type="submit">
              Save profile
            </button>
            <button
              className="text-link"
              type="button"
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <section className="profile-overview" aria-label="Your overview">
        <article className="profile-stat-card profile-stat-streak">
          <span className="profile-stat-icon"><Flame size={21} /></span>
          <div>
            <strong>{Number(streak?.current) || 0}</strong>
            <span>day streak</span>
          </div>
        </article>
        <article className="profile-stat-card profile-stat-badges">
          <span className="profile-stat-icon"><Award size={21} /></span>
          <div>
            <strong>
              {badgeCount === null
                ? (badgeLoading ? "…" : "—")
                : `${badgeCount}/${BADGE_CATALOG.length}`}
            </strong>
            <span>badges earned</span>
          </div>
        </article>
        <article className="profile-stat-card profile-stat-friends">
          <span className="profile-stat-icon"><Users size={21} /></span>
          <div>
            <strong>{friends.length}</strong>
            <span>your people</span>
          </div>
        </article>
      </section>

      <section className="profile-people-panel">
        <div>
          <p className="eyebrow">YOUR PEOPLE</p>
          <h2>Good things grow together.</h2>
        </div>
        {friends.length ? (
          <div className="avatar-stack">
            {friends.slice(0, 6).map((friend, index) => (
              <button
                key={friend.id}
                onClick={() => onFriend(friend)}
                aria-label={`View ${friend.name}`}
              >
                <Avatar
                  name={friend.name}
                  index={index}
                  avatar={friend.avatar}
                />
              </button>
            ))}
          </div>
        ) : (
          <span className="profile-people-empty">
            Your circle is ready when you are.
          </span>
        )}
      </section>

      <section className="profile-achievements">
        <div className="profile-achievements-heading">
          <div>
            <p className="eyebrow">LITTLE WINS, MADE LEGENDARY</p>
            <h2>Your keepsakes</h2>
          </div>
          <button type="button" className="text-link" onClick={onBadges}>
            All badges <ArrowRight size={14} />
          </button>
        </div>
        {earnedBadges.length ? (
          <div className="profile-badge-list">
            {earnedBadges.map((badge) => (
              <button
                className="profile-badge-chip"
                key={badge.id}
                type="button"
                onClick={onBadges}
              >
                <span style={{ "--badge-accent": badge.accent }}>
                  <Kindle mood={badge.mood} size={39} costume={badge.id} />
                </span>
                <b>{badge.name}</b>
              </button>
            ))}
          </div>
        ) : (
          <div className="profile-achievements-empty">
            <Kindle mood="think" size={58} animate />
            <p>
              {badgeLoading
                ? "Kindle is gathering your keepsakes…"
                : "Your first badge story is waiting to be written."}
            </p>
          </div>
        )}
      </section>
      {showFullPhoto && profilePhoto && (
        <Modal
          title={`${user.name}'s profile picture`}
          subtitle="Full-size profile picture"
          onClose={closeFullPhoto}
          className="avatar-full-view"
          focusClose
        >
          <img
            className="avatar-full-view-image"
            src={profilePhoto}
            alt={`${user.name}'s profile picture`}
          />
        </Modal>
      )}
    </div>
  );
}

function SettingsPage({
  user,
  api,
  onError,
  onSignOut,
  theme,
  setTheme,
  notifPermission,
  onEnableNotifications,
  onExport,
  onDelete,
  pushOn,
  onTogglePush,
  onWhatsNew,
  accent,
  setAccent,
  soundEnabled,
  onSoundEnabledChange,
}) {
  const { isIOS, standalone } = useInstall();
  const [confirmText, setConfirmText] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [calendarToken, setCalendarToken] = useState("");
  const [telegramLinked, setTelegramLinked] = useState(false);
  const [googleCalendar, setGoogleCalendar] = useState({
    connected: false,
    syncing: false,
    lastSyncAt: null,
    lastError: null,
  });
  const [integrationBusy, setIntegrationBusy] = useState(false);
  const [notificationPreferences, setNotificationPreferences] = useState({
    direct_messages: true,
    friendship_streaks: true,
    shared_goals: true,
    encouragements: true,
    activity: true,
    challenge_completions: true,
  });
  const calendarSite = import.meta.env.VITE_SUPABASE_URL?.trim().replace(
    /\/+$/,
    "",
  );
  const calendarUrl =
    calendarToken && calendarSite
      ? `${calendarSite}/functions/v1/api/calendar/${calendarToken}.ics`
      : "";

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api("/calendar/feed"),
      api("/telegram/status"),
      api("/google-calendar/status"),
      api("/notification-preferences"),
    ])
      .then(([feed, linked, google, preferences]) => {
        if (!cancelled) {
          setCalendarToken(feed?.token || "");
          setTelegramLinked(linked);
          setGoogleCalendar(google);
          setNotificationPreferences((current) => ({ ...current, ...(preferences || {}) }));
        }
      })
      .catch((error) => {
        if (!cancelled) onError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function toggleNotificationPreference(key) {
    const next = { ...notificationPreferences, [key]: !notificationPreferences[key] };
    setNotificationPreferences(next);
    try { await api("/notification-preferences", { method: "PATCH", body: JSON.stringify({ [key]: next[key] }) }); }
    catch (error) { setNotificationPreferences(notificationPreferences); onError(error.message || "Could not update notification preferences."); }
  }

  async function connectGoogleCalendar() {
    setIntegrationBusy(true);
    try {
      const result = await api("/google-calendar/connect", {
        method: "POST",
        body: "{}",
      });
      window.location.assign(result.url);
    } catch (error) {
      onError(error.message);
      setIntegrationBusy(false);
    }
  }

  async function syncGoogleCalendar() {
    setIntegrationBusy(true);
    try {
      await api("/google-calendar/sync", { method: "POST", body: "{}" });
      setGoogleCalendar(await api("/google-calendar/status"));
    } catch (error) {
      onError(error.message);
    } finally {
      setIntegrationBusy(false);
    }
  }

  async function disconnectGoogleCalendar() {
    setIntegrationBusy(true);
    try {
      await api("/google-calendar", { method: "DELETE" });
      setGoogleCalendar({
        connected: false,
        syncing: false,
        lastSyncAt: null,
        lastError: null,
      });
    } catch (error) {
      onError(error.message);
    } finally {
      setIntegrationBusy(false);
    }
  }

  async function updateCalendarFeed(revoke = false) {
    setIntegrationBusy(true);
    try {
      if (revoke) {
        await api("/calendar/feed", { method: "DELETE" });
        setCalendarToken("");
      } else {
        const result = await api("/calendar/feed", {
          method: "POST",
          body: "{}",
        });
        setCalendarToken(result.token);
      }
    } catch (error) {
      onError(error.message);
    } finally {
      setIntegrationBusy(false);
    }
  }

  async function connectTelegram() {
    setIntegrationBusy(true);
    try {
      const result = await api("/telegram/link", {
        method: "POST",
        body: "{}",
      });
      window.location.assign(result.url);
    } catch (error) {
      onError(error.message);
      setIntegrationBusy(false);
    }
  }

  async function disconnectTelegram() {
    setIntegrationBusy(true);
    try {
      await api("/telegram/link", { method: "DELETE" });
      setTelegramLinked(false);
    } catch (error) {
      onError(error.message);
    } finally {
      setIntegrationBusy(false);
    }
  }

  async function refreshTelegramStatus() {
    try {
      setTelegramLinked(await api("/telegram/status"));
    } catch (error) {
      onError(error.message);
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="YOUR SPACE"
        title="Settings"
        description="A few useful things about your account."
      />
      <HelpSection />
      <section className="settings-section">
        <p className="eyebrow">ACCOUNT</p>
        <div className="settings-row">
          <span>
            <b>{user.name}</b>
            <small>{user.email}</small>
          </span>
          <span>Signed in</span>
        </div>
        <div className="settings-row">
          <span>
            <b>Private tasks</b>
            <small>
              Only you can see them. Circle-shared tasks are visible to that
              circle’s members.
            </small>
          </span>
          <span>
            <Heart size={16} />
          </span>
        </div>
      </section>
      <section className="settings-section">
        <p className="eyebrow">APPEARANCE</p>
        <div className="settings-row">
          <span>
            <b>Accent color</b>
            <small>Changes buttons, badges and highlights.</small>
          </span>
          <span
            className="accent-options"
            role="radiogroup"
            aria-label="Accent color"
          >
            {accents.map(([key, label, color]) => (
              <button
                key={key}
                role="radio"
                aria-checked={accent === key}
                aria-label={label}
                className={`accent-swatch ${accent === key ? "selected" : ""}`}
                style={{ background: color }}
                onClick={() => setAccent(key)}
              />
            ))}
          </span>
        </div>
        <div className="settings-row">
          <span>
            <b>Theme</b>
            <small>Follow your device, or pick one.</small>
          </span>
          <span className="theme-options" role="radiogroup" aria-label="Theme">
            {[
              ["system", "Auto", null],
              ["light", "Light", Sun],
              ["dark", "Dark", Moon],
            ].map(([value, label, Icon]) => (
              <button
                key={value}
                role="radio"
                aria-checked={theme === value}
                className={`theme-option ${theme === value ? "selected" : ""}`}
                onClick={() => setTheme(value)}
              >
                {Icon && <Icon size={13} />}
                {label}
              </button>
            ))}
          </span>
        </div>
      </section>
      <section className="settings-section">
        <p className="eyebrow">APP</p>
        <InstallCard variant="row" />
        <div className="settings-row">
          <span>
            <b>What’s new</b>
            <small>See the latest things we’ve added.</small>
          </span>
          <button
            className="button button-secondary small-button"
            onClick={onWhatsNew}
          >
            <Sparkles size={13} /> See
          </button>
        </div>
        <div className="settings-row">
          <span>
            <b>Sound effects</b>
            <small>Soft sounds for tasks, timers, and streak celebrations.</small>
          </span>
          <button
            className="button button-secondary small-button"
            type="button"
            role="switch"
            aria-label="Sound effects"
            aria-checked={soundEnabled}
            onClick={() => onSoundEnabledChange(!soundEnabled)}
          >
            {soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
            {soundEnabled ? "On" : "Off"}
          </button>
        </div>
      </section>
      <section className="settings-section">
        <p className="eyebrow">CALENDAR</p>
        <div className="settings-row">
          <span>
            <b>Private task calendar</b>
            <small>
              Subscribe in Google Calendar, Apple Calendar, or Outlook. Anyone
              with this link can see your dated tasks.
            </small>
          </span>
          {calendarToken ? (
            <button
              className="button button-secondary small-button"
              disabled={integrationBusy}
              onClick={() => updateCalendarFeed(true)}
            >
              Revoke link
            </button>
          ) : (
            <button
              className="button button-secondary small-button"
              disabled={integrationBusy}
              onClick={() => updateCalendarFeed()}
            >
              <CalendarDays size={13} /> Create link
            </button>
          )}
        </div>
        {calendarUrl && (
          <div className="settings-row calendar-feed-row">
            <input
              aria-label="Private calendar feed URL"
              readOnly
              value={calendarUrl}
            />
            <button
              className="button button-primary small-button"
              onClick={() =>
                navigator.clipboard
                  .writeText(calendarUrl)
                  .then(() => onError("Calendar link copied."))
                  .catch(() => onError("Couldn't copy the calendar link."))
              }
            >
              Copy
            </button>
            <button
              className="button button-secondary small-button"
              disabled={integrationBusy}
              onClick={() => updateCalendarFeed()}
            >
              Regenerate
            </button>
          </div>
        )}
        {calendarToken && !calendarUrl && (
          <p className="settings-copy">
            Set VITE_SUPABASE_URL in the frontend environment to display the
            subscription link.
          </p>
        )}
      </section>
      <section className="settings-section">
        <p className="eyebrow">GOOGLE CALENDAR SYNC</p>
        <div className="settings-row">
          <span>
            <b>
              {googleCalendar.connected
                ? "Kinda tasks only"
                : "Connect Google Calendar"}
            </b>
            <small>
              {googleCalendar.lastError ||
                (googleCalendar.syncing
                  ? "Syncing your Kinda tasks…"
                  : googleCalendar.lastSyncAt
                    ? `Last synced ${new Date(googleCalendar.lastSyncAt).toLocaleString()}. Only tasks created in Kinda are synced.`
                    : "Two-way sync for tasks created in Kinda. Other Google Calendar events are never imported.")}
            </small>
          </span>
          {googleCalendar.connected ? (
            <>
              <button
                className="button button-secondary small-button"
                disabled={integrationBusy || googleCalendar.syncing}
                onClick={syncGoogleCalendar}
              >
                Sync now
              </button>
              <button
                className="button button-secondary small-button"
                disabled={integrationBusy}
                onClick={disconnectGoogleCalendar}
              >
                Disconnect
              </button>
            </>
          ) : (
            <button
              className="button button-secondary small-button"
              disabled={integrationBusy}
              onClick={connectGoogleCalendar}
            >
              Connect
            </button>
          )}
        </div>
      </section>
      <section className="settings-section">
        <p className="eyebrow">TELEGRAM</p>
        <div className="settings-row">
          <span>
            <b>Task reminders in Telegram</b>
            <small>
              {telegramLinked
                ? "Your Kinda reminders are connected to Telegram."
                : "Connect your Telegram account to receive scheduled task reminders."}
            </small>
          </span>
          {telegramLinked ? (
            <>
              <button
                className="button button-secondary small-button"
                onClick={refreshTelegramStatus}
              >
                Refresh
              </button>
              <button
                className="button button-secondary small-button"
                disabled={integrationBusy}
                onClick={disconnectTelegram}
              >
                Disconnect
              </button>
            </>
          ) : (
            <button
              className="button button-secondary small-button"
              disabled={integrationBusy}
              onClick={connectTelegram}
            >
              <Send size={13} /> Connect
            </button>
          )}
        </div>
      </section>
      {!pushSupported && (
        <section className="settings-section">
          <p className="eyebrow">PUSH NOTIFICATIONS</p>
          <div className="settings-row">
            <span>
              <b>Push notifications</b>
              <small>
                {typeof window !== "undefined" &&
                "serviceWorker" in navigator &&
                "PushManager" in window
                  ? "Not set up on this site yet."
                  : isIOS && !standalone
                    ? "On iPhone, add Kinda to your Home Screen first, then reopen it from there."
                    : "This browser doesn’t support push notifications."}
              </small>
            </span>
            <span>Unavailable</span>
          </div>
        </section>
      )}
      {pushSupported && (
        <section className="settings-section">
          <p className="eyebrow">PUSH NOTIFICATIONS</p>
          <div className="settings-row">
            <span>
              <b>Notify me, even when Kinda is closed</b>
              <small>
                {isIOS && !standalone
                  ? "On iPhone, add Kinda to your Home Screen first, then turn this on."
                  : "Messages in your circles and nudges from friends."}
              </small>
            </span>
            {notifPermission === "denied" ? (
              <span>Blocked in browser</span>
            ) : (
              <button
                className="button button-secondary small-button"
                onClick={onTogglePush}
              >
                <Bell size={13} /> {pushOn ? "Turn off" : "Turn on"}
              </button>
            )}
          </div>
        </section>
      )}
      <section className="settings-section">
        <p className="eyebrow">NOTIFICATIONS</p>
        <div className="settings-row">
          <span>
            <b>Browser alerts</b>
            <small>
              Get a ping for new messages, nudges and task reminders while Kinda
              is open in a tab.
            </small>
          </span>
          {notifPermission === "granted" ? (
            <span>On</span>
          ) : notifPermission === "denied" ? (
            <span>Blocked in browser</span>
          ) : notifPermission === "unsupported" ? (
            <span>Not supported</span>
          ) : (
            <button
              className="button button-secondary small-button"
              onClick={onEnableNotifications}
            >
              <Bell size={13} /> Turn on
            </button>
          )}
        </div>
        {[["direct_messages", "Direct messages", "New private messages from friends."], ["friendship_streaks", "Friendship streaks", "Invites, check-ins, and shared streak milestones."], ["shared_goals", "Shared goals", "Invitations and progress on goals you share."], ["encouragements", "Encouragement", "Quick notes and appreciation from friends."], ["activity", "Friend activity", "Meaningful progress updates from your friends."]].map(([key, label, description]) => (
          <div className="settings-row" key={key}>
            <span><b>{label}</b><small>{description}</small></span>
            <button className="button button-secondary small-button" type="button" role="switch" aria-checked={notificationPreferences[key]} onClick={() => toggleNotificationPreference(key)}>{notificationPreferences[key] ? "On" : "Off"}</button>
          </div>
        ))}
        <div className="settings-row">
          <span>
            <b>Challenge completions</b>
            <small>Push alert when you complete every required day in a challenge.</small>
          </span>
          <button
            className="button button-secondary small-button"
            type="button"
            role="switch"
            aria-checked={notificationPreferences.challenge_completions}
            onClick={() => toggleNotificationPreference("challenge_completions")}
          >
            {notificationPreferences.challenge_completions ? "On" : "Off"}
          </button>
        </div>
      </section>
      <section className="settings-section">
        <p className="eyebrow">YOUR DATA</p>
        <p className="settings-copy">
          Your Kinda data is stored securely in the cloud. Your tasks stay
          private unless you choose to share them with friends or a circle.
        </p>
        <div className="settings-row">
          <span>
            <b>Help &amp; privacy controls</b>
            <small>Sign-in help, sharing details, and account controls.</small>
          </span>
          <a className="button button-secondary small-button" href="/help.html">
            Read guide
          </a>
        </div>
        <div className="settings-row">
          <span><b>Legal information</b><small>Terms, Privacy Notice, community rules, and cookie choices.</small></span>
          <div className="settings-legal-actions">
            <a className="button button-secondary small-button" href="/legal.html">Read</a>
            <button className="button button-secondary small-button" type="button" onClick={() => window.dispatchEvent(new Event("kinda:show-cookie-settings"))}>Cookie choices</button>
          </div>
        </div>
        <div className="settings-row">
          <span>
            <b>Export my data</b>
            <small>
              Download your profile, tasks and sent messages as a JSON file.
            </small>
          </span>
          <button
            className="button button-secondary small-button"
            onClick={onExport}
          >
            <Download size={13} /> Export
          </button>
        </div>
        <div className="settings-row">
          <span>
            <b>Delete account</b>
            <small>
              Permanently removes your account, tasks, messages and friendships.
              This can’t be undone.
            </small>
          </span>
          {!confirming && (
            <button
              className="button button-secondary small-button danger-button"
              onClick={() => setConfirming(true)}
            >
              Delete…
            </button>
          )}
        </div>
        {confirming && (
          <form
            className="delete-confirm"
            onSubmit={(event) => {
              event.preventDefault();
              onDelete(confirmText);
            }}
          >
            <label>
              Type <b>DELETE</b> to confirm
              <input
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                autoComplete="off"
              />
            </label>
            <div>
              <button
                className="button button-secondary small-button danger-button"
                type="submit"
                disabled={confirmText !== "DELETE"}
              >
                Delete my account
              </button>
              <button
                className="text-link"
                type="button"
                onClick={() => {
                  setConfirming(false);
                  setConfirmText("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>
      <button
        className="button button-secondary logout-button"
        onClick={onSignOut}
      >
        <LogOut size={15} /> Log out
      </button>
    </div>
  );
}

//#endregion Chat, profile, and settings
//#region Task forms and dialogs
const REPEAT_DAYS = [
  ["1", "M", "Monday"],
  ["2", "T", "Tuesday"],
  ["3", "W", "Wednesday"],
  ["4", "T", "Thursday"],
  ["5", "F", "Friday"],
  ["6", "S", "Saturday"],
  ["7", "S", "Sunday"],
];

function RepeatField({ defaultValue = "none" }) {
  const startsCustom = String(defaultValue).startsWith("custom:");
  const [mode, setMode] = useState(startsCustom ? "custom" : defaultValue);
  const [days, setDays] = useState(
    startsCustom ? String(defaultValue).slice(7).split(",") : ["1", "3", "5"],
  );
  const toggle = (key) =>
    setDays((list) =>
      list.includes(key) ? list.filter((item) => item !== key) : [...list, key],
    );
  const value =
    mode === "custom"
      ? days.length
        ? `custom:${[...days].sort().join(",")}`
        : "none"
      : mode;
  const upcoming = [];
  if (mode === "custom" && days.length) {
    const start = new Date();
    for (let step = 0; step < 21 && upcoming.length < 3; step += 1) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + step);
      const iso = String(((date.getDay() + 6) % 7) + 1);
      if (days.includes(iso)) {
        upcoming.push(
          `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
        );
      }
    }
  }
  return (
    <div className="repeat-field">
      <label>
        Repeat <span className="optional-label">needs a due date</span>
        <TaskSelect
          value={mode}
          onChange={setMode}
          options={[
            { value: "none", label: "Does not repeat" },
            { value: "daily", label: "Every day" },
            { value: "weekdays", label: "Weekdays" },
            { value: "weekly", label: "Every week" },
            { value: "custom", label: "Choose days" },
          ]}
        />
      </label>
      <input type="hidden" name="repeat" value={value} />
      {mode === "custom" && (
        <div className="repeat-days">
          <div className="repeat-shortcuts">
            <button type="button" onClick={() => setDays(["1", "2", "3", "4", "5", "6", "7"])}>Every day</button>
            <button type="button" onClick={() => setDays(["1", "2", "3", "4", "5"])}>Weekdays</button>
            <button type="button" onClick={() => setDays(["6", "7"])}>Weekends</button>
          </div>
          <div className="repeat-chips">
            {REPEAT_DAYS.map(([key, short, full]) => (
              <button
                key={key}
                type="button"
                aria-label={full}
                aria-pressed={days.includes(key)}
                className={days.includes(key) ? "on" : ""}
                onClick={() => toggle(key)}
              >
                {short}
              </button>
            ))}
          </div>
          <small className="repeat-preview">
            {days.length
              ? `Next: ${upcoming.map((day) => dayLabel(day)).join(", ")}`
              : "Pick at least one day, or this task won’t repeat."}
          </small>
        </div>
      )}
    </div>
  );
}

// Phones: when a select/date dropdown would overflow the bottom of the sheet,
// flip it upward when there is room above, or cap it when not — the menu
// always fits inside the sheet and never overflows or scrolls.
function fitDropdown(menu, trigger) {
  if (!menu || !trigger) return;
  const host = menu.closest(".modal-card") || document.documentElement;
  const hostRect = host.getBoundingClientRect();
  const parentRect = menu.parentElement?.getBoundingClientRect() || menu.getBoundingClientRect();
  const triggerRect = trigger.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 6;
  const spaceBelow = hostRect.bottom - triggerRect.bottom - margin;
  const spaceAbove = triggerRect.top - hostRect.top - margin;
  menu.style.top = "";
  menu.style.bottom = "";
  menu.style.maxHeight = "";
  if (menuRect.height <= spaceBelow) return; // CSS default: opens downward.
  if (spaceAbove <= 0) {
    // No room above either — cap downward so the sheet stays clean.
    menu.style.maxHeight = `${Math.max(spaceBelow, 0)}px`;
    return;
  }
  menu.style.top = "auto";
  menu.style.bottom = `${parentRect.bottom - triggerRect.top + margin}px`;
  if (menuRect.height > spaceAbove) menu.style.maxHeight = `${spaceAbove}px`;
}

function TaskSelect({ value, onChange, options, name }) {
  const [open, setOpen] = useState(false);
  const select = useRef(null);
  const selected = options.find((option) => option.value === value) || options[0];

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (select.current && !select.current.contains(event.target)) setOpen(false);
    };
    const closeEscape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    fitDropdown(
      select.current?.querySelector(".task-select-menu"),
      select.current?.querySelector("button.task-select-trigger"),
    );
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [open]);

  return (
    <div className="task-select" ref={select}>
      {name && <input type="hidden" name={name} value={value} />}
      <button
        type="button"
        className="task-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {selected?.tone && <i className={`task-select-dot ${selected.tone}`} aria-hidden="true" />}
        <span>{selected?.label || "Choose an option"}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="task-select-menu" role="listbox">
          {options.map((option) => (
            <button
              type="button"
              role="option"
              aria-selected={value === option.value}
              className={value === option.value ? "selected" : ""}
              key={option.value}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              {option.tone && <i className={`task-select-dot ${option.tone}`} aria-hidden="true" />}
              <span>{option.label}</span>
              {value === option.value && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TaskDateField({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => {
    const date = value ? new Date(`${value}T12:00:00`) : new Date();
    return new Date(date.getFullYear(), date.getMonth(), 1);
  });
  const picker = useRef(null);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstOffset = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const daysInPreviousMonth = new Date(year, monthIndex, 0).getDate();
  const cellCount = Math.ceil((firstOffset + daysInMonth) / 7) * 7;
  const today = localDate();

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (picker.current && !picker.current.contains(event.target)) setOpen(false);
    };
    const closeEscape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    fitDropdown(
      picker.current?.querySelector(".task-calendar"),
      picker.current?.querySelector("button.task-date-trigger"),
    );
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [open]);

  function chooseDate(date) {
    onChange(localDate(date));
    setOpen(false);
  }

  const selectedDate = value ? new Date(`${value}T12:00:00`) : null;
  const selectedLabel = selectedDate && Number.isFinite(selectedDate.getTime())
    ? new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(selectedDate)
    : "No due date";

  return (
    <div className="task-date-picker" ref={picker}>
      <input type="hidden" name="dueDate" value={value} />
      <button
        type="button"
        className="task-date-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <CalendarDays size={17} aria-hidden="true" />
        <span>{selectedLabel}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="task-calendar" role="dialog" aria-label="Choose a due date">
          <div className="task-calendar-head">
            <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}>
              <ChevronLeft size={17} />
            </button>
            <b>{new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(month)}</b>
            <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}>
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="task-calendar-grid task-calendar-weekdays" aria-hidden="true">
            {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => (
              <span key={`${day}-${index}`}>{day}</span>
            ))}
          </div>
          <div className="task-calendar-grid">
            {Array.from({ length: cellCount }, (_, index) => {
              const dayNumber = index - firstOffset + 1;
              const date = dayNumber < 1
                ? new Date(year, monthIndex - 1, daysInPreviousMonth + dayNumber)
                : dayNumber > daysInMonth
                  ? new Date(year, monthIndex + 1, dayNumber - daysInMonth)
                  : new Date(year, monthIndex, dayNumber);
              const key = localDate(date);
              const inMonth = date.getMonth() === monthIndex;
              const selected = key === value;
              return (
                <button
                  type="button"
                  key={key}
                  className={`${inMonth ? "" : "outside-month"} ${key === today ? "today" : ""} ${selected ? "selected" : ""}`}
                  aria-label={new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(date)}
                  aria-pressed={selected}
                  onClick={() => chooseDate(date)}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>
          <div className="task-calendar-foot">
            <button type="button" onClick={() => { onChange(""); setOpen(false); }}>Clear date</button>
            <button type="button" onClick={() => chooseDate(new Date())}>Today</button>
          </div>
        </div>
      )}
    </div>
  );
}

function TaskDialog({ task, initialDueDate, initialTitle = "", tourStep = -1, saveBusy = false, onTourTitleEntered, groups, friends = [], initialGroupIds = [], initialSharedWith = [], onClose, onSave }) {
  const selectedGroupIds = task?.groupIds || initialGroupIds;
  const selectedFriendIds = task?.sharedWith || initialSharedWith;
  const [more, setMore] = useState(Boolean(task) || initialGroupIds.length > 0 || initialSharedWith.length > 0);
  const [dueDate, setDueDate] = useState(
    task ? task.dueDate || "" : initialDueDate || localDate(),
  );
  const [priority, setPriority] = useState(task?.priority || "normal");
  const [category, setCategory] = useState(task?.category || "Personal");
  const categoryOptions = [...new Set([...(task?.category ? [task.category] : []), ...categories])]
    .map((item) => ({ value: item, label: item }));
  return (
    <Modal
      title={task ? "Edit task" : "New task"}
      className="task-dialog"
      onClose={onClose}
    >
      <form className="modal-form" onSubmit={onSave}>
        {!task && <KindleThinking />}
        <label>
          Task
          <input
            name="title"
            autoFocus={!window.matchMedia("(pointer: coarse)").matches}
            data-tour={tourStep === 1 ? "task-title" : undefined}
            onChange={(event) => {
              if (tourStep === 1 && event.target.value.trim()) onTourTitleEntered?.();
            }}
            defaultValue={task?.title || initialTitle}
            placeholder="What would you like to do?"
            required
            maxLength="120"
          />
        </label>
        <div className="form-grid task-primary-fields">
          <label className="task-due-label">
            Due date
            <TaskDateField value={dueDate} onChange={setDueDate} />
          </label>
          <label>
            Priority
            <TaskSelect
              name="priority"
              value={priority}
              onChange={setPriority}
              options={[
                { value: "normal", label: "Normal", tone: "normal" },
                { value: "high", label: "High", tone: "high" },
                { value: "low", label: "Low", tone: "low" },
              ]}
            />
          </label>
        </div>
        <button
          type="button"
          className="more-toggle"
          aria-expanded={more}
          onClick={() => setMore((value) => !value)}
        >
          <ChevronDown size={15} className={more ? "open" : ""} />{" "}
          {more ? "Fewer options" : "More options"}
          <small>
            Details, category, focus time, repeat, reminder, circles
          </small>
        </button>
        <div className="more-fields" hidden={!more}>
          <label>
            Description <span className="optional-label">Optional</span>
            <textarea
              name="description"
              defaultValue={task?.description || task?.note || ""}
              rows="2"
              maxLength="500"
              placeholder="Add a little detail"
            />
          </label>
          <div className="form-grid">
            <label>
              Category
              <TaskSelect
                name="category"
                value={category}
                onChange={setCategory}
                options={categoryOptions}
              />
            </label>
          </div>
          <FocusTimeField defaultValue={task?.targetMinutes || 25} />
          <div className="form-grid">
            <RepeatField defaultValue={task?.repeat || "none"} />
            {task && (task.repeat !== "none" || task.seriesId) && (
              <fieldset className="apply-to">
                <legend>Apply changes to</legend>
                <label>
                  <input type="radio" name="applyTo" value="one" defaultChecked />
                  Only this task
                </label>
                <label>
                  <input type="radio" name="applyTo" value="future" />
                  This and all future ones
                </label>
              </fieldset>
            )}
            <label>
              Reminder <span className="optional-label">Optional</span>
              <input
                name="reminderTime"
                type="time"
                defaultValue={task?.reminderTime || ""}
              />
            </label>
          </div>
          {groups.length > 0 && (
            <fieldset className="circle-share-field">
              <legend>
                Share with circles{" "}
                <span className="optional-label">Optional</span>
              </legend>
              <p>
                Only members of selected circles can see this task and its
                progress.
              </p>
              {groups.map((group) => (
                <label className="circle-share-option" key={group.id}>
                  <input
                    type="checkbox"
                    name="groupIds"
                    value={group.id}
                    defaultChecked={selectedGroupIds.includes(group.id)}
                  />
                  <span>
                    <b>{group.name}</b>
                    <small>
                      {group.memberCount}{" "}
                      {group.memberCount === 1 ? "member" : "members"}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {friends.length > 0 && (
            <fieldset className="circle-share-field">
              <legend>Share with specific friends <span className="optional-label">Optional</span></legend>
              <p>Only the friends you select can see this task and its progress.</p>
              {friends.map((friend) => (
                <label className="circle-share-option" key={friend.id}>
                  <input type="checkbox" name="sharedWith" value={friend.id} defaultChecked={selectedFriendIds.includes(friend.id)} />
                  <span><b>{friend.name}</b><small>{friend.email}</small></span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <button className="button button-primary full-button" type="submit" data-tour={tourStep === 2 ? "task-save" : undefined} disabled={saveBusy}>
          {saveBusy ? "Adding task…" : task ? "Save changes" : "Add task"} <ArrowRight size={15} />
        </button>
      </form>
    </Modal>
  );
}

function CircleDialog({ onClose, onSubmit }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await onSubmit(String(form.get("name") || "").trim());
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Create a circle"
      subtitle="A shared space for people, tasks, progress, and one group chat."
      onClose={onClose}
    >
      <form className="modal-form" onSubmit={submit}>
        <label>
          Circle name
          <input
            name="name"
            autoFocus
            placeholder="e.g. Sunday runners"
            required
            minLength="2"
            maxLength="60"
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button
          className="button button-primary full-button"
          type="submit"
          disabled={busy}
        >
          <Users size={15} />
          {busy ? "Creating…" : "Create circle"}
        </button>
      </form>
    </Modal>
  );
}

function FriendDialog({ onClose, onSubmit }) {
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await onSubmit(String(form.get("email") || "").trim());
      if (!result.ok) setError(result.message);
    } catch (cause) {
      setError(cause.message);
    }
  }
  return (
    <Modal
      title="Add a friend"
      subtitle="Find someone who already has a Kinda account."
      onClose={onClose}
    >
      <form className="modal-form" onSubmit={submit}>
        <label>
          Email address
          <input
            name="email"
            type="email"
            autoFocus
            placeholder="friend@example.com"
            required
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="button button-primary full-button" type="submit">
          <Users size={15} /> Add friend
        </button>
      </form>
    </Modal>
  );
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
  className = "",
  focusClose = false,
}) {
  const backdrop = useRef(null);
  // On phones the keyboard covers the bottom of the screen without resizing
  // the page. Follow the visible area so the sheet sits above the keyboard
  // and its Save button stays reachable.
  useEffect(() => {
    const vv = window.visualViewport;
    const el = backdrop.current;
    if (!vv || !el) return undefined;
    const fit = () => {
      el.style.top = `${vv.offsetTop}px`;
      el.style.height = `${vv.height}px`;
      el.style.bottom = "auto";
      el.dataset.keyboard =
        window.innerHeight - vv.height - vv.offsetTop > 120 ? "open" : "";
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    };
  }, []);
  return (
    <div
      ref={backdrop}
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className={`modal-card ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <button
          className="modal-close icon-quiet"
          onClick={onClose}
          aria-label="Close"
          autoFocus={focusClose}
        >
          <X size={18} />
        </button>
        <h2>{title}</h2>
        <p className="modal-subtitle">{subtitle}</p>
        {children}
      </section>
    </div>
  );
}

function InviteScreen({ invitation, error, onSignup, onLogin, onHome }) {
  return (
    <main className="invite-screen">
      <button className="wordmark wordmark-button" onClick={onHome}>
        kinda<span className="wordmark-flame"><Kindle mood="happy" size={22} /></span>
      </button>
      <section className="invite-card">
        <span className="invite-icon">
          <Users size={24} />
        </span>
        <p className="eyebrow">A PLACE IN THE CIRCLE</p>
        {error ? (
          <>
            <h1>This invite link isn’t available.</h1>
            <p>{error}</p>
            <button className="button button-secondary" onClick={onHome}>
              Back to Kinda
            </button>
          </>
        ) : invitation ? (
          <>
            <h1>Join {invitation.name}.</h1>
            <p>
              {invitation.ownerName} invited you to share tasks, follow each
              other’s progress, and chat together. You can create an account
              now; we’ll add you to this circle automatically.
            </p>
            <small>
              {invitation.memberCount}{" "}
              {invitation.memberCount === 1 ? "member" : "members"} so far
            </small>
            <div className="invite-actions">
              <button className="button button-primary" onClick={onSignup}>
                Create an account <ArrowRight size={15} />
              </button>
              <button className="text-link" onClick={onLogin}>
                Already have an account? Log in
              </button>
            </div>
          </>
        ) : (
          <>
            <h1>Opening your invite…</h1>
            <p>We’re finding your circle.</p>
          </>
        )}
      </section>
      <section className="landing-feature-story" id="little-things">
        <div className="feature-story-heading">
          <p className="eyebrow">A LITTLE BETTER, TOGETHER</p>
          <h2>
            Small steps.
            <br />
            <em>Shared momentum.</em>
          </h2>
          <p>Four simple ways Kinda helps your circle keep showing up.</p>
        </div>
        <div className="feature-showcase">
          <article className="feature-panel feature-leaderboard">
            <div className="feature-copy">
              <span className="feature-label">A FRIENDLY PUSH</span>
              <h3>Cheer each other on.</h3>
              <p>
                See how your circle is doing today, one finished task at a time.
              </p>
            </div>
            <div className="feature-art leaderboard-art">
              <div className="feature-window-head">
                <span>Today’s leaderboard</span>
                <span className="feature-live">TODAY</span>
              </div>
              <div className="leaderboard-podium">
                <div className="leaderboard-person second">
                  <span className="feature-avatar avatar-lilac">M</span>
                  <b>Morgan</b>
                  <small>3 tasks</small>
                  <i>2</i>
                </div>
                <div className="leaderboard-person first">
                  <span className="feature-avatar avatar-gold">A</span>
                  <b>Alex</b>
                  <small>4 tasks</small>
                  <i>1</i>
                </div>
                <div className="leaderboard-person third">
                  <span className="feature-avatar avatar-peach">J</span>
                  <b>You</b>
                  <small>2 tasks</small>
                  <i>3</i>
                </div>
              </div>
              <div className="leaderboard-foot">
                <Trophy size={14} /> A little progress goes a long way
              </div>
            </div>
          </article>
          <article className="feature-panel feature-circles">
            <div className="feature-copy">
              <span className="feature-label">YOUR PEOPLE</span>
              <h3>Make room for your people.</h3>
              <p>
                Share tasks in a circle and celebrate the little wins together.
              </p>
            </div>
            <div className="feature-art circles-art">
              <div className="circles-card">
                <div className="circles-card-head">
                  <span>
                    <Users size={15} />
                  </span>
                  <div>
                    <b>Sunday people</b>
                    <small>4 members</small>
                  </div>
                  <span className="circles-online">● 3 here</span>
                </div>
                <div className="circles-members">
                  <i className="avatar-peach">A</i>
                  <i className="avatar-lilac">M</i>
                  <i className="avatar-blue">J</i>
                  <i className="avatar-gold">Y</i>
                  <span>Better, together</span>
                </div>
                <div className="circles-task">
                  <span className="circles-check">
                    <Check size={12} />
                  </span>
                  <span>
                    <b>Take a proper lunch</b>
                    <small>Shared by Morgan</small>
                  </span>
                  <Heart size={15} />
                </div>
                <div className="circles-task">
                  <span className="circles-empty" />
                  <span>
                    <b>Get outside for a bit</b>
                    <small>Shared by Alex</small>
                  </span>
                  <span className="circles-count">2/4</span>
                </div>
                <div className="circles-invite">
                  <Users size={14} /> Invite someone to your circle{" "}
                  <ArrowRight size={13} />
                </div>
              </div>
            </div>
          </article>
          <article className="feature-panel feature-chat">
            <div className="feature-copy">
              <span className="feature-label">CIRCLE CHAT</span>
              <h3>Good company, built in.</h3>
              <p>
                One shared conversation for your circle, with replies and
                reactions.
              </p>
            </div>
            <div className="feature-art chat-art">
              <div className="chat-card">
                <div className="chat-card-head">
                  <span className="chat-head-avatar">S</span>
                  <div>
                    <b>Sunday people</b>
                    <small>
                      <i /> everyone’s welcome
                    </small>
                  </div>
                  <MoreHorizontal size={18} />
                </div>
                <div className="chat-date">TODAY</div>
                <div className="chat-bubble chat-other">
                  <small>Morgan</small>Got outside for a walk 🌿
                </div>
                <div className="chat-reaction">💛 2</div>
                <div className="chat-bubble chat-own">
                  That counts. Proud of you!
                </div>
                <div className="chat-typing">
                  <span />
                  <span />
                  <span /> Morgan is typing
                </div>
                <div className="chat-input">
                  <span>Say something kind…</span>
                  <span>
                    <Send size={13} />
                  </span>
                </div>
              </div>
            </div>
          </article>
          <article className="feature-panel feature-streak">
            <div className="feature-copy">
              <span className="feature-label">YOUR OWN PACE</span>
              <h3>Keep a rhythm, not a streak of perfection.</h3>
              <p>
                Complete 2 tasks to keep your streak going. If you plan more,
                finish at least half. Miss a day? Start again kindly.
              </p>
            </div>
            <div className="feature-art streak-art">
              <div className="streak-card">
                <div className="streak-card-head">
                  <span>
                    <Flame size={16} />
                  </span>
                  <div>
                    <b>Your rhythm</b>
                    <small>One day at a time</small>
                  </div>
                  <span className="streak-count">
                    5 <small>days</small>
                  </span>
                </div>
                <div className="streak-week">
                  <div className="streak-day done">
                    <span>M</span>
                    <i>✓</i>
                  </div>
                  <div className="streak-day done">
                    <span>T</span>
                    <i>✓</i>
                  </div>
                  <div className="streak-day done">
                    <span>W</span>
                    <i>✓</i>
                  </div>
                  <div className="streak-day done">
                    <span>T</span>
                    <i>✓</i>
                  </div>
                  <div className="streak-day today">
                    <span>F</span>
                    <i>•</i>
                  </div>
                  <div className="streak-day">
                    <span>S</span>
                    <i>·</i>
                  </div>
                  <div className="streak-day">
                    <span>S</span>
                    <i>·</i>
                  </div>
                </div>
                <div className="streak-progress-copy">
                  <span>Today’s progress</span>
                  <b>2 tasks + half if 3+</b>
                </div>
                <div className="streak-progress">
                  <i />
                </div>
                <div className="streak-note">
                  <Sparkles size={14} /> Progress over perfect. Always.
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>
    </main>
  );
}

//#endregion Task forms and dialogs
//#region Landing and product pages
const landingDemoScenes = [
  ["tasks", "Your tasks", CheckSquare2],
  ["leaderboard", "Leaderboard", Trophy],
  ["circles", "Circles", Users],
  ["chat", "Circle chat", MessageCircle],
  ["streak", "Streak", Flame],
  ["badges", "Badges", Award],
  ["weekly", "Weekly", BarChart3],
];

function Landing({ onStart, onLogin }) {
  const [device, setDevice] = useState(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 700px)").matches
      ? "phone"
      : "laptop",
  );
  const [scene, setScene] = useState("tasks");
  const [demoPlaying, setDemoPlaying] = useState(
    () =>
      typeof window !== "undefined" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [demoScreenHost, setDemoScreenHost] = useState(null);
  const [landingDark, setLandingDark] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [activeFeature, setActiveFeature] = useState(null);
  const [completed, setCompleted] = useState([true, false, false]);
  const [nudged, setNudged] = useState(false);
  const count = completed.filter(Boolean).length;
  const taskLabels = [
    "Send the first draft",
    "Take a proper lunch",
    "Read for 20 minutes",
  ];
  const featureDetails = {
    leaderboard: [
      "Leaderboards",
      "See how many of today’s tasks each person in your circle has completed. Ranks update as tasks are checked off.",
      "A daily snapshot of your circle’s progress.",
    ],
    circles: [
      "Circles",
      "Create a circle, invite people with a link, and share tasks with the people you choose.",
      "Shared tasks and progress live in your circle.",
    ],
    chat: [
      "Circle chat",
      "Each circle has one group conversation. Send messages, reply, react, and see when members are typing.",
      "A shared conversation for your circle.",
    ],
    streak: [
      "Streaks",
      "Complete at least 2 tasks each day. If you plan more than 2, complete at least half. The streak resets when you miss the goal.",
      "A clear daily goal, without pretending a missed day counts.",
    ],
  };
  const toggleTask = (index) =>
    setCompleted((current) =>
      current.map((value, item) => (item === index ? !value : value)),
    );

  useEffect(() => {
    setDemoScreenHost(document.querySelector(".landing-v2 .device-screen"));
  }, []);

  useEffect(() => {
    const phoneViewport = window.matchMedia("(max-width: 700px)");
    const syncDevice = (event) =>
      setDevice((current) =>
        event.matches ? "phone" : current === "phone" ? "laptop" : current,
      );
    phoneViewport.addEventListener("change", syncDevice);
    return () => phoneViewport.removeEventListener("change", syncDevice);
  }, []);

  useEffect(() => {
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    const syncTheme = (event) => setLandingDark(event.matches);
    setLandingDark(systemTheme.matches);
    systemTheme.addEventListener("change", syncTheme);
    return () => systemTheme.removeEventListener("change", syncTheme);
  }, []);

  useEffect(() => {
    if (!demoPlaying) return undefined;
    const timer = window.setInterval(() => {
      setScene(
        (current) =>
          landingDemoScenes[
            (landingDemoScenes.findIndex(([key]) => key === current) + 1) %
              landingDemoScenes.length
          ][0],
      );
      setNudged(false);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [demoPlaying]);

  useEffect(() => {
    const showcase = document.querySelector(".landing-v2 .feature-showcase");
    if (!showcase) return undefined;
    const openFeature = (event) => {
      const panel = event.target.closest(".feature-panel");
      if (panel)
        setActiveFeature(
          panel.classList.contains("feature-leaderboard")
            ? "leaderboard"
            : panel.classList.contains("feature-circles")
              ? "circles"
              : panel.classList.contains("feature-chat")
                ? "chat"
                : "streak",
        );
    };
    const activateFeature = (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openFeature(event);
      }
    };
    showcase.querySelectorAll(".feature-panel").forEach((panel) => {
      panel.tabIndex = 0;
      panel.setAttribute("role", "button");
    });
    showcase.addEventListener("click", openFeature);
    showcase.addEventListener("keydown", activateFeature);
    return () => {
      showcase.removeEventListener("click", openFeature);
      showcase.removeEventListener("keydown", activateFeature);
    };
  }, []);
  useEffect(() => {
    if (!activeFeature) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setActiveFeature(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [activeFeature]);

  return (
    <main
      className={`landing-page landing-v2 ${landingDark ? "landing-dark" : ""}`}
    >
      {demoScreenHost &&
        createPortal(
          <LandingAppReel
            scene={scene}
            device={device}
            onSetScene={setScene}
            onOpenFeature={setActiveFeature}
          />,
          demoScreenHost,
        )}
      {activeFeature && (
        <LandingFeatureDetailPage
          feature={activeFeature}
          dark={landingDark}
          onBack={() => setActiveFeature(null)}
          onToggleDark={() => setLandingDark((value) => !value)}
          onStart={onStart}
        />
      )}
      {activeFeature && (
        <div
          className="feature-detail-backdrop"
          role="presentation"
          onMouseDown={(event) =>
            event.target === event.currentTarget && setActiveFeature(null)
          }
        >
          <section
            className="feature-detail-page"
            role="dialog"
            aria-modal="true"
            aria-labelledby="feature-detail-title"
          >
            <button
              className="feature-detail-back"
              onClick={() => setActiveFeature(null)}
            >
              <ArrowLeft size={16} /> All features
            </button>
            <div className="feature-detail-content">
              <div className="feature-detail-copy">
                <p className="feature-label">
                  KINDA · {activeFeature.toUpperCase()}
                </p>
                <h1 id="feature-detail-title">
                  {featureDetails[activeFeature][0]}
                </h1>
                <p>{featureDetails[activeFeature][1]}</p>
                <button className="button button-primary" onClick={onStart}>
                  Try Kinda <ArrowRight size={15} />
                </button>
              </div>
              <div className={`feature-detail-art detail-${activeFeature}`}>
                <div className="feature-detail-screen">
                  <span className="detail-screen-label">
                    {featureDetails[activeFeature][2]}
                  </span>
                  {activeFeature === "leaderboard" ? (
                    <div className="detail-preview-list">
                      <span>
                        #1 &nbsp; Circle member &nbsp; <b>4/5 done</b>
                      </span>
                      <span>
                        #2 &nbsp; Circle member &nbsp; <b>3/5 done</b>
                      </span>
                      <span>
                        #3 &nbsp; You &nbsp; <b>2/5 done</b>
                      </span>
                    </div>
                  ) : activeFeature === "circles" ? (
                    <div className="detail-preview-list">
                      <span>
                        <Users size={16} /> Circle members
                      </span>
                      <span>
                        <CheckSquare2 size={16} /> Shared tasks
                      </span>
                      <span>
                        <Share size={16} /> Invite link
                      </span>
                    </div>
                  ) : activeFeature === "chat" ? (
                    <div className="detail-preview-chat">
                      <span>Circle conversation</span>
                      <span className="detail-chat-bubble">
                        Message from a member
                      </span>
                      <span className="detail-chat-bubble own">Your reply</span>
                      <span className="detail-chat-input">
                        Write a message…
                      </span>
                    </div>
                  ) : (
                    <div className="detail-preview-streak">
                      <Flame size={30} />
                      <b>50%</b>
                      <span>of today’s planned tasks</span>
                      <div>
                        <i />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
      <nav className="landing-nav">
        <button className="wordmark wordmark-button" onClick={onStart}>
          kinda<span className="wordmark-flame"><Kindle mood="happy" size={22} /></span>
        </button>
        <div className="landing-nav-links">
          <a href="#demo">Take a look</a>
          <a href="#little-things">The little things</a>
          <a href="#meet-kindle">Meet Kindle</a>
        </div>
        <div className="landing-nav-actions">
          <button
            className="landing-theme-toggle"
            onClick={() => setLandingDark((value) => !value)}
            aria-label={
              landingDark
                ? "Switch landing page to light mode"
                : "Switch landing page to dark mode"
            }
          >
            {landingDark ? <Sun size={15} /> : <Moon size={15} />}
            <span>{landingDark ? "Light" : "Dark"}</span>
          </button>
          <button className="nav-login" onClick={onLogin}>
            Log in
          </button>
          <button className="button button-primary nav-cta" onClick={onStart}>
            Get started <ArrowRight size={15} />
          </button>
        </div>
      </nav>
      <section className="landing-intro">
        <div className="landing-intro-copy">
          <h1>
            Make room for
            <br />
            <em>what moves you.</em>
          </h1>
          <p>
            Make progress at your own pace. Bring your people when it helps.
          </p>
          <div className="landing-intro-actions">
            <button className="button button-primary" onClick={onStart}>
              Start your space <ArrowRight size={16} />
            </button>
            <span>
              <span className="tiny-avatars">
                <i>J</i>
                <i>M</i>
                <i>A</i>
              </span>{" "}
              Better, together.
            </span>
          </div>
        </div>
        <div className="intro-orbit" aria-hidden="true">
          <span className="orbit orbit-one" />
          <span className="orbit orbit-two" />
          <span className="orbit-dot orbit-dot-one" />
          <span className="orbit-dot orbit-dot-two" />
          <div className="intro-flower">
            k<span>✳</span>
          </div>
          <span className="orbit-label orbit-label-top">
            one thing at a time
          </span>
          <span className="orbit-label orbit-label-bottom">
            your people, in your corner
          </span>
        </div>
      </section>
      <section
        className={`landing-demo ${demoPlaying ? "demo-is-playing" : ""}`}
        id="demo"
        aria-label="Interactive Kinda app demo"
      >
        <div className="demo-heading">
          <div>
            <p className="eyebrow">A LITTLE TOUR</p>
            <h2>Come on in.</h2>
            <p>Choose a screen.</p>
          </div>
          <div
            className="device-switch"
            role="group"
            aria-label="Choose device preview"
          >
            {[
              ["laptop", Laptop, "Laptop"],
              ["tablet", Tablet, "Tablet"],
              ["phone", Smartphone, "Phone"],
            ].map(([key, Icon, label]) => (
              <button
                key={key}
                className={device === key ? "selected" : ""}
                aria-pressed={device === key}
                onClick={() => setDevice(key)}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className={`demo-stage demo-${device}`}>
          <div className="demo-glow" />
          <div className="device-frame">
            <div className="device-camera" />
            <div className="device-screen">
              <div className="mock-app">
                <aside className="mock-sidebar">
                  <span className="mock-logo">
                    k<span>.</span>
                  </span>
                  <span className={scene === "today" ? "mock-nav-active" : ""}>
                    <CheckSquare2 size={14} /> Today
                  </span>
                  <span className={scene === "circle" ? "mock-nav-active" : ""}>
                    <Users size={14} /> Circle
                  </span>
                  <span
                    className={scene === "calendar" ? "mock-nav-active" : ""}
                  >
                    <CalendarDays size={14} /> Week
                  </span>
                  <div className="mock-side-bottom">
                    <span className="mock-avatar">J</span>
                    <span>Jamie</span>
                  </div>
                </aside>
                <div className="mock-main">
                  <header className="mock-top">
                    <span>YOUR DAY · YOUR PACE</span>
                    <span className="mock-weather">
                      A good day to begin <span>✳</span>
                    </span>
                    <span className="mock-avatar mock-avatar-small">J</span>
                  </header>
                  <div className="mock-content">
                    {scene === "today" && (
                      <>
                        <div className="mock-title-row">
                          <div>
                            <p className="mock-kicker">YOUR SPACE</p>
                            <h3>A little at a time.</h3>
                            <p>Three things you chose for today.</p>
                          </div>
                          <button className="mock-add" aria-label="Add task">
                            +
                          </button>
                        </div>
                        <div className="mock-progress">
                          <div>
                            <span>Today's rhythm</span>
                            <b>{count} / 3</b>
                          </div>
                          <span className="progress-track">
                            <i style={{ width: `${(count / 3) * 100}%` }} />
                          </span>
                        </div>
                        <div className="mock-task-list">
                          {taskLabels.map((task, index) => (
                            <button
                              key={task}
                              className={`mock-task ${completed[index] ? "is-done" : ""}`}
                              onClick={() => toggleTask(index)}
                            >
                              <span className="mock-check">
                                {completed[index] && <Check size={12} />}
                              </span>
                              <span>
                                {task}
                                <small>
                                  {index === 0
                                    ? "BUILDING · 25 MIN"
                                    : index === 1
                                      ? "SELF-CARE · 30 MIN"
                                      : "PERSONAL · 20 MIN"}
                                </small>
                              </span>
                              <span className="mock-task-time">
                                {index === 0
                                  ? "9:30"
                                  : index === 1
                                    ? "12:00"
                                    : "18:00"}
                              </span>
                            </button>
                          ))}
                        </div>
                        <div className="mock-streak">
                          <span>✳</span>
                          <div>
                            <b>
                              {count >= 2
                                ? "Your streak is looking good."
                                : "Your streak is yours to grow."}
                            </b>
                            <small>Small, steady progress counts.</small>
                          </div>
                          <b className="mock-streak-count">5 days</b>
                        </div>
                      </>
                    )}
                    {scene === "circle" && (
                      <>
                        <div className="mock-title-row">
                          <div>
                            <p className="mock-kicker">YOUR PEOPLE</p>
                            <h3>Here for each other.</h3>
                            <p>A little encouragement goes a long way.</p>
                          </div>
                          <span className="mock-online">3 here today</span>
                        </div>
                        <div className="mock-circle-card">
                          <div className="mock-circle-head">
                            <span className="mock-circle-avatars">
                              <i>J</i>
                              <i>M</i>
                              <i>A</i>
                              <i>+</i>
                            </span>
                            <span>
                              <b>Sunday people</b>
                              <small>Just showing up counts.</small>
                            </span>
                            <Heart size={17} />
                          </div>
                          <div className="mock-member">
                            <span className="mock-avatar">M</span>
                            <span>
                              <b>Morgan</b>
                              <small>Finished a tough thing today</small>
                            </span>
                            <span className="mock-reaction">♥ 4</span>
                          </div>
                          <div className="mock-member">
                            <span className="mock-avatar mock-avatar-peach">
                              A
                            </span>
                            <span>
                              <b>Alex</b>
                              <small>2 of 3 things done</small>
                            </span>
                            <button
                              className={`mock-nudge ${nudged ? "nudged" : ""}`}
                              onClick={() => setNudged(true)}
                            >
                              {nudged ? "Sent ✓" : "Send a nudge"}
                            </button>
                          </div>
                          <div className="mock-message">
                            <span className="mock-avatar mock-avatar-lilac">
                              J
                            </span>
                            <span>
                              <b>You</b>
                              <small>Cheering you both on ✨</small>
                            </span>
                            <span>now</span>
                          </div>
                        </div>
                        <div className="mock-note-card">
                          <span>☀</span>
                          <p>Progress feels lighter when it’s shared.</p>
                          <span>✳</span>
                        </div>
                      </>
                    )}
                    {scene === "calendar" && (
                      <>
                        <div className="mock-title-row">
                          <div>
                            <p className="mock-kicker">YOUR WEEK</p>
                            <h3>See the shape of it.</h3>
                            <p>One calm view of what’s ahead.</p>
                          </div>
                          <span className="mock-calendar-icon">
                            <CalendarDays size={17} />
                          </span>
                        </div>
                        <div className="mock-week">
                          <div className="mock-week-labels">
                            {[
                              ["M", "21"],
                              ["T", "22"],
                              ["W", "23"],
                              ["T", "24"],
                              ["F", "25"],
                            ].map(([day, date], index) => (
                              <span
                                key={day + date}
                                className={index === 1 ? "today" : ""}
                              >
                                <small>{day}</small>
                                <b>{date}</b>
                              </span>
                            ))}
                          </div>
                          <div className="mock-week-events">
                            <span
                              className="event-chip event-peach"
                              style={{ gridColumn: "1 / 3" }}
                            >
                              Make a little progress
                            </span>
                            <span
                              className="event-chip event-blue"
                              style={{ gridColumn: "2 / 4" }}
                            >
                              Catch up with Morgan
                            </span>
                            <span
                              className="event-chip event-gold"
                              style={{ gridColumn: "4 / 6" }}
                            >
                              A bit of breathing room
                            </span>
                          </div>
                        </div>
                        <div className="mock-calendar-foot">
                          <span>
                            <CalendarDays size={15} /> Private calendar feed
                          </span>
                          <span>Google · Apple · Outlook</span>
                        </div>
                        <div className="mock-sync-note">
                          <span className="mock-sync-dot" /> Your Kinda tasks,
                          in sync.
                        </div>
                      </>
                    )}
                    {scene === "share" && (
                      <>
                        <div className="mock-title-row">
                          <div>
                            <p className="mock-kicker">YOUR LITTLE WINS</p>
                            <h3>Look how far you came.</h3>
                            <p>A week worth being proud of.</p>
                          </div>
                          <span className="mock-share-icon">
                            <Heart size={16} />
                          </span>
                        </div>
                        <div className="mock-share-card">
                          <div className="share-card-top">
                            <span>
                              kinda<span className="wordmark-flame"><Kindle mood="happy" size={22} /></span>
                            </span>
                            <span>THIS WEEK ✳</span>
                          </div>
                          <div className="share-card-big">
                            You showed
                            <br />
                            up for <em>you.</em>
                          </div>
                          <div className="share-card-bottom">
                            <div>
                              <b>12</b>
                              <small>things done</small>
                            </div>
                            <div>
                              <b>5 days</b>
                              <small>in your rhythm</small>
                            </div>
                            <span>✳</span>
                          </div>
                        </div>
                        <div className="mock-share-actions">
                          <button onClick={() => setNudged(true)}>
                            {nudged ? "Ready to share ✓" : "Share your card"}{" "}
                            <ArrowRight size={13} />
                          </button>
                          <span>Instagram · WhatsApp · X</span>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div className="device-stand" />
            <div className="device-base" />
          </div>
          <div className="demo-under">
            <div
              className="demo-scenes"
              role="tablist"
              aria-label="Demo screens"
            >
              {landingDemoScenes.map(([key, label, Icon]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={scene === key}
                  className={scene === key ? "active" : ""}
                  onClick={() => {
                    setScene(key);
                    setNudged(false);
                  }}
                >
                  <Icon size={14} />
                  {label}
                </button>
              ))}
            </div>
            <button
              className="demo-play"
              aria-label={
                demoPlaying ? "Pause automatic demo" : "Play automatic demo"
              }
              onClick={() => setDemoPlaying((value) => !value)}
            >
              {demoPlaying ? (
                <>
                  <Pause size={12} /> Pause tour
                </>
              ) : (
                <>
                  <Play size={12} /> Play tour
                </>
              )}
            </button>
          </div>
        </div>
        <div className="demo-caption">
          <span className="demo-live-dot" /> Product walkthrough · interactive
          preview
        </div>
      </section>
      <section className="landing-feature-story" id="little-things">
        <div className="feature-story-heading">
          <p className="eyebrow">A LITTLE BETTER, TOGETHER</p>
          <h2>
            Small steps.
            <br />
            <em>Shared momentum.</em>
          </h2>
          <p>Four simple ways Kinda helps your circle keep showing up.</p>
        </div>
        <div className="feature-showcase">
          <article className="feature-panel feature-leaderboard">
            <div className="feature-copy">
              <span className="feature-label">A FRIENDLY PUSH</span>
              <h3>Cheer each other on.</h3>
              <p>
                See how your circle is doing today, one finished task at a time.
              </p>
            </div>
            <div className="feature-art">
              <div className="leaderboard-art">
                <div className="feature-window-head">
                  <span>Today’s leaderboard</span>
                  <span className="feature-live">TODAY</span>
                </div>
                <div className="leaderboard-podium">
                  <div className="leaderboard-person second">
                    <span className="feature-avatar avatar-lilac">M</span>
                    <b>Morgan</b>
                    <small>3 tasks</small>
                    <i>2</i>
                  </div>
                  <div className="leaderboard-person first">
                    <span className="feature-avatar avatar-gold">A</span>
                    <b>Alex</b>
                    <small>4 tasks</small>
                    <i>1</i>
                  </div>
                  <div className="leaderboard-person third">
                    <span className="feature-avatar avatar-peach">J</span>
                    <b>You</b>
                    <small>2 tasks</small>
                    <i>3</i>
                  </div>
                </div>
                <div className="leaderboard-foot">
                  <Trophy size={14} /> A little progress goes a long way
                </div>
              </div>
            </div>
          </article>
          <article className="feature-panel feature-circles">
            <div className="feature-copy">
              <span className="feature-label">YOUR PEOPLE</span>
              <h3>Make room for your people.</h3>
              <p>
                Share tasks in a circle and celebrate the little wins together.
              </p>
            </div>
            <div className="feature-art">
              <div className="circles-card">
                <div className="circles-card-head">
                  <span>
                    <Users size={15} />
                  </span>
                  <div>
                    <b>Sunday people</b>
                    <small>4 members</small>
                  </div>
                  <span className="circles-online">● 3 here</span>
                </div>
                <div className="circles-members">
                  <i className="avatar-peach">A</i>
                  <i className="avatar-lilac">M</i>
                  <i className="avatar-blue">J</i>
                  <i className="avatar-gold">Y</i>
                  <span>Better, together</span>
                </div>
                <div className="circles-task">
                  <span className="circles-check">
                    <Check size={12} />
                  </span>
                  <span>
                    <b>Take a proper lunch</b>
                    <small>Shared by Morgan</small>
                  </span>
                  <Heart size={15} />
                </div>
                <div className="circles-task">
                  <span className="circles-empty" />
                  <span>
                    <b>Get outside for a bit</b>
                    <small>Shared by Alex</small>
                  </span>
                  <span className="circles-count">2/4</span>
                </div>
                <div className="circles-invite">
                  <Users size={14} /> Invite someone to your circle{" "}
                  <ArrowRight size={13} />
                </div>
              </div>
            </div>
          </article>
          <article className="feature-panel feature-chat">
            <div className="feature-copy">
              <span className="feature-label">CIRCLE CHAT</span>
              <h3>Good company, built in.</h3>
              <p>
                One shared conversation for your circle, with replies and
                reactions.
              </p>
            </div>
            <div className="feature-art">
              <div className="chat-card">
                <div className="chat-card-head">
                  <span className="chat-head-avatar">S</span>
                  <div>
                    <b>Sunday people</b>
                    <small>
                      <i /> everyone’s welcome
                    </small>
                  </div>
                  <MoreHorizontal size={18} />
                </div>
                <div className="chat-date">TODAY</div>
                <div className="chat-bubble chat-other">
                  <small>Morgan</small>Got outside for a walk 🌿
                </div>
                <div className="chat-reaction">💛 2</div>
                <div className="chat-bubble chat-own">
                  That counts. Proud of you!
                </div>
                <div className="chat-typing">
                  <span />
                  <span />
                  <span /> Morgan is typing
                </div>
                <div className="chat-input">
                  <span>Say something kind…</span>
                  <span>
                    <Send size={13} />
                  </span>
                </div>
              </div>
            </div>
          </article>
          <article className="feature-panel feature-streak">
            <div className="feature-copy">
              <span className="feature-label">YOUR OWN PACE</span>
              <h3>Keep a rhythm, not a streak of perfection.</h3>
              <p>
                Complete 2 tasks to keep your streak going. If you plan more,
                finish at least half. Miss a day? Start again kindly.
              </p>
            </div>
            <div className="feature-art">
              <div className="streak-card">
                <div className="streak-card-head">
                  <span>
                    <Flame size={16} />
                  </span>
                  <div>
                    <b>Your rhythm</b>
                    <small>One day at a time</small>
                  </div>
                  <span className="streak-count">
                    5 <small>days</small>
                  </span>
                </div>
                <div className="streak-week">
                  <div className="streak-day done">
                    <span>M</span>
                    <i>✓</i>
                  </div>
                  <div className="streak-day done">
                    <span>T</span>
                    <i>✓</i>
                  </div>
                  <div className="streak-day done">
                    <span>W</span>
                    <i>✓</i>
                  </div>
                  <div className="streak-day done">
                    <span>T</span>
                    <i>✓</i>
                  </div>
                  <div className="streak-day today">
                    <span>F</span>
                    <i>•</i>
                  </div>
                  <div className="streak-day">
                    <span>S</span>
                    <i>·</i>
                  </div>
                  <div className="streak-day">
                    <span>S</span>
                    <i>·</i>
                  </div>
                </div>
                <div className="streak-progress-copy">
                  <span>Today’s progress</span>
                  <b>2 tasks + half if 3+</b>
                </div>
                <div className="streak-progress">
                  <i />
                </div>
                <div className="streak-note">
                  <Sparkles size={14} /> Progress over perfect. Always.
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>
      <section className="landing-little-things" id="little-things">
        <div className="little-heading">
          <p className="eyebrow">MADE FOR REAL LIFE</p>
          <h2>
            All the useful bits.
            <br />
            <em>None of the noise.</em>
          </h2>
        </div>
        <div className="little-grid">
          <article>
            <span className="little-icon little-icon-coral">
              <CheckSquare2 size={18} />
            </span>
            <b>Tasks that bend with your day</b>
            <small>
              Focus, Telegram reminders, and a flexible streak goal: complete 2
              tasks, then at least half if you plan more.
            </small>
          </article>
          <article>
            <span className="little-icon little-icon-lilac">
              <Users size={18} />
            </span>
            <b>Your people, a tap away</b>
            <small>
              Circles, kind nudges, and a place to cheer each other on.
            </small>
          </article>
          <article>
            <span className="little-icon little-icon-blue">
              <CalendarDays size={18} />
            </span>
            <b>Fits where you already plan</b>
            <small>
              Private calendar feeds and optional Google Calendar sync.
            </small>
          </article>
          <article>
            <span className="little-icon little-icon-gold">
              <Share size={18} />
            </span>
            <b>Wins worth passing along</b>
            <small>
              Weekly share cards, plus little celebrations along the way.
            </small>
          </article>
        </div>
      </section>
      <section className="landing-close">
        <div>
          <p className="eyebrow">YOUR SPACE IS WAITING</p>
          <h2>Start with one thing.</h2>
          <p>The rest can come later.</p>
        </div>
        <button className="button button-primary" onClick={onStart}>
          Make your space <ArrowRight size={16} />
        </button>
        <span className="close-doodle">✳</span>
      </section>
      <section className="meet-kindle" id="meet-kindle">
        <div className="meet-kindle-head">
          <p className="eyebrow">MEET KINDLE</p>
          <h2>
            A small flame
            <br />
            <em>that grows with you.</em>
          </h2>
          <p>
            Kindle lives inside Kinda and reacts to what you do. Finish a task and
            he cheers. Keep your streak and he lights up. Slip a day and he’s
            gentle about it.
          </p>
        </div>
        <div className="meet-kindle-name">
          <div>
            <b>Kinda</b>
            <span>Casual and low pressure. A little each day still counts.</span>
          </div>
          <div>
            <b>Kindle</b>
            <span>To light a fire. A small spark that grows with every streak day.</span>
          </div>
          <div>
            <b>Kind</b>
            <span>Circles are friends cheering each other on, so the tone stays warm.</span>
          </div>
        </div>
        <ul className="meet-kindle-grid" aria-label="Kindle’s moods">
          {KINDLE_MOODS.map((item) => (
            <li key={item.mood}>
              <Kindle mood={item.mood} size={96} />
              <b>{item.name}</b>
              <small>{item.when}</small>
              <p>“{item.say}”</p>
            </li>
          ))}
        </ul>
      </section>
      <footer className="landing-footer">
        <span>
          kinda<span className="footer-period">.</span>
        </span>
        <p>Small steps. Good people. Your own pace.</p>
        <nav className="landing-legal-links" aria-label="Legal">
          <a href="/legal.html#terms">Terms</a>
          <a href="/legal.html#privacy">Privacy</a>
          <a href="/legal.html#community">Community rules</a>
        </nav>
        <button onClick={onLogin}>Log in</button>
      </footer>
    </main>
  );
}

function LandingBadgePreview() {
  return (
    <section className="landing-preview-page">
      <header className="landing-preview-heading">
        <span>BADGES</span>
        <h2>Little wins, kept.</h2>
        <small>3 earned</small>
      </header>
      <div className="landing-preview-badges">
        {BADGE_CATALOG.slice(0, 3).map((badge) => {
          const Icon = badge.icon;
          return (
            <article
              className="landing-preview-badge"
              key={badge.id}
              style={{ "--badge-accent": badge.accent }}
            >
              <span className="landing-preview-medal">
                <Icon size={20} />
              </span>
              <span>
                <small>{badge.category}</small>
                <b>{badge.name}</b>
              </span>
              <span className="landing-preview-badge-share">
                <Share size={13} /> Share
              </span>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function LandingWeeklyPreview() {
  return (
    <section className="landing-preview-page">
      <header className="landing-preview-heading">
        <span>WEEKLY RECAP</span>
        <h2>Your week, kept.</h2>
      </header>
      <article className="landing-weekly-card">
        <div className="landing-weekly-brand">
          kinda<span className="wordmark-flame"><Kindle mood="happy" size={18} /></span>
          <small>THIS WEEK</small>
        </div>
        <div className="landing-weekly-art">
          <Kindle mood="proud" size={54} />
          <h3>You showed up for you.</h3>
        </div>
        <div className="landing-weekly-stats">
          <span><b>12</b><small>tasks done</small></span>
          <span><b>5 days</b><small>in your rhythm</small></span>
        </div>
        <div className="landing-preview-share">
          <Share size={15} /> Share this week
        </div>
      </article>
    </section>
  );
}

function LandingAppReel({ scene, onSetScene, onOpenFeature }) {
  const [completed, setCompleted] = useState([true, false, false]);
  const [messageValue, setMessageValue] = useState("");
  const [phoneMenuOpen, setPhoneMenuOpen] = useState(false);
  const [messages, setMessages] = useState(() => [
    {
      id: "preview-message-1",
      senderId: "preview-member-1",
      senderName: "Circle member",
      content: "Finished the task I was putting off.",
      createdAt: new Date(Date.now() - 60000).toISOString(),
      mentions: [],
    },
  ]);
  const user = { id: "preview-user", name: "You" };
  const people = [
    { id: user.id, name: "You", role: "owner" },
    { id: "preview-member-1", name: "Circle member", role: "member" },
    { id: "preview-member-2", name: "Circle member", role: "member" },
  ];
  const tasks = [
    "Plan the day",
    "Take a proper lunch",
    "Read for 20 minutes",
  ].map((title, index) => ({
    id: `preview-task-${index}`,
    title,
    category: ["Personal", "Self-care", "Learning"][index],
    dueDate: localDate(),
    done: completed[index],
    priority: "normal",
    targetMinutes: 25,
    elapsedSeconds: 0,
    repeat: "none",
    groupIds: [],
  }));
  const sharedTasks = tasks.map((task, index) => ({
    ...task,
    ownerId: people[index % people.length].id,
    ownerName: people[index % people.length].name,
  }));
  const members = people.map((person, index) => ({
    ...person,
    doneCount:
      index === 0 ? completed.filter(Boolean).length : index === 1 ? 1 : 0,
    taskCount: index === 0 ? 3 : 2,
  }));
  const group = {
    id: "preview-circle",
    name: "Your circle",
    ownerId: user.id,
    myRole: "owner",
    memberCount: members.length,
    memberNames: members.map((member) => member.name).join(", "),
    taskCount: sharedTasks.length,
    doneCount: sharedTasks.filter((task) => task.done).length,
    members,
  };
  const noop = () => {};
  const groups = [group];
  const toggleTask = (task, done) =>
    setCompleted((current) =>
      current.map((value, index) =>
        index === Number(task.id.slice(-1)) ? done : value,
      ),
    );
  const sendMessage = (event) => {
    event.preventDefault();
    if (!messageValue.trim()) return;
    setMessages((current) => [
      ...current,
      {
        id: `preview-message-${current.length + 1}`,
        senderId: user.id,
        senderName: user.name,
        content: messageValue.trim(),
        createdAt: new Date().toISOString(),
        mentions: [],
      },
    ]);
    setMessageValue("");
  };
  const current =
    scene === "tasks" || scene === "streak" ? (
      <HomePage
        user={user}
        todayTasks={tasks}
        planTasks={tasks}
        activity={[]}
        groups={groups}
        leaderboardGroupId={group.id}
        onSelectLeaderboardGroup={noop}
        onCreate={noop}
        onEdit={noop}
        onComplete={toggleTask}
        onTimer={noop}
        onReact={noop}
        onPage={noop}
        onCircle={() => onOpenFeature("circles")}
        onCreateCircle={noop}
        streak={{ current: 5, best: 5, percent: 50, minTasks: 2 }}
        loaded
        onShareStreak={noop}
      />
    ) : scene === "leaderboard" ? (
      <div className="page-content">
        <GroupLeaderboard group={group} userId={user.id} />
      </div>
    ) : scene === "circles" ? (
      <CirclesPage
        groups={groups}
        activeGroup={group}
        onSelect={noop}
        sharedTasks={sharedTasks}
        friends={[]}
        query=""
        setQuery={noop}
        results={[]}
        inviteLink={null}
        profile={null}
        user={user}
        onAdd={noop}
        onInvite={noop}
        onOpen={noop}
        onCloseProfile={noop}
        onCreateCircle={noop}
        onAddMember={noop}
        onCreateInvite={noop}
        onCopyInvite={noop}
        onCreateTask={noop}
        onOpenChat={() => onOpenFeature("chat")}
        recap={null}
        onNudge={noop}
        onRevokeInvite={noop}
        onLeave={noop}
        onAssign={noop}
        onDeleteAssignment={noop}
        onSetAdmin={noop}
        onRemoveMember={noop}
        onWeeklyReport={noop}
      />
    ) : scene === "badges" ? (
      <LandingBadgePreview />
    ) : scene === "weekly" ? (
      <LandingWeeklyPreview />
    ) : (
      <ChatPage
        groups={groups}
        activeGroup={group}
        setActiveGroup={noop}
        messages={messages}
        user={user}
        value={messageValue}
        setValue={setMessageValue}
        onSend={sendMessage}
        sending={false}
        mobileOpen
        onMobileBack={noop}
        onInvite={noop}
        typingNames={[]}
        replyTo={null}
        onReply={noop}
        onCancelReply={noop}
        onEdit={noop}
        onDelete={noop}
        onTyping={noop}
        dividerTime={null}
      />
    );
  const sceneTitle =
    landingDemoScenes.find(([key]) => key === scene)?.[1] || "Kinda";
  return (
    <div className="landing-real-app">
      <aside className="landing-real-sidebar">
        <b className="landing-real-logo">
          kinda<span className="wordmark-flame"><Kindle mood="happy" size={22} /></span>
        </b>
        <span className={scene === "tasks" ? "selected" : ""}>
          <CheckSquare2 size={14} /> Today
        </span>
        <span
          className={scene === "circles" ? "selected" : ""}
          onClick={() => onOpenFeature("circles")}
        >
          <Users size={14} /> Circles
        </span>
        <span
          className={scene === "chat" ? "selected" : ""}
          onClick={() => onOpenFeature("chat")}
        >
          <MessageCircle size={14} /> Circle chat
        </span>
        <div className="landing-real-user">
          <span>Y</span> You
        </div>
      </aside>
      <div className="landing-real-main" key={scene}>
        <div className="landing-real-top">
          <button
            className="landing-phone-menu-button"
            type="button"
            aria-label={
              phoneMenuOpen ? "Close navigation menu" : "Open navigation menu"
            }
            aria-expanded={phoneMenuOpen}
            onClick={() => setPhoneMenuOpen((open) => !open)}
          >
            <Menu size={16} />
          </button>
          <span>{sceneTitle}</span>
          <span className="landing-real-preview-tag">SAMPLE CONTENT</span>
        </div>
        {phoneMenuOpen && (
          <nav className="landing-phone-menu" aria-label="Demo navigation">
            {landingDemoScenes.map(([key, label]) => (
              <button
                type="button"
                key={key}
                className={scene === key ? "active" : ""}
                onClick={() => {
                  onSetScene(key);
                  setPhoneMenuOpen(false);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
        <div className="landing-real-page">{current}</div>
      </div>
    </div>
  );
}

function LandingFeatureDetailPage({
  feature,
  dark,
  onBack,
  onToggleDark,
  onStart,
}) {
  const user = { id: "preview-user", name: "You" };
  const group = {
    id: "preview-circle",
    name: "Your circle",
    ownerId: "preview-user",
    myRole: "owner",
    memberCount: 3,
    memberNames: "You, Circle member 1, Circle member 2",
    taskCount: 0,
    members: [
      {
        id: "preview-user",
        name: "You",
        role: "owner",
        doneCount: 2,
        taskCount: 3,
      },
      {
        id: "preview-member-1",
        name: "Circle member",
        role: "member",
        doneCount: 1,
        taskCount: 3,
      },
      {
        id: "preview-member-2",
        name: "Circle member",
        role: "member",
        doneCount: 0,
        taskCount: 3,
      },
    ],
  };
  const [message, setMessage] = useState("");
  const noop = () => {};
  const detail = {
    leaderboard: [
      "Leaderboards",
      "Compare the number of tasks completed today with members of your circle. The standings update as tasks are completed.",
    ],
    circles: [
      "Circles",
      "Create a circle, invite people, share tasks, and follow progress together.",
    ],
    chat: [
      "Circle chat",
      "Every member of a circle shares one group conversation. Reply to messages, react, and see typing indicators.",
    ],
    streak: [
      "Streaks",
      "Complete at least 2 tasks to continue your streak. If you plan more than 2, complete at least half. Miss the goal and it resets.",
    ],
  }[feature];
  const preview =
    feature === "leaderboard" ? (
      <GroupLeaderboard group={group} userId={user.id} />
    ) : feature === "circles" ? (
      <CirclesPage
        groups={[group]}
        activeGroup={group}
        onSelect={noop}
        sharedTasks={[]}
        friends={[]}
        query=""
        setQuery={noop}
        results={[]}
        inviteLink={null}
        profile={null}
        user={user}
        onAdd={noop}
        onInvite={noop}
        onOpen={noop}
        onCloseProfile={noop}
        onCreateCircle={noop}
        onAddMember={noop}
        onCreateInvite={noop}
        onCopyInvite={noop}
        onCreateTask={noop}
        onOpenChat={noop}
        recap={null}
        onNudge={noop}
        onRevokeInvite={noop}
        onLeave={noop}
        onAssign={noop}
        onDeleteAssignment={noop}
        onSetAdmin={noop}
        onRemoveMember={noop}
        onWeeklyReport={noop}
      />
    ) : feature === "chat" ? (
      <ChatPage
        groups={[group]}
        activeGroup={group}
        setActiveGroup={noop}
        messages={[]}
        user={user}
        value={message}
        setValue={setMessage}
        onSend={(event) => event.preventDefault()}
        sending={false}
        mobileOpen
        onMobileBack={noop}
        onInvite={noop}
        typingNames={[]}
        replyTo={null}
        onReply={noop}
        onCancelReply={noop}
        onEdit={noop}
        onDelete={noop}
        onTyping={noop}
        dividerTime={null}
      />
    ) : (
      <section className="streak-detail-real">
        <PageHeader
          eyebrow="YOUR DAY"
          title="Your streak"
          description="A steady rhythm, built one day at a time."
        />
        <StreakLine
          streak={{ current: 5, percent: 50, minTasks: 2 }}
          done={2}
          total={3}
          onShare={noop}
        />
        <div className="summary-progress">
          <span style={{ width: "67%" }} />
        </div>
        <p>
          Complete at least 2 tasks, and at least half if you plan more than 2, to keep this streak going.
        </p>
      </section>
    );
  return (
    <div className={`landing-feature-detail ${dark ? "is-dark" : ""}`}>
      <header>
        <button className="feature-detail-back" onClick={onBack}>
          <ArrowLeft size={16} /> All features
        </button>
        <button className="landing-theme-toggle" onClick={onToggleDark}>
          {dark ? <Sun size={15} /> : <Moon size={15} />}
          <span>{dark ? "Light" : "Dark"}</span>
        </button>
      </header>
      <div className="landing-feature-detail-copy">
        <p className="eyebrow">KINDA · {feature.toUpperCase()}</p>
        <h1>{detail[0]}</h1>
        <p>{detail[1]}</p>
        <button className="button button-primary" onClick={onStart}>
          Try Kinda <ArrowRight size={15} />
        </button>
      </div>
      <div className={`landing-feature-real-preview preview-${feature}`}>
        <span className="preview-caption">
          Kinda app preview · sample content
        </span>
        {preview}
      </div>
    </div>
  );
}

//#endregion Landing and product pages
//#region Onboarding and authentication
function ProfileSetupModal({ user, api, onComplete, onLater }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const username = String(form.get("username") || "").trim().replace(/^@/, "");
    const bio = String(form.get("bio") || "").trim();
    setBusy(true);
    setError("");
    try {
      const updated = await api("/profile", {
        method: "PATCH",
        body: JSON.stringify({ name, username, bio, avatar: user.avatar || "" }),
      });
      onComplete(updated);
    } catch (saveError) {
      setError(saveError.message || "Could not save your profile. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Set up your Kinda profile"
      subtitle={user.usernameConflict ? "Your current username is already used by another profile. Choose a unique handle to finish setting up your account." : "Choose a unique username so friends can find you. Add a name and short bio so they know it’s you."}
      onClose={onLater}
      className="profile-setup-modal"
    >
      <form className="profile-setup-form" onSubmit={submit}>
        <label>Display name<input name="name" defaultValue={user.name || ""} required minLength={2} maxLength={60} autoComplete="name" /></label>
        <label>Username<div className="profile-setup-username"><span>@</span><input name="username" defaultValue={user.username || ""} required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]{3,20}" placeholder="your_name" autoCapitalize="none" autoCorrect="off" autoComplete="username" /></div><small>3–20 letters, numbers, or underscores. Usernames are unique.</small></label>
        <label>Short bio <span className="profile-setup-optional">Optional</span><textarea name="bio" defaultValue={user.bio || ""} maxLength={240} rows={3} placeholder="A few words about you" /></label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="profile-setup-actions"><button type="button" className="button button-secondary" onClick={onLater} disabled={busy}>Do this later</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? "Saving…" : "Save profile"}</button></div>
      </form>
    </Modal>
  );
}

function OnboardingSurvey({ onSubmit, onSkip }) {
  const [reasons, setReasons] = useState([]);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reasonOptions = [
    ["focus", "Get focused and organized"],
    ["habits", "Build better habits"],
    ["accountability", "Stay accountable"],
    ["friends", "Work toward goals with friends"],
    ["circle", "Join a circle or accept an invite"],
    ["other", "Something else"],
  ];

  async function submit(event) {
    event.preventDefault();
    if (!reasons.length) {
      setError("Choose at least one reason, or skip the survey.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSubmit({ reasons, source });
    } catch (submitError) {
      setError(submitError.message || "Could not save your answers.");
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSkip();
    } catch (submitError) {
      setError(submitError.message || "Could not save your choice.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Help us make Kinda better"
      subtitle="A couple of quick questions to help us make Kinda more useful. Skip anytime."
      className="onboarding-survey-modal"
      onClose={skip}
    >
      <form className="modal-form onboarding-survey-form" onSubmit={submit}>
        <div className="onboarding-survey-meta" aria-label="Two questions, about twenty seconds, optional">
          <span>2 QUICK QUESTIONS</span><i aria-hidden="true" />
          <span>ABOUT 20 SECONDS</span><i aria-hidden="true" />
          <span>OPTIONAL</span>
        </div>
        <fieldset className="assign-audience onboarding-survey-options">
          <legend>
            What brings you to Kinda?
            <small>Select all that apply</small>
          </legend>
          {reasonOptions.map(([value, label]) => (
            <label className="audience-option" key={value}>
              <input
                type="checkbox"
                checked={reasons.includes(value)}
                disabled={busy}
                onChange={() =>
                  setReasons((selected) =>
                    selected.includes(value)
                      ? selected.filter((item) => item !== value)
                      : [...selected, value]
                  )
                }
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <label>
          Where did you hear about Kinda?
          <select
            value={source}
            disabled={busy}
            onChange={(event) => setSource(event.target.value)}
          >
            <option value="">Choose one (optional)</option>
            <option value="friend">Friend or family</option>
            <option value="social_media">Social media</option>
            <option value="search">Web search</option>
            <option value="community">School, work, or community</option>
            <option value="other">Somewhere else</option>
            <option value="prefer_not_to_say">Prefer not to say</option>
          </select>
        </label>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <div className="reminder-actions">
          <button
            className="button button-secondary"
            type="button"
            onClick={skip}
            disabled={busy}
          >
            {busy ? "Saving…" : "Skip"}
          </button>
          <button className="button button-primary" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Send answers"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AuthScreen({
  mode,
  setMode,
  onSubmit,
  onGoogle,
  googleEnabled,
  error,
  notice,
  busy,
  inviteName,
}) {
  const [legalAccepted, setLegalAccepted] = useState(false);
  const signup = mode === "signup";
  const forgot = mode === "forgot";
  const reset = mode === "reset";
  const title = signup
    ? "Make yourself at home."
    : forgot
      ? "Let’s get you back in."
      : reset
        ? "Choose a new password."
        : "Come on in.";
  const heading = signup
    ? "START WHERE YOU ARE"
    : forgot
      ? "PASSWORD HELP"
      : reset
        ? "A FRESH START"
        : "WELCOME BACK";
  const copy = forgot
    ? "Enter the email address on your account and we’ll send a reset link if it exists."
    : reset
      ? "Choose a new password with at least 8 characters."
      : inviteName
        ? `${signup ? "Create an account" : "Log in"} to join ${inviteName}.`
        : signup
          ? "Start with a fresh page and a little intention."
          : "Your people and tasks are right here.";

  return (
    <main className="auth-screen">
      <div className="auth-left">
        <button
          className="wordmark wordmark-button"
          onClick={() => setMode("landing")}
        >
          kinda<span className="wordmark-flame"><Kindle mood="happy" size={22} /></span>
        </button>
        <div className="auth-photo">
          <img src={photoOne} alt="Friends working on their goals together" />
        </div>
        <div className="auth-copy">
          <p className="eyebrow">A LITTLE MORE TOGETHER</p>
          <h1>
            Good things
            <br />
            get <em>shared.</em>
          </h1>
          <p>
            A thoughtful place to keep track of tasks and make room for your
            people.
          </p>
        </div>
        <div className="auth-bottom">TASKS, FRIENDS, YOUR OWN PACE.</div>
      </div>
      <div className="auth-right">
        <form className="auth-form" onSubmit={onSubmit}>
          <p className="eyebrow">{heading}</p>
          <h2>{title}</h2>
          <p className="auth-form-copy">{copy}</p>
          {signup && (
            <label>
              Your name
              <input
                name="name"
                placeholder="How should we call you?"
                autoComplete="name"
                minLength="2"
                maxLength="60"
                required
              />
            </label>
          )}
          {!reset && (
            <label>
              Email address
              <input
                type="email"
                name="email"
                placeholder="you@example.com"
                autoComplete="email"
                maxLength="254"
                required
              />
            </label>
          )}
          {!forgot && (
            <label>
              {reset ? "New password" : "Password"}
              <input
                type="password"
                name="password"
                placeholder="At least 8 characters"
                minLength="8"
                maxLength="128"
                autoComplete={
                  signup || reset ? "new-password" : "current-password"
                }
                required
              />
            </label>
          )}
          {reset && (
            <label>
              Confirm new password
              <input
                type="password"
                name="confirmPassword"
                placeholder="Enter the password again"
                minLength="8"
                maxLength="128"
                autoComplete="new-password"
                required
              />
            </label>
          )}
          {(signup || (googleEnabled && !forgot && !reset)) && (
            <label className="auth-legal-consent">
              <input
                name="acceptLegal"
                type="checkbox"
                checked={legalAccepted}
                required={signup}
                onChange={(event) => setLegalAccepted(event.target.checked)}
              />
              <span>
                I agree to the <a href="/legal.html#terms" target="_blank" rel="noreferrer">Terms</a>, have read the <a href="/legal.html#privacy" target="_blank" rel="noreferrer">Privacy Notice</a>, and confirm I am at least 13. If my local law requires it, my parent or guardian has approved my use.
              </span>
            </label>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="auth-notice" role="status">
              {notice}
            </p>
          )}
          <button
            className="button button-primary full-button"
            type="submit"
            disabled={busy}
          >
            {busy
              ? "One moment…"
              : signup
                ? "Create account"
                : forgot
                  ? "Send reset link"
                  : reset
                    ? "Reset password"
                    : "Log in"}{" "}
            <ArrowRight size={16} />
          </button>
          {googleEnabled && !forgot && !reset && (
            <button
              className="button button-secondary full-button google-sign-in"
              type="button"
              disabled={busy || !legalAccepted}
              onClick={() => onGoogle(legalAccepted)}
            >
              <span aria-hidden="true">G</span> Continue with Google
            </button>
          )}
          {mode === "login" && (
            <p className="auth-switch">
              <button type="button" onClick={() => setMode("forgot")}>
                Forgot password?
              </button>
            </p>
          )}
          <p className="auth-switch">
            {signup
              ? "Already have an account?"
              : reset || forgot
                ? "Remembered your password?"
                : "New around here?"}{" "}
            <button
              type="button"
              onClick={() =>
                setMode(signup || reset || forgot ? "login" : "signup")
              }
            >
              {signup
                ? "Log in"
                : reset || forgot
                  ? "Log in"
                  : "Create an account"}
            </button>
          </p>
          <p className="auth-privacy">
            <Heart size={14} /> Your tasks are private unless you choose to
            share.
          </p>
          <a className="auth-help-link" href="/help.html">
            Help &amp; privacy controls
          </a>
        </form>
      </div>
    </main>
  );
}

//#endregion Onboarding and authentication
//#region App bootstrap and offline state
export function SupabaseApp({ client }) {
  const authClient = useMemo(() => createSupabaseAuthClient(client), [client]);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const retryConnectivity = useRef(() => {});

  useEffect(() => {
    return preloadKindleSound();
  }, []);

  useEffect(() => {
    let disposed = false;
    let activeController = null;
    const checkConnectivity = async () => {
      if (!navigator.onLine) {
        setIsOnline(false);
        return;
      }
      if (activeController) activeController.abort();
      const controller = new AbortController();
      activeController = controller;
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(`/favicon.svg?connectivity=${Date.now()}`, {
          method: "HEAD",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Connectivity check failed.");
        if (!disposed && activeController === controller) setIsOnline(true);
      } catch {
        if (!disposed && activeController === controller) setIsOnline(false);
      } finally {
        window.clearTimeout(timeout);
        if (activeController === controller) activeController = null;
      }
    };
    const onOffline = () => {
      if (activeController) activeController.abort();
      setIsOnline(false);
    };
    const onOnline = () => void checkConnectivity();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void checkConnectivity();
    };
    retryConnectivity.current = checkConnectivity;
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void checkConnectivity();
    }, 30_000);
    void checkConnectivity();
    return () => {
      disposed = true;
      if (activeController) activeController.abort();
      window.clearInterval(interval);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      retryConnectivity.current = () => {};
    };
  }, []);

  return (
    <>
      <WorkspaceApp authClient={authClient} client={client} />
      <CookieConsent />
      {!isOnline && (
        <OfflineScreen onRetry={() => retryConnectivity.current()} />
      )}
    </>
  );
}

function CookieConsent() {
  const readChoice = () => {
    try { return localStorage.getItem("kinda:analytics-consent"); }
    catch { return null; }
  };
  const [choice, setChoice] = useState(readChoice);
  const [open, setOpen] = useState(!choice);

  useEffect(() => {
    const show = () => setOpen(true);
    const sync = () => { const next = readChoice(); setChoice(next); setOpen(!next); };
    window.addEventListener("kinda:show-cookie-settings", show);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("kinda:show-cookie-settings", show);
      window.removeEventListener("storage", sync);
    };
  }, []);

  async function choose(accepted) {
    await setAnalyticsConsent(accepted);
    setChoice(accepted ? "accepted" : "rejected");
    setOpen(false);
  }

  if (!open) return null;
  return (
    <aside className="privacy-consent" role="dialog" aria-modal="false" aria-labelledby="privacy-consent-title">
      <div className="privacy-consent-copy">
        <b id="privacy-consent-title">Your privacy choices</b>
        <p>Essential storage keeps Kinda working. Optional analytics help us understand product usage; they stay off unless you allow them. <a href="/legal.html#cookies">Cookie details</a></p>
      </div>
      <div className="privacy-consent-actions">
        <button type="button" className="button button-secondary small-button" onClick={() => choose(false)}>Reject analytics</button>
        <button type="button" className="button button-primary small-button" onClick={() => choose(true)}>Allow analytics</button>
      </div>
    </aside>
  );
}

function OfflineScreen({ onRetry }) {
  return (
    <main className="offline-screen" role="status" aria-live="polite">
      <section className="offline-card">
        <span className="offline-label">
          <WifiOff size={15} /> CONNECTION LOST
        </span>
        <Kindle mood="think" size={112} />
        <h1>Seems like something’s wrong.</h1>
        <p>Kindly check your internet connection. We’ll be here when you’re back.</p>
        <button className="button button-primary" type="button" onClick={onRetry}>
          Try again
        </button>
      </section>
    </main>
  );
}

export default SupabaseApp;
//#endregion App bootstrap and offline state
