import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import type { ApiDatabase, ApiRow } from "../_shared/database.ts";

const supabaseProjectUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");

// The live site is always allowed. Local development (localhost or 127.0.0.1 on
// any port) is allowed too so the app can be tested before it is pushed.
function allowedOrigin(origin: string | null) {
  const site = (Deno.env.get("SITE_URL") || "").replace(/\/+$/, "");
  if (!site) return "*";
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return origin;
  }
  return site;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("SITE_URL") || "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

// "custom:1,3,5" repeats on those weekdays (1 = Monday ... 7 = Sunday).
function validRepeat(repeat: string) {
  return /^(none|daily|weekdays|weekly|custom:[1-7](,[1-7]){0,6})$/.test(repeat) &&
    (!repeat.startsWith("custom:") ||
      new Set(repeat.slice(7).split(",")).size === repeat.slice(7).split(",").length);
}

function nextRecurringDate(dateKey: string, repeat: string) {
  const addDays = (value: string, count: number) => {
    const date = new Date(`${value}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + count);
    return date.toISOString().slice(0, 10);
  };
  if (repeat.startsWith("custom:")) {
    const weekdays = repeat.slice(7).split(",").map(Number);
    let candidate = addDays(dateKey, 1);
    for (let index = 0; index < 7; index += 1) {
      const weekday = new Date(`${candidate}T00:00:00Z`).getUTCDay();
      if (weekdays.includes((weekday + 6) % 7 + 1)) return candidate;
      candidate = addDays(candidate, 1);
    }
    return addDays(dateKey, 7);
  }
  let candidate = addDays(dateKey, repeat === "weekly" ? 7 : 1);
  if (repeat === "weekdays") {
    while ([0, 6].includes(new Date(`${candidate}T00:00:00Z`).getUTCDay())) {
      candidate = addDays(candidate, 1);
    }
  }
  return candidate;
}

const TASK_COLUMNS = "id,title,description,category,due_date,priority,visibility,target_minutes,elapsed_seconds,timer_started_at,done,completed_at,repeat,reminder_time,created_at,assignment_id,assigned_by_name,shared_with,series_id,moved_from,challenge_id";
const TASK_RECORD_COLUMNS = `${TASK_COLUMNS},reminder_at,reminder_sent_for,tz_offset`;

function jsonResponse(status: number, body: unknown, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Access-Control-Allow-Origin": allowedOrigin(origin),
      "Vary": "Origin",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

let serviceClient: ReturnType<typeof createClient<ApiDatabase>> | null = null;
function getServiceClient(): ReturnType<typeof createClient<ApiDatabase>> {
  const url = Deno.env.get("SUPABASE_URL");
  const secret = supabaseSecretKey();
  if (!url || !secret) fail("The Supabase API is not configured.", 503);
  serviceClient ??= createClient<ApiDatabase>(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return serviceClient;
}

async function redisCommand(command: (string | number)[]) {
  const url = Deno.env.get("UPSTASH_REDIS_REST_URL")?.replace(/\/+$/, "");
  const token = Deno.env.get("UPSTASH_REDIS_REST_TOKEN");
  if (!url || !token) return null;
  try {
    const result = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
    });
    if (!result.ok) return null;
    const payload = await result.json();
    return payload.error ? null : payload.result ?? null;
  } catch {
    return null;
  }
}

async function digestCacheKey(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)].map((byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}


// PostgREST puts `.in()` lists in the URL, so a long list of UUIDs (a few hundred
// tasks is enough) makes the request fail. Query in small batches and merge.
async function selectIn<T = ApiRow>(
  db: ReturnType<typeof getServiceClient>,
  table: string,
  columns: string,
  column: string,
  ids: string[],
  // deno-lint-ignore no-explicit-any
  refine: (query: any) => any = (query) => query,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const unique = [...new Set(ids)];
  const batches: string[][] = [];
  for (let index = 0; index < unique.length; index += 100) {
    batches.push(unique.slice(index, index + 100));
  }
  const results = await Promise.all(batches.map(async (batch) => {
    const rows: T[] = [];
    // PostgREST caps a response at 1000 rows, so page through each batch.
    for (let from = 0; ; from += 1000) {
      const { data, error } = await refine(
        // deno-lint-ignore no-explicit-any
        (db as any).from(table).select(columns).in(column, batch),
      ).range(from, from + 999);
      if (error) return { rows, error };
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return { rows, error: null };
  }));
  const failed = results.find((result) => result.error);
  return {
    data: results.flatMap((result) => result.rows),
    error: failed?.error ?? null,
  };
}

function supabaseSecretKey() {
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeys) {
    try {
      const keys = JSON.parse(secretKeys) as Record<string, string>;
      if (keys.default) return keys.default;
    } catch {
      // Fall back to legacy/local environment names below.
    }
  }
  return Deno.env.get("SUPABASE_SECRET_KEY") ||
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
}

Deno.serve({ automaticCompression: true }, async (request: Request) => {
  let response: (status: number, body: unknown) => Response | Promise<Response> =
    jsonResponse;
  let responseMethod = "";
  let cacheKey: string | null = null;
  let cacheHit = false;
  const requestedCacheTtl = Number(Deno.env.get("API_CACHE_TTL_SECONDS") || 5);
  const cacheTtl = Number.isFinite(requestedCacheTtl)
    ? Math.min(30, Math.max(1, requestedCacheTtl))
    : 5;
  response = async (status, body) => {
    if (status === 200 && responseMethod === "GET" && cacheKey && !cacheHit) {
      const serialized = JSON.stringify(body);
      if (serialized.length <= 512_000) {
        await redisCommand(["SET", cacheKey, serialized, "EX", cacheTtl]);
      }
    } else if (status >= 200 && status < 400 && responseMethod && responseMethod !== "GET") {
      await redisCommand(["INCR", "kinda:api:cache-generation"]);
    }
    return jsonResponse(status, body, request.headers.get("Origin"));
  };
  if (request.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        ...corsHeaders,
        "Access-Control-Allow-Origin": allowedOrigin(request.headers.get("Origin")),
        "Vary": "Origin",
      },
    });
  }
  try {
    const db = getServiceClient();
    const requestPath =
      new URL(request.url).pathname.replace(/^\/functions\/v1\/api/, "") || "/";
    const notifyPush = async (
      userIds: string[],
      payload: {
        title: string;
        body: string;
        tag: string;
        kind?: string;
        nudgeId?: string;
        senderName?: string;
        challengeId?: string;
      },
    ) => {
      const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
      const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
      if (!publicKey || !privateKey || !userIds.length) return;
      webpush.setVapidDetails(
        Deno.env.get("VAPID_SUBJECT") || "mailto:hello@kinda.app",
        publicKey,
        privateKey,
      );
      const { data: subscriptions } = await db.from("push_subscriptions")
        .select("endpoint,p256dh,auth").in("user_id", [...new Set(userIds)]);
      await Promise.all((subscriptions || []).map(async (subscription) => {
        try {
          await webpush.sendNotification({
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          }, JSON.stringify({ ...payload, url: "/" }));
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await db.from("push_subscriptions").delete().eq(
              "endpoint",
              subscription.endpoint,
            );
          }
        }
      }));
    };
    const edgeRuntime = (globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil: (promise: Promise<unknown>) => void };
    }).EdgeRuntime;
    const runInBackground = (promise: Promise<unknown>) => {
      const handled = promise.catch((error) => {
        console.warn("Background notification failed:", error);
      });
      if (edgeRuntime?.waitUntil) edgeRuntime.waitUntil(handled);
      else void handled;
    };

    if (request.method === "GET" && requestPath.startsWith("/calendar/")) {
      const token =
        requestPath.split("/").filter(Boolean).at(-1)?.replace(/\.ics$/, "") ||
        "";
      if (!/^[a-f0-9]{64}$/.test(token)) {
        return new Response("Not found", { status: 404 });
      }
      const { data: feed, error: feedError } = await db.from("calendar_feeds")
        .select("user_id").eq("token", token).maybeSingle();
      if (feedError) throw feedError;
      if (!feed) return new Response("Not found", { status: 404 });
      const { data: tasks, error: tasksError } = await db.from("tasks").select(
        "id,title,description,due_date,done",
      ).eq("user_id", feed.user_id).not("due_date", "is", null);
      if (tasksError) throw tasksError;
      const escapeIcs = (value: string) =>
        value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(
          /,/g,
          "\\,",
        ).replace(/;/g, "\\;");
      const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(
        /\.\d{3}Z$/,
        "Z",
      );
      const events = (tasks || []).map((task) => {
        const start = String(task.due_date).replaceAll("-", "");
        const end = new Date(`${task.due_date}T00:00:00Z`);
        end.setUTCDate(end.getUTCDate() + 1);
        const summary = escapeIcs(task.title);
        const description = escapeIcs(
          [task.description, task.done ? "Completed in Kinda" : ""].filter(
            Boolean,
          ).join("\n"),
        );
        return [
          "BEGIN:VEVENT",
          `UID:${task.id}@kinda.app`,
          `DTSTAMP:${stamp}`,
          `DTSTART;VALUE=DATE:${start}`,
          `DTEND;VALUE=DATE:${
            end.toISOString().slice(0, 10).replaceAll("-", "")
          }`,
          `SUMMARY:${summary}`,
          `DESCRIPTION:${description}`,
          "STATUS:CONFIRMED",
          "END:VEVENT",
        ].join("\r\n");
      }).join("\r\n");
      const calendar = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Kinda//Task calendar//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        events,
        "END:VCALENDAR",
      ].join("\r\n");
      return new Response(calendar, {
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Cache-Control": "private, no-store",
        },
      });
    }

    if (request.method === "POST" && requestPath === "/telegram/webhook") {
      const expectedSecret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
      if (
        !expectedSecret ||
        request.headers.get("x-telegram-bot-api-secret-token") !==
          expectedSecret
      ) return new Response("Unauthorized", { status: 401 });
      const update = await request.json().catch(() => null);
      const message = update?.message;
      const match = message?.text?.match(/^\/start\s+([a-f0-9]{64})$/);
      const chatId = message?.chat?.id;
      if (!match || chatId === undefined) return new Response("OK");
      const { data: pending } = await db.from("telegram_link_tokens").select(
        "id,user_id,expires_at",
      ).eq("token", match[1]).maybeSingle();
      const valid = pending && Date.parse(pending.expires_at) > Date.now();
      if (valid) {
        const { error: upsertError } = await db.from("telegram_links").upsert({
          user_id: pending.user_id,
          chat_id: String(chatId),
        }, { onConflict: "user_id" });
        if (upsertError) throw upsertError;
        const { error } = await db.from("telegram_link_tokens").delete().eq(
          "user_id",
          pending.user_id,
        );
        if (error) throw error;
      } else if (pending) {
        await db.from("telegram_link_tokens").delete().eq("id", pending.id);
      }
      const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
      if (botToken) {
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: valid
              ? "Kinda reminders are connected. We'll send your task reminders here."
              : "That Kinda link expired. Create a fresh Telegram link in Settings.",
          }),
        }).catch(() => {});
      }
      return new Response("OK");
    }

    if (
      request.method === "GET" && requestPath === "/google-calendar/callback"
    ) {
      const callbackUrl = `${
        supabaseProjectUrl
      }/functions/v1/api/google-calendar/callback`;
      const destination = Deno.env.get("SITE_URL") || "https://example.com";
      const finish = (status: string) =>
        Response.redirect(
          `${destination.replace(/\/$/, "")}/?google-calendar=${status}`,
          302,
        );
      const callback = new URL(request.url);
      const code = callback.searchParams.get("code");
      const state = callback.searchParams.get("state");
      const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
      const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
      if (!code || !state || !clientId || !clientSecret) return finish("error");
      try {
        const tokenResponse = await fetch(
          "https://oauth2.googleapis.com/token",
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: callbackUrl,
              grant_type: "authorization_code",
            }),
          },
        );
        const tokens = await tokenResponse.json();
        if (
          !tokenResponse.ok || !tokens.access_token || !tokens.refresh_token
        ) return finish("error");
        const { data: pending } = await db.from("google_calendar_oauth_states")
          .select("id,user_id,expires_at").eq("state", state).maybeSingle();
        if (!pending || Date.parse(pending.expires_at) <= Date.now()) {
          if (pending) {
            await db.from("google_calendar_oauth_states").delete().eq(
              "id",
              pending.id,
            );
          }
          return finish("error");
        }
        const { error: saveError } = await db.from(
          "google_calendar_credentials",
        ).upsert({
          user_id: pending.user_id,
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token,
          access_token_expires_at: new Date(
            Date.now() + (tokens.expires_in || 3600) * 1000,
          ).toISOString(),
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });
        if (saveError) throw saveError;
        await db.from("google_calendar_oauth_states").delete().eq(
          "id",
          pending.id,
        );
        return finish("connected");
      } catch {
        return finish("error");
      }
    }

    // The function also receives direct requests (for example, an accidental
    // request to the function base URL) that may not contain a JSON body.
    // Do not let an empty or malformed body become an opaque 500 error.
    const input = await request.json().catch(() => null);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return jsonResponse(400, {
        error: "Expected a JSON request body containing path and method.",
      });
    }
    const path = String(input.path || "");
    if (!path.startsWith("/")) {
      return jsonResponse(400, {
        error: "Missing or invalid API path. Expected a path beginning with '/'.",
      });
    }
    const method = String(input.method || "GET").toUpperCase();
    responseMethod = method;
    const body = input.body && typeof input.body === "object" ? input.body : {};
    const query = input.query && typeof input.query === "object"
      ? input.query
      : {};
    const pathname = new URL(path, "https://kinda.invalid").pathname;
    const publicInvite = method === "GET" &&
      /^\/invites\/[A-Za-z0-9_-]{32,}$/.test(pathname);
    const bearer = request.headers.get("Authorization")?.match(
      /^Bearer\s+(.+)$/i,
    )?.[1];
    let user: {
      id: string;
      email?: string;
      created_at?: string;
      user_metadata?: Record<string, unknown>;
    } | null = null;
    if (bearer) {
      const { data, error } = await db.auth.getUser(bearer);
      if (!error && data.user) user = data.user;
    }
    if (!user && !publicInvite) fail("You are not signed in.", 401);
    const userId = user?.id || "";
    if (method === "GET" && user && Deno.env.get("UPSTASH_REDIS_REST_URL") && Deno.env.get("UPSTASH_REDIS_REST_TOKEN")) {
      const generation = String(
        await redisCommand(["GET", "kinda:api:cache-generation"]) || "0",
      );
      const normalizedQuery = Object.fromEntries(
        Object.entries(query).sort(([left], [right]) => left.localeCompare(right)),
      );
      const queryHash = await digestCacheKey(JSON.stringify({ path: pathname, query: normalizedQuery }));
      cacheKey = `kinda:api:v1:${generation}:${userId}:${queryHash}`;
      const cached = await redisCommand(["GET", cacheKey]);
      if (typeof cached === "string") {
        try {
          cacheHit = true;
          return response(200, JSON.parse(cached));
        } catch {
          /* Ignore malformed cache entries and read from Postgres. */
        }
      }
    }
    const ensureCircleMember = async (circleId: string) => {
      const { data, error } = await db.from("circle_members").select(
        "user_id,role",
      ).eq("circle_id", circleId).eq("user_id", userId).maybeSingle();
      if (error) throw error;
      if (!data) fail("You are not a member of that circle.", 403);
      return data;
    };
    const removeCircleMemberData = async (
      circleId: string,
      targetUserId: string,
    ) => {
      const { data: assignments, error: assignmentsError } = await db.from(
        "assignments",
      ).select("id").eq("circle_id", circleId);
      if (assignmentsError) throw assignmentsError;
      const assignmentIds = (assignments || []).map((row) => row.id);
      if (assignmentIds.length) {
        const { error } = await db.from("tasks").delete().eq(
          "user_id",
          targetUserId,
        ).in("assignment_id", assignmentIds);
        if (error) throw error;
      }
      const [
        { error: linksError },
        { error: typingError },
        { error: memberError },
      ] = await Promise.all([
        db.from("circle_tasks").delete().eq("circle_id", circleId).eq(
          "shared_by",
          targetUserId,
        ),
        db.from("typing").delete().eq("circle_id", circleId).eq(
          "user_id",
          targetUserId,
        ),
        db.from("circle_members").delete().eq("circle_id", circleId).eq(
          "user_id",
          targetUserId,
        ),
      ]);
      if (linksError) throw linksError;
      if (typingError) throw typingError;
      if (memberError) throw memberError;
    };
    const taskToClient = (task: ApiRow, groupIds: string[] = []) => ({
      id: task.id,
      title: task.title,
      description: task.description,
      category: task.category,
      dueDate: task.due_date,
      priority: task.priority,
      visibility: task.visibility,
      targetMinutes: task.target_minutes,
      elapsedSeconds: task.elapsed_seconds,
      timerStartedAt: task.timer_started_at,
      done: task.done,
      completedAt: task.completed_at
        ? new Date(task.completed_at).toISOString()
        : null,
      repeat: task.repeat || "none",
      reminderTime: task.reminder_time || "",
      createdAt: Date.parse(task.created_at),
      assignmentId: task.assignment_id,
      assignedByName: task.assigned_by_name,
      sharedWith: task.shared_with || [],
      seriesId: task.series_id,
      challengeId: task.challenge_id || null,
      movedFrom: task.moved_from || [],
      groupIds,
    });
    const taskWithGroups = async (task: ApiRow) => {
      const { data: links, error } = await db.from("circle_tasks").select(
        "circle_id",
      ).eq("task_id", task.id);
      if (error) throw error;
      return taskToClient(task, (links || []).map((row: ApiRow) => row.circle_id));
    };
    const tasksWithGroups = async (tasks: ApiRow[]) => {
      if (!tasks.length) return [];
      const { data: links, error } = await selectIn<
        { task_id: string; circle_id: string }
      >(db, "circle_tasks", "task_id,circle_id", "task_id", tasks.map((task) => task.id));
      if (error) throw error;
      const groupIdsByTask = new Map<string, string[]>();
      for (const link of links || []) {
        const groupIds = groupIdsByTask.get(link.task_id) || [];
        groupIds.push(link.circle_id);
        groupIdsByTask.set(link.task_id, groupIds);
      }
      return tasks.map((task) =>
        taskToClient(task, groupIdsByTask.get(task.id) || [])
      );
    };
    const ensureRecurringWindow = async (tzOffsetInput: unknown) => {
      const requestedOffset = Number(tzOffsetInput ?? 0);
      const tzOffset = Number.isInteger(requestedOffset) &&
          Math.abs(requestedOffset) <= 840
        ? requestedOffset
        : 0;
      const today = new Date(Date.now() - tzOffset * 60000)
        .toISOString().slice(0, 10);
      const horizonDate = new Date(`${today}T00:00:00Z`);
      horizonDate.setUTCDate(horizonDate.getUTCDate() + 3);
      const horizon = horizonDate.toISOString().slice(0, 10);
      const occurrences: ApiRow[] = [];
      for (let from = 0; from < 5000; from += 1000) {
        const { data, error } = await db.from("tasks").select("*")
          .eq("user_id", userId).neq("repeat", "none")
          .not("series_id", "is", null).not("due_date", "is", null)
          .lte("due_date", horizon).order("due_date", { ascending: false })
          .range(from, from + 999);
        if (error) throw error;
        occurrences.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      const latestBySeries = new Map<string, ApiRow>();
      const existingDates = new Map<string, Set<string>>();
      for (const occurrence of occurrences) {
        const seriesId = String(occurrence.series_id);
        const dates = existingDates.get(seriesId) || new Set<string>();
        dates.add(String(occurrence.due_date));
        existingDates.set(seriesId, dates);
        if (!latestBySeries.has(seriesId)) latestBySeries.set(seriesId, occurrence);
      }
      const seriesIds = [...latestBySeries.keys()];
      const { data: roots, error: rootsError } = seriesIds.length
        ? await db.from("tasks").select("id,repeat")
          .eq("user_id", userId).in("id", seriesIds)
        : { data: [], error: null };
      if (rootsError) throw rootsError;
      const activeSeries = new Set((roots || [])
        .filter((root) => root.repeat && root.repeat !== "none")
        .map((root) => String(root.id)));
      for (const [seriesId, latest] of latestBySeries) {
        // Old completed copies retain their repeat value for history. They must
        // not restart a series whose root has been stopped or deleted.
        if (!activeSeries.has(seriesId)) continue;
        const repeat = String(latest.repeat || "none");
        if (!validRepeat(repeat) || repeat === "none") continue;
        let nextDate = String(latest.due_date);
        if (nextDate < today) {
          let skipped = 0;
          while (nextDate < today && skipped++ < 4000) {
            nextDate = nextRecurringDate(nextDate, repeat);
          }
        } else {
          nextDate = nextRecurringDate(nextDate, repeat);
        }
        const dates = existingDates.get(seriesId) || new Set<string>();
        const { data: circleLinks, error: linkQueryError } = await db.from(
          "circle_tasks",
        ).select("circle_id,shared_by").eq("task_id", latest.id);
        if (linkQueryError) throw linkQueryError;
        while (nextDate <= horizon) {
          if (!dates.has(nextDate)) {
            const reminderAt = latest.reminder_time
              ? (() => {
                const [year, month, day] = nextDate.split("-").map(Number);
                const [hours, minutes] = String(latest.reminder_time)
                  .split(":").map(Number);
                return new Date(Date.UTC(year, month - 1, day, hours, minutes) +
                  Number(latest.tz_offset ?? tzOffset) * 60000).toISOString();
              })()
              : null;
            const { data: created, error: createError } = await db.from("tasks")
              .insert({
                user_id: userId,
                title: latest.title,
                description: latest.description,
                category: latest.category,
                due_date: nextDate,
                priority: latest.priority,
                visibility: latest.visibility,
                target_minutes: latest.target_minutes,
                shared_with: latest.shared_with || [],
                repeat,
                reminder_time: latest.reminder_time,
                reminder_at: reminderAt,
                tz_offset: latest.tz_offset ?? tzOffset,
                series_id: seriesId,
              }).select("id").maybeSingle();
            if (createError && createError.code !== "23505") throw createError;
            if (created && circleLinks?.length) {
              const { error: linkError } = await db.from("circle_tasks").insert(
                circleLinks.map((link: ApiRow) => ({
                  circle_id: link.circle_id,
                  task_id: created.id,
                  shared_by: link.shared_by,
                })),
              );
              if (linkError) throw linkError;
            }
            dates.add(nextDate);
          }
          nextDate = nextRecurringDate(nextDate, repeat);
        }
      }
    };
    const validTaskFields = () => {
      const title = String(body.title || "").trim();
      if (!title || title.length > 120) {
        fail("Task titles must be between 1 and 120 characters.");
      }
      const visibility = String(body.visibility || "private");
      const priority = String(body.priority || "normal");
      const targetMinutes = Number(body.targetMinutes || 25);
      if (!["private", "friends"].includes(visibility)) {
        fail("Choose a valid task visibility.");
      }
      if (!["low", "normal", "high"].includes(priority)) {
        fail("Choose a valid priority.");
      }
      if (
        !Number.isInteger(targetMinutes) || targetMinutes < 1 ||
        targetMinutes > 1440
      ) fail("Focus time must be between 1 and 1,440 minutes.");
      const dueDate = body.dueDate == null || body.dueDate === ""
        ? null
        : String(body.dueDate);
      if (
        dueDate &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
          Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`)) ||
          new Date(`${dueDate}T00:00:00Z`).toISOString().slice(0, 10) !==
            dueDate)
      ) {
        fail("Choose a valid task due date.");
      }
      return { title, visibility, priority, targetMinutes, dueDate };
    };

    if (method === "GET" && pathname === "/me") {
      const { data: loadedProfile, error } = await db.from("profiles").select(
        "bio,avatar,name,email,username",
      ).eq("id", userId).maybeSingle();
      if (error) throw error;
      let profile = loadedProfile;
      if (!profile) {
        // Auth accounts can outlive a missing profile if the signup trigger was
        // absent or failed on an older deployment. Repair the row on login so
        // the account can appear in discovery and use social features.
        const { data: restoredProfile, error: restoreError } = await db.from("profiles")
          .upsert({
            id: userId,
            name: String(user?.user_metadata?.name || user?.user_metadata?.full_name || "").trim(),
            email: user?.email || "",
            bio: "",
            avatar: "",
          }, { onConflict: "id" })
          .select("bio,avatar,name,email,username").single();
        if (restoreError) throw restoreError;
        profile = restoredProfile;
      }
      let usernameConflict = false;
      if (profile?.username) {
        const { count, error: usernameCountError } = await db.from("profiles")
          .select("id", { count: "exact", head: true })
          .ilike("username", profile.username);
        if (usernameCountError) throw usernameCountError;
        usernameConflict = (count || 0) > 1;
      }
      return response(200, {
        id: userId,
        name: profile?.name || user?.user_metadata?.name || user?.user_metadata?.full_name || "Member",
        email: user?.email,
        createdAt: user?.created_at || null,
        bio: profile?.bio || "",
        avatar: profile?.avatar || "",
        username: profile?.username || "",
        usernameConflict,
      });
    }
    if (method === "POST" && pathname === "/badges/evaluate") {
      const tzOffset = body.tzOffset == null ? 0 : Number(body.tzOffset);
      if (!Number.isInteger(tzOffset) || Math.abs(tzOffset) > 840) {
        fail("Choose a valid timezone.");
      }

      const dayMs = 86400000;
      const now = Date.now();
      const localDayKey = (time: number) =>
        new Date(time - tzOffset * 60000).toISOString().slice(0, 10);
      const cutoff = new Date(now - 400 * dayMs).toISOString();
      const weekTasks: ApiRow[] = [];
      for (let from = 0;; from += 1000) {
        const { data: page, error } = await db.from("tasks").select(
          "created_at,due_date,done,moved_from",
        ).eq("user_id", userId).gte("created_at", cutoff)
          .order("id", { ascending: true }).range(from, from + 999);
        if (error) throw error;
        weekTasks.push(...(page || []));
        if (!page || page.length < 1000 || from >= 49000) break;
      }

      const perDay = new Map<string, { total: number; done: number }>();
      for (const task of weekTasks) {
        const key = task.due_date || localDayKey(Date.parse(task.created_at));
        const item = perDay.get(key) || { total: 0, done: 0 };
        item.total++;
        if (task.done) item.done++;
        perDay.set(key, item);
        for (const moved of task.moved_from || []) {
          if (moved !== key) {
            const prior = perDay.get(moved) || { total: 0, done: 0 };
            prior.total++;
            perDay.set(moved, prior);
          }
        }
      }

      const { data: streakBase, error: streakBaseError } = await db.from(
        "profiles",
      ).select("streak_base,streak_base_date").eq("id", userId).maybeSingle();
      if (streakBaseError) throw streakBaseError;
      const baseDate: string | null = streakBase?.streak_base_date || null;
      const baseDays = Math.min(400, Math.max(0, Number(streakBase?.streak_base || 0)));
      const virtualDays = new Set<string>();
      if (baseDate) {
        for (let back = 1; back <= baseDays; back++) {
          virtualDays.add(
            new Date(Date.parse(`${baseDate}T00:00:00Z`) - back * dayMs)
              .toISOString().slice(0, 10),
          );
        }
      }
      const qualifies = (date: string) => {
        if (baseDate && date < baseDate) return virtualDays.has(date);
        const item = perDay.get(date);
        return Boolean(
          item &&
            item.total >= 2 &&
            item.done >= Math.max(2, Math.ceil(item.total * 0.5)),
        );
      };
      const today = localDayKey(now);
      const todayDate = new Date(`${today}T00:00:00Z`);
      const mondayOffset = (todayDate.getUTCDay() + 6) % 7;
      const monday = new Date(todayDate.getTime() - mondayOffset * dayMs);
      const mondayKey = monday.toISOString().slice(0, 10);
      const { data: confirmedWeekLogs, error: confirmedWeekLogsError } =
        await db.from("streak_log").select("day").eq("user_id", userId)
          .eq("qualified", true).gte("day", mondayKey).lt("day", today);
      if (confirmedWeekLogsError) throw confirmedWeekLogsError;
      const confirmedWeekDays = new Set(
        (confirmedWeekLogs || []).map((row) => String(row.day)),
      );
      const qualifiedWeekDays = Array.from({ length: 7 }, (_, index) =>
        new Date(monday.getTime() + index * dayMs).toISOString().slice(0, 10)
      ).filter((date) =>
        date <= today &&
        (qualifies(date) || confirmedWeekDays.has(date))
      ).length;

      const [
        completedCountResult,
        afternoonCountResult,
        dawnCountResult,
        nightCountResult,
        priorityCountResult,
        deepWorkCountResult,
        membershipResult,
      ] = await Promise.all([
        db.from("tasks").select("id", { count: "exact", head: true })
          .eq("user_id", userId).eq("done", true),
        db.from("tasks").select("id", { count: "exact", head: true })
          .eq("user_id", userId).eq("done", true)
          .gte("completed_local_hour", 12).lt("completed_local_hour", 18),
        db.from("tasks").select("id", { count: "exact", head: true })
          .eq("user_id", userId).eq("done", true)
          .gte("completed_local_hour", 5).lt("completed_local_hour", 9),
        db.from("tasks").select("id", { count: "exact", head: true })
          .eq("user_id", userId).eq("done", true)
          .gte("completed_local_hour", 21).lt("completed_local_hour", 24),
        db.from("tasks").select("id", { count: "exact", head: true })
          .eq("user_id", userId).eq("done", true).eq("priority", "high"),
        db.from("tasks").select("id", { count: "exact", head: true })
          .eq("user_id", userId).eq("done", true).gte("elapsed_seconds", 1500),
        db.from("challenge_members").select("challenge_id,joined_at")
          .eq("user_id", userId),
      ]);
      if (completedCountResult.error) throw completedCountResult.error;
      if (afternoonCountResult.error) throw afternoonCountResult.error;
      if (dawnCountResult.error) throw dawnCountResult.error;
      if (nightCountResult.error) throw nightCountResult.error;
      if (priorityCountResult.error) throw priorityCountResult.error;
      if (deepWorkCountResult.error) throw deepWorkCountResult.error;
      if (membershipResult.error) throw membershipResult.error;
      const completedTasks = completedCountResult.count || 0;
      const afternoonTasks = afternoonCountResult.count || 0;
      const dawnTasks = dawnCountResult.count || 0;
      const nightTasks = nightCountResult.count || 0;
      const priorityTasks = priorityCountResult.count || 0;
      const deepWorkTasks = deepWorkCountResult.count || 0;
      const categoryBadgeSpecs = [
        { key: "personalTasks", category: "Personal" },
        { key: "workTasks", category: "Work" },
        { key: "learningTasks", category: "Learning" },
        { key: "buildingTasks", category: "Building" },
        { key: "creativeTasks", category: "Creative work" },
        { key: "healthTasks", category: "Health" },
        { key: "fitnessTasks", category: "Fitness" },
        { key: "relationshipsTasks", category: "Relationships" },
        { key: "financeTasks", category: "Finance" },
        { key: "homeTasks", category: "Home & errands" },
        { key: "communityTasks", category: "Community" },
      ];
      const categoryCountResults = await Promise.all(
        categoryBadgeSpecs.map(({ category }) => db.from("tasks").select(
          "id",
          { count: "exact", head: true },
        ).eq("user_id", userId).eq("done", true).eq("category", category)),
      );
      const categoryTaskCounts: Record<string, number> = {};
      categoryCountResults.forEach((result, index) => {
        if (result.error) throw result.error;
        categoryTaskCounts[categoryBadgeSpecs[index].key] = result.count || 0;
      });

      const monthStartKey = `${today.slice(0, 7)}-01`;
      const [monthYear, monthNumber] = today.slice(0, 7).split("-").map(Number);
      const nextMonthKey = new Date(Date.UTC(monthYear, monthNumber, 1))
        .toISOString().slice(0, 10);
      const daysInMonth = new Date(Date.UTC(monthYear, monthNumber, 0))
        .getUTCDate();
      const localMidnightIso = (key: string) =>
        new Date(Date.parse(`${key}T00:00:00Z`) + tzOffset * 60000)
          .toISOString();
      const monthlyRows: ApiRow[] = [];
      for (let from = 0;; from += 1000) {
        const { data: page, error } = await db.from("tasks").select(
          "category,completed_at,elapsed_seconds",
        ).eq("user_id", userId).eq("done", true)
          .gte("completed_at", localMidnightIso(monthStartKey))
          .lt("completed_at", localMidnightIso(nextMonthKey))
          .order("completed_at", { ascending: true })
          .range(from, from + 999);
        if (error) throw error;
        monthlyRows.push(...(page || []));
        if (!page || page.length < 1000 || from >= 49000) break;
      }
      const monthlyActiveDays = new Set<string>();
      const monthlyCategories = new Set<string>();
      let monthlyWeekendTasks = 0;
      let monthlyDeepWorkTasks = 0;
      for (const task of monthlyRows) {
        const completedAt = Date.parse(String(task.completed_at || ""));
        if (!Number.isFinite(completedAt)) continue;
        const completedDay = localDayKey(completedAt);
        monthlyActiveDays.add(completedDay);
        monthlyCategories.add(String(task.category || "Personal"));
        const weekday = new Date(`${completedDay}T00:00:00Z`).getUTCDay();
        if (weekday === 0 || weekday === 6) monthlyWeekendTasks++;
        if (Number(task.elapsed_seconds) >= 1500) monthlyDeepWorkTasks++;
      }
      let perfectMonth = false;
      const candidateMonths = new Set(
        [...perDay.keys(), ...virtualDays].map((key) => key.slice(0, 7)),
      );
      for (const month of candidateMonths) {
        const [year, monthOfYear] = month.split("-").map(Number);
        const monthStart = `${month}-01`;
        if (baseDate && monthStart < baseDate) continue;
        const days = new Date(Date.UTC(year, monthOfYear, 0)).getUTCDate();
        const monthEnd = `${month}-${String(days).padStart(2, "0")}`;
        if (monthEnd > today) continue;
        if (Array.from({ length: days }, (_, index) =>
          `${month}-${String(index + 1).padStart(2, "0")}`,
        ).every(qualifies)) {
          perfectMonth = true;
          break;
        }
      }
      let qualifiedMonthDays = 0;
      for (let day = 1; day <= Math.min(daysInMonth, Number(today.slice(8))); day++) {
        const key = `${today.slice(0, 7)}-${String(day).padStart(2, "0")}`;
        if (qualifies(key)) qualifiedMonthDays++;
      }
      const routineCounts = new Map<string, number>();
      let routineCompletions = 0;
      for (let from = 0;; from += 1000) {
        const { data: page, error } = await db.from("tasks").select(
          "series_id",
        ).eq("user_id", userId).eq("done", true)
          .not("series_id", "is", null).order("id", { ascending: true })
          .range(from, from + 999);
        if (error) throw error;
        for (const task of page || []) {
          const seriesId = String(task.series_id);
          const count = (routineCounts.get(seriesId) || 0) + 1;
          routineCounts.set(seriesId, count);
          routineCompletions = Math.max(routineCompletions, count);
        }
        if (
          routineCompletions >= 7 ||
          !page ||
          page.length < 1000 ||
          from >= 49000
        ) break;
      }
      routineCompletions = Math.min(7, routineCompletions);

      let challengeProgress = 0;
      let finishedChallenge = false;
      const memberships = membershipResult.data || [];
      const challengeIds = [...new Set(memberships.map((row) =>
        String(row.challenge_id)
      ))];
      if (challengeIds.length) {
        const { data: challenges, error: challengeError } = await db.from(
          "challenges",
        ).select("id,days,starts_on,daily_tasks").in("id", challengeIds);
        if (challengeError) throw challengeError;
        const challengeTasks: ApiRow[] = [];
        for (let from = 0;; from += 1000) {
          const { data: page, error } = await db.from("tasks").select(
            "challenge_id,due_date,done",
          ).eq("user_id", userId).in("challenge_id", challengeIds)
            .order("id", { ascending: true }).range(from, from + 999);
          if (error) throw error;
          challengeTasks.push(...(page || []));
          if (!page || page.length < 1000 || from >= 49000) break;
        }
        const completedByChallengeDay = new Map<string, number>();
        for (const task of challengeTasks) {
          if (!task.done) continue;
          const dayKey = `${task.challenge_id}:${task.due_date}`;
          completedByChallengeDay.set(
            dayKey,
            (completedByChallengeDay.get(dayKey) || 0) + 1,
          );
        }
        for (const challenge of challenges || []) {
          const membership = memberships.find((row) =>
            String(row.challenge_id) === String(challenge.id)
          );
          const titles = Array.isArray(challenge.daily_tasks)
            ? challenge.daily_tasks.map(String)
            : [];
          const days = Number(challenge.days);
          if (!membership || !titles.length || !days) continue;

          const startTime = Date.parse(`${challenge.starts_on}T00:00:00Z`);
          const joinedOn = localDayKey(Date.parse(membership.joined_at));
          const firstDay = Math.max(
            0,
            Math.ceil(
              (Date.parse(`${joinedOn}T00:00:00Z`) - startTime) / dayMs,
            ),
          );
          let requiredTasks = 0;
          let completedChallengeTasks = 0;
          let completedEveryDay = firstDay < days;
          for (let day = firstDay; day < days; day++) {
            const dueDate = new Date(startTime + day * dayMs)
              .toISOString().slice(0, 10);
            const dailyCompleted = Math.min(
              titles.length,
              completedByChallengeDay.get(`${challenge.id}:${dueDate}`) || 0,
            );
            requiredTasks += titles.length;
            completedChallengeTasks += dailyCompleted;
            if (dailyCompleted < titles.length) completedEveryDay = false;
          }
          if (requiredTasks) {
            challengeProgress = Math.max(
              challengeProgress,
              Math.round(completedChallengeTasks * 100 / requiredTasks),
            );
          }
          if (completedEveryDay) finishedChallenge = true;
        }
      }

      const unlockedIds = [
        ...(completedTasks >= 1 ? ["first_spark"] : []),
        ...(completedTasks >= 25 ? ["task_master"] : []),
        ...(completedTasks >= 50 ? ["half_century"] : []),
        ...(completedTasks >= 100 ? ["century_club"] : []),
        ...(completedTasks >= 150 ? ["task_titan"] : []),
        ...(completedTasks >= 200 ? ["task_legend"] : []),
        ...(completedTasks >= 500 ? ["five_hundred_strong"] : []),
        ...(completedTasks >= 1000 ? ["four_digit_force"] : []),
        ...(afternoonTasks >= 5 ? ["afternoon_task_killer"] : []),
        ...(dawnTasks >= 5 ? ["sunrise_spark"] : []),
        ...(nightTasks >= 5 ? ["midnight_momentum"] : []),
        ...(priorityTasks >= 10 ? ["priority_pro"] : []),
        ...(deepWorkTasks >= 5 ? ["deep_work_diver"] : []),
        ...(qualifiedWeekDays === 7 ? ["perfect_week"] : []),
        ...(routineCompletions >= 7 ? ["routine_builder"] : []),
        ...(finishedChallenge ? ["challenge_warrior"] : []),
        ...(monthlyRows.length >= 50 ? ["monthly_50"] : []),
        ...(monthlyRows.length >= 100 ? ["monthly_100"] : []),
        ...(monthlyActiveDays.size >= 20 ? ["monthly_20_days"] : []),
        ...(perfectMonth ? ["perfect_month"] : []),
        ...(monthlyCategories.size >= 5 ? ["monthly_mix"] : []),
        ...(monthlyWeekendTasks >= 12 ? ["weekend_month"] : []),
        ...(monthlyDeepWorkTasks >= 20 ? ["focus_month"] : []),
        ...(categoryTaskCounts.personalTasks >= 50 ? ["personal_50"] : []),
        ...(categoryTaskCounts.workTasks >= 25 ? ["work_25"] : []),
        ...(categoryTaskCounts.learningTasks >= 25 ? ["learning_25"] : []),
        ...(categoryTaskCounts.buildingTasks >= 25 ? ["building_25"] : []),
        ...(categoryTaskCounts.creativeTasks >= 25 ? ["creative_25"] : []),
        ...(categoryTaskCounts.healthTasks >= 25 ? ["health_25"] : []),
        ...(categoryTaskCounts.fitnessTasks >= 25 ? ["fitness_25"] : []),
        ...(categoryTaskCounts.relationshipsTasks >= 25
          ? ["relationships_25"]
          : []),
        ...(categoryTaskCounts.financeTasks >= 10 ? ["finance_10"] : []),
        ...(categoryTaskCounts.homeTasks >= 25 ? ["home_25"] : []),
        ...(categoryTaskCounts.communityTasks >= 10 ? ["community_10"] : []),
      ];
      let newlyUnlocked: ApiRow[] = [];
      if (unlockedIds.length) {
        const { data, error } = await db.from("user_badges").upsert(
          unlockedIds.map((badgeId) => ({ user_id: userId, badge_id: badgeId })),
          { onConflict: "user_id,badge_id", ignoreDuplicates: true },
        ).select("badge_id,earned_at");
        if (error) throw error;
        newlyUnlocked = data || [];
      }
      const { data: earnedBadges, error: earnedError } = await db.from(
        "user_badges",
      ).select("badge_id,earned_at").eq("user_id", userId)
        .order("earned_at", { ascending: true });
      if (earnedError) throw earnedError;
      return response(200, {
        badges: (earnedBadges || []).map((badge) => ({
          id: badge.badge_id,
          earnedAt: badge.earned_at,
        })),
        newlyUnlocked: newlyUnlocked.map((badge) => ({
          id: badge.badge_id,
          earnedAt: badge.earned_at,
        })),
        progress: {
          tasksCompleted: completedTasks,
          afternoonTasks,
          dawnTasks,
          nightTasks,
          priorityTasks,
          deepWorkTasks,
          qualifiedWeekDays,
          routineCompletions,
          challengeProgress,
          ...categoryTaskCounts,
          monthlyTasks: monthlyRows.length,
          monthlyActiveDays: monthlyActiveDays.size,
          monthlyCategories: monthlyCategories.size,
          monthlyWeekendTasks,
          monthlyDeepWorkTasks,
          perfectMonth: Number(perfectMonth),
          qualifiedMonthDays,
          daysInMonth,
        },
      });
    }
    if (pathname === "/onboarding-survey" && method === "GET") {
      const { data, error } = await db.from("onboarding_surveys").select(
        "user_id",
      ).eq("user_id", userId).maybeSingle();
      if (error) throw error;
      return response(200, { completed: Boolean(data) });
    }
    if (pathname === "/onboarding-survey" && method === "POST") {
      const validReasons = new Set([
        "focus",
        "habits",
        "accountability",
        "friends",
        "circle",
        "other",
      ]);
      const validSources = new Set([
        "friend",
        "social_media",
        "search",
        "community",
        "other",
        "prefer_not_to_say",
      ]);
      const skipped = body.skipped === true;
      const reasons = skipped ? [] : body.reasons;
      if (
        !Array.isArray(reasons) ||
        (!skipped &&
          (reasons.length < 1 || reasons.length > validReasons.size)) ||
        reasons.some((reason) => typeof reason !== "string" ||
          !validReasons.has(reason))
      ) {
        fail("Choose at least one valid reason for using Kinda.");
      }
      const source = skipped || body.source === "" || body.source == null
        ? null
        : String(body.source);
      if (source !== null && !validSources.has(source)) {
        fail("Choose a valid answer for where you heard about Kinda.");
      }
      const { error } = await db.from("onboarding_surveys").insert({
        user_id: userId,
        reasons: [...new Set(reasons)],
        referral_source: source,
        skipped,
      });
      if (error && error.code !== "23505") throw error;
      return response(200, { ok: true });
    }
    if (pathname === "/goal-checkin" && method === "GET") {
      const { data, error } = await db.from("user_goal_checkins")
        .select("goal,cadence,barrier,next_step,progress,checkin_period,updated_at")
        .eq("user_id", userId).maybeSingle();
      if (error) throw error;
      return response(200, {
        goal: data ? {
          goal: data.goal,
          cadence: data.cadence,
          barrier: data.barrier,
          nextStep: data.next_step,
          progress: data.progress,
          period: data.checkin_period,
          updatedAt: data.updated_at,
        } : null,
      });
    }
    if (pathname === "/goal-checkin" && method === "POST") {
      const goal = String(body.goal || "").trim();
      const cadence = String(body.cadence || "weekly");
      const barrier = String(body.barrier || "").trim();
      const nextStep = String(body.nextStep || "").trim();
      const progress = String(body.progress || "").trim();
      const period = String(body.period || "");
      if (!goal || goal.length > 120) fail("Your goal must be 1–120 characters.");
      if (!new Set(["daily", "weekly", "monthly", "yearly"]).has(cadence)) {
        fail("Choose a valid check-in schedule.");
      }
      if (barrier.length > 160 || nextStep.length > 120 || progress.length > 300) {
        fail("Check-in answers are too long. Please shorten them and try again.");
      }
      if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(period)) fail("Choose a valid check-in date.");
      const { error } = await db.from("user_goal_checkins").upsert({
        user_id: userId,
        goal,
        cadence,
        barrier,
        next_step: nextStep,
        progress,
        checkin_period: period,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
      if (error) throw error;
      return response(200, { ok: true });
    }
    if (method === "PATCH" && pathname === "/profile") {
      const name = String(body.name || "").trim();
      const bio = String(body.bio || "").trim();
      const avatar = String(body.avatar || "");
      const username = String(body.username || "").trim().replace(/^@/, "").toLowerCase();
      if (name.length < 2 || name.length > 60 || bio.length > 240) {
        fail("Check your profile details and try again.");
      }
      if (username && !/^[a-z0-9_]{3,20}$/.test(username)) {
        fail("Usernames must be 3–20 characters and use letters, numbers, or underscores.");
      }
      if (username) {
        const { data: existingUsername, error: usernameError } = await db.from("profiles")
          .select("id").ilike("username", username).neq("id", userId).limit(1).maybeSingle();
        if (usernameError) throw usernameError;
        if (existingUsername) fail("That username is already taken. Choose another one.", 409);
      }
      if (avatar.length > 120) fail("Choose a valid profile avatar.");
      if (avatar.startsWith("photo:")) {
        const photo = /^photo:([0-9a-f-]{36})\/([0-9a-f-]{36}\.jpg)$/i.exec(avatar);
        if (!photo || photo[1].toLowerCase() !== userId.toLowerCase()) {
          fail("Choose a profile photo uploaded to this account.");
        }
      }
      const { error } = await db.from("profiles").upsert({
        id: userId,
        name,
        username: username || null,
        email: user?.email || "",
        bio,
        avatar,
      }, { onConflict: "id" });
      if (error?.code === "23505") {
        fail("That username is already taken. Choose another one.", 409);
      }
      if (error) throw error;
      const { error: authError } = await db.auth.admin.updateUserById(userId, {
        user_metadata: { ...(user?.user_metadata || {}), name },
      });
      if (authError) throw authError;
      return response(200, {
        id: userId,
        name,
        username: username || null,
        email: user?.email,
        bio,
        avatar,
      });
    }
    if (method === "GET" && pathname === "/tasks") {
      const requestedTzOffset = Number(query.tz ?? 0);
      const tzOffset = Number.isFinite(requestedTzOffset) &&
          Math.abs(requestedTzOffset) <= 840
        ? requestedTzOffset
        : 0;
      const todayKey = new Date(Date.now() - tzOffset * 60_000)
        .toISOString().slice(0, 10);
      // Challenge tasks must exist before Home fetches the task list. Previously
      // they were only created when someone opened the Circles page, so they
      // appeared late (or not at all) on Home in the morning.
      if (query.includeChallengeTasks === "1") {
        const { data: challengeMemberships, error: membershipError } =
          await db.from("challenge_members").select(
            "challenge_id,share_tasks_to_circle",
          )
            .eq("user_id", userId);
        if (membershipError) throw membershipError;
        const shareByChallenge = new Map((challengeMemberships || []).map(
          (row: ApiRow) => [String(row.challenge_id), Boolean(row.share_tasks_to_circle)],
        ));
        const challengeIds = [...shareByChallenge.keys()];
        if (challengeIds.length) {
          const { data: joinedChallenges, error: challengesError } = await db
            .from("challenges").select("id,circle_id,starts_on,days,daily_tasks")
            .in("id", challengeIds);
          if (challengesError) throw challengesError;
          for (const challenge of (joinedChallenges || []) as ApiRow[]) {
            const dayNumber = Math.floor(
              (Date.parse(`${todayKey}T00:00:00Z`) -
                Date.parse(`${challenge.starts_on}T00:00:00Z`)) / 86400000,
            ) + 1;
            if (dayNumber < 1 || dayNumber > Number(challenge.days)) continue;
            const { data: existingTasks, error: existingError } = await db
              .from("tasks").select("id,title").eq("user_id", userId)
              .eq("challenge_id", challenge.id).eq("due_date", todayKey);
            if (existingError) throw existingError;
            const existingTitles = new Set((existingTasks || []).map(
              (task: ApiRow) => String(task.title),
            ));
            const missingTitles = (Array.isArray(challenge.daily_tasks)
              ? challenge.daily_tasks as unknown[]
              : []).map(String).filter((title) => !existingTitles.has(title));
            let newTaskIds: string[] = [];
            if (missingTitles.length) {
              const { data: insertedTasks, error: insertError } = await db.from("tasks").insert(
                missingTitles.map((title) => ({
                  user_id: userId,
                  title,
                  category: "Personal",
                  due_date: todayKey,
                  challenge_id: challenge.id,
                })),
              ).select("id");
              if (insertError) throw insertError;
              newTaskIds = (insertedTasks || []).map((task: ApiRow) => String(task.id));
            }
            if (shareByChallenge.get(String(challenge.id))) {
              const taskIds = [
                ...(existingTasks || []).map((task: ApiRow) => String(task.id)),
                ...newTaskIds,
              ];
              if (taskIds.length) {
                const { error: shareError } = await db.from("circle_tasks").upsert(
                  taskIds.map((task_id) => ({
                    circle_id: challenge.circle_id,
                    task_id,
                    shared_by: userId,
                  })),
                  { onConflict: "circle_id,task_id", ignoreDuplicates: true },
                );
                if (shareError) throw shareError;
              }
            }
          }
        }
      }
      const requestedPageSize = Number.parseInt(String(query.limit ?? 500), 10);
      const requestedOffset = Number.parseInt(String(query.offset ?? 0), 10);
      const pageSize = Number.isFinite(requestedPageSize)
        ? Math.min(500, Math.max(1, requestedPageSize))
        : 500;
      const offset = Number.isSafeInteger(requestedOffset)
        ? Math.max(0, requestedOffset)
        : 0;
      // Keep a short, visible window of recurring tasks materialized. This
      // makes uncompleted daily tasks visible in Upcoming too, and also fills
      // the next few days for older series that were only advanced on edits.
      if (!query.since && !query.until) {
        await ensureRecurringWindow(query.tz);
      }
      // Only send a recent window by default. Sending a person's whole history on
      // every refresh used up the free egress quota. Older weeks are requested
      // on demand with ?since=YYYY-MM-DD&until=YYYY-MM-DD.
      const dateKey = (value: unknown) => {
        const text = String(value ?? "");
        return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
      };
      const since = dateKey(query.since) ||
        new Date(Date.now() - 35 * 86400000).toISOString().slice(0, 10);
      const until = dateKey(query.until);
      let taskQuery = db.from("tasks").select(TASK_COLUMNS).eq("user_id", userId);
      if (until) {
        taskQuery = taskQuery.gte("due_date", since).lte("due_date", until);
      } else {
        taskQuery = taskQuery.or(`due_date.gte.${since},due_date.is.null`);
      }
      const { data: tasks, error } = await taskQuery
        .order("created_at", { ascending: false }).order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      return response(200, await tasksWithGroups(tasks || []));
    }
    if (method === "POST" && pathname === "/tasks") {
      const fields = validTaskFields();
      const groupIds: string[] = [
        ...new Set<string>(
          (Array.isArray(body.groupIds) ? body.groupIds : []).map(String),
        ),
      ];
      for (const circleId of groupIds) await ensureCircleMember(circleId);
      const sharedWith = [
        ...new Set(
          (Array.isArray(body.sharedWith) ? body.sharedWith : []).map(String),
        ),
      ];
      if (sharedWith.includes(userId)) {
        fail("You cannot share a task with yourself.");
      }
      for (const friendId of sharedWith) {
        const { data, error } = await db.from("friendships").select("user_id")
          .eq("user_id", userId).eq("friend_id", friendId).maybeSingle();
        if (error) throw error;
        if (!data) fail("Choose only people who are already your friends.");
      }
      const repeat = String(body.repeat || "none");
      if (!validRepeat(repeat)) {
        fail("Choose a valid repeat option.");
      }
      const reminderTime = String(body.reminderTime || "");
      if (reminderTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) {
        fail("Choose a valid reminder time.");
      }
      const reminderAt = fields.dueDate && reminderTime
        ? (() => {
          const [year, month, day] = fields.dueDate!.split("-").map(Number);
          const [hours, minutes] = reminderTime.split(":").map(Number);
          return new Date(
            Date.UTC(year, month - 1, day, hours, minutes) +
              Number(body.tzOffset || 0) * 60000,
          ).toISOString();
        })()
        : null;
      const { data: task, error } = await db.from("tasks").insert({
        user_id: userId,
        title: fields.title,
        description: String(body.description || "").trim(),
        category: String(body.category || "Personal"),
        due_date: fields.dueDate,
        priority: fields.priority,
        visibility: sharedWith.length ? "friends" : fields.visibility,
        target_minutes: fields.targetMinutes,
        shared_with: sharedWith,
        repeat,
        reminder_time: reminderTime,
        reminder_at: reminderAt,
        tz_offset: body.tzOffset ?? null,
      }).select(TASK_COLUMNS).single();
      if (error) throw error;
      if (repeat !== "none" && fields.dueDate) {
        const { error: seriesError } = await db.from("tasks").update({
          series_id: task.id,
        }).eq("id", task.id);
        if (seriesError) {
          await db.from("tasks").delete().eq("id", task.id).eq("user_id", userId);
          throw seriesError;
        }
        task.series_id = task.id;
      }
      if (groupIds.length) {
        const links = groupIds.map((circle_id) => ({
          circle_id,
          task_id: task.id,
          shared_by: userId,
        }));
        const { error: linkError } = await db.from("circle_tasks").insert(
          links,
        );
        if (linkError) {
          // Avoid leaving a task that appears created but is not attached to its Circle.
          await db.from("tasks").delete().eq("id", task.id).eq("user_id", userId);
          throw linkError;
        }
      }
      if (repeat !== "none" && fields.dueDate) {
        await ensureRecurringWindow(body.tzOffset);
      }
      if (sharedWith.length || fields.visibility === "friends") {
        // Activity is secondary; a feed-write failure must not make the client retry
        // an already-created task and accidentally create a duplicate.
        await db.from("activities").insert({
          user_id: userId,
          task_id: task.id,
          type: "created",
        });
      }
      return response(201, await taskWithGroups(task));
    }
    const taskRoute = pathname.match(
      /^\/tasks\/([^/]+)(?:\/(complete|start|stop))?$/,
    );
    if (taskRoute) {
      const [, taskId, action] = taskRoute;
      const { data: task, error } = await db.from("tasks").select(TASK_RECORD_COLUMNS).eq(
        "id",
        taskId,
      ).eq("user_id", userId).maybeSingle();
      if (error) throw error;
      if (!task) fail("That task could not be found.", 404);
      if (method === "DELETE" && !action) {
        if (task.assignment_id) {
          fail(
            "This task was assigned by your circle owner, so it can't be deleted.",
          );
        }
        const seriesId = task.series_id ||
          (task.repeat !== "none" ? task.id : null);
        if (seriesId) {
          const { error: stopSeriesError } = await db.from("tasks")
            .update({ repeat: "none" }).eq("user_id", userId)
            .or(`id.eq.${seriesId},series_id.eq.${seriesId}`);
          if (stopSeriesError) throw stopSeriesError;
          let remove = db.from("tasks").delete().eq("user_id", userId).eq(
            "series_id",
            seriesId,
          ).eq("done", false);
          if (task.due_date) remove = remove.gte("due_date", task.due_date);
          const { error: occurrencesError } = await remove.neq("id", task.id);
          if (occurrencesError) throw occurrencesError;
        }
        const { error: removeError } = await db.from("tasks").delete().eq(
          "id",
          taskId,
        ).eq("user_id", userId);
        if (removeError) throw removeError;
        return response(200, { ok: true });
      }
      if (method === "PATCH" && !action) {
        if (task.assignment_id) {
          const fields = validTaskFields();
          const groupIds: string[] = [
            ...new Set<string>(
              (Array.isArray(body.groupIds) ? body.groupIds : []).map(String),
            ),
          ];
          const { data: links } = await db.from("circle_tasks").select(
            "circle_id",
          ).eq("task_id", task.id);
          const currentGroups = (links || []).map((link) => link.circle_id);
          const unchanged = fields.title === task.title &&
            String(body.description || "").trim() ===
              (task.description || "") &&
            String(body.category || "Personal") === task.category &&
            fields.priority === task.priority &&
            fields.visibility === task.visibility &&
            fields.targetMinutes === task.target_minutes &&
            String(body.repeat || "none") === task.repeat &&
            String(body.reminderTime || "") === task.reminder_time &&
            groupIds.length === currentGroups.length &&
            groupIds.every((id, index) => id === currentGroups[index]);
          if (!unchanged) {
            fail(
              "This task was assigned by your circle owner, so its details can't be edited.",
            );
          }
          const movedFrom = [...(task.moved_from || [])];
          if (
            !task.done && task.due_date && fields.dueDate !== task.due_date &&
            !movedFrom.includes(task.due_date)
          ) movedFrom.push(task.due_date);
          const reminderAt = fields.dueDate && task.reminder_time
            ? (() => {
              const [year, month, day] = fields.dueDate!.split("-").map(Number);
              const [hours, minutes] = task.reminder_time.split(":").map(
                Number,
              );
              return new Date(
                Date.UTC(year, month - 1, day, hours, minutes) +
                  Number(body.tzOffset || 0) * 60000,
              ).toISOString();
            })()
            : null;
          const { data: updated, error: updateError } = await db.from("tasks")
            .update({
              due_date: fields.dueDate,
              moved_from: movedFrom,
              tz_offset: body.tzOffset ?? null,
              reminder_at: reminderAt,
            }).eq("id", task.id).eq("user_id", userId).select(TASK_COLUMNS).single();
          if (updateError) throw updateError;
          return response(200, await taskWithGroups(updated));
        }
        const fields = validTaskFields();
        const groupIds: string[] = [
          ...new Set<string>(
            (Array.isArray(body.groupIds) ? body.groupIds : []).map(String),
          ),
        ];
        for (const circleId of groupIds) await ensureCircleMember(circleId);
        const sharedWith = [
          ...new Set(
            (Array.isArray(body.sharedWith) ? body.sharedWith : []).map(String),
          ),
        ];
        for (const friendId of sharedWith) {
          const { data, error } = await db.from("friendships").select("user_id")
            .eq("user_id", userId).eq("friend_id", friendId).maybeSingle();
          if (error) throw error;
          if (!data) fail("Choose only people who are already your friends.");
        }
        const repeat = String(body.repeat || "none");
        const reminderTime = String(body.reminderTime || "");
        if (!validRepeat(repeat)) {
          fail("Choose a valid repeat option.");
        }
        if (reminderTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) {
          fail("Choose a valid reminder time.");
        }
        const restoreMovedFrom = body.restoreMovedFrom === true &&
          Array.isArray(body.movedFrom);
        const movedFrom = restoreMovedFrom
          ? [...new Set<string>(body.movedFrom.map(String).filter((date: string) =>
            /^\d{4}-\d{2}-\d{2}$/.test(date)
          ))]
          : [...(task.moved_from || [])];
        if (
          !restoreMovedFrom && !task.done && task.due_date &&
          fields.dueDate !== task.due_date && !movedFrom.includes(task.due_date)
        ) movedFrom.push(task.due_date);
        const reminderAt = fields.dueDate && reminderTime
          ? (() => {
            const [year, month, day] = fields.dueDate!.split("-").map(Number);
            const [hours, minutes] = reminderTime.split(":").map(Number);
            return new Date(
              Date.UTC(year, month - 1, day, hours, minutes) +
                Number(body.tzOffset || 0) * 60000,
            ).toISOString();
          })()
          : null;
        const { data: updated, error: updateError } = await db.from("tasks")
          .update({
            title: fields.title,
            description: String(body.description || "").trim(),
            category: String(body.category || "Personal"),
            due_date: fields.dueDate,
            priority: fields.priority,
            visibility: sharedWith.length ? "friends" : fields.visibility,
            target_minutes: fields.targetMinutes,
            shared_with: sharedWith,
            repeat,
            reminder_time: reminderTime,
            reminder_at: reminderAt,
            tz_offset: body.tzOffset ?? null,
            moved_from: movedFrom,
          }).eq("id", taskId).eq("user_id", userId).select(TASK_COLUMNS).single();
        if (updateError) throw updateError;
        const seriesId = task.series_id ||
          ((task.repeat !== "none" || repeat !== "none") ? task.id : null);
        if (seriesId) {
          const { error: rootError } = await db.from("tasks").update({
            repeat,
            ...(repeat !== "none" && fields.dueDate
              ? { series_id: seriesId }
              : {}),
          }).eq("id", seriesId);
          if (rootError) throw rootError;
          if (repeat === "none") {
            let remove = db.from("tasks").delete().eq("user_id", userId).eq(
              "series_id",
              seriesId,
            ).eq("done", false);
            if (fields.dueDate) remove = remove.gte("due_date", fields.dueDate);
            const { error } = await remove.neq("id", taskId);
            if (error) throw error;
            const { error: clearSeriesError } = await db.from("tasks").update({
              series_id: null,
            }).eq("id", taskId);
            if (clearSeriesError) throw clearSeriesError;
          } else if (fields.dueDate) updated.series_id = seriesId;
          // "This and future tasks": copy the wording and settings to the
          // upcoming, unfinished copies. Dates and finished tasks are left alone.
          if (body.applyTo === "future" && repeat !== "none" && task.due_date) {
            const { error: futureError } = await db.from("tasks").update({
              title: fields.title,
              description: String(body.description || "").trim(),
              category: String(body.category || "Personal"),
              priority: fields.priority,
              target_minutes: fields.targetMinutes,
              reminder_time: reminderTime,
            }).eq("user_id", userId).eq("series_id", seriesId).eq("done", false)
              .gt("due_date", task.due_date).neq("id", taskId);
            if (futureError) throw futureError;
          }
        }
        const { error: unlinkError } = await db.from("circle_tasks").delete()
          .eq("task_id", taskId).eq("shared_by", userId);
        if (unlinkError) throw unlinkError;
        if (groupIds.length) {
          const { error: linkError } = await db.from("circle_tasks").insert(
            groupIds.map((circle_id) => ({
              circle_id,
              task_id: taskId,
              shared_by: userId,
            })),
          );
          if (linkError) throw linkError;
        }
        if (task.challenge_id) {
          const { data: challenge, error: challengeError } = await db.from(
            "challenges",
          ).select("circle_id").eq("id", task.challenge_id).maybeSingle();
          if (challengeError) throw challengeError;
          if (challenge) {
            const shareEnabled = groupIds.includes(String(challenge.circle_id));
            const { error: preferenceError } = await db.from(
              "challenge_members",
            ).update({ share_tasks_to_circle: shareEnabled })
              .eq("challenge_id", task.challenge_id).eq("user_id", userId);
            if (preferenceError) throw preferenceError;
            if (shareEnabled) {
              const { data: challengeTasks, error: taskListError } = await db
                .from("tasks").select("id").eq("challenge_id", task.challenge_id)
                .eq("user_id", userId);
              if (taskListError) throw taskListError;
              if (challengeTasks?.length) {
                const { error: shareError } = await db.from("circle_tasks")
                  .upsert(
                    challengeTasks.map((row: ApiRow) => ({
                      circle_id: challenge.circle_id,
                      task_id: row.id,
                      shared_by: userId,
                    })),
                    { onConflict: "circle_id,task_id", ignoreDuplicates: true },
                  );
                if (shareError) throw shareError;
              }
            }
          }
        }
        if (repeat !== "none" && fields.dueDate && seriesId) {
          const dueDate = nextRecurringDate(fields.dueDate, repeat);
          const localToday = new Date(
            Date.now() - Number(body.tzOffset || 0) * 60000,
          ).toISOString().slice(0, 10);
          const horizonDate = new Date(`${localToday}T00:00:00Z`);
          horizonDate.setUTCDate(horizonDate.getUTCDate() + 3);
          const horizon = horizonDate.toISOString().slice(0, 10);
          if (dueDate <= horizon) {
            const { data: exists, error: existsError } = await db.from("tasks")
              .select("id").eq("series_id", seriesId).eq("due_date", dueDate)
              .limit(1);
            if (existsError) throw existsError;
            if (!exists?.length) {
              const reminderAt = updated.reminder_time
                ? (() => {
                  const [hours, minutes] = String(updated.reminder_time)
                    .split(":").map(Number);
                  const [year, month, day] = dueDate.split("-").map(Number);
                  return new Date(Date.UTC(year, month - 1, day, hours, minutes) +
                    Number(body.tzOffset || 0) * 60000).toISOString();
                })()
                : null;
              const { data: occurrence, error: occurrenceError } = await db
                .from("tasks").insert({
                user_id: userId,
                title: updated.title,
                description: updated.description,
                category: updated.category,
                due_date: dueDate,
                priority: updated.priority,
                visibility: updated.visibility,
                target_minutes: updated.target_minutes,
                shared_with: updated.shared_with,
                repeat,
                reminder_time: updated.reminder_time,
                reminder_at: reminderAt,
                tz_offset: body.tzOffset ?? null,
                series_id: seriesId,
              }).select("id").single();
              if (occurrenceError && occurrenceError.code !== "23505") {
                throw occurrenceError;
              }
              if (occurrence && groupIds.length) {
                const { error: occurrenceLinksError } = await db.from(
                  "circle_tasks",
                ).insert(groupIds.map((circle_id) => ({
                  circle_id,
                  task_id: occurrence.id,
                  shared_by: userId,
                })));
                if (occurrenceLinksError) throw occurrenceLinksError;
              }
            }
          }
        }
        return response(200, await taskWithGroups(updated));
      }
      if (method === "POST" && action) {
        const now = Date.now();
        if (action === "start") {
          if (task.done) fail("Reopen this task before starting its timer.");
          const { data: running, error: listError } = await db.from("tasks")
            .select("id,elapsed_seconds,timer_started_at").eq("user_id", userId)
            .not("timer_started_at", "is", null);
          if (listError) throw listError;
          for (const item of running || []) {
            if (item.id !== task.id) {
              const elapsed = Math.max(
                0,
                Math.floor((now - Date.parse(item.timer_started_at)) / 1000),
              );
              const { error: pauseError } = await db.from("tasks").update({
                elapsed_seconds: item.elapsed_seconds + elapsed,
                timer_started_at: null,
              }).eq("id", item.id);
              if (pauseError) throw pauseError;
            }
          }
          if (!task.timer_started_at) {
            const { data: updated, error: updateError } = await db.from("tasks")
              .update({ timer_started_at: new Date(now).toISOString() }).eq(
                "id",
                task.id,
              ).select(TASK_COLUMNS).single();
            if (updateError) throw updateError;
            return response(200, await taskWithGroups(updated));
          }
        } else if (action === "stop") {
          if (task.timer_started_at) {
            const elapsed = Math.max(
              0,
              Math.floor((now - Date.parse(task.timer_started_at)) / 1000),
            );
            const { data: updated, error: updateError } = await db.from("tasks")
              .update({
                elapsed_seconds: task.elapsed_seconds + elapsed,
                timer_started_at: null,
              }).eq("id", task.id).select(TASK_COLUMNS).single();
            if (updateError) throw updateError;
            return response(200, await taskWithGroups(updated));
          }
        } else {
          const done = Boolean(body.done);
          const completionTzOffset = body.tzOffset == null
            ? Number(task.tz_offset || 0)
            : Number(body.tzOffset);
          if (
            done &&
            (!Number.isInteger(completionTzOffset) ||
              Math.abs(completionTzOffset) > 840)
          ) fail("Choose a valid timezone.");
          const completedLocalHour = done
            ? new Date(now - completionTzOffset * 60000).getUTCHours()
            : null;
          const elapsed = task.timer_started_at
            ? Math.max(
              0,
              Math.floor((now - Date.parse(task.timer_started_at)) / 1000),
            )
            : 0;
          const { data: updated, error: updateError } = await db.from("tasks")
            .update({
              done,
              completed_at: done ? new Date(now).toISOString() : null,
              completed_local_hour: completedLocalHour,
              elapsed_seconds: task.elapsed_seconds + elapsed,
              timer_started_at: null,
            }).eq("id", task.id).select(TASK_COLUMNS).single();
          if (updateError) throw updateError;
          let challengeCompleted = false;
          let challengeTitle = "";
          if (done && !task.done && task.challenge_id) {
            const [{ data: challenge, error: challengeError }, {
              data: membership,
              error: membershipError,
            }] = await Promise.all([
              db.from("challenges").select(
                "id,title,starts_on,days,daily_tasks",
              ).eq("id", task.challenge_id).maybeSingle(),
              db.from("challenge_members").select(
                "joined_at,completed_at",
              ).eq("challenge_id", task.challenge_id).eq(
                "user_id",
                userId,
              ).maybeSingle(),
            ]);
            if (challengeError) throw challengeError;
            if (membershipError) throw membershipError;
            const dailyTasks = Array.isArray(challenge?.daily_tasks)
              ? challenge.daily_tasks as string[]
              : [];
            const challengeDays = Number(challenge?.days);
            if (
              challenge &&
              membership &&
              !membership.completed_at &&
              dailyTasks.length &&
              challengeDays > 0
            ) {
              const dayMs = 86400000;
              const localDay = (timestamp: number) =>
                new Date(timestamp - completionTzOffset * 60000)
                  .toISOString().slice(0, 10);
              const startsAt = Date.parse(`${challenge.starts_on}T00:00:00Z`);
              const joinedAt = Date.parse(`${localDay(Date.parse(membership.joined_at))}T00:00:00Z`);
              const firstDay = Math.max(
                0,
                Math.ceil((joinedAt - startsAt) / dayMs),
              );
              if (firstDay < challengeDays) {
                const firstDate = new Date(startsAt + firstDay * dayMs)
                  .toISOString().slice(0, 10);
                const afterLastDate = new Date(startsAt + challengeDays * dayMs)
                  .toISOString().slice(0, 10);
                const { data: challengeTasks, error: challengeTasksError } =
                  await db.from("tasks").select("due_date,done").eq(
                    "user_id",
                    userId,
                  ).eq("challenge_id", task.challenge_id)
                    .gte("due_date", firstDate).lt("due_date", afterLastDate);
                if (challengeTasksError) throw challengeTasksError;
                const completedByDay = new Map<string, number>();
                for (const challengeTask of challengeTasks || []) {
                  if (challengeTask.done) {
                    const dueDate = String(challengeTask.due_date);
                    completedByDay.set(
                      dueDate,
                      (completedByDay.get(dueDate) || 0) + 1,
                    );
                  }
                }
                challengeCompleted = Array.from(
                  { length: challengeDays - firstDay },
                  (_, index) => {
                    const dueDate = new Date(startsAt + (firstDay + index) * dayMs)
                      .toISOString().slice(0, 10);
                    return (completedByDay.get(dueDate) || 0) >= dailyTasks.length;
                  },
                ).every(Boolean);
                if (challengeCompleted) {
                  const { data: completion, error: completionError } = await db
                    .from("challenge_members").update({
                      completed_at: new Date(now).toISOString(),
                    }).eq("challenge_id", task.challenge_id).eq(
                      "user_id",
                      userId,
                    ).is("completed_at", null).select("completed_at")
                    .maybeSingle();
                  if (completionError) throw completionError;
                  challengeCompleted = Boolean(completion);
                  challengeTitle = String(challenge.title);
                  if (challengeCompleted) {
                    runInBackground((async () => {
                      const { data: preferences, error: preferencesError } =
                        await db.from("notification_preferences").select(
                          "challenge_completions",
                        ).eq("user_id", userId).maybeSingle();
                      if (preferencesError) throw preferencesError;
                      if (preferences?.challenge_completions === false) return;
                      await notifyPush([userId], {
                        title: "Challenge complete",
                        body: `${challenge.title}: you completed every daily task.`,
                        tag: `challenge-complete-${challenge.id}`,
                        kind: "challenge-complete",
                        challengeId: String(challenge.id),
                      });
                    })());
                  }
                }
              }
            }
          }
          if (done && !task.done) {
            const { error: activityError } = await db.from("activities").insert(
              { user_id: userId, task_id: task.id, type: "completed" },
            );
            if (activityError) throw activityError;
          }
          return response(200, {
            ...await taskWithGroups(updated),
            ...(challengeCompleted
              ? { challengeCompleted: true, challengeTitle }
              : {}),
          });
        }
        return response(200, await taskWithGroups(task));
      }
    }
    const assignmentDelete = pathname.match(/^\/assignments\/([^/]+)$/);
    if (assignmentDelete && method === "DELETE") {
      const { data: assignment, error } = await db.from("assignments").select(
        "id,circle_id",
      ).eq("id", assignmentDelete[1]).maybeSingle();
      if (error) throw error;
      if (!assignment) fail("That assignment could not be found.", 404);
      const role = await ensureCircleMember(assignment.circle_id);
      if (role.role !== "owner" && role.role !== "admin") {
        fail("Only circle admins can remove assignments.", 403);
      }
      const { error: taskError } = await db.from("tasks").delete().eq(
        "assignment_id",
        assignment.id,
      );
      if (taskError) throw taskError;
      const { error: deleteError } = await db.from("assignments").delete().eq(
        "id",
        assignment.id,
      );
      if (deleteError) throw deleteError;
      return response(200, { ok: true });
    }

    if (method === "GET" && pathname === "/groups") {
      // Use select("*") here because some existing Kinda databases were
      // created before the current schema migration. Explicit projections can
      // make PostgREST reject the whole /groups request when a legacy table is
      // missing a newer optional column.
      const { data: memberRows, error } = await db.from("circle_members")
        .select("*").eq("user_id", userId);
      if (error) throw error;
      const ownMemberships = (memberRows || []) as Array<{ circle_id: string }>;
      const circleIds = [...new Set(ownMemberships.map((row) => row.circle_id))];
      if (!circleIds.length) return response(200, []);
      const [circlesResult, membersResult, linksResult] = await Promise.all([
        db.from("circles").select("*").in("id", circleIds),
        db.from("circle_members").select("*").in(
          "circle_id",
          circleIds,
        ),
        selectIn(db, "circle_tasks", "*", "circle_id", circleIds),
      ]);
      if (circlesResult.error) throw circlesResult.error;
      if (membersResult.error) throw membersResult.error;
      if (linksResult.error) throw linksResult.error;
      type CircleRow = { id: string; name: string; owner_id: string };
      type CircleMemberRow = { circle_id: string; user_id: string; role: string };
      type CircleTaskLink = { circle_id: string; task_id: string; shared_by: string };
      type CountTaskRow = { id: string; user_id: string; done: boolean };
      type CircleProfileRow = { id: string; name?: string; avatar?: string };
      const circleRows = (circlesResult.data || []) as CircleRow[];
      const allMembers = (membersResult.data || []) as CircleMemberRow[];
      const links = (linksResult.data || []) as CircleTaskLink[];
      const taskIds = [...new Set(links.map((row) => row.task_id))];
      const profileIds = [...new Set(allMembers.map((row) => row.user_id))];
      const [tasksResult, profilesResult] = await Promise.all([
        taskIds.length
          ? selectIn(db, "tasks", "id,user_id,done", "id", taskIds)
          : Promise.resolve({ data: [], error: null }),
        profileIds.length
          ? db.from("profiles").select("*").in("id", profileIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (tasksResult.error) throw tasksResult.error;
      if (profilesResult.error) throw profilesResult.error;
      const taskRows = (tasksResult.data || []) as CountTaskRow[];
      const profileRows = (profilesResult.data || []) as CircleProfileRow[];
      const tasksById = new Map<string, CountTaskRow>();
      for (const task of taskRows) tasksById.set(task.id, task);
      const profilesById = new Map<string, CircleProfileRow>();
      for (const profile of profileRows) profilesById.set(profile.id, profile);
      const membersByCircle = new Map<string, CircleMemberRow[]>();
      for (const member of allMembers) {
        const members = membersByCircle.get(member.circle_id) || [];
        members.push(member);
        membersByCircle.set(member.circle_id, members);
      }
      const linksByCircle = new Map<string, CircleTaskLink[]>();
      for (const link of links) {
        const circleLinks = linksByCircle.get(link.circle_id) || [];
        circleLinks.push(link);
        linksByCircle.set(link.circle_id, circleLinks);
      }
      const groups = circleRows.map((circle) => {
        const circleMembers = membersByCircle.get(circle.id) || [];
        const circleLinks = linksByCircle.get(circle.id) || [];
        const tasksByMember = new Map<string, CountTaskRow[]>();
        const circleTaskRows: CountTaskRow[] = [];
        for (const link of circleLinks) {
          const task = tasksById.get(link.task_id);
          if (!task) continue;
          const memberTasks = tasksByMember.get(link.shared_by) || [];
          memberTasks.push(task);
          tasksByMember.set(link.shared_by, memberTasks);
          circleTaskRows.push(task);
        }
        const membersMapped = circleMembers.map((member) => {
          const profile = profilesById.get(member.user_id);
          const personTasks = tasksByMember.get(member.user_id) || [];
          return {
            id: member.user_id,
            name: profile?.name || "Member",
            avatar: profile?.avatar || "",
            role: member.user_id === circle.owner_id ? "owner" : member.role,
            taskCount: personTasks.length,
            doneCount: personTasks.filter((task) => task.done).length,
          };
        });
        return {
          id: circle.id,
          name: circle.name,
          ownerId: circle.owner_id,
          myRole: membersMapped.find((member) => member.id === userId)?.role ||
            "member",
          members: membersMapped,
          memberCount: membersMapped.length,
          memberNames: membersMapped.map((member) => member.name).join(", "),
          taskCount: circleTaskRows.length,
          doneCount: circleTaskRows.filter((task) => task.done).length,
        };
      });
      return response(200, groups);
    }
    if (method === "POST" && pathname === "/groups") {
      const name = String(body.name || "").trim();
      if (name.length < 2 || name.length > 48) {
        fail("Circle names must be between 2 and 48 characters.");
      }
      const { data: circle, error } = await db.from("circles").insert({
        name,
        owner_id: userId,
      }).select("id,name,owner_id,created_at").single();
      if (error) throw error;
      const { error: memberError } = await db.from("circle_members").insert({
        circle_id: circle.id,
        user_id: userId,
        role: "owner",
      });
      if (memberError) throw memberError;
      const nameFromUser = String(user?.user_metadata?.name || "Member");
      return response(201, {
        id: circle.id,
        name,
        ownerId: userId,
        myRole: "owner",
        members: [{
          id: userId,
          name: nameFromUser,
          taskCount: 0,
          doneCount: 0,
          role: "owner",
        }],
        memberCount: 1,
        memberNames: nameFromUser,
        taskCount: 0,
        doneCount: 0,
      });
    }
    if (publicInvite) {
      const token = pathname.split("/").at(-1)!;
      const { data: invite, error } = await db.from("invites").select(
        "circle_id,expires_at",
      ).eq("token", token).maybeSingle();
      if (error) throw error;
      if (
        !invite ||
        (invite.expires_at && Date.parse(invite.expires_at) <= Date.now())
      ) fail("That circle invite link is invalid or has expired.", 404);
      const { data: circle, error: circleError } = await db.from("circles")
        .select("id,name").eq("id", invite.circle_id).single();
      if (circleError) throw circleError;
      return response(200, { id: circle.id, name: circle.name });
    }
    const joinInvite = pathname.match(
      /^\/invites\/([A-Za-z0-9_-]{32,})\/join$/,
    );
    if (joinInvite && method === "POST") {
      const { data: invite, error } = await db.from("invites").select(
        "circle_id,expires_at",
      ).eq("token", joinInvite[1]).maybeSingle();
      if (error) throw error;
      if (
        !invite ||
        (invite.expires_at && Date.parse(invite.expires_at) <= Date.now())
      ) fail("That circle invite link is invalid or has expired.", 404);
      const { error: memberError } = await db.from("circle_members").upsert({
        circle_id: invite.circle_id,
        user_id: userId,
        role: "member",
      }, { onConflict: "circle_id,user_id", ignoreDuplicates: true });
      if (memberError) throw memberError;
      const { data: circle, error: circleError } = await db.from("circles")
        .select("id,name").eq("id", invite.circle_id).single();
      if (circleError) throw circleError;
      return response(200, { id: circle.id, name: circle.name });
    }
    const memberAdmin = pathname.match(
      /^\/groups\/([^/]+)\/members\/([^/]+)\/admin$/,
    );
    if (memberAdmin && method === "POST") {
      const [, circleId, targetUserId] = memberAdmin;
      const { data: circle } = await db.from("circles").select("owner_id").eq(
        "id",
        circleId,
      ).maybeSingle();
      if (!circle || circle.owner_id !== userId) {
        fail("Only the circle owner can change admins.", 403);
      }
      if (targetUserId === userId) {
        fail("The owner already has every permission.");
      }
      const { data: target } = await db.from("circle_members").select("user_id")
        .eq("circle_id", circleId).eq("user_id", targetUserId).maybeSingle();
      if (!target) fail("That person is not in this circle.");
      const role = body.admin ? "admin" : "member";
      const { error } = await db.from("circle_members").update({ role }).eq(
        "circle_id",
        circleId,
      ).eq("user_id", targetUserId);
      if (error) throw error;
      return response(200, { ok: true, role });
    }
    const memberDelete = pathname.match(
      /^\/groups\/([^/]+)\/members\/([^/]+)$/,
    );
    if (memberDelete && method === "DELETE") {
      const [, circleId, targetUserId] = memberDelete;
      const { data: actor } = await db.from("circle_members").select("role").eq(
        "circle_id",
        circleId,
      ).eq("user_id", userId).maybeSingle();
      if (!actor || (actor.role !== "owner" && actor.role !== "admin")) {
        fail("Only the circle owner or an admin can do that.", 403);
      }
      if (targetUserId === userId) {
        fail("Use Leave to remove yourself from a circle.");
      }
      const [{ data: circle }, { data: target }] = await Promise.all([
        db.from("circles").select("owner_id").eq("id", circleId).maybeSingle(),
        db.from("circle_members").select("role").eq("circle_id", circleId).eq(
          "user_id",
          targetUserId,
        ).maybeSingle(),
      ]);
      if (!target || !circle || circle.owner_id === targetUserId) {
        fail("The circle owner cannot be removed.", 400);
      }
      if (actor.role === "admin" && target.role === "admin") {
        fail("Only the owner can remove an admin.", 403);
      }
      await removeCircleMemberData(circleId, targetUserId);
      return response(200, { ok: true });
    }
    const circleRoute = pathname.match(
      /^\/groups\/([^/]+)\/(goals|messages|members|invite|leave|recap|weekly|assignments|typing|challenge)(?:\/([^/]+))?$/,
    );
    if (circleRoute) {
      const [, circleId, feature, suffix] = circleRoute;
      await ensureCircleMember(circleId);
      if (feature === "challenge") {
        const requestedTzOffset = Number(query.tz ?? 0);
        const tzOffset = Number.isFinite(requestedTzOffset) &&
            Math.abs(requestedTzOffset) <= 840
          ? requestedTzOffset
          : 0;
        const todayKey = new Date(Date.now() - tzOffset * 60_000)
          .toISOString().slice(0, 10);
        const dayDiff = (from: string, to: string) =>
          Math.round(
            (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
              86400000,
          );
        const loadChallenge = async (challengeId = "") => {
          let request = db.from("challenges").select("*")
            .eq("circle_id", circleId);
          if (challengeId) request = request.eq("id", challengeId);
          else request = request.order("starts_on", { ascending: false }).limit(1);
          const { data, error } = await request.maybeSingle();
          if (error) throw error;
          return data as ApiRow | null;
        };
        const loadChallenges = async () => {
          const { data, error } = await db.from("challenges").select("*")
            .eq("circle_id", circleId).order("starts_on", { ascending: false })
            .limit(30);
          if (error) throw error;
          const visible = (data || []).filter((challenge: ApiRow) => {
            const day = dayDiff(String(challenge.starts_on), todayKey) + 1;
            const days = Number(challenge.days);
            return day <= days || day <= days + 7;
          });
          return Promise.all(visible.map(async (challenge: ApiRow) => {
            if (await isJoined(String(challenge.id))) {
              await ensureTasks(challenge, userId);
            }
            return await describe(challenge);
          }));
        };
        const isJoined = async (challengeId: string) => {
          const { data, error } = await db.from("challenge_members")
            .select("user_id").eq("challenge_id", challengeId)
            .eq("user_id", userId).maybeSingle();
          if (error) throw error;
          return Boolean(data);
        };
        // Today's tasks for one member, created once and only if missing.
        const ensureTasks = async (challenge: ApiRow, forUser: string) => {
          const day = dayDiff(String(challenge.starts_on), todayKey) + 1;
          if (day < 1 || day > Number(challenge.days)) return;
          const { data: have, error } = await db.from("tasks").select("title")
            .eq("user_id", forUser).eq("challenge_id", challenge.id)
            .eq("due_date", todayKey);
          if (error) throw error;
          const titles = new Set((have || []).map((row: ApiRow) => String(row.title)));
          const missing = (challenge.daily_tasks as string[]).filter((title) =>
            !titles.has(title)
          );
          if (missing.length) {
            const { error: insertError } = await db.from("tasks").insert(
              missing.map((title) => ({
                user_id: forUser,
                title,
                category: "Personal",
                due_date: todayKey,
                challenge_id: challenge.id,
              })),
            );
            if (insertError) throw insertError;
          }
          const { data: sharing, error: sharingError } = await db.from(
            "challenge_members",
          ).select("share_tasks_to_circle").eq("challenge_id", challenge.id)
            .eq("user_id", forUser).maybeSingle();
          if (sharingError) throw sharingError;
          if (sharing?.share_tasks_to_circle) {
            const { data: dailyRows, error: dailyError } = await db.from("tasks")
              .select("id").eq("user_id", forUser)
              .eq("challenge_id", challenge.id).eq("due_date", todayKey);
            if (dailyError) throw dailyError;
            if (dailyRows?.length) {
              const { error: linkError } = await db.from("circle_tasks").upsert(
                dailyRows.map((row: ApiRow) => ({
                  circle_id: challenge.circle_id,
                  task_id: row.id,
                  shared_by: forUser,
                })),
                { onConflict: "circle_id,task_id", ignoreDuplicates: true },
              );
              if (linkError) throw linkError;
            }
          }
        };
        const describe = async (challenge: ApiRow | null) => {
          if (!challenge) return null;
          const days = Number(challenge.days);
          const day = dayDiff(String(challenge.starts_on), todayKey) + 1;
          const status = day < 1 ? "upcoming" : day > days ? "ended" : "active";
          if (status === "ended" && day > days + 7) return null;
          const [membersResult, joinedResult] = await Promise.all([
            db.from("circle_members").select("user_id").eq("circle_id", circleId),
            db.from("challenge_members").select(
              "user_id,joined_at,completed_at",
            ).eq(
              "challenge_id",
              challenge.id,
            ),
          ]);
          if (membersResult.error) throw membersResult.error;
          if (joinedResult.error) throw joinedResult.error;
          const joinedIds = new Set(
            (joinedResult.data || []).map((row: ApiRow) => String(row.user_id)),
          );
          const membershipByUser = new Map(
            (joinedResult.data || []).map((row: ApiRow) => [
              String(row.user_id),
              row,
            ]),
          );
          const userIds = (membersResult.data || []).map((row: ApiRow) =>
            String(row.user_id)
          );
          const perDay = (challenge.daily_tasks as string[]).length;
          const loadChallengeRows = async () => {
            const rows: ApiRow[] = [];
            for (let from = 0;; from += 1000) {
              const { data: page, error: pageError } = await db.from("tasks")
                .select("user_id,due_date,done").eq("challenge_id", challenge.id)
                .order("id", { ascending: true })
                .range(from, from + 999);
              if (pageError) throw pageError;
              rows.push(...(page || []));
              if (!page || page.length < 1000 || from >= 9000) break;
            }
            return rows;
          };
          const loadTodayRows = async () => {
            const rows: ApiRow[] = [];
            for (let from = 0;; from += 1000) {
              const { data: page, error: pageError } = await db.from("tasks")
                .select("id,user_id,title,done").eq("challenge_id", challenge.id)
                .eq("due_date", todayKey).order("created_at", { ascending: true })
                .range(from, from + 999);
              if (pageError) throw pageError;
              rows.push(...(page || []));
              if (!page || page.length < 1000) break;
            }
            return rows;
          };
          const [profilesResult, challengeRows, todayTaskRows, myRoleResult] =
            await Promise.all([
              db.from("profiles").select("id,name,avatar").in("id", userIds),
              loadChallengeRows(),
              loadTodayRows(),
              db.from("circle_members").select("role").eq("circle_id", circleId)
                .eq("user_id", userId).maybeSingle(),
            ]);
          if (profilesResult.error) throw profilesResult.error;
          const profiles = profilesResult.data;
          const myRole = myRoleResult.data;
          const tasksByMember = new Map<string, ApiRow[]>();
          for (const task of todayTaskRows) {
            const id = String(task.user_id);
            const rows = tasksByMember.get(id) || [];
            rows.push(task);
            tasksByMember.set(id, rows);
          }
          const doneBy = new Map<string, number>();
          const goalBy = new Map<string, number>();
          const completedByChallengeDay = new Map<string, number>();
          const todayBy = new Map<string, number>();
          const startTime = Date.parse(`${challenge.starts_on}T00:00:00Z`);
          const memberStartDays = new Map<string, number>();
          for (const id of joinedIds) {
            const membership = membershipByUser.get(id) as ApiRow | undefined;
            if (!membership) continue;
            const joinedOn = new Date(
              Date.parse(membership.joined_at) - tzOffset * 60_000,
            ).toISOString().slice(0, 10);
            const firstDay = Math.max(
              0,
              Math.min(
                days,
                Math.ceil(
                  (Date.parse(`${joinedOn}T00:00:00Z`) - startTime) /
                    86400000,
                ),
              ),
            );
            memberStartDays.set(id, firstDay);
            goalBy.set(id, (days - firstDay) * perDay);
          }
          for (const row of challengeRows) {
            const id = String(row.user_id);
            const dueDate = String(row.due_date);
            if (row.done) {
              const dayKey = `${id}:${dueDate}`;
              completedByChallengeDay.set(
                dayKey,
                (completedByChallengeDay.get(dayKey) || 0) + 1,
              );
              if (dueDate === todayKey) {
                todayBy.set(id, (todayBy.get(id) || 0) + 1);
              }
            }
          }
          const challengeCompletedByMember = new Set<string>();
          for (const [id, firstDay] of memberStartDays) {
            if (firstDay >= days) continue;
            let memberDone = 0;
            const completedEveryDay = Array.from(
              { length: days - firstDay },
              (_, index) => {
                const dueDate = new Date(
                  startTime + (firstDay + index) * 86400000,
                ).toISOString().slice(0, 10);
                const dayDone = completedByChallengeDay.get(`${id}:${dueDate}`) || 0;
                memberDone += Math.min(perDay, dayDone);
                return dayDone >= perDay;
              },
            ).every(Boolean);
            doneBy.set(id, memberDone);
            const membership = membershipByUser.get(id) as ApiRow | undefined;
            if (completedEveryDay || membership?.completed_at) {
              challengeCompletedByMember.add(id);
            }
          }
          const mine = tasksByMember.get(userId) || [];
          const goal = [...goalBy.values()].reduce((sum, value) => sum + value, 0);
          const totalDone = [...doneBy.values()].reduce((sum, value) => sum + value, 0);
          const names = new Map(
            (profiles || []).map((row: ApiRow) => [String(row.id), row]),
          );
          return {
            id: challenge.id,
            title: challenge.title,
            intro: challenge.intro,
            startsOn: challenge.starts_on,
            days,
            dailyTasks: challenge.daily_tasks,
            perDay,
            status,
            dayNumber: Math.min(Math.max(day, 0), days),
            joined: joinedIds.has(userId),
            completed: challengeCompletedByMember.has(userId),
            canDelete: challenge.created_by === userId || myRole?.role === "owner",
            totalDone,
            goal: Math.max(goal, 1),
            members: userIds.filter((id) => joinedIds.has(id)).map((id) => {
              const profile = names.get(id) as ApiRow | undefined;
              return {
                id,
                name: profile?.name || "Member",
                avatar: profile?.avatar || "",
                isYou: id === userId,
                done: doneBy.get(id) || 0,
                goal: goalBy.get(id) || 0,
                completed: challengeCompletedByMember.has(id),
                todayDone: todayBy.get(id) || 0,
                todayTasks: tasksByMember.get(id) || [],
              };
            }),
            todayTasks: mine || [],
          };
        };
        const requireManager = async () => {
          const { data: role, error: roleError } = await db.from("circle_members")
            .select("role").eq("circle_id", circleId).eq("user_id", userId)
            .single();
          if (roleError) throw roleError;
          if (role.role !== "owner" && role.role !== "admin") {
            fail("Only the circle owner or an admin can do that.", 403);
          }
        };
        if (method === "GET" && !suffix) {
          const challenges = await loadChallenges();
          return response(200, { challenges, challenge: challenges[0] || null });
        }
        if (method === "POST" && !suffix) {
          await requireManager();
          const title = String(body.title || "").trim().slice(0, 60);
          if (!title) fail("Give the challenge a name.");
          const intro = String(body.intro || "").trim().slice(0, 500);
          if (intro.length < 10) {
            fail("Add a short intro so people know what it is about.");
          }
          const days = Math.round(Number(body.days));
          if (!(days >= 3 && days <= 60)) fail("Pick between 3 and 60 days.");
          const tasks = (Array.isArray(body.tasks) ? body.tasks : [])
            .map((item: unknown) => String(item).trim().slice(0, 80))
            .filter(Boolean).slice(0, 8);
          if (!tasks.length) fail("Add at least one daily task.");
          const { data: created, error: createError } = await db.from("challenges")
            .insert({
              circle_id: circleId,
              created_by: userId,
              title,
              intro,
              starts_on: todayKey,
              days,
              daily_tasks: tasks,
            }).select("*").single();
          if (createError) throw createError;
            const createdChallenge = created as ApiRow;
          await db.from("challenge_members").insert({
              challenge_id: createdChallenge.id,
            user_id: userId,
          });
            await ensureTasks(createdChallenge, userId);
            return response(201, { challenge: await describe(createdChallenge) });
        }
        if (method === "POST" && suffix === "join") {
          const challenge = await loadChallenge(String(query.challengeId || ""));
          if (!challenge) fail("There is no challenge to join.", 404);
          const { error: joinError } = await db.from("challenge_members").upsert({
            challenge_id: challenge!.id,
            user_id: userId,
          });
          if (joinError) throw joinError;
          await ensureTasks(challenge!, userId);
          return response(200, { challenge: await describe(challenge) });
        }
        if (method === "DELETE" && !suffix) {
          const challenge = await loadChallenge(String(query.challengeId || ""));
          if (!challenge) fail("There is no challenge to delete.", 404);
          const { data: roleRow } = await db.from("circle_members").select("role")
            .eq("circle_id", circleId).eq("user_id", userId).maybeSingle();
          if (challenge!.created_by !== userId && roleRow?.role !== "owner") {
            fail("Only the person who started this challenge can delete it.", 403);
          }
          // Remove what is still to do. Finished tasks and past days stay as
          // normal tasks, so nobody's history (or streak) changes.
          await db.from("tasks").delete().eq("challenge_id", challenge!.id)
            .eq("done", false).gte("due_date", todayKey);
          const { error: deleteError } = await db.from("challenges").delete().eq(
            "id",
            challenge!.id,
          );
          if (deleteError) throw deleteError;
          return response(200, { challenge: null, removedId: challenge!.id });
        }
        if (method === "POST" && suffix === "leave") {
          const challenge = await loadChallenge(String(query.challengeId || ""));
          if (!challenge) fail("There is no challenge to leave.", 404);
          await db.from("challenge_members").delete().eq(
            "challenge_id",
            challenge!.id,
          ).eq("user_id", userId);
          await db.from("tasks").delete().eq("user_id", userId).eq(
            "challenge_id",
            challenge!.id,
          ).eq("done", false).gte("due_date", todayKey);
          return response(200, { challenge: await describe(challenge) });
        }
        fail("Not found.", 404);
      }
      if (feature === "members" && method === "POST" && !suffix) {
        const { data: role, error: roleError } = await db.from("circle_members")
          .select("role").eq("circle_id", circleId).eq("user_id", userId)
          .single();
        if (roleError) throw roleError;
        if (role.role !== "owner" && role.role !== "admin") {
          fail("Only the circle owner or an admin can do that.", 403);
        }
        const friendId = String(body.userId || "");
        const { data: friendship, error: friendError } = await db.from(
          "friendships",
        ).select("user_id").eq("user_id", userId).eq("friend_id", friendId)
          .maybeSingle();
        if (friendError) throw friendError;
        if (!friendship) {
          fail("Add this person as a friend before inviting them to a circle.");
        }
        const { error: insertError } = await db.from("circle_members").insert({
          circle_id: circleId,
          user_id: friendId,
          role: "member",
        });
        if (insertError?.code === "23505") {
          fail("That person is already in this circle.");
        }
        if (insertError) throw insertError;
        const { data: profile, error: profileError } = await db.from("profiles")
          .select("id,name").eq("id", friendId).single();
        if (profileError) throw profileError;
        return response(201, { id: profile.id, name: profile.name });
      }
      if (feature === "invite" && method === "POST" && suffix === "revoke") {
        const { data: role, error: roleError } = await db.from("circle_members")
          .select("role").eq("circle_id", circleId).eq("user_id", userId)
          .single();
        if (roleError) throw roleError;
        if (role.role !== "owner" && role.role !== "admin") {
          fail("Only the circle owner or an admin can do that.", 403);
        }
        const { error } = await db.from("invites").delete().eq(
          "circle_id",
          circleId,
        );
        if (error) throw error;
        return response(200, { ok: true });
      }
      if (feature === "invite" && method === "POST" && !suffix) {
        const { data: role, error: roleError } = await db.from("circle_members")
          .select("role").eq("circle_id", circleId).eq("user_id", userId)
          .single();
        if (roleError) throw roleError;
        if (role.role !== "owner" && role.role !== "admin") {
          fail("Only the circle owner or an admin can do that.", 403);
        }
        const token = `${crypto.randomUUID().replaceAll("-", "")}${
          crypto.randomUUID().replaceAll("-", "")
        }`;
        const { data: invite, error } = await db.from("invites").upsert({
          circle_id: circleId,
          token,
          created_by: userId,
          expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        }, { onConflict: "circle_id" }).select("token").single();
        if (error) throw error;
        const { data: circle } = await db.from("circles").select("name").eq(
          "id",
          circleId,
        ).single();
        return response(201, {
          token: invite.token,
          circleName: circle?.name || "your circle",
        });
      }
      if (feature === "leave" && method === "POST") {
        const { data: circle, error: circleError } = await db.from("circles")
          .select("owner_id").eq("id", circleId).single();
        if (circleError) throw circleError;
        await removeCircleMemberData(circleId, userId);
        const { data: remaining, error: remainingError } = await db.from(
          "circle_members",
        ).select("user_id,role,joined_at").eq("circle_id", circleId).order(
          "joined_at",
          { ascending: true },
        );
        if (remainingError) throw remainingError;
        if (!remaining?.length) {
          const { error: deleteCircleError } = await db.from("circles").delete()
            .eq("id", circleId);
          if (deleteCircleError) throw deleteCircleError;
        } else if (circle.owner_id === userId) {
          const next = remaining.find((row) => row.role === "admin") ||
            remaining[0];
          const { error: transferError } = await db.from("circles").update({
            owner_id: next.user_id,
          }).eq("id", circleId);
          if (transferError) throw transferError;
          if (next.role === "admin") {
            const { error } = await db.from("circle_members").update({
              role: "member",
            }).eq("circle_id", circleId).eq("user_id", next.user_id);
            if (error) throw error;
          }
        }
        return response(200, { ok: true });
      }
      if (feature === "typing" && method === "POST") {
        const { error } = await db.from("typing").upsert({
          circle_id: circleId,
          user_id: userId,
          updated_at: new Date().toISOString(),
        }, { onConflict: "circle_id,user_id" });
        if (error) throw error;
        return response(200, { ok: true });
      }
      if (feature === "typing" && method === "GET") {
        const { data: rows, error } = await db.from("typing").select(
          "user_id,updated_at",
        ).eq("circle_id", circleId).neq("user_id", userId).gte(
          "updated_at",
          new Date(Date.now() - 15000).toISOString(),
        );
        if (error) throw error;
        const ids = (rows || []).map((row) => row.user_id);
        const { data: profiles } = ids.length
          ? await db.from("profiles").select("id,name").in("id", ids)
          : { data: [] };
        return response(
          200,
          (rows || []).map((row) => ({
            userId: row.user_id,
            name: profiles?.find((person) => person.id === row.user_id)?.name ||
              "Someone",
            updatedAt: Date.parse(row.updated_at),
          })),
        );
      }
      if (feature === "assignments" && method === "GET") {
        const { data: actor } = await db.from("circle_members").select("role")
          .eq("circle_id", circleId).eq("user_id", userId).maybeSingle();
        const canManage = actor?.role === "owner" || actor?.role === "admin";
        const { data: rows, error } = await db.from("assignments").select(
          "id,circle_id,created_by,title,description,category,due_date,priority,target_minutes,created_at",
        )
          .eq("circle_id", circleId).order("created_at", { ascending: false })
          .limit(30);
        if (error) throw error;
        const result = [];
        // One paged query for every assignment instead of one query each.
        const taskRows: Array<{ assignment_id: string; user_id: string; done: boolean }> = [];
        const assignmentIds = (rows || []).map((row) => row.id);
        for (let from = 0; assignmentIds.length; from += 1000) {
          const { data: page, error: pageError } = await db.from("tasks")
            .select("assignment_id,user_id,done").in("assignment_id", assignmentIds)
            .order("id", { ascending: true }).range(from, from + 999);
          if (pageError) throw pageError;
          taskRows.push(...(page || []));
          if (!page || page.length < 1000) break;
        }
        for (const row of rows || []) {
          const tasks = taskRows.filter((task) => task.assignment_id === row.id);
          const mine = tasks?.find((task) => task.user_id === userId);
          if (!canManage && !mine) continue;
          const [{ data: creator }, { data: profiles }] = await Promise.all([
            row.created_by
              ? db.from("profiles").select("name").eq("id", row.created_by)
                .maybeSingle()
              : Promise.resolve({ data: null }),
            canManage && tasks?.length
              ? db.from("profiles").select("id,name,avatar").in(
                "id",
                tasks.map((task) => task.user_id),
              )
              : Promise.resolve({ data: [] }),
          ]);
          result.push({
            id: row.id,
            title: row.title,
            description: row.description,
            category: row.category,
            dueDate: row.due_date,
            priority: row.priority,
            createdAt: row.created_at,
            createdByName: creator?.name || "Owner",
            total: tasks?.length || 0,
            doneCount: tasks?.filter((task) => task.done).length || 0,
            members: canManage
              ? (tasks || []).map((task) => ({
                id: task.user_id,
                name: profiles?.find((person) =>
                  person.id === task.user_id
                )?.name || "Member",
                avatar: profiles?.find((person) =>
                  person.id === task.user_id
                )?.avatar || "",
                done: task.done,
              }))
              : [],
            mineDone: mine ? mine.done : null,
          });
        }
        return response(200, result);
      }
      if (feature === "assignments" && method === "POST") {
        const { data: actor } = await db.from("circle_members").select("role")
          .eq("circle_id", circleId).eq("user_id", userId).maybeSingle();
        if (!actor || !["owner", "admin"].includes(actor.role)) {
          fail("Only circle admins can assign tasks.", 403);
        }
        const title = String(body.title || "").trim();
        const description = String(body.description || "").trim();
        const priority = String(body.priority || "normal");
        const targetMinutes = Number(body.targetMinutes || 25);
        if (
          !title || title.length > 120 || description.length > 2000 ||
          !["low", "normal", "high"].includes(priority) ||
          !Number.isInteger(targetMinutes) || targetMinutes < 1 ||
          targetMinutes > 1440
        ) fail("Check the assignment details and try again.");
        const { data: members, error: membersError } = await db.from(
          "circle_members",
        ).select("user_id").eq("circle_id", circleId);
        if (membersError) throw membersError;
        let assignees = (members || []).filter((row) =>
          body.includeSelf || row.user_id !== userId
        );
        if (Array.isArray(body.assigneeIds) && body.assigneeIds.length) {
          const wanted = new Set(body.assigneeIds.map(String));
          assignees = (members || []).filter((row) => wanted.has(row.user_id));
          if (assignees.length !== wanted.size) {
            fail("Choose people who are in this circle.");
          }
        }
        if (!assignees.length) {
          fail("Invite someone to your circle before assigning tasks.");
        }
        const { data: circle } = await db.from("circles").select("name").eq(
          "id",
          circleId,
        ).single();
        const { data: profile } = await db.from("profiles").select("name").eq(
          "id",
          userId,
        ).maybeSingle();
        const dueDate = body.dueDate || null;
        const { data: assignment, error } = await db.from("assignments").insert(
          {
            circle_id: circleId,
            created_by: userId,
            title,
            description,
            category: String(body.category || "Personal"),
            due_date: dueDate,
            priority,
            target_minutes: targetMinutes,
          },
        ).select("id").single();
        if (error) throw error;
        for (const member of assignees) {
          const { data: task, error: taskError } = await db.from("tasks")
            .insert({
              user_id: member.user_id,
              title,
              description,
              category: String(body.category || "Personal"),
              due_date: dueDate,
              priority,
              target_minutes: targetMinutes,
              assignment_id: assignment.id,
              assigned_by_name: profile?.name || "Member",
            }).select("id").single();
          if (taskError) throw taskError;
          const { error: linkError } = await db.from("circle_tasks").insert({
            circle_id: circleId,
            task_id: task.id,
            shared_by: member.user_id,
          });
          if (linkError) throw linkError;
        }
        await Promise.all(
          assignees.filter((member) => member.user_id !== userId).map(
            (member) =>
              notifyPush([member.user_id], {
                title: `${
                  profile?.name || "A circle member"
                } assigned a task in ${circle?.name || "your circle"}`,
                body: title,
                tag: `assign-${assignment.id}`,
              }),
          ),
        );
        return response(201, {
          id: assignment.id,
          assigned: assignees.length,
          circleName: circle?.name || "Circle",
        });
      }
      if (feature === "recap" && method === "GET") {
        const since = new Date(Date.now() - 7 * 86400000).toISOString();
        const [{ data: members }, { data: links }] = await Promise.all([
          db.from("circle_members").select("user_id").eq("circle_id", circleId),
          db.from("circle_tasks").select("task_id").eq("circle_id", circleId),
        ]);
        const taskIds = (links || []).map((row) => row.task_id);
        const [{ data: profiles }, { data: activities }] = await Promise.all([
          members?.length
            ? db.from("profiles").select("id,name,avatar").in(
              "id",
              members.map((row) => row.user_id),
            )
            : Promise.resolve({ data: [] }),
          taskIds.length
            ? selectIn(
              db,
              "activities",
              "user_id,task_id",
              "task_id",
              taskIds,
              (query) => query.eq("type", "completed").gte("created_at", since).order("id"),
            )
            : Promise.resolve({ data: [] }),
        ]);
        const people = (members || []).map((row) => ({
          id: row.user_id,
          name: profiles?.find((p) => p.id === row.user_id)?.name || "Member",
          avatar: profiles?.find((p) => p.id === row.user_id)?.avatar || "",
          completed: (activities || []).filter((a) =>
            a.user_id === row.user_id
          ).length,
        })).sort((a, b) =>
          b.completed - a.completed || a.name.localeCompare(b.name)
        );
        const total = people.reduce((sum, person) => sum + person.completed, 0);
        return response(200, {
          total,
          top: total ? people[0] : null,
          members: people,
        });
      }
      if (feature === "weekly" && method === "GET") {
        const role = await ensureCircleMember(circleId);
        if (role.role !== "owner" && role.role !== "admin") {
          fail("Only circle admins can view the weekly report.", 403);
        }
        const weekStart = String(query.week || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
          fail("Choose a valid week.");
        }
        const keys = Array.from({ length: 7 }, (_, i) => {
          const date = new Date(`${weekStart}T00:00:00Z`);
          date.setUTCDate(date.getUTCDate() + i);
          return date.toISOString().slice(0, 10);
        });
        const [{ data: circle }, { data: members }, { data: links }] =
          await Promise.all([
            db.from("circles").select("name").eq("id", circleId).single(),
            db.from("circle_members").select("user_id").eq(
              "circle_id",
              circleId,
            ),
            db.from("circle_tasks").select("task_id").eq("circle_id", circleId),
          ]);
        const userIds = (members || []).map((row) => row.user_id);
        const taskIds = [...new Set((links || []).map((row) => row.task_id))];
        const [{ data: profiles }, { data: tasks }] = await Promise.all([
          userIds.length
            ? db.from("profiles").select("id,name,avatar").in("id", userIds)
            : Promise.resolve({ data: [] }),
          taskIds.length
            ? selectIn(
              db,
              "tasks",
              "id,user_id,title,category,due_date,created_at,done,moved_from",
              "id",
              taskIds,
            )
            : Promise.resolve({ data: [] }),
        ]);
        const people = new Map(userIds.map((id) => {
          const profile = profiles?.find((item) => item.id === id);
          return [id, {
            id,
            name: profile?.name || "Member",
            avatar: profile?.avatar || "",
            done: 0,
            open: 0,
            moved: 0,
            days: keys.map((key) => ({ key, done: 0, open: 0 })),
          }];
        }));
        const rows = [];
        for (const task of tasks || []) {
          const person = people.get(task.user_id);
          if (!person) continue;
          const day = task.due_date ||
            new Date(
              Date.parse(task.created_at) - Number(query.tz || 0) * 60000,
            ).toISOString().slice(0, 10);
          const entries = [
            ...(task.moved_from || []).filter((from: string) => from !== day)
              .map((from: string) => ({
                day: from,
                status: "moved",
                movedTo: day,
              })),
            { day, status: task.done ? "done" : "open", movedTo: null },
          ];
          for (const entry of entries) {
            const ix = keys.indexOf(entry.day);
            if (ix < 0) continue;
            if (entry.status === "done") {
              person.done++;
              person.days[ix].done++;
            } else {
              person.open++;
              person.days[ix].open++;
              if (entry.status === "moved") person.moved++;
            }
            if (rows.length < 600) {
              rows.push({
                member: person.name,
                memberId: person.id,
                title: task.title,
                category: task.category,
                day: entry.day,
                status: entry.status,
                movedTo: entry.movedTo,
              });
            }
          }
        }
        const reportMembers = [...people.values()].map((person) => {
          const total = person.done + person.open;
          return {
            ...person,
            total,
            completion: total ? Math.round(person.done / total * 100) : 0,
          };
        }).sort((a, b) =>
          b.completion - a.completion || b.done - a.done ||
          a.name.localeCompare(b.name)
        );
        const done = reportMembers.reduce(
          (sum, person) => sum + person.done,
          0,
        );
        const open = reportMembers.reduce(
          (sum, person) => sum + person.open,
          0,
        );
        return response(200, {
          circleName: circle?.name || "Circle",
          weekStart,
          members: reportMembers,
          rows,
          totals: {
            done,
            open,
            total: done + open,
            completion: done + open
              ? Math.round(done / (done + open) * 100)
              : 0,
          },
        });
      }
      if (feature === "typing" && method === "POST") {
        const { error } = await db.from("typing").upsert({
          circle_id: circleId,
          user_id: userId,
          updated_at: new Date().toISOString(),
        }, { onConflict: "circle_id,user_id" });
        if (error) throw error;
        return response(200, { ok: true });
      }
      if (feature === "typing" && method === "GET") {
        const { data: rows, error } = await db.from("typing").select(
          "user_id,updated_at",
        ).eq("circle_id", circleId).neq("user_id", userId).gte(
          "updated_at",
          new Date(Date.now() - 15000).toISOString(),
        );
        if (error) throw error;
        const ids = (rows || []).map((row) => row.user_id);
        const { data: profiles } = ids.length
          ? await db.from("profiles").select("id,name").in("id", ids)
          : { data: [] };
        return response(
          200,
          (rows || []).map((row) => ({
            userId: row.user_id,
            name: profiles?.find((person) => person.id === row.user_id)?.name ||
              "Someone",
            updatedAt: Date.parse(row.updated_at),
          })),
        );
      }
      if (method === "GET" && feature === "goals") {
        // Pick tasks by their due date, not by when they were shared. Repeating
        // tasks are created several days ahead, so their links are newer than
        // today's, and a "newest links" cap pushed today's tasks out of the list.
        const linkCutoff = new Date(Date.now() - 45 * 86400000).toISOString();
        const linkRows: Array<{ task_id: string }> = [];
        for (let from = 0;; from += 1000) {
          const { data: page, error: pageError } = await db.from("circle_tasks")
            .select("task_id").eq("circle_id", circleId)
            .gte("created_at", linkCutoff).order("task_id", { ascending: true })
            .range(from, from + 999);
          if (pageError) throw pageError;
          linkRows.push(...(page || []));
          if (!page || page.length < 1000 || from >= 9000) break;
        }
        const linksResult = { data: linkRows, error: null };
        const membersResult = await db.from("circle_members").select("user_id")
          .eq("circle_id", circleId);
        if (membersResult.error) throw membersResult.error;
        // The circle screen only shows today, so only today and its neighbours
        // are sent. Sending every shared task for the next week and the last
        // week (hundreds of rows, every minute) used up the free data allowance.
        const dueSince = new Date(Date.now() - 86400000).toISOString()
          .slice(0, 10);
        const dueUntil = new Date(Date.now() + 86400000).toISOString()
          .slice(0, 10);
        type GoalLinkRow = { task_id: string };
        type GoalMemberRow = { user_id: string };
        type GoalTaskRow = {
          id: string;
          user_id: string;
          title: string;
          category: string;
          due_date: string | null;
          created_at: string;
          done: boolean;
        };
        type GoalProfileRow = { id: string; name?: string };
        const links = (linksResult.data || []) as GoalLinkRow[];
        const taskIds = (links || []).map((row) => row.task_id);
        if (!taskIds.length) return response(200, []);
        const members = (membersResult.data || []) as GoalMemberRow[];
        const memberIds = [...new Set(members.map((row) => row.user_id))];
        const [tasksResult, profilesResult] = await Promise.all([
          selectIn(
            db,
            "tasks",
            "id,user_id,title,category,due_date,created_at,done",
            "id",
            taskIds,
            (query) =>
              query.or(
                `and(due_date.gte.${dueSince},due_date.lte.${dueUntil}),due_date.is.null`,
              )
                .order("created_at", { ascending: false }).order("id"),
          ).then((result) => ({
            ...result,
            data: result.data.sort((a, b) =>
              String(b.created_at).localeCompare(String(a.created_at))
            ),
          })),
          memberIds.length
            ? db.from("profiles").select("id,name").in("id", memberIds)
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (tasksResult.error) throw tasksResult.error;
        if (profilesResult.error) throw profilesResult.error;
        const tasks = (tasksResult.data || []) as GoalTaskRow[];
        const profiles = (profilesResult.data || []) as GoalProfileRow[];
        return response(
          200,
          (tasks || []).map((task) => ({
            id: task.id,
            ownerId: task.user_id,
            ownerName: profiles?.find((person) =>
              person.id === task.user_id
            )?.name || "Member",
            title: task.title,
            category: task.category,
            dueDate: task.due_date,
            createdAt: Date.parse(task.created_at),
            done: task.done,
          })),
        );
      }
      if (feature === "messages" && method === "GET") {
        const requestQuery = db.from("messages").select(
          "id,sender_id,content,reply_to,mentions,edited_at,created_at",
        ).eq(
          "circle_id",
          circleId,
        ).order("created_at", { ascending: false }).limit(100);
        const { data: messages, error } = await requestQuery;
        if (error) throw error;
        let visibleMessages = (messages || []).reverse();
        if (query.after) {
          const index = visibleMessages.findIndex((row) =>
            row.id === query.after
          );
          visibleMessages = index >= 0
            ? visibleMessages.slice(index + 1)
            : visibleMessages.slice(-1);
        } else visibleMessages = visibleMessages.slice(-60);
        const senderIds = [
          ...new Set(visibleMessages.map((row) => row.sender_id)),
        ];
        const { data: profiles, error: profileError } = senderIds.length
          ? await db.from("profiles").select("id,name,avatar").in(
            "id",
            senderIds,
          )
          : { data: [], error: null };
        if (profileError) throw profileError;
        return response(
          200,
          visibleMessages.map((row) => ({
            id: row.id,
            senderId: row.sender_id,
            senderName: profiles?.find((item) =>
              item.id === row.sender_id
            )?.name || "Member",
            senderAvatar: profiles?.find((item) =>
              item.id === row.sender_id
            )?.avatar || "",
            content: row.content,
            replyTo: row.reply_to,
            mentions: row.mentions,
            edited: Boolean(row.edited_at),
            createdAt: new Date(row.created_at).toISOString(),
          })),
        );
      }
      if (feature === "messages" && method === "POST") {
        const content = String(body.content || "").trim();
        if (!content || content.length > 1000) {
          fail("Messages need to be between 1 and 1,000 characters.");
        }
        const { data: members, error: membersError } = await db.from(
          "circle_members",
        ).select("user_id").eq("circle_id", circleId);
        if (membersError) throw membersError;
        const memberIds = new Set((members || []).map((row) => row.user_id));
        const mentions: string[] = [
          ...new Set<string>(
            (Array.isArray(body.mentions) ? body.mentions : []).map(String),
          ),
        ].filter((id) => memberIds.has(id));
        const { data: message, error } = await db.from("messages").insert({
          circle_id: circleId,
          sender_id: userId,
          content,
          reply_to: body.replyTo || null,
          mentions,
        }).select("id,sender_id,content,reply_to,mentions,edited_at,created_at").single();
        if (error) throw error;
        const [{ data: profile }, { data: circle }] = await Promise.all([
          db.from("profiles").select("name,avatar").eq("id", userId)
            .maybeSingle(),
          db.from("circles").select("name").eq("id", circleId).maybeSingle(),
        ]);
        await notifyPush(
          (members || []).map((row) => row.user_id).filter((id) =>
            id !== userId && !mentions.includes(id)
          ),
          {
            title: `${profile?.name || "Member"} · ${circle?.name || "Circle"}`,
            body: content.slice(0, 120),
            tag: `chat-${circleId}`,
          },
        );
        await Promise.all(
          mentions.map((id) =>
            notifyPush([id], {
              title: `${profile?.name || "Member"} mentioned you in ${
                circle?.name || "a circle"
              }`,
              body: content.slice(0, 120),
              tag: `mention-${circleId}`,
            })
          ),
        );
        return response(201, {
          id: message.id,
          senderId: userId,
          senderName: profile?.name || "Member",
          senderAvatar: profile?.avatar || "",
          content,
          replyTo: message.reply_to,
          mentions: message.mentions,
          editedAt: null,
          createdAt: Date.parse(message.created_at),
        });
      }
    }

    if (method === "GET" && pathname === "/friends") {
      const { data: rows, error } = await db.from("friendships").select(
        "friend_id",
      ).eq("user_id", userId);
      if (error) throw error;
      const ids = (rows || []).map((row) => row.friend_id);
      if (!ids.length) return response(200, []);
      const { data: profiles, error: profileError } = await db.from("profiles")
        .select("id,name,username,email,bio,avatar").in("id", ids).order("name");
      if (profileError) throw profileError;
      return response(
        200,
        (profiles || []).map((row) => ({
          id: row.id,
          name: row.name,
          username: row.username,
          email: row.email,
          bio: row.bio,
          avatar: row.avatar,
        })),
      );
    }
    if (method === "GET" && pathname === "/friends/search") {
      const search = String(query.q || "").trim().replace(/^@/, "").slice(0, 80);
      if (search.length < 2) return response(200, []);
      const normalizedSearch = search.toLowerCase();
      const [exactUsername, usernameMatches, nameMatches] = await Promise.all([
        db.from("profiles").select("id,name,username,bio,avatar")
          .neq("id", userId).ilike("username", normalizedSearch).limit(1),
        db.from("profiles").select("id,name,username,bio,avatar")
          .neq("id", userId).ilike("username", `%${search}%`)
          .order("username", { ascending: true }).limit(50),
        db.from("profiles").select("id,name,username,bio,avatar")
          .neq("id", userId).ilike("name", `%${search}%`)
          .order("name", { ascending: true }).limit(50),
      ]);
      if (exactUsername.error) throw exactUsername.error;
      if (nameMatches.error) throw nameMatches.error;
      if (usernameMatches.error) throw usernameMatches.error;
      const byId = new Map();
      [...(exactUsername.data || []), ...(usernameMatches.data || []), ...(nameMatches.data || [])]
        .forEach((row) => byId.set(row.id, row));
      const profiles = [...byId.values()]
        .sort((left, right) => {
          const leftUsername = String(left.username || "").toLowerCase();
          const rightUsername = String(right.username || "").toLowerCase();
          const leftRank = leftUsername === normalizedSearch ? 0 : leftUsername.startsWith(normalizedSearch) ? 1 : 2;
          const rightRank = rightUsername === normalizedSearch ? 0 : rightUsername.startsWith(normalizedSearch) ? 1 : 2;
          return leftRank - rightRank || String(left.name || "").localeCompare(String(right.name || ""));
        })
        .slice(0, 50);
      const { data: relations, error: friendsError } = await db.from(
        "friendships",
      ).select("friend_id").eq("user_id", userId);
      if (friendsError) throw friendsError;
      const friendIds = new Set((relations || []).map((row) => row.friend_id));
      const { data: requests, error: requestError } = await db.from("friend_requests")
        .select("from_user_id,to_user_id,status")
        .or(`from_user_id.eq.${userId},to_user_id.eq.${userId}`)
        .eq("status", "pending");
      if (requestError) throw requestError;
      const requestByPerson = new Map((requests || []).map((row) => [
        row.from_user_id === userId ? row.to_user_id : row.from_user_id,
        row.from_user_id === userId ? "sent" : "received",
      ]));
      return response(
        200,
        (profiles || []).map((row) => ({
          id: row.id,
          name: row.name,
          username: row.username,
          bio: row.bio,
          avatar: row.avatar,
          isFriend: friendIds.has(row.id),
          requestStatus: requestByPerson.get(row.id) || null,
        })),
      );
    }
    if (method === "GET" && pathname === "/friend-requests") {
      const { data, error } = await db.from("friend_requests").select(
        "id,from_user_id,to_user_id,status,created_at",
      ).or(`from_user_id.eq.${userId},to_user_id.eq.${userId}`)
        .eq("status", "pending").order("created_at", { ascending: false });
      if (error) throw error;
      const otherIds = [...new Set((data || []).map((row) =>
        row.from_user_id === userId ? row.to_user_id : row.from_user_id
      ))];
      const { data: profiles, error: profileError } = otherIds.length
        ? await db.from("profiles").select("id,name,username,avatar")
          .in("id", otherIds)
        : { data: [], error: null };
      if (profileError) throw profileError;
      const profileById = new Map((profiles || []).map((row) => [row.id, row]));
      return response(200, (data || []).map((row) => ({
        id: row.id,
        direction: row.from_user_id === userId ? "sent" : "received",
        person: profileById.get(row.from_user_id === userId ? row.to_user_id : row.from_user_id),
      })));
    }
    if (method === "POST" && pathname === "/friend-requests") {
      const targetId = String(body.friendId || "");
      if (!targetId || targetId === userId) fail("Choose someone else to connect with.");
      const { data: target, error: targetError } = await db.from("profiles")
        .select("id,name").eq("id", targetId).maybeSingle();
      if (targetError) throw targetError;
      if (!target) fail("That person could not be found.", 404);
      const { data: existingFriendship, error: friendshipError } = await db.from("friendships")
        .select("user_id").eq("user_id", userId).eq("friend_id", targetId).maybeSingle();
      if (friendshipError) throw friendshipError;
      if (existingFriendship) fail("You are already connected with this person.");
      const { data: prior, error: priorError } = await db.from("friend_requests")
        .select("id,status,from_user_id,to_user_id")
        .or(`and(from_user_id.eq.${userId},to_user_id.eq.${targetId}),and(from_user_id.eq.${targetId},to_user_id.eq.${userId})`)
        .eq("status", "pending").maybeSingle();
      if (priorError) throw priorError;
      if (prior?.from_user_id === targetId) {
        fail("They already sent you a request. Accept it from your incoming requests.");
      }
      if (prior) return response(200, { id: target.id, name: target.name, requestStatus: "sent" });
      const { error } = await db.from("friend_requests").upsert({
        from_user_id: userId,
        to_user_id: targetId,
        status: "pending",
        updated_at: new Date().toISOString(),
      }, { onConflict: "from_user_id,to_user_id" });
      if (error) throw error;
      return response(201, { id: target.id, name: target.name, requestStatus: "sent" });
    }
    const friendRequestAction = pathname.match(/^\/friend-requests\/([^/]+)$/);
    if (method === "PATCH" && friendRequestAction) {
      const requestId = friendRequestAction[1];
      const action = String(body.action || "");
      const { data: requestRow, error: requestError } = await db.from("friend_requests")
        .select("id,from_user_id,to_user_id,status")
        .eq("id", requestId).eq("status", "pending").maybeSingle();
      if (requestError) throw requestError;
      if (!requestRow) fail("This request is no longer available.", 404);
      if (action === "cancel" && requestRow.from_user_id === userId) {
        const { error } = await db.from("friend_requests").delete()
          .eq("id", requestId).eq("from_user_id", userId).eq("status", "pending");
        if (error) throw error;
        return response(200, { ok: true });
      }
      if (!["accept", "decline"].includes(action) || requestRow.to_user_id !== userId) {
        fail("You cannot update this request.", 403);
      }
      const status = action === "accept" ? "accepted" : "declined";
      const { data: updatedRows, error: updateError } = await db.from("friend_requests")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", requestId).eq("to_user_id", userId).eq("status", "pending")
        .select("id");
      if (updateError) throw updateError;
      if (!updatedRows?.length) fail("This request is no longer available.", 404);
      if (action === "accept") {
        const { error } = await db.from("friendships").upsert([
          { user_id: userId, friend_id: requestRow.from_user_id },
          { user_id: requestRow.from_user_id, friend_id: userId },
        ], { onConflict: "user_id,friend_id", ignoreDuplicates: true });
        if (error) throw error;
      }
      return response(200, { ok: true, status });
    }
    const friendProfile = pathname.match(/^\/friends\/([^/]+)\/profile$/);
    if (method === "GET" && friendProfile) {
      const friendId = friendProfile[1];
      const { data: friendship, error } = await db.from("friendships").select(
        "friend_id",
      ).eq("user_id", userId).eq("friend_id", friendId).maybeSingle();
      if (error) throw error;
      if (!friendship) fail("That profile isn't in your circle.", 404);
      const { data: profile, error: profileError } = await db.from("profiles")
        .select("id,name,bio,avatar").eq("id", friendId).single();
      if (profileError) throw profileError;
      const { data: tasks, error: tasksError } = await db.from("tasks").select(
        "title,category,due_date,done,priority,shared_with",
      ).eq("user_id", friendId).eq("visibility", "friends").order("done", {
        ascending: true,
      }).limit(30);
      if (tasksError) throw tasksError;
      const { count, error: countError } = await db.from("friendships").select(
        "friend_id",
        { count: "exact", head: true },
      ).eq("user_id", friendId);
      if (countError) throw countError;
      const [streakMemberships, goalMemberships, milestones, encouragements] = await Promise.all([
        db.from("friendship_streak_members").select("streak_id,user_id,status").in("user_id", [userId, friendId]),
        db.from("shared_goal_members").select("goal_id,user_id,contribution").in("user_id", [userId, friendId]),
        db.from("friendship_milestones").select("id,kind,subject_id,achieved_at").or(`and(user_one.eq.${userId},user_two.eq.${friendId}),and(user_one.eq.${friendId},user_two.eq.${userId})`).order("achieved_at", { ascending: false }).limit(30),
        db.from("encouragements").select("id,sender_id,recipient_id,kind,message,created_at").or(`and(sender_id.eq.${userId},recipient_id.eq.${friendId}),and(sender_id.eq.${friendId},recipient_id.eq.${userId})`).order("created_at", { ascending: false }).limit(20),
      ]);
      if (streakMemberships.error) throw streakMemberships.error;
      if (goalMemberships.error) throw goalMemberships.error;
      if (milestones.error) throw milestones.error;
      if (encouragements.error) throw encouragements.error;
      const sharedStreakIds = [...new Set((streakMemberships.data || []).map((row) => row.streak_id))];
      const sharedGoalIds = [...new Set((goalMemberships.data || []).map((row) => row.goal_id))];
      const [{ data: sharedStreaks, error: sharedStreakError }, { data: sharedGoals, error: sharedGoalError }] = await Promise.all([
        sharedStreakIds.length ? db.from("friendship_streaks").select("id,purpose,activity,status,starts_on,timezone,created_at").in("id", sharedStreakIds) : { data: [], error: null },
        sharedGoalIds.length ? db.from("shared_goals").select("id,title,description,target_value,current_value,unit,status,starts_on,due_on").in("id", sharedGoalIds) : { data: [], error: null },
      ]);
      if (sharedStreakError) throw sharedStreakError;
      if (sharedGoalError) throw sharedGoalError;
      return response(200, {
        ...profile,
        tasks: (tasks || []).filter((row) =>
          !row.shared_with?.length || row.shared_with.includes(userId)
        ).map((row) => ({
          title: row.title,
          category: row.category,
          dueDate: row.due_date,
          done: row.done,
          priority: row.priority,
        })),
        friendCount: count || 0,
        sharedStreaks: sharedStreaks || [],
        sharedGoals: sharedGoals || [],
        milestones: milestones.data || [],
        recentEncouragements: encouragements.data || [],
      });
    }

    if (method === "GET" && pathname === "/notification-preferences") {
      const { data, error } = await db.from("notification_preferences").select("direct_messages,friendship_streaks,shared_goals,encouragements,activity,challenge_completions").eq("user_id", userId).maybeSingle();
      if (error) throw error;
      return response(200, data || { direct_messages: true, friendship_streaks: true, shared_goals: true, encouragements: true, activity: true, challenge_completions: true });
    }
    if (method === "PATCH" && pathname === "/notification-preferences") {
      const allowed = ["direct_messages", "friendship_streaks", "shared_goals", "encouragements", "activity", "challenge_completions"];
      const values = Object.fromEntries(allowed.filter((key) => typeof body[key] === "boolean").map((key) => [key, body[key]]));
      const columns = "direct_messages,friendship_streaks,shared_goals,encouragements,activity,challenge_completions";
      const { data: current, error: currentError } = await db.from(
        "notification_preferences",
      ).select(columns).eq("user_id", userId).maybeSingle();
      if (currentError) throw currentError;
      const defaults = {
        direct_messages: true,
        friendship_streaks: true,
        shared_goals: true,
        encouragements: true,
        activity: true,
        challenge_completions: true,
      };
      const { data, error } = await db.from("notification_preferences").upsert({
        user_id: userId,
        ...defaults,
        ...(current || {}),
        ...values,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" }).select(columns).single();
      if (error) throw error;
      return response(200, data);
    }

    // Direct conversations are separate from circle chat. Every route checks
    // both conversation membership and accepted friendship on the server.
    const directConversationRoute = pathname.match(/^\/conversations\/([^/]+)$/);
    const directMessagesRoute = pathname.match(/^\/conversations\/([^/]+)\/messages$/);
    const directReadRoute = pathname.match(/^\/conversations\/([^/]+)\/read$/);

    async function acceptedFriend(friendId: string) {
      const { data, error } = await db.from("friendships").select("user_id")
        .eq("user_id", userId).eq("friend_id", friendId).maybeSingle();
      if (error) throw error;
      return Boolean(data);
    }

    async function directMember(conversationId: string) {
      const { data, error } = await db.from("direct_conversations")
        .select("id,participant_one,participant_two")
        .eq("id", conversationId).maybeSingle();
      if (error) throw error;
      if (!data || ![data.participant_one, data.participant_two].includes(userId)) {
        fail("You are not a member of this conversation.", 403);
      }
      const otherId = data.participant_one === userId ? data.participant_two : data.participant_one;
      if (!(await acceptedFriend(otherId))) fail("This conversation is unavailable because the friendship is no longer active.", 403);
      return data;
    }

    if (method === "GET" && pathname === "/inbox") {
      const { data: conversations, error } = await db.from("direct_conversations")
        .select("id,participant_one,participant_two,created_at,updated_at,last_message_at")
        .or(`participant_one.eq.${userId},participant_two.eq.${userId}`)
        .order("last_message_at", { ascending: false, nullsFirst: false });
      if (error) throw error;
      const conversationRows = conversations || [];
      const conversationIds = conversationRows.map((conversation) => conversation.id);
      const otherIds = [...new Set(conversationRows.map((conversation) =>
        conversation.participant_one === userId ? conversation.participant_two : conversation.participant_one
      ))];
      const [profilesResult, readsResult, messageResults] = await Promise.all([
        otherIds.length
          ? db.from("profiles").select("id,name,username,avatar").in("id", otherIds)
          : Promise.resolve({ data: [], error: null }),
        conversationIds.length
          ? db.from("direct_conversation_reads").select("conversation_id,read_at")
            .eq("user_id", userId).in("conversation_id", conversationIds)
          : Promise.resolve({ data: [], error: null }),
        Promise.all(conversationRows.map((conversation) =>
          db.from("direct_messages").select("id,content,sender_id,created_at,deleted_at,edited_at,message_type,streak_id")
            .eq("conversation_id", conversation.id).order("created_at", { ascending: false }).limit(1).maybeSingle()
        )),
      ]);
      if (profilesResult.error) throw profilesResult.error;
      if (readsResult.error) throw readsResult.error;
      for (const messageResult of messageResults) if (messageResult.error) throw messageResult.error;
      const profilesById = new Map((profilesResult.data || []).map((profile) => [profile.id, profile]));
      const readsByConversation = new Map((readsResult.data || []).map((read) => [read.conversation_id, read]));
      const rows = conversationRows.map((conversation, index) => {
        const otherId = conversation.participant_one === userId ? conversation.participant_two : conversation.participant_one;
        const profile = profilesById.get(otherId);
        const message = messageResults[index].data;
        const read = readsByConversation.get(conversation.id);
        return {
          id: conversation.id,
          createdAt: conversation.created_at,
          updatedAt: conversation.updated_at,
          lastMessageAt: conversation.last_message_at,
          unread: Boolean(message && message.sender_id !== userId &&
            (!read?.read_at || Date.parse(message.created_at) > Date.parse(read.read_at))),
          lastMessage: message ? {
            id: message.id,
            content: message.deleted_at ? "Message deleted" : message.content,
            senderId: message.sender_id,
            createdAt: message.created_at,
            type: message.message_type || "user",
            streakId: message.streak_id || null,
            edited: Boolean(message.edited_at),
            deleted: Boolean(message.deleted_at),
          } : null,
          person: profile || { id: otherId, name: "Kinda member", username: "", avatar: "" },
        };
      });
      return response(200, rows);
    }

    if (method === "POST" && pathname === "/conversations") {
      const friendId = String(body.friendId || "");
      if (!friendId || friendId === userId) fail("Choose a friend to message.");
      if (!(await acceptedFriend(friendId))) fail("You can only message accepted friends.", 403);
      const [participantOne, participantTwo] = [userId, friendId].sort();
      const { data: conversation, error } = await db.from("direct_conversations")
        .upsert({ participant_one: participantOne, participant_two: participantTwo },
          { onConflict: "participant_one,participant_two", ignoreDuplicates: false })
        .select("id,participant_one,participant_two,created_at,updated_at,last_message_at")
        .single();
      if (error) throw error;
      return response(200, conversation);
    }

    if (method === "GET" && directMessagesRoute) {
      const conversationId = directMessagesRoute[1];
      // Read the conversation row and message page together. The result remains
      // private until membership and friendship are verified below.
      const [conversationResult, messagesResult] = await Promise.all([
        db.from("direct_conversations")
          .select("id,participant_one,participant_two")
          .eq("id", conversationId).maybeSingle(),
        (() => {
          const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(query.limit || 40), 10) || 40));
          const before = String(query.before || "");
          const beforeId = String(query.beforeId || "");
          const validBefore = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(before) && Number.isFinite(Date.parse(before));
          let messageQuery = db.from("direct_messages")
            .select("id,conversation_id,sender_id,content,reply_to,edited_at,deleted_at,created_at,message_type,streak_id")
            .eq("conversation_id", conversationId);
          if (validBefore && beforeId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(beforeId)) {
            messageQuery = messageQuery.or(`created_at.lt.${before},and(created_at.eq.${before},id.lt.${beforeId})`);
          } else if (validBefore) {
            messageQuery = messageQuery.lt("created_at", before);
          }
          return messageQuery.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(pageSize);
        })(),
      ]);
      if (conversationResult.error) throw conversationResult.error;
      if (messagesResult.error) throw messagesResult.error;
      const conversation = conversationResult.data;
      if (!conversation || ![conversation.participant_one, conversation.participant_two].includes(userId)) {
        fail("You are not a member of this conversation.", 403);
      }
      const otherId = conversation.participant_one === userId
        ? conversation.participant_two
        : conversation.participant_one;
      const newestFirst = messagesResult.data || [];
      const senderIds = [...new Set(newestFirst.map((message) => message.sender_id))];
      const [{ data: friendship, error: friendshipError }, { data: profiles, error: profileError }, { data: reactions, error: reactionsError }] = await Promise.all([
        db.from("friendships").select("user_id")
          .eq("user_id", userId).eq("friend_id", otherId).maybeSingle(),
        senderIds.length
          ? db.from("profiles").select("id,name,avatar").in("id", senderIds)
          : Promise.resolve({ data: [], error: null }),
        newestFirst.length
          ? db.from("direct_message_reactions").select("message_id,user_id,emoji")
            .in("message_id", newestFirst.map((message) => message.id))
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (friendshipError) throw friendshipError;
      if (!friendship) fail("This conversation is unavailable because the friendship is no longer active.", 403);
      if (profileError) throw profileError;
      if (reactionsError) throw reactionsError;
      const profileById = new Map((profiles || []).map((profile) => [profile.id, profile]));
      const reactionsByMessage = new Map<string, Array<{ user_id: string; emoji: string }>>();
      for (const reaction of reactions || []) {
        const list = reactionsByMessage.get(reaction.message_id) || [];
        list.push(reaction);
        reactionsByMessage.set(reaction.message_id, list);
      }
      const chronological = newestFirst.reverse();
      const messageById = new Map(chronological.map((message) => [message.id, message]));
      return response(200, chronological.map((message) => {
        const repliedMessage = message.reply_to ? messageById.get(message.reply_to) : null;
        return ({
        id: message.id,
        conversationId: message.conversation_id,
        senderId: message.sender_id,
        senderName: profileById.get(message.sender_id)?.name || "Member",
        senderAvatar: profileById.get(message.sender_id)?.avatar || "",
        content: message.deleted_at ? "Message deleted" : message.content,
        replyTo: repliedMessage ? {
          id: repliedMessage.id,
          senderName: profileById.get(repliedMessage.sender_id)?.name || "Member",
          content: repliedMessage.deleted_at ? "Message deleted" : repliedMessage.content,
        } : message.reply_to ? {
          id: message.reply_to,
          senderName: "Earlier message",
          content: "This message is outside the loaded history.",
        } : null,
        edited: Boolean(message.edited_at),
        deleted: Boolean(message.deleted_at),
        type: message.message_type || "user",
        streakId: message.streak_id || null,
        reactions: reactionsByMessage.get(message.id) || [],
        createdAt: message.created_at,
        });
      }));
    }

    if (method === "POST" && directMessagesRoute) {
      const conversation = await directMember(directMessagesRoute[1]);
      const content = String(body.content || "").trim();
      if (!content || content.length > 2000) fail("Messages must be between 1 and 2,000 characters.");
      const { data: senderProfile } = await db.from("profiles").select("name,avatar").eq("id", userId).maybeSingle();
      const replyTo = body.replyTo ? String(body.replyTo) : null;
      if (replyTo) {
        const { data: reply, error: replyError } = await db.from("direct_messages")
          .select("id").eq("id", replyTo).eq("conversation_id", conversation.id).maybeSingle();
        if (replyError) throw replyError;
        if (!reply) fail("That reply is not part of this conversation.");
      }
      const now = new Date().toISOString();
      const { data: message, error } = await db.from("direct_messages").insert({
        conversation_id: conversation.id,
        sender_id: userId,
        content,
        reply_to: replyTo,
      }).select("id,conversation_id,sender_id,content,reply_to,created_at").single();
      if (error) throw error;
      const { error: conversationError } = await db.from("direct_conversations")
        .update({ updated_at: now, last_message_at: message.created_at })
        .eq("id", conversation.id);
      if (conversationError) throw conversationError;
      const recipientId = conversation.participant_one === userId
        ? conversation.participant_two
        : conversation.participant_one;
      runInBackground(notifyPush([recipientId], {
        title: "New Kinda message",
        body: content.slice(0, 120),
        tag: `direct-message-${conversation.id}`,
        kind: "direct-message",
      }));
      return response(201, {
        ...message,
        senderName: senderProfile?.name || "Member",
        senderAvatar: senderProfile?.avatar || "",
        edited: false,
        deleted: false,
        type: "user",
        streakId: null,
      });
    }

    if (method === "POST" && directReadRoute) {
      await directMember(directReadRoute[1]);
      const { error } = await db.from("direct_conversation_reads").upsert({
        conversation_id: directReadRoute[1],
        user_id: userId,
        read_at: new Date().toISOString(),
      }, { onConflict: "conversation_id,user_id" });
      if (error) throw error;
      return response(200, { ok: true });
    }

    const directMessageRoute = pathname.match(/^\/direct-messages\/([^/]+)$/);
    if (directMessageRoute && method === "PATCH") {
      const content = String(body.content || "").trim();
      if (!content || content.length > 2000) fail("Messages must be between 1 and 2,000 characters.");
      const { data: message, error } = await db.from("direct_messages").update({
        content,
        edited_at: new Date().toISOString(),
      }).eq("id", directMessageRoute[1]).eq("sender_id", userId).is("deleted_at", null)
        .select("id,conversation_id,sender_id,content,reply_to,edited_at,created_at").maybeSingle();
      if (error) throw error;
      if (!message) fail("You can only edit your own messages.", 403);
      await directMember(message.conversation_id);
      return response(200, { ...message, edited: true, deleted: false });
    }
    if (directMessageRoute && method === "DELETE") {
      const { data: message, error } = await db.from("direct_messages").update({
        content: "",
        deleted_at: new Date().toISOString(),
      }).eq("id", directMessageRoute[1]).eq("sender_id", userId).is("deleted_at", null)
        .select("id,conversation_id").maybeSingle();
      if (error) throw error;
      if (!message) fail("You can only delete your own messages.", 403);
      await directMember(message.conversation_id);
      return response(200, { ok: true });
    }
    const directReactionRoute = pathname.match(/^\/direct-messages\/([^/]+)\/reactions$/);
    if (method === "POST" && directReactionRoute) {
      const { data: message, error: messageError } = await db.from("direct_messages")
        .select("id,conversation_id").eq("id", directReactionRoute[1]).maybeSingle();
      if (messageError) throw messageError;
      if (!message) fail("That message no longer exists.", 404);
      await directMember(message.conversation_id);
      const emoji = String(body.emoji || "");
      if (!["❤️", "🔥", "👏", "🎉", "💪"].includes(emoji)) fail("That reaction is not available.");
      const { data, error } = await db.from("direct_message_reactions").upsert({ message_id: message.id, user_id: userId, emoji }, { onConflict: "message_id,user_id,emoji" }).select("message_id,user_id,emoji").single();
      if (error) throw error;
      return response(201, data);
    }
    if (method === "DELETE" && directReactionRoute) {
      const { data: message, error: messageError } = await db.from("direct_messages").select("conversation_id").eq("id", directReactionRoute[1]).maybeSingle();
      if (messageError) throw messageError;
      if (!message) fail("That message no longer exists.", 404);
      await directMember(message.conversation_id);
      const emoji = String(query.emoji || "");
      const { error } = await db.from("direct_message_reactions").delete().eq("message_id", directReactionRoute[1]).eq("user_id", userId).eq("emoji", emoji);
      if (error) throw error;
      return response(200, { ok: true });
    }

    const friendshipStreakRoute = pathname.match(/^\/friendship-streaks\/([^/]+)$/);
    async function friendshipStreakMember(streakId: string) {
      const { data: membership, error } = await db.from("friendship_streak_members")
        .select("streak_id,user_id,status").eq("streak_id", streakId).eq("user_id", userId).maybeSingle();
      if (error) throw error;
      if (!membership || membership.status === "declined") fail("You are not part of this friendship streak.", 403);
      return membership;
    }

    if (method === "GET" && pathname === "/friendship-streaks") {
      const { data: memberships, error: membershipError } = await db.from("friendship_streak_members")
        .select("streak_id,status").eq("user_id", userId).in("status", ["invited", "accepted"]);
      if (membershipError) throw membershipError;
      const ids = (memberships || []).map((row) => row.streak_id);
      if (!ids.length) return response(200, []);
      const { data: initialStreaks, error: initialStreaksError } = await db.from("friendship_streaks")
        .select("id,created_by,purpose,activity,status,starts_on,timezone,current_days,best_days,last_completed_on,created_at,updated_at")
        .in("id", ids).order("updated_at", { ascending: false });
      if (initialStreaksError) throw initialStreaksError;
      const activeStreaks = (initialStreaks || []).filter((streak) => streak.status === "active");
      const todayEntries = await Promise.all(activeStreaks.map(async (streak) => {
        const { data: streakDay, error: reconcileError } = await db.rpc(
          "reconcile_friendship_streak_today",
          { target_streak: streak.id },
        );
        if (reconcileError) throw reconcileError;
        return [streak.id, streakDay] as const;
      }));
      const streakDays = new Map(todayEntries);
      const { data: streaks, error } = await db.from("friendship_streaks")
        .select("id,created_by,purpose,activity,status,starts_on,timezone,current_days,best_days,last_completed_on,created_at,updated_at")
        .in("id", ids).order("updated_at", { ascending: false });
      if (error) throw error;
      const { data: sentNudges, error: sentNudgesError } = activeStreaks.length
        ? await db.from("nudges").select("streak_id,streak_day")
          .eq("from_user_id", userId).in("streak_id", activeStreaks.map((streak) => streak.id))
        : { data: [], error: null };
      if (sentNudgesError) throw sentNudgesError;
      const nudgeKeys = new Set((sentNudges || []).map((row) => `${row.streak_id}:${row.streak_day}`));
      const rows = await Promise.all((streaks || []).map(async (streak) => {
        const [{ data: members }, { data: checkins }] = await Promise.all([
          db.from("friendship_streak_members").select("user_id,status").eq("streak_id", streak.id),
          db.from("friendship_streak_checkins").select("user_id,local_day,checked_in_at").eq("streak_id", streak.id).order("local_day", { ascending: false }).limit(14),
        ]);
        const profiles = members?.length ? await db.from("profiles").select("id,name,avatar").in("id", members.map((member) => member.user_id)) : { data: [] };
        const streakDay = streakDays.get(streak.id);
        return {
          ...streak,
          members: (members || []).map((member) => ({ ...member, profile: (profiles.data || []).find((profile) => profile.id === member.user_id) || null })),
          checkins: checkins || [],
          nudgeSentToday: Boolean(streakDay && nudgeKeys.has(`${streak.id}:${streakDay}`)),
        };
      }));
      return response(200, rows);
    }

    if (method === "POST" && pathname === "/friendship-streaks") {
      const friendId = String(body.friendId || "");
      if (!friendId || !(await acceptedFriend(friendId))) fail("Choose an accepted friend.", 403);
      const [one, two] = [userId, friendId].sort();
      const { data: existing, error: existingError } = await db.from("friendship_streak_members").select("streak_id")
        .eq("user_id", userId).in("status", ["invited", "accepted"]);
      if (existingError) throw existingError;
      const existingIds = (existing || []).map((row) => row.streak_id);
      if (existingIds.length) {
        const { data: existingStreaks, error: streaksError } = await db.from("friendship_streaks")
          .select("id,status").in("id", existingIds).in("status", ["pending", "active", "paused"]);
        if (streaksError) throw streaksError;
        const existingStreakIds = (existingStreaks || []).map((streak) => streak.id);
        if (existingStreakIds.length) {
          const { data: pairMembers, error: pairMembersError } = await db.from("friendship_streak_members")
            .select("streak_id,user_id").in("streak_id", existingStreakIds).eq("user_id", friendId);
          if (pairMembersError) throw pairMembersError;
          const existingWithFriend = existingStreaks?.find((streak) =>
            pairMembers?.some((member) => member.streak_id === streak.id),
          );
          if (existingWithFriend?.status === "active") {
            fail("You already have an active streak with this friend.");
          }
          if (existingWithFriend?.status === "pending") {
            fail("A streak invitation with this friend is already waiting for a response.");
          }
          if (existingWithFriend?.status === "paused") {
            fail("You already have a paused streak with this friend. Resume it from Shared progress.");
          }
        }
      }
      const { data: streak, error } = await db.from("friendship_streaks").insert({
        created_by: userId,
        purpose: String(body.purpose || "General accountability").slice(0, 120),
        activity: String(body.activity || "Daily check-in").slice(0, 160),
        timezone: String(body.timezone || "UTC").slice(0, 80),
        status: "pending",
      }).select("id,created_by,purpose,activity,status,starts_on,timezone,created_at,updated_at").single();
      if (error) throw error;
      const { error: memberError } = await db.from("friendship_streak_members").insert([
        { streak_id: streak.id, user_id: one, status: one === userId ? "accepted" : "invited" },
        { streak_id: streak.id, user_id: two, status: two === userId ? "accepted" : "invited" },
      ]);
      if (memberError) throw memberError;
      return response(201, streak);
    }

    if (method === "PATCH" && friendshipStreakRoute) {
      const membership = await friendshipStreakMember(friendshipStreakRoute[1]);
      const action = String(body.action || "");
      if (action === "accept" && membership.status === "accepted") {
        return response(200, { ok: true, status: "accepted" });
      }
      if (action === "decline" && membership.status === "invited") {
        const { error: declineError } = await db.from("friendship_streak_members")
          .update({ status: "declined" })
          .eq("streak_id", friendshipStreakRoute[1]).eq("user_id", userId);
        if (declineError) throw declineError;
        const { error: endError } = await db.from("friendship_streaks")
          .update({ status: "ended", ended_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq("id", friendshipStreakRoute[1]).eq("status", "pending");
        if (endError) throw endError;
        return response(200, { ok: true, status: "declined" });
      }
      if (action === "cancel" && membership.status === "accepted") {
        const { data: cancelledStreak, error: cancelError } = await db.from("friendship_streaks")
          .delete().eq("id", friendshipStreakRoute[1]).eq("status", "pending")
          .select("id").maybeSingle();
        if (cancelError) throw cancelError;
        if (!cancelledStreak) fail("This streak invitation is no longer waiting for a response.");
        return response(200, { ok: true, status: "cancelled" });
      }
      if (action === "accept" && membership.status === "invited") {
        const { error: acceptError } = await db.from("friendship_streak_members").update({ status: "accepted", joined_at: new Date().toISOString() })
          .eq("streak_id", friendshipStreakRoute[1]).eq("user_id", userId);
        if (acceptError) throw acceptError;
        const { data: acceptedMembers, error: acceptedMembersError } = await db.from("friendship_streak_members").select("user_id")
          .eq("streak_id", friendshipStreakRoute[1]).eq("status", "accepted");
        if (acceptedMembersError) throw acceptedMembersError;
        if ((acceptedMembers || []).length === 2) {
          const { error: activationError } = await db.from("friendship_streaks")
            .update({ status: "active", updated_at: new Date().toISOString() })
            .eq("id", friendshipStreakRoute[1]);
          if (activationError) throw activationError;
          const { error: reconcileError } = await db.rpc(
            "reconcile_friendship_streak_today",
            { target_streak: friendshipStreakRoute[1] },
          );
          if (reconcileError) throw reconcileError;
        }
        return response(200, { ok: true, status: "accepted" });
      }
      if (!["pause", "resume", "end"].includes(action)) fail("That streak action is not available.");
      const nextStatus = action === "pause" ? "paused" : action === "resume" ? "active" : "ended";
      const { error } = await db.from("friendship_streaks").update({ status: nextStatus, updated_at: new Date().toISOString(), ...(nextStatus === "ended" ? { ended_at: new Date().toISOString() } : {}) }).eq("id", friendshipStreakRoute[1]);
      if (error) throw error;
      return response(200, { ok: true, status: nextStatus });
    }

    const friendshipStreakNudgeRoute = pathname.match(/^\/friendship-streaks\/([^/]+)\/nudge$/);
    if (method === "POST" && friendshipStreakNudgeRoute) {
      const streakId = friendshipStreakNudgeRoute[1];
      const membership = await friendshipStreakMember(streakId);
      if (membership.status !== "accepted") fail("Accept this streak invitation before sending a nudge.");
      const { data: streak, error: streakError } = await db.from("friendship_streaks")
        .select("id,status,timezone").eq("id", streakId).maybeSingle();
      if (streakError) throw streakError;
      if (!streak || streak.status !== "active") fail("This friendship streak is not active.");
      const { data: streakDay, error: reconcileError } = await db.rpc(
        "reconcile_friendship_streak_today",
        { target_streak: streakId },
      );
      if (reconcileError) throw reconcileError;
      if (!streakDay) fail("This friendship streak is not active.");

      const { data: acceptedMembers, error: membersError } = await db.from("friendship_streak_members")
        .select("user_id").eq("streak_id", streakId).eq("status", "accepted");
      if (membersError) throw membersError;
      if ((acceptedMembers || []).length !== 2) fail("Both friends must accept this streak first.");
      const friendId = acceptedMembers?.find((member) => member.user_id !== userId)?.user_id;
      if (!friendId) fail("Could not find the other person in this streak.");

      const { data: todayCheckins, error: checkinsError } = await db.from("friendship_streak_checkins")
        .select("user_id").eq("streak_id", streakId).eq("local_day", streakDay)
        .in("user_id", [userId, friendId]);
      if (checkinsError) throw checkinsError;
      const checkedInIds = new Set((todayCheckins || []).map((row) => row.user_id));
      if (!checkedInIds.has(userId)) fail("Complete any task today before nudging your friend.");
      if (checkedInIds.has(friendId)) fail("Your friend has already checked in today.");

      const { data: createdNudge, error: insertError } = await db.from("nudges").insert({
        from_user_id: userId,
        to_user_id: friendId,
        task_id: null,
        streak_id: streakId,
        streak_day: streakDay,
      }).select("id").single();
      if (insertError?.code === "23505") return response(200, { ok: true, alreadySent: true });
      if (insertError) throw insertError;

      const { data: sender } = await db.from("profiles").select("name")
        .eq("id", userId).maybeSingle();
      const senderName = sender?.name || "Your friend";
      await notifyPush([friendId], {
        title: `${senderName} is cheering you on`,
        body: "They completed a task today. Complete any task to keep your shared streak going.",
        tag: `friendship-streak-${streakId}-${streakDay}`,
        kind: "nudge",
        nudgeId: String(createdNudge.id),
        senderName,
      });
      return response(201, { ok: true, alreadySent: false });
    }

    if (method === "GET" && pathname === "/shared-goals") {
      const { data: memberships, error: membershipError } = await db.from("shared_goal_members").select("goal_id,contribution").eq("user_id", userId);
      if (membershipError) throw membershipError;
      const ids = (memberships || []).map((row) => row.goal_id);
      if (!ids.length) return response(200, []);
      const { data, error } = await db.from("shared_goals").select("id,created_by,title,description,target_value,current_value,unit,starts_on,due_on,status,created_at,updated_at").in("id", ids).order("updated_at", { ascending: false });
      if (error) throw error;
      return response(200, data || []);
    }

    if (method === "POST" && pathname === "/shared-goals") {
      const participantIds = [...new Set([userId, ...(Array.isArray(body.friendIds) ? body.friendIds : [])].map(String))];
      if (participantIds.length < 2 || participantIds.length > 10) fail("A shared goal needs between two and ten friends.");
      const friendsOnly = participantIds.filter((id) => id !== userId);
      for (const friendId of friendsOnly) if (!(await acceptedFriend(friendId))) fail("All participants must be accepted friends.", 403);
      const { data: goal, error } = await db.from("shared_goals").insert({
        created_by: userId, title: String(body.title || "Shared goal").slice(0, 160), description: String(body.description || "").slice(0, 1000), target_value: Number(body.targetValue || 1), unit: String(body.unit || "check-ins").slice(0, 40), due_on: body.dueOn || null,
      }).select("id,created_by,title,description,target_value,current_value,unit,starts_on,due_on,status,created_at,updated_at").single();
      if (error) throw error;
      const { error: memberError } = await db.from("shared_goal_members").insert(participantIds.map((id) => ({ goal_id: goal.id, user_id: id })));
      if (memberError) throw memberError;
      return response(201, goal);
    }

    const sharedGoalContributionRoute = pathname.match(/^\/shared-goals\/([^/]+)\/contribute$/);
    if (method === "POST" && sharedGoalContributionRoute) {
      const amount = Number(body.amount || 0);
      if (!Number.isFinite(amount) || amount <= 0) fail("Contribution must be greater than zero.");
      const { data: updated, error } = await db.rpc("contribute_shared_goal", { target_goal: sharedGoalContributionRoute[1], actor: userId, increment: amount });
      if (error) throw error;
      const updatedRows = updated as ApiRow[] | null;
      if (!updatedRows?.[0]) fail("You are not part of this shared goal.", 403);
      return response(200, updatedRows[0]);
    }

    if (method === "POST" && pathname === "/encouragements") {
      const recipientId = String(body.recipientId || "");
      if (!recipientId || !(await acceptedFriend(recipientId))) fail("You can only encourage an accepted friend.", 403);
      const allowed = ["keep_going", "proud_of_you", "youve_got_this", "rooting_for_you", "appreciation"];
      const kind = String(body.kind || "keep_going");
      if (!allowed.includes(kind)) fail("That encouragement is not available.");
      const { data, error } = await db.from("encouragements").insert({ sender_id: userId, recipient_id: recipientId, kind, message: String(body.message || "").slice(0, 240) }).select("id,sender_id,recipient_id,kind,message,created_at").single();
      if (error) throw error;
      return response(201, data);
    }

    if (method === "GET" && pathname === "/activity") {
      const { data: friends, error: friendsError } = await db.from(
        "friendships",
      ).select("friend_id").eq("user_id", userId);
      if (friendsError) throw friendsError;
      const audience = [userId, ...(friends || []).map((row) => row.friend_id)];
      const { data: rows, error } = await db.from("activities").select(
        "id,user_id,task_id,type,created_at",
      ).in(
        "user_id",
        audience,
      ).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      type ActivityRow = NonNullable<typeof rows>[number];
      type ActivityTask = {
        id: string;
        title: string;
        visibility: string;
        shared_with: string[] | null;
      };
      const activityRows = rows || [];
      const taskResult = activityRows.length
        ? await selectIn<ActivityTask>(
          db,
          "tasks",
          "id,title,visibility,shared_with",
          "id",
          activityRows.map((row) => row.task_id),
        )
        : { data: [], error: null };
      if (taskResult.error) throw taskResult.error;
      const tasksById = new Map(
        taskResult.data.map((task) => [task.id, task]),
      );
      const visibleRows: ActivityRow[] = [];
      for (const row of activityRows) {
        const task = tasksById.get(row.task_id);
        if (
          !task || task.visibility !== "friends" ||
          (row.user_id !== userId && task.shared_with?.length &&
            !task.shared_with.includes(userId))
        ) continue;
        visibleRows.push(row);
        if (visibleRows.length === 50) break;
      }

      const actorIds = [...new Set(visibleRows.map((row) => row.user_id))];
      const activityIds = visibleRows.map((row) => row.id);
      const [profilesResult, reactionsResult] = await Promise.all([
        actorIds.length
          ? selectIn<{ id: string; name: string | null; avatar: string | null }>(
            db,
            "profiles",
            "id,name,avatar",
            "id",
            actorIds,
          )
          : Promise.resolve({ data: [], error: null }),
        activityIds.length
          ? selectIn<{ activity_id: string; user_id: string; emoji: string | null }>(
            db,
            "reactions",
            "activity_id,user_id,emoji",
            "activity_id",
            activityIds,
          )
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (profilesResult.error) throw profilesResult.error;
      if (reactionsResult.error) throw reactionsResult.error;

      const profilesById = new Map(
        profilesResult.data.map((profile) => [profile.id, profile]),
      );
      const reactionsByActivity = new Map<string, Array<{ user_id: string; emoji: string | null }>>();
      for (const reaction of reactionsResult.data) {
        const reactions = reactionsByActivity.get(reaction.activity_id) || [];
        reactions.push(reaction);
        reactionsByActivity.set(reaction.activity_id, reactions);
      }
      const options = ["❤️", "🔥", "👏", "🎉", "💪"];
      return response(200, visibleRows.map((row) => {
        const task = tasksById.get(row.task_id)!;
        const reactions = reactionsByActivity.get(row.id) || [];
        const counts = new Map<string, number>();
        const mine = new Set<string>();
        for (const reaction of reactions) {
          if (reaction.emoji) {
            counts.set(reaction.emoji, (counts.get(reaction.emoji) || 0) + 1);
            if (reaction.user_id === userId) mine.add(reaction.emoji);
          }
        }
        return {
          id: row.id,
          actorId: row.user_id,
          actorName: profilesById.get(row.user_id)?.name || "Member",
          actorAvatar: profilesById.get(row.user_id)?.avatar || "",
          taskId: task.id,
          taskTitle: task.title,
          type: row.type,
          createdAt: row.created_at,
          reactionCount: reactions.length,
          reacted: reactions.some((reaction) => reaction.user_id === userId),
          reactions: options.map((emoji) => ({
            emoji,
            count: counts.get(emoji) || 0,
            mine: mine.has(emoji),
          })).filter((reaction) => reaction.count),
        };
      }));
    }
    const reactRoute = pathname.match(/^\/activity\/([^/]+)\/react$/);
    if (method === "POST" && reactRoute) {
      const emoji = String(body.emoji || "❤️");
      if (!["❤️", "🔥", "👏", "🎉", "💪"].includes(emoji)) {
        fail("That reaction isn't available.");
      }
      const { data: activity } = await db.from("activities").select(
        "id,user_id,task_id",
      ).eq("id", reactRoute[1]).maybeSingle();
      if (!activity) fail("That activity could not be found.", 404);
      const { data: relation } = await db.from("friendships").select(
        "friend_id",
      ).eq("user_id", userId).eq("friend_id", activity.user_id).maybeSingle();
      const { data: task } = await db.from("tasks").select(
        "visibility,shared_with",
      ).eq("id", activity.task_id).maybeSingle();
      if (
        (activity.user_id !== userId && !relation) || !task ||
        task.visibility !== "friends" ||
        (activity.user_id !== userId && task.shared_with?.length &&
          !task.shared_with.includes(userId))
      ) fail("That activity could not be found.", 404);
      const { data: existing } = await db.from("reactions").select("id").eq(
        "activity_id",
        activity.id,
      ).eq("user_id", userId).eq("emoji", emoji).maybeSingle();
      if (existing) await db.from("reactions").delete().eq("id", existing.id);
      else {
        const { error } = await db.from("reactions").insert({
          activity_id: activity.id,
          user_id: userId,
          emoji,
        });
        if (error) throw error;
      }
      const { data: all, error } = await db.from("reactions").select(
        "user_id,emoji",
      ).eq("activity_id", activity.id);
      if (error) throw error;
      return response(200, {
        reacted: (all || []).some((item) => item.user_id === userId),
        reactionCount: (all || []).length,
        reactions: ["❤️", "🔥", "👏", "🎉", "💪"].map((option) => ({
          emoji: option,
          count: (all || []).filter((item) => item.emoji === option).length,
          mine: (all || []).some((item) =>
            item.user_id === userId && item.emoji === option
          ),
        })).filter((item) => item.count),
      });
    }
    if (method === "GET" && pathname === "/nudges") {
      const { data: rows, error } = await db.from("nudges").select(
        "id,to_user_id,from_user_id,task_id,streak_id,seen,created_at",
      ).eq(
        "to_user_id",
        userId,
      ).order("created_at", { ascending: false }).limit(20);
      if (error) throw error;
      const nudgeRows = rows || [];
      const taskIds = [...new Set(nudgeRows.map((row) => row.task_id).filter((id): id is string => Boolean(id)))];
      const senderIds = [...new Set(nudgeRows.map((row) => row.from_user_id))];
      const [tasksResult, profilesResult] = await Promise.all([
        taskIds.length
          ? selectIn<{ id: string; title: string }>(
            db,
            "tasks",
            "id,title",
            "id",
            taskIds,
          )
          : Promise.resolve({ data: [], error: null }),
        senderIds.length
          ? selectIn<{ id: string; name: string | null; avatar: string | null }>(
            db,
            "profiles",
            "id,name,avatar",
            "id",
            senderIds,
          )
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (tasksResult.error) throw tasksResult.error;
      if (profilesResult.error) throw profilesResult.error;
      const tasksById = new Map(tasksResult.data.map((task) => [task.id, task]));
      const profilesById = new Map(
        profilesResult.data.map((profile) => [profile.id, profile]),
      );
      return response(200, nudgeRows.flatMap((row) => {
        const task = row.task_id ? tasksById.get(row.task_id) : undefined;
        const taskTitle = task?.title || (row.streak_id ? "your shared streak" : "");
        if (!taskTitle) return [];
        const profile = profilesById.get(row.from_user_id);
        return [{
          id: row.id,
          fromName: profile?.name || "A friend",
          fromAvatar: profile?.avatar || "",
          kind: row.streak_id ? "friendship_streak" : "task",
          taskTitle,
          seen: row.seen,
          createdAt: row.created_at,
        }];
      }));
    }
    if (method === "POST" && pathname === "/nudges/seen") {
      const { error } = await db.from("nudges").update({ seen: true }).eq(
        "to_user_id",
        userId,
      ).eq("seen", false);
      if (error) throw error;
      return response(200, { ok: true });
    }
    const nudgeRoute = pathname.match(/^\/tasks\/([^/]+)\/nudge$/);
    if (method === "POST" && nudgeRoute) {
      const { data: task } = await db.from("tasks").select(
        "id,user_id,title,done,challenge_id",
      ).eq("id", nudgeRoute[1]).maybeSingle();
      if (!task || task.user_id === userId || task.done) {
        fail("That task can't be nudged.");
      }
      const { data: links, error } = await db.from("circle_tasks").select(
        "circle_id",
      ).eq("task_id", task.id);
      if (error) throw error;
      let shared = false;
      if (task.challenge_id) {
        const { data: challenge } = await db.from("challenges")
          .select("circle_id").eq("id", task.challenge_id).maybeSingle();
        if (challenge) {
          const [participantsResult, circleMembersResult] = await Promise.all([
            db.from("challenge_members").select("user_id")
              .eq("challenge_id", task.challenge_id)
              .in("user_id", [userId, task.user_id]),
            db.from("circle_members").select("user_id")
              .eq("circle_id", challenge.circle_id)
              .in("user_id", [userId, task.user_id]),
          ]);
          if (participantsResult.error) throw participantsResult.error;
          if (circleMembersResult.error) throw circleMembersResult.error;
          const participantIds = new Set((participantsResult.data || []).map(
            (row: ApiRow) => String(row.user_id),
          ));
          const circleMemberIds = new Set((circleMembersResult.data || []).map(
            (row: ApiRow) => String(row.user_id),
          ));
          shared = participantIds.size === 2 && circleMemberIds.size === 2;
        }
      } else {
        for (const link of links || []) {
          const { data } = await db.from("circle_members").select("user_id").eq(
            "circle_id",
            link.circle_id,
          ).eq("user_id", userId).maybeSingle();
          if (data) {
            shared = true;
            break;
          }
        }
      }
      if (!shared) fail("That task can't be nudged.");
      const since = new Date(Date.now() - 86400000).toISOString();
      const { data: previous } = await db.from("nudges").select("id").eq(
        "from_user_id",
        userId,
      ).eq("task_id", task.id).gte("created_at", since).limit(1);
      if (previous?.length) fail("You already nudged them about this today.");
      const { data: createdNudge, error: insertError } = await db.from("nudges").insert({
        from_user_id: userId,
        to_user_id: task.user_id,
        task_id: task.id,
      }).select("id").single();
      if (insertError) throw insertError;
      const { data: sender } = await db.from("profiles").select("name").eq(
        "id",
        userId,
      ).maybeSingle();
      await notifyPush([task.user_id], {
        title: `${sender?.name || "A circle member"} just nudged you to do your tasks`,
        body: task.title,
        tag: `nudge-${task.id}`,
        kind: "nudge",
        nudgeId: String(createdNudge.id),
        senderName: sender?.name || "A circle member",
      });
      return response(200, { ok: true });
    }

    if (method === "POST" && pathname === "/push/subscribe") {
      const endpoint = String(body.endpoint || "");
      const p256dh = String(body.p256dh || "");
      const auth = String(body.auth || "");
      if (
        !endpoint.startsWith("https://") || endpoint.length > 1000 || !p256dh ||
        !auth
      ) fail("That device can't receive notifications.");
      const { error } = await db.from("push_subscriptions").upsert({
        user_id: userId,
        endpoint,
        p256dh,
        auth,
      }, { onConflict: "endpoint" });
      if (error) throw error;
      return response(200, { ok: true });
    }
    if (method === "POST" && pathname === "/push/unsubscribe") {
      const { error } = await db.from("push_subscriptions").delete().eq(
        "user_id",
        userId,
      ).eq("endpoint", String(body.endpoint || ""));
      if (error) throw error;
      return response(200, { ok: true });
    }

    if (method === "GET" && pathname === "/calendar/feed") {
      const { data, error } = await db.from("calendar_feeds").select(
        "token,created_at",
      ).eq("user_id", userId).maybeSingle();
      if (error) throw error;
      return response(
        200,
        data
          ? { token: data.token, createdAt: Date.parse(data.created_at) }
          : null,
      );
    }
    if (method === "POST" && pathname === "/calendar/feed") {
      const token = `${crypto.randomUUID().replaceAll("-", "")}${
        crypto.randomUUID().replaceAll("-", "")
      }`;
      const { error } = await db.from("calendar_feeds").upsert({
        user_id: userId,
        token,
      }, { onConflict: "user_id" });
      if (error) throw error;
      return response(201, { token });
    }
    if (method === "DELETE" && pathname === "/calendar/feed") {
      const { error } = await db.from("calendar_feeds").delete().eq(
        "user_id",
        userId,
      );
      if (error) throw error;
      return response(200, { ok: true });
    }
    if (method === "GET" && pathname === "/google-calendar/status") {
      const [{ data: credentials }, { data: sync }] = await Promise.all([
        db.from("google_calendar_credentials").select("id").eq(
          "user_id",
          userId,
        ).maybeSingle(),
        db.from("google_calendar_sync_states").select(
          "syncing,last_sync_at,last_error",
        ).eq("user_id", userId).maybeSingle(),
      ]);
      return response(200, {
        connected: Boolean(credentials),
        syncing: sync?.syncing || false,
        lastSyncAt: sync?.last_sync_at ? Date.parse(sync.last_sync_at) : null,
        lastError: sync?.last_error || null,
      });
    }
    if (method === "POST" && pathname === "/google-calendar/connect") {
      const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
      if (!clientId || !Deno.env.get("GOOGLE_CLIENT_SECRET")) {
        fail("Google Calendar is not configured yet.", 503);
      }
      const callbackUrl = `${
        supabaseProjectUrl
      }/functions/v1/api/google-calendar/callback`;
      const state = `${crypto.randomUUID().replaceAll("-", "")}${
        crypto.randomUUID().replaceAll("-", "")
      }`;
      const { error: clearError } = await db.from(
        "google_calendar_oauth_states",
      ).delete().eq("user_id", userId);
      if (clearError) throw clearError;
      const { error } = await db.from("google_calendar_oauth_states").insert({
        user_id: userId,
        state,
        expires_at: new Date(Date.now() + 600000).toISOString(),
      });
      if (error) throw error;
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: callbackUrl,
        response_type: "code",
        access_type: "offline",
        prompt: "consent",
        scope: "https://www.googleapis.com/auth/calendar.events",
        state,
      }).toString();
      return response(200, { url: authUrl.toString() });
    }
    if (method === "DELETE" && pathname === "/google-calendar") {
      for (
        const table of [
          "google_calendar_credentials",
          "google_calendar_task_links",
          "google_calendar_sync_states",
          "google_calendar_oauth_states",
        ]
      ) {
        const { error } = await db.from(table).delete().eq("user_id", userId);
        if (error) throw error;
      }
      return response(200, { ok: true });
    }
    if (method === "POST" && pathname === "/google-calendar/sync") {
      const { data: credential, error: credentialError } = await db.from(
        "google_calendar_credentials",
      ).select("user_id,access_token,refresh_token,access_token_expires_at,updated_at").eq("user_id", userId).maybeSingle();
      if (credentialError) throw credentialError;
      if (!credential) fail("Connect Google Calendar first.");
      const { data: priorLinks, error: linksError } = await db.from(
        "google_calendar_task_links",
      ).select("task_id,event_id,last_title,last_description,last_due_date,updated_at").eq("user_id", userId);
      if (linksError) throw linksError;
      let accessToken = credential.access_token;
      let expiresAt = credential.access_token_expires_at;
      let lastError: string | null = null;
      try {
        if (Date.parse(expiresAt) < Date.now() + 60000) {
          const clientId = Deno.env.get("GOOGLE_CLIENT_ID") || "";
          const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET") || "";
          const refreshed = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: clientId,
              client_secret: clientSecret,
              refresh_token: credential.refresh_token,
              grant_type: "refresh_token",
            }),
          });
          const tokens = await refreshed.json();
          if (!refreshed.ok || !tokens.access_token) {
            throw new Error(
              "Google authorization expired. Reconnect Google Calendar in Settings.",
            );
          }
          accessToken = tokens.access_token;
          expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000)
            .toISOString();
        }
        const headers = {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        };
        const { data: tasks, error: taskError } = await db.from("tasks").select(
          "id,title,description,due_date",
        ).eq("user_id", userId).not("due_date", "is", null);
        if (taskError) throw taskError;
        const taskRows = tasks || [];
        const activeIds = new Set(taskRows.map((task) => task.id));
        const prior = new Map(
          (priorLinks || []).map((link) => [link.task_id, link]),
        );
        for (const old of priorLinks || []) {
          if (!activeIds.has(old.task_id)) {
            await fetch(
              `https://www.googleapis.com/calendar/v3/calendars/primary/events/${
                encodeURIComponent(old.event_id)
              }`,
              { method: "DELETE", headers },
            ).catch(() => {});
          }
        }
        const nextLinks: ApiRow[] = [];
        for (const task of taskRows) {
          const old = prior.get(task.id);
          const date = task.due_date;
          const title = task.title;
          const description = task.description || "";
          const endDate = new Date(`${date}T00:00:00Z`);
          endDate.setUTCDate(endDate.getUTCDate() + 1);
          const eventData = {
            summary: title,
            description,
            start: { date },
            end: { date: endDate.toISOString().slice(0, 10) },
            extendedProperties: { private: { kindaTaskId: task.id } },
          };
          if (!old) {
            const created = await fetch(
              "https://www.googleapis.com/calendar/v3/calendars/primary/events",
              { method: "POST", headers, body: JSON.stringify(eventData) },
            );
            const event = await created.json();
            if (!created.ok || !event.id) {
              throw new Error(
                event.error?.message ||
                  "Could not create a Google Calendar task.",
              );
            }
            nextLinks.push({
              user_id: userId,
              task_id: task.id,
              event_id: event.id,
              last_title: title,
              last_description: description,
              last_due_date: date,
            });
            continue;
          }
          const taskChanged = old.last_title !== title ||
            old.last_description !== description || old.last_due_date !== date;
          if (taskChanged) {
            const updated = await fetch(
              `https://www.googleapis.com/calendar/v3/calendars/primary/events/${
                encodeURIComponent(old.event_id)
              }`,
              { method: "PUT", headers, body: JSON.stringify(eventData) },
            );
            if (!updated.ok) {
              throw new Error("Could not update a Google Calendar task.");
            }
            nextLinks.push({
              user_id: userId,
              task_id: task.id,
              event_id: old.event_id,
              last_title: title,
              last_description: description,
              last_due_date: date,
            });
            continue;
          }
          const fetched = await fetch(
            `https://www.googleapis.com/calendar/v3/calendars/primary/events/${
              encodeURIComponent(old.event_id)
            }`,
            { headers },
          );
          if (!fetched.ok) {
            throw new Error(
              "A linked Google Calendar task was removed. Reconnect or retry sync.",
            );
          }
          const event = await fetched.json();
          const googleDate = event.start?.date;
          const googleTitle = event.summary || "";
          const googleDescription = event.description || "";
          if (
            googleDate &&
            (googleDate !== old.last_due_date ||
              googleTitle !== old.last_title ||
              googleDescription !== old.last_description)
          ) {
            const googleEnd = new Date(`${googleDate}T00:00:00Z`);
            googleEnd.setUTCDate(googleEnd.getUTCDate() + 1);
            const patch = await fetch(
              `https://www.googleapis.com/calendar/v3/calendars/primary/events/${
                encodeURIComponent(old.event_id)
              }`,
              {
                method: "PUT",
                headers,
                body: JSON.stringify({
                  ...event,
                  summary: googleTitle,
                  description: googleDescription,
                  start: { date: googleDate },
                  end: { date: googleEnd.toISOString().slice(0, 10) },
                }),
              },
            );
            if (!patch.ok) {
              throw new Error("Could not sync the edited calendar task.");
            }
            const { error: updateTaskError } = await db.from("tasks").update({
              title: googleTitle,
              description: googleDescription,
              due_date: googleDate,
            }).eq("id", task.id).eq("user_id", userId);
            if (updateTaskError) throw updateTaskError;
            nextLinks.push({
              user_id: userId,
              task_id: task.id,
              event_id: old.event_id,
              last_title: googleTitle,
              last_description: googleDescription,
              last_due_date: googleDate,
            });
          } else {nextLinks.push({
              user_id: userId,
              task_id: task.id,
              event_id: old.event_id,
              last_title: title,
              last_description: description,
              last_due_date: date,
            });}
        }
        const { error: clearLinksError } = await db.from(
          "google_calendar_task_links",
        ).delete().eq("user_id", userId);
        if (clearLinksError) throw clearLinksError;
        if (nextLinks.length) {
          const { error } = await db.from("google_calendar_task_links").insert(
            nextLinks,
          );
          if (error) throw error;
        }
        const { error: saveCredentialError } = await db.from(
          "google_calendar_credentials",
        ).update({
          access_token: accessToken,
          access_token_expires_at: expiresAt,
          updated_at: new Date().toISOString(),
        }).eq("user_id", userId);
        if (saveCredentialError) throw saveCredentialError;
        const { error: saveStateError } = await db.from(
          "google_calendar_sync_states",
        ).upsert({
          user_id: userId,
          syncing: false,
          last_sync_at: new Date().toISOString(),
          last_error: null,
        }, { onConflict: "user_id" });
        if (saveStateError) throw saveStateError;
      } catch (cause) {
        lastError = cause instanceof Error
          ? cause.message
          : "Google Calendar sync failed.";
        await db.from("google_calendar_sync_states").upsert({
          user_id: userId,
          syncing: false,
          last_error: lastError,
        }, { onConflict: "user_id" });
      }
      return response(200, {
        ok: true,
        ...(lastError ? { error: lastError } : {}),
      });
    }
    if (method === "GET" && pathname === "/telegram/status") {
      const { data, error } = await db.from("telegram_links").select("id").eq(
        "user_id",
        userId,
      ).maybeSingle();
      if (error) throw error;
      return response(200, Boolean(data));
    }
    if (method === "POST" && pathname === "/telegram/link") {
      const bot = Deno.env.get("TELEGRAM_BOT_USERNAME")?.replace(/^@/, "");
      if (!bot || !/^[A-Za-z0-9_]{5,32}$/.test(bot)) {
        fail("Telegram reminders are not configured yet.", 503);
      }
      const token = `${crypto.randomUUID().replaceAll("-", "")}${
        crypto.randomUUID().replaceAll("-", "")
      }`;
      const expiresAt = new Date(Date.now() + 600000).toISOString();
      const { error: clearError } = await db.from("telegram_link_tokens")
        .delete().eq("user_id", userId);
      if (clearError) throw clearError;
      const { error } = await db.from("telegram_link_tokens").insert({
        user_id: userId,
        token,
        expires_at: expiresAt,
      });
      if (error) throw error;
      return response(200, { url: `https://t.me/${bot}?start=${token}` });
    }
    if (method === "DELETE" && pathname === "/telegram/link") {
      const [{ error: linkError }, { error: tokenError }] = await Promise.all([
        db.from("telegram_links").delete().eq("user_id", userId),
        db.from("telegram_link_tokens").delete().eq("user_id", userId),
      ]);
      if (linkError) throw linkError;
      if (tokenError) throw tokenError;
      return response(200, { ok: true });
    }

    if (method === "GET" && pathname === "/streak") {
      const tzOffset = Number(query.tz || 0);
      const now = Date.now();
      const dayMs = 86400000;
      // Read every task, page by page. A single query stops at 1,000 rows, so a
      // person with a long history could silently lose days and see a streak of zero.
      // Include tasks by due date too: an old task can be rescheduled to today,
      // and must count toward today's goal even when it was created long ago.
      const historyCutoff = new Date(now - 400 * dayMs);
      const historyCutoffAt = historyCutoff.toISOString();
      const historyCutoffDay = new Date(
        historyCutoff.getTime() - tzOffset * 60000,
      ).toISOString().slice(0, 10);
      const tasks: Array<{
        due_date: string | null;
        created_at: string;
        done: boolean;
        moved_from: string[] | null;
      }> = [];
      for (let from = 0;; from += 1000) {
        const { data: page, error } = await db.from("tasks").select(
          "due_date,created_at,done,moved_from",
        ).eq("user_id", userId).or(
          `created_at.gte.${historyCutoffAt},due_date.gte.${historyCutoffDay}`,
        ).order("id", { ascending: true }).range(from, from + 999);
        if (error) throw error;
        tasks.push(...(page || []));
        if (!page || page.length < 1000 || from >= 49000) break;
      }
      const movedAway = new Map<string, number>();
      const dayKey = (time: number) =>
        new Date(time - tzOffset * 60000).toISOString().slice(0, 10);
      const perDay = new Map<string, { total: number; done: number }>();
      for (const task of tasks || []) {
        const key = task.due_date || dayKey(Date.parse(task.created_at));
        const item = perDay.get(key) || { total: 0, done: 0 };
        item.total++;
        if (task.done) item.done++;
        perDay.set(key, item);
        for (const moved of task.moved_from || []) {
          if (moved !== key) {
            const prior = perDay.get(moved) || { total: 0, done: 0 };
            prior.total++;
            perDay.set(moved, prior);
            movedAway.set(moved, (movedAway.get(moved) || 0) + 1);
          }
        }
      }
      // One-time streak reset: the `streak_base` days before `streak_base_date`
      // count as completed, and earlier history is ignored.
      const { data: baseRow, error: baseError } = await db.from("profiles")
        .select("streak_base,streak_base_date").eq("id", userId).maybeSingle();
      if (baseError) throw baseError;
      const baseDate: string | null = baseRow?.streak_base_date || null;
      const baseDays = Number(baseRow?.streak_base || 0);
      const virtualDays = new Set<string>();
      if (baseDate) {
        for (let back = 1; back <= baseDays; back++) {
          virtualDays.add(
            new Date(Date.parse(`${baseDate}T00:00:00Z`) - back * dayMs)
              .toISOString().slice(0, 10),
          );
        }
      }
      const qualifies = (key: string) => {
        if (baseDate && key < baseDate) return virtualDays.has(key);
        const item = perDay.get(key);
        return Boolean(
          item &&
            item.total >= 2 &&
            item.done >= Math.max(2, Math.ceil(item.total * 0.5)),
        );
      };
      const today = dayKey(now);
      const addDayKey = (key: string, amount: number) => {
        const date = new Date(`${key}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() + amount);
        return date.toISOString().slice(0, 10);
      };
      // Preserve confirmed qualified days when task history is briefly stale
      // or a device with a different timezone refreshes the streak.
      const yesterday = addDayKey(today, -1);
      const { data: streakLogs } = await db.from("streak_log").select(
        "day,streak_current,streak_best,qualified,qualified_once,total,done,tz_offset",
      ).eq("user_id", userId).gte("day", addDayKey(today, -399))
        .lte("day", today);
      const logsByDay = new Map(
        (streakLogs || []).map((row: ApiRow) => [String(row.day), row]),
      );
      const yesterdayLog = logsByDay.get(yesterday);
      const todayLog = logsByDay.get(today);
      const currentTodayStat = perDay.get(today) || { total: 0, done: 0 };
      // A task moved to another day remains in perDay for historical context,
      // but it is no longer part of today's scheduled task target. Exclude it
      // from today's denominator so moving a task away cannot undo streak progress.
      const todayTotal = Math.max(
        0,
        currentTodayStat.total - (movedAway.get(today) || 0),
      );
      // Keep the denominator from the first time the goal was reached. Adding
      // a task afterwards mustn't erase that day's streak, while unchecking a
      // completed task still changes today's done count against the snapshot.
      const goalSnapshot = Boolean(todayLog?.qualified_once || todayLog?.qualified);
      const loggedSnapshotTotal = Number(todayLog?.total) || todayTotal;
      // A saved snapshot can predate the correction above and include a task
      // that was added after completion, then moved away. Clamp it to today's
      // corrected total so that stale streak_log rows cannot preserve the bad
      // 12-task denominator for a day that now has 11 actual tasks.
      const snapshotTotal = Math.max(
        Math.min(loggedSnapshotTotal, todayTotal),
        Math.min(2, todayTotal),
      );
      const todayStat = {
        total: goalSnapshot ? snapshotTotal : todayTotal,
        done: goalSnapshot
          ? Math.min(currentTodayStat.done, snapshotTotal)
          : currentTodayStat.done,
      };
      const todayQualified = baseDate && today < baseDate
        ? qualifies(today)
        : todayStat.total >= 2 &&
          todayStat.done >= Math.max(2, Math.ceil(todayStat.total * 0.5));
      const confirmedDays = new Set(
        (streakLogs || [])
          .filter((row: ApiRow) => row.qualified && String(row.day) < today &&
            (!baseDate || String(row.day) >= baseDate))
          .map((row: ApiRow) => String(row.day)),
      );
      const qualifiesDay = (key: string) => key === today
        ? todayQualified
        : qualifies(key) || confirmedDays.has(key);
      let current = todayQualified ? 1 : 0;
      for (let offset = 1; offset < 400; offset++) {
        const key = addDayKey(today, -offset);
        if (!qualifiesDay(key)) break;
        current++;
      }
      if (!todayQualified && yesterdayLog?.qualified) {
        current = Math.max(current, Number(yesterdayLog.streak_current) || 0);
      }
      if (todayQualified && todayLog?.qualified) {
        current = Math.max(current, Number(todayLog.streak_current) || 0);
      } else if (todayQualified && todayLog) {
        // If today's tasks were previously unticked below the goal, the daily
        // log holds the streak as it stood before today's qualification. Restore
        // that baseline when the user completes enough tasks again.
        current = Math.max(
          current,
          (Number(todayLog.streak_current) || 0) + 1,
        );
      }
      const qualified = [...new Set([
        ...perDay.keys(),
        ...virtualDays,
        ...confirmedDays,
      ])].filter(qualifiesDay).sort();
      let best = 0;
      let run = 0;
      let prev = "";
      for (const key of qualified) {
        run = prev &&
            Date.parse(`${key}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`) ===
              dayMs
          ? run + 1
          : 1;
        best = Math.max(best, run);
        prev = key;
      }
      best = Math.max(best, current);
      const todayDate = new Date(`${today}T00:00:00Z`);
      const mondayOffset = (todayDate.getUTCDay() + 6) % 7;
      const monday = new Date(todayDate.getTime() - mondayOffset * dayMs);
      const week = Array.from({ length: 7 }, (_, index) => {
        const date = new Date(monday.getTime() + index * dayMs)
          .toISOString().slice(0, 10);
        return {
          date,
          qualified: date <= today &&
            qualifiesDay(date),
          today: date === today,
        };
      });
      // Monitoring only: keep a record of what the streak was and, when it
      // fell, which day broke it and why. Never affects the numbers above.
      try {
        const last = todayLog;
        const changed = !last || last.streak_current !== current ||
          last.qualified !== todayQualified || last.total !== todayStat.total ||
          last.done !== todayStat.done || last.tz_offset !== tzOffset ||
          last.qualified_once !== Boolean(
            todayLog?.qualified_once || todayLog?.qualified || todayQualified,
          ) ||
          (!todayQualified && !last.reason);
        if (changed) {
          const { data: prev } = await db.from("streak_log").select(
            "day,streak_current",
          ).eq("user_id", userId).lt("day", today).order("day", {
            ascending: false,
          }).limit(1).maybeSingle();
          let reason: string | null = null;
          if (!todayQualified) {
            reason = todayStat.total < 2
              ? `${today}: ${todayStat.done} of ${todayStat.total} done (needs at least 2 planned and completed)`
              : `${today}: ${todayStat.done} of ${todayStat.total} done (${Math.round(
                (todayStat.done / todayStat.total) * 100,
              )}%, needs 2 completed and at least 50%)`;
            const moved = movedAway.get(today) || 0;
            if (moved) reason += `; ${moved} moved to another day`;
          } else if (prev && current < prev.streak_current) {
            const failKey = addDayKey(today, -(todayQualified ? current : current + 1));
            const stat = perDay.get(failKey) || { total: 0, done: 0 };
            const moved = movedAway.get(failKey) || 0;
            reason = stat.total < 2
              ? `${failKey}: ${stat.done} of ${stat.total} done (needs at least 2 planned and completed)`
              : `${failKey}: ${stat.done} of ${stat.total} done (${
                Math.round((stat.done / stat.total) * 100)
              }%, needs 2 completed and at least 50%)`;
            if (moved) reason += `; ${moved} moved to another day`;
          }
          await db.from("streak_log").upsert({
            user_id: userId,
            day: today,
            streak_current: current,
            streak_best: best,
            qualified: todayQualified,
            qualified_once: Boolean(
              todayLog?.qualified_once || todayLog?.qualified || todayQualified,
            ),
            total: todayStat.total,
            done: todayStat.done,
            tasks_loaded: tasks.length,
            tz_offset: tzOffset,
            dropped_from: prev && current < prev.streak_current ? prev.streak_current : null,
            reason,
            updated_at: new Date().toISOString(),
          }, { onConflict: "user_id,day" });
        }
      } catch (_error) {
        // Monitoring must never break the streak itself.
      }
      const needed = Math.max(
        0,
        Math.max(2, Math.ceil(todayStat.total * 0.5)) - todayStat.done,
      );
      return response(200, {
        current,
        best,
        doneToday: todayQualified,
        todayTotal: todayStat.total,
        todayDone: todayStat.done,
        needed,
        percent: 50,
        minTasks: 2,
        week,
      });
    }

    const messageRoute = pathname.match(/^\/messages\/([^/]+)$/);
    if (messageRoute && method === "PATCH") {
      const content = String(body.content || "").trim();
      if (!content || content.length > 2000) {
        fail("Messages must be between 1 and 2,000 characters.");
      }
      const { data: message, error } = await db.from("messages").update({
        content,
        edited_at: new Date().toISOString(),
      }).eq("id", messageRoute[1]).eq("sender_id", userId).select(
        "id,sender_id,content,reply_to,mentions,edited_at,created_at",
      )
        .maybeSingle();
      if (error) throw error;
      if (!message) fail("You can only edit your own messages.", 403);
      const { data: profile } = await db.from("profiles").select("name,avatar")
        .eq("id", userId).maybeSingle();
      return response(200, {
        id: message.id,
        senderId: userId,
        senderName: profile?.name || "Member",
        senderAvatar: profile?.avatar || "",
        content,
        replyTo: message.reply_to,
        mentions: message.mentions,
        edited: true,
        editedAt: message.edited_at,
        createdAt: message.created_at,
      });
    }
    if (messageRoute && method === "DELETE") {
      const { data, error } = await db.from("messages").delete().eq(
        "id",
        messageRoute[1],
      ).eq("sender_id", userId).select("id").maybeSingle();
      if (error) throw error;
      if (!data) fail("You can only delete your own messages.", 403);
      return response(200, { ok: true });
    }
    if (method === "GET" && pathname === "/export") {
      const [{ data: profile }, { data: tasks }, { data: messages }] =
        await Promise.all([
          db.from("profiles").select("name,email,bio,avatar").eq("id", userId)
            .maybeSingle(),
          db.from("tasks").select(
            "title,description,category,due_date,priority,visibility,done,repeat,target_minutes,created_at",
          ).eq("user_id", userId),
          db.from("messages").select("content,created_at").eq(
            "sender_id",
            userId,
          ),
        ]);
      return response(200, {
        exportedAt: new Date().toISOString(),
        account: profile || {},
        tasks: (tasks || []).map((row) => ({
          title: row.title,
          description: row.description,
          category: row.category,
          dueDate: row.due_date,
          priority: row.priority,
          visibility: row.visibility,
          done: row.done,
          repeat: row.repeat,
          focusMinutes: row.target_minutes,
          createdAt: row.created_at,
        })),
        messagesSent: (messages || []).map((row) => ({
          content: row.content,
          createdAt: row.created_at,
        })),
      });
    }
    if (method === "POST" && pathname === "/account/delete") {
      if (body.confirm !== "DELETE") fail("Type DELETE to confirm.");
      const { data: ownedCircles, error: circlesError } = await db.from(
        "circles",
      ).select("id").eq("owner_id", userId);
      if (circlesError) throw circlesError;
      for (const circle of ownedCircles || []) {
        const { data: remaining, error } = await db.from("circle_members")
          .select("user_id,role,joined_at").eq("circle_id", circle.id).neq(
            "user_id",
            userId,
          ).order("joined_at", { ascending: true });
        if (error) throw error;
        if (!remaining?.length) {
          const { error: deleteError } = await db.from("circles").delete().eq(
            "id",
            circle.id,
          );
          if (deleteError) throw deleteError;
        } else {
          const next = remaining.find((member) => member.role === "admin") ||
            remaining[0];
          const { error: transferError } = await db.from("circles").update({
            owner_id: next.user_id,
          }).eq("id", circle.id);
          if (transferError) throw transferError;
          if (next.role === "admin") {
            const { error: roleError } = await db.from("circle_members").update(
              { role: "member" },
            ).eq("circle_id", circle.id).eq("user_id", next.user_id);
            if (roleError) throw roleError;
          }
        }
      }
      const { error } = await db.auth.admin.deleteUser(userId);
      if (error) throw error;
      return response(200, { ok: true });
    }
    fail(
      `The Supabase migration API does not implement ${method} ${pathname} yet.`,
      501,
    );
  } catch (error) {
    const details = error as {
      message?: unknown;
      code?: unknown;
      status?: unknown;
    };
    const errorMessage = typeof details?.message === "string"
      ? details.message
      : error instanceof Error
      ? error.message
      : String(error);
    const status = Number(details?.status) || 500;
    if (status >= 500) {
      console.error("Supabase API request failed:", {
        status,
        code: details?.code,
        message: errorMessage.slice(0, 200),
      });
    }

    return response(status, {
      error: errorMessage,
    });
  }
});
