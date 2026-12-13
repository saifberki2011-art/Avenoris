/* Read-only Google access for the first real automation test.

   Gmail and Calendar are read only here. The connection can be the dedicated
   read-only integration or the older full integration, as long as the stored
   scope includes the read scope. A missing scope returns a clear error and the
   automation fails; nothing is silently skipped. */

import { businessTimeZone, getAccessToken, IntegrationError } from "./integrations.js";

const TIMEOUT_MS = 15000;

export class GoogleReadError extends Error {
  constructor(code, message, status = 502, detail = null) {
    super(message);
    this.name = "GoogleReadError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

async function googleJson(url, token) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: controller.signal,
      redirect: "manual",
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (response.status === 401) {
      throw new GoogleReadError(
        "GOOGLE_REAUTH_REQUIRED",
        "Google rejected the access token. Reconnect the integration.",
        409,
      );
    }
    if (response.status === 403) {
      throw new GoogleReadError(
        "GOOGLE_SCOPE_REQUIRED",
        "The Google connection does not grant read access. Reconnect it with the read-only scope.",
        409,
      );
    }
    if (!response.ok) {
      throw new GoogleReadError(
        "GOOGLE_READ_FAILED",
        `Google returned HTTP ${response.status}.`,
        response.status >= 500 ? 502 : 400,
        { status: response.status },
      );
    }
    return data || {};
  } catch (error) {
    if (error instanceof GoogleReadError) throw error;
    if (error?.name === "AbortError") {
      throw new GoogleReadError("GOOGLE_TIMEOUT", "Google did not answer in time.", 504);
    }
    throw new GoogleReadError(
      "GOOGLE_UNREACHABLE",
      "Google could not be reached from the server.",
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function tokenFor({ platformStore, env, businessId, providers }) {
  let lastError = null;
  for (const provider of providers) {
    try {
      const token = await getAccessToken({ platformStore, env, businessId, provider });
      return { token, provider };
    } catch (error) {
      lastError = error;
      if (error?.code !== "INTEGRATION_NOT_CONNECTED") throw error;
    }
  }
  throw new GoogleReadError(
    "INTEGRATION_NOT_CONNECTED",
    "Connect Google read-only access for this workspace before running this automation.",
    409,
    { providers },
  );
}

function headerOf(message, name) {
  const headers = message?.payload?.headers || [];
  const match = headers.find((header) => String(header.name).toLowerCase() === name.toLowerCase());
  return match?.value || "";
}

export async function gmailRead({ platformStore, env, businessId, limit = 8 }) {
  const { token, provider } = await tokenFor({
    platformStore,
    env,
    businessId,
    providers: ["google_gmail_read", "google_gmail"],
  });
  const query = "is:unread (is:important OR is:starred)";
  const list = await googleJson(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${Math.min(
      Math.max(Number(limit) || 8, 1),
      20,
    )}&q=${encodeURIComponent(query)}`,
    token,
  );
  const ids = Array.isArray(list.messages) ? list.messages.slice(0, 20) : [];
  const items = [];
  for (const entry of ids) {
    const message = await googleJson(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
        entry.id,
      )}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
      token,
    );
    items.push({
      id: entry.id,
      subject: headerOf(message, "Subject") || "(no subject)",
      from: headerOf(message, "From") || "(unknown sender)",
      date: headerOf(message, "Date") || null,
      snippet: String(message.snippet || "").slice(0, 160),
    });
  }
  return {
    provider,
    query,
    count: Number(list.resultSizeEstimate || items.length),
    items,
  };
}

function offsetMinutesAt(instant, timeZone) {
  const zoneName = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  })
    .formatToParts(instant)
    .find((part) => part.type === "timeZoneName")?.value;
  const match = /^GMT([+-])(\d{1,2}):(\d{2})$/.exec(zoneName || "");
  if (!match) return 0;
  return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

/* Calendar needs the owner's local day, not the UTC day. The offset is taken
   twice so a DST change near midnight does not shift the window by an hour. */
function localDay(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  const startUtc = Date.UTC(parts.year, parts.month - 1, parts.day);
  const endUtc = Date.UTC(parts.year, parts.month - 1, parts.day + 1);
  const start = new Date(
    startUtc - offsetMinutesAt(new Date(startUtc), timeZone) * 60_000,
  );
  const correctedStart = new Date(
    startUtc - offsetMinutesAt(start, timeZone) * 60_000,
  );
  const end = new Date(endUtc - offsetMinutesAt(new Date(endUtc), timeZone) * 60_000);
  const correctedEnd = new Date(endUtc - offsetMinutesAt(end, timeZone) * 60_000);
  return {
    start: correctedStart,
    end: correctedEnd,
    date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
    timeZone,
  };
}

export async function calendarRead({ platformStore, env, businessId, date = new Date() }) {
  const { token, provider } = await tokenFor({
    platformStore,
    env,
    businessId,
    providers: ["google_calendar_read", "google_calendar"],
  });
  const timeZone = await businessTimeZone({ platformStore, businessId, env });
  const day = localDay(date, timeZone);
  const events = await googleJson(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(
      day.start.toISOString(),
    )}&timeMax=${encodeURIComponent(
      day.end.toISOString(),
    )}&timeZone=${encodeURIComponent(timeZone)}&singleEvents=true&orderBy=startTime&maxResults=25`,
    token,
  );
  const items = (Array.isArray(events.items) ? events.items : []).map((event) => ({
    id: event.id,
    title: event.summary || "(no title)",
    start: event.start?.dateTime || event.start?.date || null,
    end: event.end?.dateTime || event.end?.date || null,
    allDay: Boolean(event.start?.date),
    location: event.location || null,
    status: event.status || "confirmed",
  }));
  return { provider, date: day.date, timeZone, count: items.length, items };
}

/* Deterministic summary: no model, no tokens. The owner reads the same facts
   that the API returned, in a stable order. */
/* Read-only availability for one bounded slot. It lists events that overlap
   the requested window and never creates, moves or holds an event. A later
   write still needs its own approval. */
export async function calendarAvailability({
  platformStore,
  env,
  businessId,
  start,
  end,
}) {
  const timeZone = env.CALENDAR_TIMEZONE || "Europe/Amsterdam";
  const { token, provider } = await tokenFor({
    platformStore,
    env,
    businessId,
    providers: ["google_calendar_read", "google_calendar"],
  });
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  const events = await googleJson(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(
      new Date(startMs).toISOString(),
    )}&timeMax=${encodeURIComponent(
      new Date(endMs).toISOString(),
    )}&timeZone=${encodeURIComponent(timeZone)}&singleEvents=true&orderBy=startTime&maxResults=50`,
    token,
  );
  const busy = (Array.isArray(events.items) ? events.items : [])
    .map((event) => ({
      id: event.id,
      title: event.summary || "(no title)",
      start: event.start?.dateTime || event.start?.date || null,
      end: event.end?.dateTime || event.end?.date || null,
      allDay: Boolean(event.start?.date),
      status: event.status || "confirmed",
    }))
    .filter((event) => {
      if (event.allDay || !event.start || !event.end) return true;
      const itemStart = Date.parse(event.start);
      const itemEnd = Date.parse(event.end);
      return itemStart < endMs && itemEnd > startMs;
    });
  return {
    provider,
    requested: { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() },
    timeZone,
    available: busy.length === 0,
    conflicts: busy.length,
    busy,
    note: "Read-only availability check. It does not hold or create an appointment.",
  };
}

export function briefText({ gmail, calendar, date }) {
  const lines = [`Morning brief for ${date || new Date().toISOString().slice(0, 10)}`];
  lines.push("");
  if (gmail) {
    lines.push(`Important unread mail: ${gmail.count}`);
    for (const item of gmail.items.slice(0, 8)) {
      lines.push(`- ${item.subject} — ${item.from}`);
    }
    if (!gmail.items.length) lines.push("- No important unread messages.");
  }
  if (calendar) {
    lines.push("");
    lines.push(`Calendar events today: ${calendar.count}`);
    const zone = calendar.timeZone || "Europe/Amsterdam";
    const clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    for (const event of calendar.items.slice(0, 12)) {
      const time = event.allDay
        ? "all day"
        : event.start
          ? `${clock.format(new Date(event.start))} ${zone}`
          : "time unknown";
      lines.push(`- ${time} · ${event.title}${event.location ? ` · ${event.location}` : ""}`);
    }
    if (!calendar.items.length) lines.push("- No events scheduled.");
  }
  return lines.join("\n").slice(0, 4000);
}

export { IntegrationError };
