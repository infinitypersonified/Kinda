let client = null;
let initialization = Promise.resolve(null);
let analyticsKey = "";
let analyticsHost = "";

function hasAnalyticsConsent() {
  try { return localStorage.getItem("kinda:analytics-consent") === "accepted"; }
  catch { return false; }
}

async function startAnalytics() {
  if (!analyticsKey || !hasAnalyticsConsent()) return null;
  if (client) {
    client.opt_in_capturing();
    return client;
  }
  initialization = import("posthog-js")
    .then(({ default: posthog }) => {
      if (!hasAnalyticsConsent()) return null;
      client = posthog;
      posthog.init(analyticsKey, {
        api_host: analyticsHost || "https://us.i.posthog.com",
        person_profiles: "identified_only",
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_session_recording: true,
      });
      return posthog;
    })
    .catch(() => null);
  return initialization;
}

export function initializeAnalytics(key, host) {
  analyticsKey = key || "";
  analyticsHost = host || "";
  if (hasAnalyticsConsent()) void startAnalytics();
}

export async function setAnalyticsConsent(accepted) {
  try { localStorage.setItem("kinda:analytics-consent", accepted ? "accepted" : "rejected"); }
  catch { /* Keep analytics disabled when a choice cannot be saved. */ }
  if (accepted) return startAnalytics();
  if (client) client.opt_out_capturing();
  return null;
}

export async function capturePageview(properties) {
  if (!hasAnalyticsConsent()) return;
  const ready = await initialization;
  (ready || client)?.capture("$pageview", properties);
}
