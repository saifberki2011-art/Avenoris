/* Candidate customers (potential customers) and their public-source research.

   Real work only:
   - a bounded Nominatim search returns public OpenStreetMap business records;
   - the business homepage is fetched once, only if robots.txt permits it;
   - facts observed in the listing or on that page are stored separately from
     the possible business problem, which stays an explicit assumption;
   - a duplicate is rejected by a normalized domain or name+location key;
   - every stored lead is tied to one business and one real research task.

   No paid AI is used. Free public OSM data carries the ODbL attribution in
   every lead. No private personal data is collected, no login is bypassed and
   no linked page is crawled. The source request is deliberately tiny: one
   location lookup, one bounded business lookup, and at most a few homepages. */

import { assertPublicHttpsUrl } from "./net.js";
import { notify } from "./push.js";

export const LEAD_SOURCE = Object.freeze({
  name: "OpenStreetMap Nominatim",
  url: "https://nominatim.openstreetmap.org/",
  license: "OpenStreetMap contributors, ODbL 1.0",
});

export const LEAD_STATUSES = Object.freeze([
  "new",
  "researching",
  "qualified",
  "interesting",
  "rejected",
  "contacted",
  "converted",
]);

export const LEAD_STATUS_LABELS = Object.freeze({
  new: "New",
  researching: "Researching",
  qualified: "Qualified",
  interesting: "Interesting",
  rejected: "Rejected",
  contacted: "Contacted",
  converted: "Converted",
});

export const LEAD_RESEARCH_LIMITS = Object.freeze({
  maxCount: 10,
  defaultCount: 3,
  maxCandidates: 20,
  timeoutMs: 12_000,
  websiteTimeoutMs: 8_000,
  maxWebsiteBytes: 240_000,
});

const USER_AGENT = "AvenorisLeadResearch/1.0 (owner@avenoris.tech)";
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const SOCIAL_HOSTS = [
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "youtube.com",
];

const GENERIC_SERVICES = [
  "Automated handling of repetitive customer questions",
  "Automatic follow-up for new enquiries",
  "A simple overview of open requests and appointments",
];

const INDUSTRIES = Object.freeze({
  barbershops: {
    label: "Barbershops & salons",
    searchTerm: "kapper",
    acceptedTypes: ["hairdresser", "beauty"],
    aliases: ["barbershop", "barber", "hairdresser", "hair salon", "kapper", "kapsalon", "salon", "schoonheidssalon"],
    services: [
      "Automated appointment handling",
      "AI answers for common customer questions",
      "Automatic follow-up after a visit",
    ],
    problem: "Appointment requests and customer questions may arrive by phone, walk-in or social messages, and may be handled manually.",
  },
  construction: {
    label: "Construction",
    searchTerm: "bouwbedrijf",
    acceptedTypes: ["company", "construction", "builder", "carpenter", "roofer", "plumber", "electrician"],
    aliases: ["construction", "builder", "building company", "bouw", "bouwbedrijf", "aannemer", "installatiebedrijf"],
    services: [
      "Automatic sorting and acknowledgement of quote requests",
      "AI support for recurring customer questions",
      "Follow-up reminders for open project enquiries",
    ],
    problem: "Quote requests, project questions and follow-up may depend on manual email or phone handling.",
  },
  cleaning: {
    label: "Cleaning",
    searchTerm: "schoonmaakbedrijf",
    acceptedTypes: ["company", "cleaning"],
    aliases: ["cleaning", "cleaning company", "schoonmaak", "schoonmaakbedrijf"],
    services: [
      "Automated intake for new cleaning requests",
      "Scheduling and reminder messages",
      "AI answers for recurring customer questions",
    ],
    problem: "New cleaning requests and schedule changes may be handled one by one by phone or email.",
  },
  restaurants: {
    label: "Restaurants & hospitality",
    searchTerm: "restaurant",
    acceptedTypes: ["restaurant", "cafe", "bar", "fast_food", "pub"],
    aliases: ["restaurant", "cafe", "bar", "hospitality", "horeca", "eetcafe"],
    services: [
      "Automated handling of common reservation questions",
      "AI support for menu, opening-hours and allergy questions",
      "Follow-up and review requests after a visit",
    ],
    problem: "Reservations, menu questions and changes may arrive through several channels and need manual replies.",
  },
  plumbing: {
    label: "Plumbing & trades",
    searchTerm: "loodgieter",
    acceptedTypes: ["plumber", "electrician", "hvac", "craft", "company"],
    aliases: ["plumber", "plumbing", "loodgieter", "electrician", "elektricien", "installateur", "hvac"],
    services: [
      "Automatic acknowledgement and sorting of urgent requests",
      "Appointment reminders and follow-up",
      "AI answers for common service questions",
    ],
    problem: "Urgent requests and appointment changes may depend on manual phone handling.",
  },
  accounting: {
    label: "Accounting & bookkeeping",
    searchTerm: "boekhouder",
    acceptedTypes: ["accountant", "tax_advisor", "company"],
    aliases: ["accountant", "accounting", "bookkeeper", "boekhouder", "boekhouding", "administratie"],
    services: [
      "Automated document intake and reminders",
      "AI answers for recurring client questions",
      "Follow-up for missing documents and deadlines",
    ],
    problem: "Client documents, reminders and repetitive questions may be processed manually.",
  },
  real_estate: {
    label: "Real estate",
    searchTerm: "makelaar",
    acceptedTypes: ["estate_agent", "company"],
    aliases: ["real estate", "estate agent", "realtor", "makelaar", "woningmakelaar"],
    services: [
      "Automatic lead intake and qualification",
      "AI answers for common property questions",
      "Follow-up for viewings and enquiries",
    ],
    problem: "Property enquiries and viewing requests may need manual sorting and follow-up.",
  },
  dental: {
    label: "Dental care",
    searchTerm: "tandarts",
    acceptedTypes: ["dentist", "clinic", "doctors"],
    aliases: ["dentist", "dental", "tandarts", "tandheelkunde", "mondzorg"],
    services: [
      "Automated appointment questions and reminders",
      "AI answers for common patient questions",
      "Recall and follow-up messages",
    ],
    problem: "Appointment requests and recurring patient questions may be handled manually.",
  },
  fitness: {
    label: "Gyms & fitness",
    searchTerm: "sportschool",
    acceptedTypes: ["fitness_centre", "sports_centre", "gym"],
    aliases: ["gym", "fitness", "sportschool", "sportschool", "sports centre"],
    services: [
      "Automated trial and membership enquiries",
      "AI answers for schedule and membership questions",
      "Follow-up for inactive members",
    ],
    problem: "Trial requests, membership questions and follow-up may be handled one by one.",
  },
  hotels: {
    label: "Hotels & guest stays",
    searchTerm: "hotel",
    acceptedTypes: ["hotel", "guest_house", "apartment", "hostel"],
    aliases: ["hotel", "guesthouse", "bed and breakfast", "b&b", "hostel"],
    services: [
      "AI answers for common guest questions",
      "Automated pre-arrival and follow-up messages",
      "Handling of special requests",
    ],
    problem: "Guest questions before, during and after a stay may require repeated manual replies.",
  },
  delivery: {
    label: "Delivery & logistics",
    searchTerm: "koerier",
    acceptedTypes: ["courier", "logistics", "company", "office"],
    aliases: ["delivery", "courier", "logistics", "bezorging", "koerier", "transport", "pakketbezorging"],
    services: [
      "Automatic status questions and delivery updates",
      "AI support for recurring customer questions",
      "Follow-up for failed or changed deliveries",
    ],
    problem: "Delivery status questions and follow-up may be handled manually through several channels.",
  },
});

function nowIso() {
  return new Date().toISOString();
}

function clean(value, max) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function json(value, fallback) {
  try {
    return JSON.parse(value ?? "");
  } catch {
    return fallback;
  }
}

function titleCase(value) {
  return String(value || "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : ""))
    .join(" ");
}

function slug(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
}

function short(value, max = 180) {
  const text = clean(String(value || ""), max);
  return text.length >= max ? `${text.slice(0, max - 1)}…` : text;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function firstTag(tags, keys) {
  for (const key of keys) {
    const value = clean(tags?.[key], 240);
    if (value) return value.split(";")[0].trim();
  }
  return "";
}

function normalizeWebsite(value) {
  const raw = clean(value, 300).split(/\s+/)[0];
  if (!raw) return null;
  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) candidate = `https://${candidate}`;
  try {
    const url = new URL(candidate);
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    url.hash = "";
    assertPublicHttpsUrl(url.toString(), {
      code: "LEAD_WEBSITE_INVALID",
      message: "The public business website is not a safe HTTPS URL.",
    });
    return url;
  } catch {
    return null;
  }
}

export function normalizeDomain(value) {
  try {
    const url = value instanceof URL ? value : new URL(String(value || ""));
    return url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return "";
  }
}

function isSocialHost(host) {
  return SOCIAL_HOSTS.some((social) => host === social || host.endsWith(`.${social}`));
}

/* A social or directory profile is not the business's owned domain. Two
   different Facebook pages must not collapse into one lead, and a shared host
   must never be used as the duplicate identity. */
export function identityDomain(value) {
  const domain = normalizeDomain(value);
  return domain && !isSocialHost(domain) ? domain : "";
}

function validEmail(value) {
  const email = clean(value, 220).toLowerCase();
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)
    ? email
    : "";
}

function validPhone(value) {
  const phone = clean(value, 60);
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 16 ? phone : "";
}

function decodeEntities(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ");
}

function textValue(html) {
  return decodeEntities(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " "),
  ).trim();
}

function robotsDisallowsAll(text) {
  const groups = [];
  let current = { agents: [], disallow: [], hasRules: false };
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === "user-agent") {
      if (current.hasRules) {
        groups.push(current);
        current = { agents: [], disallow: [], hasRules: false };
      }
      current.agents.push(value.toLowerCase());
    } else if (key === "disallow") {
      current.hasRules = true;
      if (value === "/" || value === "/*") current.disallow.push(value);
    }
  }
  if (current.hasRules) groups.push(current);
  return groups.some(
    (group) =>
      group.disallow.length > 0 &&
      group.agents.some((agent) => agent === "*" || agent === "avenorisleadresearch"),
  );
}

async function readCapped(response, maxBytes) {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      const remaining = maxBytes - total;
      chunks.push(chunk.slice(0, remaining));
      total += Math.min(chunk.length, remaining);
    }
    reader.cancel().catch(() => null);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return new TextDecoder().decode(out);
  }
  const text = await response.text();
  return text.slice(0, maxBytes);
}

async function safeFetch(fetchImpl, url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function inspectWebsite(rawWebsite, { fetchImpl, contactEmail }) {
  const base = {
    website: "",
    websiteVerified: false,
    websiteTitle: "",
    bookingLink: false,
    contactForm: false,
    contactEmail: "",
    contactPhone: "",
    robotsAllowed: null,
    error: null,
  };
  const url = normalizeWebsite(rawWebsite);
  if (!url) {
    return { ...base, website: clean(rawWebsite, 300), error: rawWebsite ? "The public website is not a safe HTTPS address." : null };
  }
  base.website = url.toString();
  if (isSocialHost(url.hostname.toLowerCase())) {
    return { ...base, error: "The public listing points to a social profile, not an owned website." };
  }
  const headers = {
    "user-agent": USER_AGENT,
    accept: "text/html,application/xhtml+xml",
  };
  let robotsAllowed = true;
  try {
    const robots = await safeFetch(fetchImpl, new URL("/robots.txt", url.origin).toString(), {
      method: "GET",
      headers,
      redirect: "manual",
      timeoutMs: 4_000,
    });
    if (robots.ok) {
      const text = await readCapped(robots, 60_000);
      robotsAllowed = !robotsDisallowsAll(text);
    }
  } catch {
    /* A missing or unreachable robots.txt is not a denial. */
  }
  base.robotsAllowed = robotsAllowed;
  if (!robotsAllowed) {
    return { ...base, error: "The site's robots.txt asks automated clients not to read it." };
  }
  try {
    const response = await safeFetch(fetchImpl, url.toString(), {
      method: "GET",
      headers,
      redirect: "manual",
      timeoutMs: LEAD_RESEARCH_LIMITS.websiteTimeoutMs,
    });
    if (!response.ok) {
      return { ...base, error: `The public homepage returned HTTP ${response.status}.` };
    }
    const type = String(response.headers.get("content-type") || "").toLowerCase();
    if (!type.includes("text/html") && !type.includes("application/xhtml")) {
      return { ...base, error: "The public homepage is not HTML; it was not interpreted." };
    }
    const html = await readCapped(response, LEAD_RESEARCH_LIMITS.maxWebsiteBytes);
    const lower = html.toLowerCase();
    const title = /<title[^>]*>([\s\S]{1,300}?)<\/title>/i.exec(html)?.[1] || "";
    const mailto = [...html.matchAll(/mailto:([^"'?>\s]+)/gi)]
      .map((match) => validEmail(decodeURIComponent(match[1])))
      .find(Boolean);
    const tel = [...html.matchAll(/tel:([+0-9()\s.-]{7,40})/gi)]
      .map((match) => validPhone(match[1]))
      .find(Boolean);
    return {
      ...base,
      websiteVerified: true,
      websiteTitle: short(decodeEntities(title), 160),
      bookingLink:
        /(calendly|booking|book now|afspraak|reserver|reserveer|plan een|maak een afspraak)/i.test(lower),
      contactForm: /<form\b|contactformulier|neem contact|contact us/i.test(lower),
      contactEmail: mailto || "",
      contactPhone: tel || "",
      error: null,
    };
  } catch (error) {
    return {
      ...base,
      error: `The public homepage could not be read (${short(error?.name || "network error", 80)}).`,
    };
  }
  /* The contact address in the User-Agent is a policy contact; it is not a
     business contact and is never written to a lead. */
  void contactEmail;
}

function industryFor(input, queryText) {
  const lower = `${input} ${queryText}`.toLowerCase();
  for (const [key, definition] of Object.entries(INDUSTRIES)) {
    if (definition.aliases.some((alias) => lower.includes(alias))) {
      return { key, ...definition };
    }
  }
  const label = titleCase(clean(input, 80) || "Local businesses")
    .replace(/\b(Businesses|Companies|Company|Bedrijven)\b/gi, "")
    .trim();
  return {
    key: slug(label) || "local-businesses",
    label: label || "Local businesses",
    searchTerm: clean(input, 80) || label || "bedrijf",
    acceptedTypes: null,
    aliases: [],
    services: GENERIC_SERVICES,
    problem: "Repetitive customer communication, administration or follow-up may currently be handled manually.",
  };
}

export function parseResearchInput(input = {}) {
  const rawQuery = clean(input.query, 500);
  let industryInput = clean(input.industry, 80);
  let location = clean(input.location, 120);
  let count = Number(input.count);

  if (!Number.isFinite(count) || count < 1) count = LEAD_RESEARCH_LIMITS.defaultCount;
  if (count > LEAD_RESEARCH_LIMITS.maxCount) {
    throw new LeadError(
      "RESEARCH_COUNT_LIMIT",
      `This build stores at most ${LEAD_RESEARCH_LIMITS.maxCount} qualified leads per research run. Ask for ${LEAD_RESEARCH_LIMITS.maxCount} or fewer.`,
      400,
    );
  }
  count = Math.max(Math.round(count), 1);

  if (rawQuery) {
    const countMatch = /\b(?:find|search|research|vind|zoek|lever|give me)\s+(\d{1,2})\b/i.exec(rawQuery);
    if (countMatch) {
      count = Math.max(Number(countMatch[1]), 1);
      if (count > LEAD_RESEARCH_LIMITS.maxCount) {
        throw new LeadError(
          "RESEARCH_COUNT_LIMIT",
          `This build stores at most ${LEAD_RESEARCH_LIMITS.maxCount} qualified leads per research run. Ask for ${LEAD_RESEARCH_LIMITS.maxCount} or fewer.`,
          400,
        );
      }
    }
    const locationMatch = /\b(?:in|near|around|bij|rond|omgeving)\s+([^,.]+(?:,\s*[^,.]+)?)/i.exec(rawQuery);
    if (!location && locationMatch) {
      location = clean(locationMatch[1].replace(/\b(die|that|which|met|with)\b.*$/i, ""), 120);
    }
    if (!industryInput) {
      industryInput = clean(
        rawQuery
          .replace(/\b(?:find|search|research|vind|zoek|lever|give me)\s+\d{1,2}\b/gi, " ")
          .replace(/\b(?:in|near|around|bij|rond|omgeving)\s+[^,.]+(?:,\s*[^,.]+)?/i, " ")
          .replace(/\b(?:that|which|who|die|dat)\b.*$/i, " ")
          .replace(/\b(?:businesses|business|companies|company|bedrijven|bedrijf|potential customers|prospects|leads)\b/gi, " ")
          .replace(/\b(?:could|can|might|may|would)\b.*$/i, " "),
        80,
      );
    }
  }
  if (!industryInput) {
    throw new LeadError("RESEARCH_INDUSTRY_REQUIRED", "Choose an industry to research.", 400);
  }
  if (!location) {
    throw new LeadError(
      "RESEARCH_LOCATION_REQUIRED",
      "Add a city or region, for example Amsterdam or Utrecht. This keeps the public-data request small.",
      400,
    );
  }
  const industry = industryFor(industryInput, rawQuery);
  return {
    industryKey: industry.key,
    industryLabel: industry.label,
    searchTerm: industry.searchTerm,
    acceptedTypes: industry.acceptedTypes,
    services: industry.services,
    problem: industry.problem,
    location,
    count,
    queryText: rawQuery || `Find ${count} ${industry.label.toLowerCase()} in ${location}`,
  };
}

function leadErrorMessage(error) {
  if (error instanceof LeadError) return error;
  return new LeadError(
    "LEAD_RESEARCH_FAILED",
    String(error?.message || "The public research could not be completed."),
    502,
  );
}

export class LeadError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "LeadError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

async function nominatimSearch({ query, bbox = null, limit, fetchImpl, contactEmail, now }) {
  const url = new URL(NOMINATIM);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("extratags", "1");
  url.searchParams.set("limit", String(Math.min(Math.max(limit, 1), 20)));
  url.searchParams.set("q", query);
  url.searchParams.set("accept-language", "nl,en");
  url.searchParams.set("email", contactEmail);
  if (bbox) {
    url.searchParams.set("viewbox", `${bbox.west},${bbox.north},${bbox.east},${bbox.south}`);
    url.searchParams.set("bounded", "1");
  }
  const response = await safeFetch(fetchImpl, url.toString(), {
    method: "GET",
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    redirect: "manual",
    timeoutMs: LEAD_RESEARCH_LIMITS.timeoutMs,
  });
  if (!response.ok) {
    throw new LeadError(
      "RESEARCH_SOURCE_BUSY",
      `The public map source returned HTTP ${response.status}. No lead was stored. Try again shortly.`,
      502,
    );
  }
  const data = await response.json().catch(() => null);
  if (!Array.isArray(data)) {
    throw new LeadError(
      "RESEARCH_SOURCE_INVALID",
      "The public map source returned an unexpected response. No lead was stored.",
      502,
    );
  }
  return { data, url: url.toString(), now };
}

function bboxOf(result) {
  const box = result?.boundingbox;
  if (!Array.isArray(box) || box.length !== 4) return null;
  const [south, north, west, east] = box.map(Number);
  if (![south, north, west, east].every(Number.isFinite)) return null;
  if (south >= north || west >= east) return null;
  return { south, north, west, east };
}

function locationOf(result) {
  const address = result?.address || {};
  return (
    clean(address.city, 80) ||
    clean(address.town, 80) ||
    clean(address.village, 80) ||
    clean(address.municipality, 80) ||
    clean(address.county, 80) ||
    clean(address.state, 80) ||
    clean(result?.display_name?.split(",").slice(-3).join(","), 120)
  );
}

function addressOf(result) {
  const address = result?.address || {};
  const street = [clean(address.road, 100), clean(address.house_number, 20)].filter(Boolean).join(" ");
  const cityLine = [clean(address.postcode, 20), clean(address.city || address.town || address.village, 80)]
    .filter(Boolean)
    .join(" ");
  return [street, cityLine].filter(Boolean).join(", ").slice(0, 240);
}

function candidateFrom(result, context) {
  const tags = result?.extratags || {};
  const name = clean(result?.name || result?.display_name?.split(",")[0], 160);
  if (!name) return null;
  const category = clean(result?.category || result?.class, 40);
  const type = clean(result?.type, 60);
  const accepted = context.industry.acceptedTypes;
  if (category && !["shop", "office", "craft", "amenity", "tourism", "leisure", "healthcare", "building"].includes(category)) {
    return null;
  }
  if (accepted && type && !accepted.includes(type)) return null;
  const website = firstTag(tags, ["website", "contact:website", "url"]);
  const email = validEmail(firstTag(tags, ["email", "contact:email"]));
  const phone = validPhone(firstTag(tags, ["phone", "contact:phone", "mobile", "contact:mobile"]));
  const location = locationOf(result);
  const address = addressOf(result);
  if (!location && !address) return null;
  if (!website && !email && !phone) return null;
  return {
    osmType: clean(result.osm_type, 20),
    osmId: String(result.osm_id || ""),
    sourceUrl: `https://www.openstreetmap.org/${encodeURIComponent(clean(result.osm_type, 20))}/${encodeURIComponent(String(result.osm_id || ""))}`,
    name,
    category,
    type,
    website,
    email,
    phone,
    location,
    address,
    tags,
    displayName: clean(result.display_name, 300),
  };
}

async function discoverCandidates({ parsed, fetchImpl, contactEmail, requestDelayMs }) {
  const place = await nominatimSearch({
    query: parsed.location,
    limit: 1,
    fetchImpl,
    contactEmail,
  });
  const location = place.data[0];
  const bbox = bboxOf(location);
  if (!bbox) {
    throw new LeadError(
      "RESEARCH_LOCATION_UNKNOWN",
      `The public map source could not find a usable area for “${parsed.location}”. Use a city or region.`,
      400,
    );
  }
  if (requestDelayMs > 0) await delay(requestDelayMs);
  const search = await nominatimSearch({
    query: parsed.searchTerm,
    bbox,
    limit: Math.min(Math.max(parsed.count * 3, 6), 20),
    fetchImpl,
    contactEmail,
  });
  const seen = new Set();
  const candidates = [];
  for (const result of search.data) {
    const candidate = candidateFrom(result, { industry: parsed });
    if (!candidate) continue;
    const domain = identityDomain(candidate.website);
    const key = domain
      ? `domain:${domain}`
      : `name:${slug(candidate.name)}|${slug(candidate.location)}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    candidates.push(candidate);
  }
  candidates.sort((a, b) => {
    const score = (row) => (row.website ? 3 : 0) + (row.phone ? 2 : 0) + (row.email ? 2 : 0) + (row.address ? 1 : 0);
    return score(b) - score(a);
  });
  return {
    candidates: candidates.slice(0, LEAD_RESEARCH_LIMITS.maxCandidates),
    sourceUrl: search.url,
    sourceName: LEAD_SOURCE.name,
    sourceLicense: LEAD_SOURCE.license,
    area: clean(location?.display_name || parsed.location, 160),
  };
}

function confidenceFor({ websiteVerified, phone, email, address, bookingLink, contactForm }) {
  const verifiedSignals = [websiteVerified, Boolean(phone), Boolean(email), Boolean(address)].filter(Boolean).length;
  if (websiteVerified && verifiedSignals >= 3 && (bookingLink || contactForm || phone || email)) {
    return { level: "high", basis: "A public listing, a verified public homepage and at least one public contact channel were observed." };
  }
  if (websiteVerified || (phone && address) || (email && address)) {
    return { level: "medium", basis: "The business listing and at least one public contact fact were observed; the possible problem is still an assumption." };
  }
  return { level: "low", basis: "The listing is real, but the public contact evidence is thin. Review it before outreach." };
}

function qualifiesForNotification({ websiteVerified, phone, email, address }) {
  /* A reachable homepage alone is not a contactable prospect. Require a public
     email or phone and one supporting fact. A contact form on the site is still
     shown on the report, but it does not by itself qualify the lead. */
  return Boolean((phone || email) && (websiteVerified || address));
}

function assessmentFor(industry, observed) {
  if (industry.key === "barbershops") {
    return {
      problem: observed.bookingLink
        ? "Customer questions before or after an appointment may still need manual replies."
        : "Appointment requests and changes may arrive by phone, walk-in or social messages and may be handled manually.",
      evidence: observed.bookingLink
        ? "The public homepage links to an online booking path, so booking itself may already be covered."
        : "The public homepage did not show an online booking link at the time of research.",
    };
  }
  return { problem: industry.problem, evidence: "This is an industry pattern, not a verified fact about this company; no internal process was observed." };
}

function leadDedupeKey({ name, location, website }) {
  const domain = identityDomain(website);
  return domain
    ? `domain:${domain}`.slice(0, 200)
    : `name:${slug(name)}|${slug(location)}`.slice(0, 200);
}

function sourcesFor(candidate, website, supplied = false) {
  const retrievedAt = nowIso();
  const sources = [
    supplied
      ? {
          name: "Supplied public business website",
          url: candidate.sourceUrl,
          retrievedAt,
          license: "Owned by the business; read once for public facts.",
        }
      : {
          name: LEAD_SOURCE.name,
          url: candidate.sourceUrl,
          retrievedAt,
          license: LEAD_SOURCE.license,
        },
  ];
  if (website?.websiteVerified && website.website !== candidate.sourceUrl) {
    sources.push({
      name: "Public business website",
      url: website.website,
      retrievedAt,
      license: "Owned by the business; read once for public facts.",
    });
  }
  return sources;
}

function notificationBody(lead) {
  return `${lead.name} · ${lead.industryLabel} in ${lead.location || "location unknown"}. Why: ${short(lead.whySelected, 150)} Fit: ${(lead.suggestedServices || []).slice(0, 2).join(", ")}.`;
}

async function recordLeadEvent(platformStore, { businessId, leadId, kind, detail, userId = null, metadata = {}, now }) {
  await platformStore.run(
    `INSERT INTO lead_events
       (id, business_id, lead_id, kind, detail, actor_user_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    businessId,
    leadId,
    kind,
    String(detail || "").slice(0, 500),
    userId,
    JSON.stringify(metadata || {}),
    now,
  );
}

export function leadView(row, { includeNotes = true } = {}) {
  if (!row) return null;
  const sources = json(row.sources_json, []);
  const observed = json(row.observed_json, {});
  const services = json(row.suggested_services_json, []);
  return {
    id: row.id,
    name: row.name,
    website: row.website || "",
    domain: row.domain || "",
    industry: row.industry,
    industryLabel: row.industry_label,
    location: row.location || "",
    address: row.address || "",
    contact: {
      email: row.contact_email || "",
      phone: row.contact_phone || "",
      website: row.website || "",
      verified: Number(row.contact_verified) === 1,
      source: row.contact_source || "",
    },
    sources: Array.isArray(sources) ? sources : [],
    researchDate: row.research_date,
    possibleProblem: row.possible_problem,
    problemEvidence: row.problem_evidence,
    problemIsAssumption: Number(row.problem_is_assumption) === 1,
    suggestedServices: Array.isArray(services) ? services : [],
    whySelected: row.why_selected,
    confidence: row.confidence,
    confidenceBasis: row.confidence_basis,
    status: row.status,
    assignedAgentKey: row.assigned_agent_key,
    notes: includeNotes ? row.notes || "" : "",
    observed: observed && typeof observed === "object" ? observed : {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listLeads({ platformStore, businessId, status = "", q = "" }) {
  const wantedStatus = LEAD_STATUSES.includes(status) ? status : "";
  const search = clean(q, 120);
  const clauses = ["business_id = ?"];
  const values = [businessId];
  if (wantedStatus) {
    clauses.push("status = ?");
    values.push(wantedStatus);
  }
  if (search) {
    clauses.push("(name LIKE ? OR industry_label LIKE ? OR location LIKE ?)");
    const like = `%${search.replace(/[%_]/g, "")}%`;
    values.push(like, like, like);
  }
  const rows = await platformStore.all(
    `SELECT * FROM leads WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT 200`,
    ...values,
  );
  const grouped = await platformStore.all(
    "SELECT status, COUNT(*) AS count FROM leads WHERE business_id = ? GROUP BY status",
    businessId,
  );
  const counts = Object.fromEntries(LEAD_STATUSES.map((key) => [key, 0]));
  let total = 0;
  for (const row of grouped) {
    if (LEAD_STATUSES.includes(row.status)) counts[row.status] = Number(row.count || 0);
    total += Number(row.count || 0);
  }
  counts.total = total;
  const runs = await platformStore.all(
    `SELECT * FROM lead_research_runs WHERE business_id = ?
      ORDER BY created_at DESC LIMIT 10`,
    businessId,
  );
  return {
    leads: rows.map((row) => leadView(row)),
    counts,
    research: {
      sourceName: LEAD_SOURCE.name,
      sourceUrl: LEAD_SOURCE.url,
      license: LEAD_SOURCE.license,
      maxCount: LEAD_RESEARCH_LIMITS.maxCount,
      defaultCount: LEAD_RESEARCH_LIMITS.defaultCount,
    },
    runs: runs.map((row) => ({
      id: row.id,
      query: row.query,
      industry: row.industry,
      location: row.location,
      status: row.status,
      requestedCount: Number(row.requested_count || 0),
      foundCount: Number(row.found_count || 0),
      createdCount: Number(row.created_count || 0),
      duplicateCount: Number(row.duplicate_count || 0),
      skippedCount: Number(row.skipped_count || 0),
      error: row.error,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
    })),
  };
}

export async function getLead({ platformStore, businessId, leadId }) {
  const row = await platformStore.first(
    "SELECT * FROM leads WHERE business_id = ? AND id = ? LIMIT 1",
    businessId,
    leadId,
  );
  if (!row) throw new LeadError("LEAD_NOT_FOUND", "Potential customer not found.", 404);
  const [events, drafts] = await Promise.all([
    platformStore.all(
      `SELECT e.*, u.display_name AS actor_name
         FROM lead_events e LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE e.business_id = ? AND e.lead_id = ? ORDER BY e.created_at ASC LIMIT 200`,
      businessId,
      leadId,
    ),
    platformStore.all(
      `SELECT * FROM lead_drafts WHERE business_id = ? AND lead_id = ?
        ORDER BY created_at DESC LIMIT 20`,
      businessId,
      leadId,
    ),
  ]);
  return {
    lead: leadView(row),
    events: events.map((event) => ({
      id: event.id,
      kind: event.kind,
      detail: event.detail,
      actorName: event.actor_name || null,
      metadata: json(event.metadata_json, {}),
      createdAt: event.created_at,
    })),
    drafts: drafts.map((draft) => ({
      id: draft.id,
      subject: draft.subject,
      body: draft.body,
      status: draft.status,
      language: draft.language,
      createdAt: draft.created_at,
    })),
  };
}

export async function updateLead({
  platformStore,
  businessId,
  leadId,
  userId,
  input,
  now = nowIso(),
}) {
  const row = await platformStore.first(
    "SELECT * FROM leads WHERE business_id = ? AND id = ? LIMIT 1",
    businessId,
    leadId,
  );
  if (!row) throw new LeadError("LEAD_NOT_FOUND", "Potential customer not found.", 404);
  const updates = [];
  const values = [];
  if (input?.status !== undefined) {
    if (!LEAD_STATUSES.includes(input.status)) {
      throw new LeadError("LEAD_STATUS_INVALID", "Choose a supported lead status.", 400);
    }
    updates.push("status = ?", "updated_at = ?");
    values.push(input.status, now);
  }
  if (input?.notes !== undefined) {
    const notes = clean(input.notes, 4000);
    updates.push("notes = ?", "updated_at = ?");
    values.push(notes, now);
  }
  if (!updates.length) throw new LeadError("LEAD_UPDATE_EMPTY", "Change the status or add a note.", 400);
  values.push(businessId, leadId);
  await platformStore.run(
    `UPDATE leads SET ${updates.join(", ")} WHERE business_id = ? AND id = ?`,
    ...values,
  );
  if (input?.status !== undefined) {
    await recordLeadEvent(platformStore, {
      businessId,
      leadId,
      userId,
      kind: "status",
      detail: `Status changed to ${LEAD_STATUS_LABELS[input.status] || input.status}.`,
      metadata: { from: row.status, to: input.status },
      now,
    });
  }
  if (input?.notes !== undefined && clean(input.notes, 4000) !== (row.notes || "")) {
    await recordLeadEvent(platformStore, {
      businessId,
      leadId,
      userId,
      kind: "note",
      detail: input.notes ? "Operator note saved." : "Operator note cleared.",
      now,
    });
  }
  await platformStore.run(
    `INSERT INTO audit_log
       (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
     VALUES (?, ?, ?, 'lead.updated', 'lead', ?, ?, ?)`,
    crypto.randomUUID(),
    userId,
    businessId,
    leadId,
    JSON.stringify({ status: input?.status ?? null, hasNotes: input?.notes !== undefined }),
    now,
  ).catch(() => null);
  return getLead({ platformStore, businessId, leadId });
}

const DUTCH_SERVICES = Object.freeze({
  "Automated appointment handling": "Automatisch afspraken verwerken",
  "AI answers for common customer questions": "AI-antwoorden voor veelgestelde klantvragen",
  "Automatic follow-up after a visit": "Automatische follow-up na een bezoek",
  "Automatic sorting and acknowledgement of quote requests": "Automatisch sorteren en bevestigen van offerteaanvragen",
  "AI support for recurring customer questions": "AI-ondersteuning voor terugkerende klantvragen",
  "Follow-up reminders for open project enquiries": "Herinneringen voor openstaande projectaanvragen",
  "Automated intake for new cleaning requests": "Automatische intake van nieuwe schoonmaakaanvragen",
  "Scheduling and reminder messages": "Planning en herinneringsberichten",
  "AI answers for recurring customer questions": "AI-antwoorden voor terugkerende klantvragen",
  "Automated handling of common reservation questions": "Automatisch afhandelen van veelgestelde reserveringsvragen",
  "AI support for menu, opening-hours and allergy questions": "AI-ondersteuning voor menu-, openingstijden- en allergievragen",
  "Follow-up and review requests after a visit": "Follow-up en reviewverzoeken na een bezoek",
  "Automatic acknowledgement and sorting of urgent requests": "Automatisch bevestigen en sorteren van urgente aanvragen",
  "Appointment reminders and follow-up": "Afspraakherinneringen en follow-up",
  "AI answers for common service questions": "AI-antwoorden voor veelgestelde servicevragen",
  "Automated document intake and reminders": "Automatische documentintake en herinneringen",
  "AI answers for recurring client questions": "AI-antwoorden voor terugkerende klantvragen",
  "Follow-up for missing documents and deadlines": "Follow-up voor ontbrekende documenten en deadlines",
  "Automatic lead intake and qualification": "Automatische intake en kwalificatie van aanvragen",
  "AI answers for common property questions": "AI-antwoorden voor veelgestelde woningvragen",
  "Follow-up for viewings and enquiries": "Follow-up voor bezichtigingen en aanvragen",
  "Automated appointment questions and reminders": "Automatische afspraakvragen en herinneringen",
  "AI answers for common patient questions": "AI-antwoorden voor veelgestelde patiëntvragen",
  "Recall and follow-up messages": "Herinneringen en follow-upberichten",
  "Automated trial and membership enquiries": "Automatische intake van proef- en lidmaatschapsaanvragen",
  "AI answers for schedule and membership questions": "AI-antwoorden voor rooster- en lidmaatschapsvragen",
  "Follow-up for inactive members": "Follow-up voor inactieve leden",
  "AI answers for common guest questions": "AI-antwoorden voor veelgestelde gastvragen",
  "Automated pre-arrival and follow-up messages": "Automatische berichten voor aankomst en follow-up",
  "Handling of special requests": "Afhandeling van speciale verzoeken",
  "Automatic status questions and delivery updates": "Automatische statusvragen en bezorgupdates",
  "AI support for recurring customer questions": "AI-ondersteuning voor terugkerende klantvragen",
  "Follow-up for failed or changed deliveries": "Follow-up voor mislukte of gewijzigde bezorgingen",
});

const DUTCH_PROBLEMS = Object.freeze({
  barbershops: "mogelijk worden afspraakverzoeken en klantvragen nu telefonisch, aan de balie of via sociale berichten afgehandeld",
  construction: "mogelijk verlopen offerteaanvragen, projectvragen en opvolging via handmatige e-mail of telefoon",
  cleaning: "mogelijk worden nieuwe schoonmaakaanvragen en wijzigingen in de planning één voor één per telefoon of e-mail afgehandeld",
  restaurants: "mogelijk komen reserveringen, menuvragen en wijzigingen via meerdere kanalen binnen en worden die handmatig beantwoord",
  plumbing: "mogelijk is de afhandeling van urgente aanvragen en afspraakwijzigingen afhankelijk van handmatige telefonie",
  accounting: "mogelijk worden klantdocumenten, herinneringen en terugkerende vragen handmatig verwerkt",
  real_estate: "mogelijk moeten woningaanvragen en bezichtigingsverzoeken handmatig worden gesorteerd en opgevolgd",
  dental: "mogelijk worden afspraakverzoeken en terugkerende patiëntvragen handmatig afgehandeld",
  fitness: "mogelijk worden proefaanvragen, lidmaatschapsvragen en follow-up één voor één afgehandeld",
  hotels: "mogelijk vragen gasten voor, tijdens en na een verblijf om herhaalde handmatige antwoorden",
  delivery: "mogelijk worden statusvragen en follow-up rond bezorgingen via meerdere kanalen handmatig afgehandeld",
});

function outreachDraft({ lead, ownerName, businessName, tone = "professional" }) {
  const friendly = tone === "friendly";
  const services = (lead.suggestedServices || []).slice(0, 3);
  const site = lead.website ? ` via ${lead.website}` : "";
  const opening = friendly
    ? `Hoi ${lead.name},\n\nIk zag${site} dat jullie actief zijn in ${lead.industryLabel.toLowerCase()} in ${lead.location}.`
    : `Geachte heer/mevrouw,\n\nIk zag${site} dat ${lead.name} actief is in ${lead.industryLabel.toLowerCase()} in ${lead.location}.`;
  const dutchProblem = DUTCH_PROBLEMS[lead.industry] || "mogelijk worden terugkerende klantcommunicatie en administratie nog handmatig afgehandeld";
  const problem = lead.problemIsAssumption
    ? `Ik weet niet zeker of dit bij jullie speelt, maar ${dutchProblem}.`
    : lead.possibleProblem;
  const serviceText = services.length
    ? services.map((service) => `- ${DUTCH_SERVICES[service] || "Automatisering van een terugkerend proces"}`).join("\n")
    : "- Automatisering van terugkerende communicatie en administratie";
  const close = friendly
    ? `Zou een korte kennismaking van 15 minuten passen? Dan hoor ik graag waar jullie nu de meeste tijd verliezen.\n\nGroet,\n${ownerName}\n${businessName}`
    : `Zou een korte kennismaking van 15 minuten passen? Dan hoor ik graag welke processen nu de meeste tijd kosten.\n\nMet vriendelijke groet,\n${ownerName}\n${businessName}`;
  return {
    subject: `Een korte vraag over ${lead.name}`.slice(0, 160),
    body: `${opening}\n\n${problem}\n\nAvenoris helpt bedrijven met AI en automatisering. Voor ${lead.industryLabel.toLowerCase()} denken we bijvoorbeeld aan:\n${serviceText}\n\n${close}`.slice(0, 5000),
  };
}

export async function createLeadDraft({
  store,
  platformStore,
  businessId,
  leadId,
  userId,
  user,
  membership,
  tone = "professional",
  now = nowIso(),
}) {
  const { lead } = await getLead({ platformStore, businessId, leadId });
  const draft = outreachDraft({
    lead,
    ownerName: clean(user?.name, 80) || "Avenoris",
    businessName: clean(membership?.name, 100) || "Avenoris",
    tone: tone === "friendly" ? "friendly" : "professional",
  });
  const id = crypto.randomUUID();
  await platformStore.run(
    `INSERT INTO lead_drafts
       (id, business_id, lead_id, subject, body, status, language, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, 'draft', 'nl', ?, ?)`,
    id,
    businessId,
    leadId,
    draft.subject,
    draft.body,
    userId,
    now,
  );
  /* The Sales specialist gets a real, persisted task for the review and the
     prepared draft. This is deterministic work: it needs no provider call, but
     it is not a fake progress row. The task output names the exact artifact and
     states that nothing was sent. */
  let salesTaskId = null;
  try {
    const salesAgent = await platformStore.getAgentByKey(businessId, "sales");
    if (salesAgent) {
      salesTaskId = crypto.randomUUID();
      await store.createTask({
        id: salesTaskId,
        businessId,
        userId,
        agentId: salesAgent.id,
        title: `Sales review: ${short(lead.name, 90)}`,
        prompt: "Review the stored potential customer and the prepared email draft. Do not contact the business or send the draft. Record what Avenoris can offer.",
        now,
      });
      await store.finishTask({
        id: salesTaskId,
        businessId,
        status: "completed",
        output: `Prepared a draft for ${lead.name}. Suggested fit: ${(lead.suggestedServices || []).slice(0, 3).join(", ") || "review the stored evidence"}. Nothing was sent.`,
        approval: null,
        now,
      });
      await platformStore
        .recordAgentEvent({
          businessId,
          agentId: salesAgent.id,
          agentKey: "sales",
          taskId: salesTaskId,
          stage: "task.completed",
          status: "completed",
          detail: "Sales review and draft prepared. Nothing was sent.",
          payload: { leadId, draftId: id },
          now,
        })
        .catch(() => null);
    }
  } catch {
    salesTaskId = null;
  }
  await recordLeadEvent(platformStore, {
    businessId,
    leadId,
    userId,
    kind: "draft",
    detail: "A draft email was prepared. Nothing was sent.",
    metadata: { draftId: id, agentKey: "sales", salesTaskId },
    now,
  });
  await platformStore.run(
    `INSERT INTO audit_log
       (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
     VALUES (?, ?, ?, 'lead.draft_created', 'lead', ?, ?, ?)`,
    crypto.randomUUID(),
    userId,
    businessId,
    leadId,
    JSON.stringify({ draftId: id, sent: false }),
    now,
  ).catch(() => null);
  return {
    draft: {
      id,
      subject: draft.subject,
      body: draft.body,
      status: "draft",
      language: "nl",
      createdAt: now,
    },
    salesTaskId,
    warning: lead.contact?.email
      ? "Nothing was sent. Draft only; review it and send it yourself from your own email client."
      : "Nothing was sent. Draft only; no verified public email is stored for this business, so add one before you send.",
  };
}

/* ------------------------------------------------------------------ research */

async function insertLead({ platformStore, businessId, userId, candidate, website, parsed, now, supplied = false, whySelectedOverride = "" }) {
  const observed = {
    websiteVerified: Boolean(website.websiteVerified),
    websiteTitle: website.websiteTitle || "",
    bookingLink: Boolean(website.bookingLink),
    contactForm: Boolean(website.contactForm),
    contactEmail: Boolean(website.contactEmail),
    contactPhone: Boolean(website.contactPhone),
    directoryWebsite: Boolean(candidate.website),
    directoryPhone: Boolean(candidate.phone),
    directoryEmail: Boolean(candidate.email),
    robotsAllowed: website.robotsAllowed,
  };
  const email = website.contactEmail || candidate.email;
  const phone = website.contactPhone || candidate.phone;
  const websiteNormalized = website.website || candidate.website || "";
  const confidence = confidenceFor({
    websiteVerified: website.websiteVerified,
    phone,
    email,
    address: candidate.address,
    bookingLink: website.bookingLink,
    contactForm: website.contactForm,
  });
  const qualified = qualifiesForNotification({
    websiteVerified: website.websiteVerified,
    phone,
    email,
    address: candidate.address,
    location: candidate.location,
  });
  const assessment = assessmentFor(parsed, observed);
  const contactSource = [
    email ? "public listing or business website email" : "",
    phone ? "public listing or business website phone" : "",
    website.websiteVerified ? "verified public homepage" : "",
  ]
    .filter(Boolean)
    .join("; ");
  const whySelected = whySelectedOverride || `Public ${LEAD_SOURCE.name} data names ${candidate.name} as a ${parsed.industryLabel.toLowerCase()} business in ${candidate.location || parsed.location}. ${
    website.websiteVerified
      ? "Its public homepage was reachable and was read once."
      : "No owned homepage could be verified."
  } ${email || phone ? "A public contact channel is available." : "No public contact channel is stored yet."} The possible problem below is an assumption to validate, not a fact.`;
  const dedupeKey = leadDedupeKey({
    name: candidate.name,
    location: candidate.location || parsed.location || "",
    website: websiteNormalized,
  });
  const existing = await platformStore.first(
    "SELECT * FROM leads WHERE business_id = ? AND dedupe_key = ?",
    businessId,
    dedupeKey,
  );
  if (existing) return { created: false, duplicate: true, lead: leadView(existing) };
  const id = crypto.randomUUID();
  const row = {
    id,
    businessId,
    name: candidate.name,
    normalizedName: slug(candidate.name),
    domain: identityDomain(websiteNormalized) || null,
    website: websiteNormalized,
    industry: parsed.industryKey,
    industryLabel: parsed.industryLabel,
    location: candidate.location || parsed.location || "",
    address: candidate.address,
    contactEmail: email || null,
    contactPhone: phone || null,
    contactSource,
    contactVerified: Boolean(email || phone),
    sources: sourcesFor(candidate, website, supplied),
    sourceName: supplied ? "Supplied public business website" : LEAD_SOURCE.name,
    sourceUrl: candidate.sourceUrl,
    sourceLicense: supplied ? "Owned by the business; read once for public facts." : LEAD_SOURCE.license,
    observed,
    possibleProblem: assessment.problem,
    problemEvidence: assessment.evidence,
    suggestedServices: parsed.services,
    whySelected,
    confidence: confidence.level,
    confidenceBasis: confidence.basis,
    status: qualified ? "qualified" : "new",
    notes: "",
    dedupeKey,
    researchDate: now,
  };
  const result = await platformStore.run(
    `INSERT INTO leads
       (id, business_id, name, normalized_name, domain, website, industry, industry_label,
        location, address, contact_email, contact_phone, contact_source, contact_verified,
        source_name, source_url, source_license, sources_json, observed_json, possible_problem,
        problem_evidence, problem_is_assumption, suggested_services_json, why_selected,
        confidence, confidence_basis, status, assigned_agent_key, notes, dedupe_key,
        research_date, created_at, updated_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'research', '', ?, ?, ?, ?, ?)`,
    row.id,
    businessId,
    row.name,
    row.normalizedName,
    row.domain,
    row.website,
    row.industry,
    row.industryLabel,
    row.location,
    row.address,
    row.contactEmail,
    row.contactPhone,
    row.contactSource,
    row.contactVerified ? 1 : 0,
    row.sourceName,
    row.sourceUrl,
    row.sourceLicense,
    JSON.stringify(row.sources),
    JSON.stringify(row.observed),
    row.possibleProblem,
    row.problemEvidence,
    JSON.stringify(row.suggestedServices),
    row.whySelected,
    row.confidence,
    row.confidenceBasis,
    row.status,
    row.dedupeKey,
    row.researchDate,
    now,
    now,
    userId,
  );
  const created = Number(result?.meta?.changes || 0) > 0;
  if (!created) return { created: false, duplicate: true, lead: null };
  const stored = await platformStore.first("SELECT * FROM leads WHERE id = ? AND business_id = ?", id, businessId);
  const view = leadView(stored);
  await recordLeadEvent(platformStore, {
    businessId,
    leadId: id,
    userId,
    kind: "research",
    detail: `Found in ${LEAD_SOURCE.name}. ${website.websiteVerified ? "Public homepage verified." : "Homepage not verified."}`,
    metadata: { sourceUrl: candidate.sourceUrl, qualified, confidence: row.confidence },
    now,
  });
  return { created: true, duplicate: false, lead: view };
}

export async function researchLeads({
  store,
  platformStore,
  env = {},
  businessId,
  userId,
  membership,
  user,
  input,
  now = nowIso(),
  fetchImpl = globalThis.fetch,
  requestDelayMs = 1_100,
  rateLimit = true,
}) {
  if (!platformStore) throw new LeadError("LEAD_STORE_MISSING", "The lead store is not available.", 503);
  if (!store) throw new LeadError("TENANT_STORE_MISSING", "The tenant store is not available.", 503);
  const parsed = parseResearchInput(input);
  const contactEmail =
    typeof env.RESEARCH_CONTACT_EMAIL === "string" && validEmail(env.RESEARCH_CONTACT_EMAIL)
      ? validEmail(env.RESEARCH_CONTACT_EMAIL)
      : "owner@avenoris.tech";
  if (rateLimit) {
    const windowStart = Math.floor(Date.now() / (10 * 60_000)) * (10 * 60_000);
    const receipt = await platformStore.rateLimitConsume({
      key: `lead-research:${businessId}`,
      windowStart,
      max: 3,
    });
    if (!receipt.allowed) {
      throw new LeadError(
        "RESEARCH_RATE_LIMITED",
        "Three research runs per ten minutes is the limit. Keep the source requests small; try again later.",
        429,
      );
    }
  }

  const agents = await store.listBusinessAgents(businessId);
  const agent = agents.find((row) => row.agent_key === "research");
  if (!agent) throw new LeadError("RESEARCH_AGENT_MISSING", "The Research agent is not provisioned for this workspace.", 409);
  if (!agent.enabled || Number(agent.platform_disabled || 0) === 1) {
    throw new LeadError("RESEARCH_AGENT_PAUSED", "The Research agent is paused. Resume it before starting research.", 409);
  }
  const profile = await platformStore.getAgentProfile(businessId, "research").catch(() => null);
  const config = await platformStore.getAgentConfig(businessId, "research").catch(() => null);
  if (config && Number(config.enabled) === 0) {
    throw new LeadError("RESEARCH_AGENT_PAUSED", "The Research agent is disabled for this workspace.", 409);
  }
  const dailyLimit = Number(profile?.daily_task_limit || 0);
  let claimedDay = null;
  if (dailyLimit > 0) {
    const day = now.slice(0, 10);
    const claimed = await platformStore.claimAgentDailyTask({
      businessId,
      agentKey: "research",
      day,
      limit: dailyLimit,
    });
    if (!claimed) {
      throw new LeadError(
        "RESEARCH_DAILY_LIMIT",
        `The Research agent reached its ${dailyLimit} task daily limit.`,
        429,
      );
    }
    claimedDay = day;
  }

  const taskId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  const title = `Research ${parsed.industryLabel} in ${parsed.location}`.slice(0, 120);
  const prompt = `${parsed.queryText}. Use only public business information. Verify each website. Mark possible problems as assumptions. Do not contact anyone.`;
  try {
    await store.createTask({
      id: taskId,
      businessId,
      userId,
      agentId: agent.id,
      title,
      prompt,
      now,
    });
    await platformStore.createTaskRuntime({
      taskId,
      businessId,
      agentKey: "research",
      attempt: 1,
      now,
    });
    await platformStore.recordAgentEvent({
      businessId,
      agentId: agent.id,
      agentKey: "research",
      taskId,
      stage: "task.received",
      status: "info",
      detail: "Public-source candidate research received.",
      payload: { industry: parsed.industryLabel, location: parsed.location, count: parsed.count },
      now,
    });
    await store.updateTaskStatus(taskId, businessId, "running", now);
    await platformStore.markTaskRuntimeStarted(businessId, taskId, now);
    await platformStore.run(
      `INSERT INTO lead_research_runs
         (id, business_id, task_id, agent_key, query, industry, location, source_name,
          status, requested_count, started_at, created_at)
       VALUES (?, ?, ?, 'research', ?, ?, ?, ?, 'running', ?, ?, ?)`,
      runId,
      businessId,
      taskId,
      prompt,
      parsed.industryKey,
      parsed.location,
      LEAD_SOURCE.name,
      parsed.count,
      now,
      now,
    );
    await store.audit({
      actorUserId: userId,
      businessId,
      action: "lead.research_started",
      targetType: "lead_research_run",
      targetId: runId,
      metadata: { industry: parsed.industryKey, location: parsed.location, count: parsed.count },
      now,
    });

    let discovered;
    try {
      discovered = await discoverCandidates({
        parsed,
        fetchImpl,
        contactEmail,
        requestDelayMs,
      });
    } catch (error) {
      throw leadErrorMessage(error);
    }
    const inspected = [];
    for (const candidate of discovered.candidates) {
      const website = await inspectWebsite(candidate.website, { fetchImpl, contactEmail });
      inspected.push({ candidate, website });
    }
    const ranked = inspected
      .map((row) => {
        const email = row.website.contactEmail || row.candidate.email;
        const phone = row.website.contactPhone || row.candidate.phone;
        const qualified = qualifiesForNotification({
          websiteVerified: row.website.websiteVerified,
          phone,
          email,
          address: row.candidate.address,
          location: row.candidate.location,
        });
        const confidence = confidenceFor({
          websiteVerified: row.website.websiteVerified,
          phone,
          email,
          address: row.candidate.address,
          bookingLink: row.website.bookingLink,
          contactForm: row.website.contactForm,
        });
        return { ...row, qualified, confidence: confidence.level };
      })
      .sort((a, b) => {
        const rank = { high: 3, medium: 2, low: 1 };
        return Number(b.qualified) - Number(a.qualified) || rank[b.confidence] - rank[a.confidence];
      });
    const selected = ranked.filter((row) => row.qualified).slice(0, parsed.count);
    const createdLeads = [];
    let duplicates = 0;
    const notifications = [];
    for (const row of selected) {
      const stored = await insertLead({
        platformStore,
        businessId,
        userId,
        candidate: row.candidate,
        website: row.website,
        parsed,
        now,
      });
      if (!stored.created) {
        duplicates += 1;
        continue;
      }
      createdLeads.push(stored.lead);
      const receipt = await notify({
        platformStore,
        env,
        businessId,
        category: "lead_found",
        dedupeKey: `lead:${stored.lead.id}`,
        title: `New potential customer: ${stored.lead.name}`.slice(0, 120),
        body: notificationBody(stored.lead),
        url: `/os/#leads/${stored.lead.id}`,
        severity: "info",
      }).catch((error) => ({
        delivered: 0,
        attempted: 0,
        event: { status: "failed", error: short(error?.message || "Push failed.", 200) },
      }));
      notifications.push({
        leadId: stored.lead.id,
        status: receipt?.event?.status || (receipt?.duplicate ? "duplicate" : "pending"),
        delivered: Number(receipt?.delivered || 0),
        attempted: Number(receipt?.attempted || 0),
        error: receipt?.event?.error || null,
      });
    }
    const skipped = Math.max(0, inspected.length - selected.length);
    const summary = createdLeads.length
      ? `Found ${createdLeads.length} new qualified potential customer${createdLeads.length === 1 ? "" : "s"} from ${LEAD_SOURCE.name}. ${duplicates ? `${duplicates} duplicate${duplicates === 1 ? " was" : "s were"} skipped. ` : ""}${skipped ? `${skipped} candidate${skipped === 1 ? " was" : "s were"} not saved because public verification was too thin.` : ""}`
      : `No new qualified potential customers were stored. ${duplicates ? `${duplicates} duplicate${duplicates === 1 ? " was" : "s were"} skipped. ` : ""}${skipped ? `${skipped} candidate${skipped === 1 ? " was" : "s were"} not saved because public verification was too thin.` : "The public source returned no usable business with enough contact evidence."}`;
    const finishedAt = nowIso();
    await platformStore.run(
      `UPDATE lead_research_runs
          SET status = 'completed', found_count = ?, created_count = ?, duplicate_count = ?,
              skipped_count = ?, finished_at = ?
        WHERE id = ? AND business_id = ?`,
      inspected.length,
      createdLeads.length,
      duplicates,
      skipped,
      finishedAt,
      runId,
      businessId,
    );
    await store.finishTask({
      id: taskId,
      businessId,
      status: "completed",
      output: summary,
      approval: null,
      now: finishedAt,
    });
    await platformStore.markTaskRuntimeFinished(businessId, taskId, finishedAt);
    await platformStore.recordAgentEvent({
      businessId,
      agentId: agent.id,
      agentKey: "research",
      taskId,
      stage: "task.completed",
      status: "completed",
      detail: summary,
      payload: { created: createdLeads.length, duplicates, skipped },
      now: finishedAt,
    });
    await store.addActivity({
      businessId,
      actorUserId: userId,
      kind: "completed",
      detail: `Research · ${summary}`,
      now: finishedAt,
    });
    await store.audit({
      actorUserId: userId,
      businessId,
      action: "lead.research_completed",
      targetType: "lead_research_run",
      targetId: runId,
      metadata: { created: createdLeads.length, duplicates, skipped },
      now: finishedAt,
    });
    return {
      ok: true,
      taskId,
      runId,
      industry: parsed.industryKey,
      industryLabel: parsed.industryLabel,
      location: parsed.location,
      created: createdLeads.length,
      duplicates,
      skipped,
      leads: createdLeads,
      notifications,
      summary,
      source: {
        name: discovered.sourceName,
        url: discovered.sourceUrl,
        license: discovered.sourceLicense,
      },
    };
  } catch (error) {
    const failure = leadErrorMessage(error);
    const finishedAt = nowIso();
    if (claimedDay) {
      await platformStore
        .releaseAgentDailyTask({ businessId, agentKey: "research", day: claimedDay })
        .catch(() => null);
    }
    await platformStore
      .run(
        `UPDATE lead_research_runs SET status = 'failed', error = ?, finished_at = ?
          WHERE id = ? AND business_id = ?`,
        short(failure.message, 400),
        finishedAt,
        runId,
        businessId,
      )
      .catch(() => null);
    await store
      .finishTask({
        id: taskId,
        businessId,
        status: "failed",
        output: null,
        approval: null,
        now: finishedAt,
      })
      .catch(() => null);
    await platformStore.markTaskRuntimeFinished(businessId, taskId, finishedAt).catch(() => null);
    await platformStore
      .recordAgentEvent({
        businessId,
        agentId: agent.id,
        agentKey: "research",
        taskId,
        stage: "task.failed",
        status: "failed",
        detail: failure.message,
        payload: { code: failure.code },
        now: finishedAt,
      })
      .catch(() => null);
    await store
      .addActivity({
        businessId,
        actorUserId: userId,
        kind: "error",
        detail: `Research failed · ${short(failure.message, 180)}`,
        now: finishedAt,
      })
      .catch(() => null);
    await notify({
      platformStore,
      env,
      businessId,
      category: "agent_blocked",
      dedupeKey: `lead-research:${runId}`,
      title: "Avenoris — Research needs attention",
      body: `The Research agent could not complete ${parsed.industryLabel} in ${parsed.location}: ${short(failure.message, 180)}`,
      url: "/os/#leads",
      severity: "warning",
    }).catch(() => null);
    throw failure;
  }
}

/* A direct, supplied website is a separate research path: there is no directory
   listing, so the homepage is the only source. It stores nothing when robots or
   the page cannot be read, and it never guesses a contact detail. */
export async function researchSuppliedWebsite({
  store,
  platformStore,
  env = {},
  businessId,
  userId,
  membership,
  user,
  url,
  now = nowIso(),
  fetchImpl = globalThis.fetch,
  rateLimit = true,
}) {
  if (!platformStore) throw new LeadError("LEAD_STORE_MISSING", "The lead store is not available.", 503);
  if (!store) throw new LeadError("TENANT_STORE_MISSING", "The tenant store is not available.", 503);
  if (membership?.role !== "owner") {
    throw new LeadError("FORBIDDEN", "Business owner access is required.", 403);
  }
  const normalized = normalizeWebsite(url);
  if (!normalized) {
    throw new LeadError("RESEARCH_URL_INVALID", "Give a public HTTPS business website, without a login or private path.", 400);
  }
  if (!identityDomain(normalized.toString())) {
    throw new LeadError(
      "RESEARCH_URL_SHARED",
      "A social profile or shared directory is not an owned business website. Send the business's own website.",
      400,
    );
  }
  const contactEmail =
    typeof env.RESEARCH_CONTACT_EMAIL === "string" && validEmail(env.RESEARCH_CONTACT_EMAIL)
      ? validEmail(env.RESEARCH_CONTACT_EMAIL)
      : "owner@avenoris.tech";
  if (rateLimit) {
    const windowStart = Math.floor(Date.now() / (10 * 60_000)) * (10 * 60_000);
    const receipt = await platformStore.rateLimitConsume({
      key: `lead-research:${businessId}`,
      windowStart,
      max: 3,
    });
    if (!receipt.allowed) {
      throw new LeadError(
        "RESEARCH_RATE_LIMITED",
        "Three research runs per ten minutes is the limit. Keep the source requests small; try again later.",
        429,
      );
    }
  }
  const agents = await store.listBusinessAgents(businessId);
  const agent = agents.find((row) => row.agent_key === "research");
  if (!agent || !agent.enabled || Number(agent.platform_disabled || 0) === 1) {
    throw new LeadError("RESEARCH_AGENT_PAUSED", "The Research agent is unavailable or paused.", 409);
  }
  const website = await inspectWebsite(normalized.toString(), { fetchImpl, contactEmail });
  if (!website.websiteVerified) {
    throw new LeadError(
      "RESEARCH_URL_UNVERIFIED",
      `The supplied website could not be read: ${short(website.error || "no public HTML was returned", 220)} No lead was stored.`,
      400,
    );
  }
  const title = clean(website.websiteTitle, 160);
  const name =
    clean(title.split(/\s+[|·–—]\s+/)[0], 100) ||
    normalizeDomain(normalized.toString()).replace(/\./g, " ");
  const parsed = {
    key: "other",
    industryKey: "other",
    industryLabel: "Local business",
    searchTerm: "",
    services: GENERIC_SERVICES,
    problem: "Repetitive customer communication, administration or follow-up may currently be handled manually.",
  };
  const candidate = {
    osmType: "",
    osmId: "",
    sourceUrl: normalized.toString(),
    name,
    category: "",
    type: "",
    website: normalized.toString(),
    email: website.contactEmail || "",
    phone: website.contactPhone || "",
    location: "",
    address: "",
    tags: {},
    displayName: normalized.toString(),
  };
  const taskId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  await store.createTask({
    id: taskId,
    businessId,
    userId,
    agentId: agent.id,
    title: `Research supplied website: ${short(name, 80)}`,
    prompt: `Research the supplied public website ${normalized.toString()}. Use only its public homepage. Do not contact anyone.`,
    now,
  });
  await platformStore.createTaskRuntime({ taskId, businessId, agentKey: "research", attempt: 1, now });
  await store.updateTaskStatus(taskId, businessId, "running", now);
  await platformStore.markTaskRuntimeStarted(businessId, taskId, now);
  await platformStore.run(
    `INSERT INTO lead_research_runs
       (id, business_id, task_id, agent_key, query, industry, location, source_name,
        status, requested_count, started_at, created_at)
     VALUES (?, ?, ?, 'research', ?, 'other', '', 'Supplied public business website', 'running', 1, ?, ?)`,
    runId,
    businessId,
    taskId,
    normalized.toString(),
    now,
    now,
  );
  const whySelected = `You supplied ${normalized.hostname} as the public business website. Avenoris read the homepage once; no directory listing was used. ${
    website.contactEmail || website.contactPhone
      ? "A public contact channel was found on the site."
      : "No public email or phone was found; do not guess one."
  } The possible problem below is an assumption to validate, not a fact.`;
  let stored;
  try {
    stored = await insertLead({
      platformStore,
      businessId,
      userId,
      candidate,
      website,
      parsed,
      now,
      supplied: true,
      whySelectedOverride: whySelected,
    });
  } catch (error) {
    const failure = leadErrorMessage(error);
    const failedAt = nowIso();
    await store
      .finishTask({ id: taskId, businessId, status: "failed", output: null, approval: null, now: failedAt })
      .catch(() => null);
    await platformStore.markTaskRuntimeFinished(businessId, taskId, failedAt).catch(() => null);
    await platformStore
      .run(
        `UPDATE lead_research_runs SET status = 'failed', error = ?, finished_at = ?
          WHERE id = ? AND business_id = ?`,
        short(failure.message, 400),
        failedAt,
        runId,
        businessId,
      )
      .catch(() => null);
    throw failure;
  }
  const created = stored.created ? 1 : 0;
  const duplicates = stored.created ? 0 : 1;
  const notifications = [];
  if (stored.created && stored.lead.status === "qualified") {
    const receipt = await notify({
      platformStore,
      env,
      businessId,
      category: "lead_found",
      dedupeKey: `lead:${stored.lead.id}`,
      title: `New potential customer: ${stored.lead.name}`.slice(0, 120),
      body: notificationBody(stored.lead),
      url: `/os/#leads/${stored.lead.id}`,
      severity: "info",
    }).catch((error) => ({
      delivered: 0,
      attempted: 0,
      event: { status: "failed", error: short(error?.message || "Push failed.", 200) },
    }));
    notifications.push({
      leadId: stored.lead.id,
      status: receipt?.event?.status || (receipt?.duplicate ? "duplicate" : "pending"),
      delivered: Number(receipt?.delivered || 0),
      attempted: Number(receipt?.attempted || 0),
      error: receipt?.event?.error || null,
    });
  }
  const summary = created
    ? `Stored ${stored.lead.name} from the supplied public website. ${notifications.length ? "A notification event was recorded." : "No qualified contact detail was found, so no notification was sent."}`
    : `The supplied website is already stored for ${stored.lead?.name || name}; no duplicate was created.`;
  const finishedAt = nowIso();
  await store.finishTask({
    id: taskId,
    businessId,
    status: "completed",
    output: summary,
    approval: null,
    now: finishedAt,
  });
  await platformStore.markTaskRuntimeFinished(businessId, taskId, finishedAt);
  await platformStore.recordAgentEvent({
    businessId,
    agentId: agent.id,
    agentKey: "research",
    taskId,
    stage: "task.completed",
    status: "completed",
    detail: summary,
    payload: { created, duplicates, suppliedUrl: normalized.toString() },
    now: finishedAt,
  });
  await store.addActivity({
    businessId,
    actorUserId: userId,
    kind: "completed",
    detail: `Research · ${summary}`,
    now: finishedAt,
  });
  await platformStore.run(
    `UPDATE lead_research_runs
        SET status = 'completed', found_count = 1, created_count = ?, duplicate_count = ?,
            skipped_count = 0, finished_at = ?
      WHERE id = ? AND business_id = ?`,
    created,
    duplicates,
    finishedAt,
    runId,
    businessId,
  );
  await store.audit({
    actorUserId: userId,
    businessId,
    action: "lead.research_completed",
    targetType: "lead_research_run",
    targetId: runId,
    metadata: { created, duplicates, suppliedUrl: normalized.toString() },
    now: finishedAt,
  });
  return {
    ok: true,
    taskId,
    runId,
    industry: "other",
    industryLabel: "Local business",
    location: "",
    created,
    duplicates,
    skipped: 0,
    leads: stored.created ? [stored.lead] : [],
    notifications,
    summary,
    source: { name: "Supplied public business website", url: normalized.toString(), license: "Owned by the business; read once for public facts." },
  };
}

/* --------------------------------------------------------- assistant intents */

export function parseLeadAssistantIntent(instruction) {
  const text = clean(instruction, 2000);
  const lower = text.toLowerCase();
  if (!text || /\bhow\b|\bhoe\b|\bwhy\b|\bwaarom\b/.test(lower)) return null;
  const urlMatch = /(https?:\/\/[^\s<>"')\]]+)/i.exec(text);
  if (urlMatch && /\b(research|onderzoek|analy[sz]e|check|bekijk)\b/.test(lower)) {
    return { kind: "research_url", url: urlMatch[1].replace(/[.,;:!?]+$/, "") };
  }
  if (/\bresearch this business\b|\bonderzoek dit bedrijf\b/.test(lower)) {
    return {
      kind: "research_missing_url",
      message: "Send the public website URL of the business, for example: “Research this business: https://example.nl”. Nothing was stored.",
    };
  }
  const knownIndustry = Object.values(INDUSTRIES).some((definition) =>
    definition.aliases.some((alias) => lower.includes(alias)),
  );
  const research =
    /\b(find|search|research|discover|vind|zoek|onderzoek)\b/.test(lower) &&
    (/\b(business|businesses|company|companies|prospect|prospects|lead|leads|klant|klanten|bedrijf|bedrijven)\b/.test(lower) ||
      knownIndustry);
  if (research) {
    let parsed;
    try {
      parsed = parseResearchInput({ query: text });
    } catch (error) {
      const label = clean(
        text
          .replace(/\b(?:find|search|research|discover|vind|zoek|onderzoek)\b/gi, " ")
          .replace(/\b\d{1,2}\b/g, " ")
          .replace(/\b(?:business|businesses|company|companies|prospect|prospects|lead|leads|klant|klanten|bedrijf|bedrijven)\b/gi, " ")
          .replace(/\b(?:that|which|who|die|dat)\b.*$/i, " "),
        80,
      );
      return {
        kind: "research_missing_location",
        message: label
          ? `I can research ${label.toLowerCase()}, but I need a city or region. For example: “Find 3 ${label.toLowerCase()} in Amsterdam.” Nothing was started.`
          : "I can research real public businesses, but I need an industry and a city or region. For example: “Find 3 barbershops in Amsterdam.” Nothing was started.",
      };
    }
    return { kind: "research", parsed };
  }
  if (/\b(show|list|best|toon|laat|beste)\b/.test(lower) && /\b(lead|leads|prospect|prospects|customer|customers|klant|klanten)\b/.test(lower)) {
    return { kind: "list" };
  }
  const asksForEmail = /\b(draft|prepare|write|stel|schrijf|maak)\b/.test(lower) && /\b(e-?mail|mail|bericht|message)\b/.test(lower);
  const explicitlyNoSend =
    /\b(do not|don't|never|niet|geen)\b.{0,24}\b(send|sent|stuur|verstuur|mail it)\b/.test(lower) ||
    /\b(zonder|without)\b.{0,24}\b(send|sending|versturen|te versturen)\b/.test(lower);
  const asksToSend = /\b(send|sent|stuur|verstuur|mail it)\b/.test(lower);
  if (asksForEmail && (!asksToSend || explicitlyNoSend)) {
    return { kind: "draft" };
  }
  return null;
}

export async function handleLeadAssistantIntent({
  store,
  platformStore,
  env,
  membership,
  user,
  instruction,
  now = nowIso(),
}) {
  const intent = parseLeadAssistantIntent(instruction);
  if (!intent) return null;
  const businessId = membership.business_id;
  if (membership.role !== "owner") {
    return { answer: "Only the business owner can research or manage potential customers. Nothing was changed." };
  }
  if (intent.kind === "research_missing_location") return { answer: intent.message };
  if (intent.kind === "research_missing_url") return { answer: intent.message, mode: "answer" };

  if (intent.kind === "research_url") {
    try {
      const result = await researchSuppliedWebsite({
        store,
        platformStore,
        env,
        businessId,
        userId: user.id,
        membership,
        user,
        url: intent.url,
        now,
      });
      return {
        answer: `${result.summary} No customer was contacted and no paid AI was used.`,
        mode: "agent",
        taskId: result.taskId,
        leads: result.leads,
        source: result.source,
        notifications: result.notifications,
      };
    } catch (error) {
      return {
        answer: `I could not research that website: ${short(error?.message || "the public homepage failed.", 320)} Nothing was invented or sent.`,
        mode: "error",
        blocked: true,
      };
    }
  }

  if (intent.kind === "research") {
    try {
      const result = await researchLeads({
        store,
        platformStore,
        env,
        businessId,
        userId: user.id,
        membership,
        user,
        input: {
          query: clean(instruction, 500),
          industry: intent.parsed.industryLabel,
          location: intent.parsed.location,
          count: intent.parsed.count,
        },
        now,
      });
      const names = result.leads.map((lead) => lead.name).slice(0, 5);
      const fallback = result.notifications.every((row) => row.delivered > 0)
        ? "The notification delivery was attempted."
        : "Push delivery was not confirmed. The new reports are in Potential customers.";
      return {
        answer: `${result.summary}${names.length ? `\n\n${names.map((name) => `- ${name}`).join("\n")}` : ""}\n\n${fallback} No customer was contacted and no paid AI was used.`,
        mode: "agent",
        taskId: result.taskId,
        leads: result.leads,
        source: result.source,
        notifications: result.notifications,
      };
    } catch (error) {
      return {
        answer: `I could not complete the research: ${short(error?.message || "the public source failed.", 300)} Nothing was invented or sent.`,
        mode: "error",
        blocked: true,
      };
    }
  }

  if (intent.kind === "list") {
    const data = await listLeads({ platformStore, businessId });
    if (!data.leads.length) {
      return { answer: "There are no stored potential customers yet. Ask me to find a small set, for example three barbershops in Amsterdam.", mode: "answer" };
    }
    const best = data.leads
      .filter((lead) => ["qualified", "interesting", "contacted"].includes(lead.status))
      .slice(0, 5);
    const rows = (best.length ? best : data.leads.slice(0, 5)).map(
      (lead) => `- ${lead.name} · ${lead.industryLabel} · ${lead.location} · ${lead.confidence} confidence · ${lead.status}`,
    );
    return {
      answer: `${rows.length} stored potential customer${rows.length === 1 ? "" : "s"}:\n${rows.join("\n")}\n\nOpen Potential customers for the full reports. No customer was contacted.`,
      mode: "answer",
      leads: best,
    };
  }

  const data = await listLeads({ platformStore, businessId });
  if (!data.leads.length) {
    return {
      answer: "There are no stored potential customers to draft an email for. Research a small set first.",
      mode: "answer",
    };
  }
  const lowered = clean(instruction, 2000).toLowerCase();
  let selected = data.leads.find((lead) => lowered.includes(lead.name.toLowerCase()));
  if (!selected) {
    const eligible = data.leads.filter((lead) => ["qualified", "interesting", "contacted"].includes(lead.status));
    if (eligible.length === 1) selected = eligible[0];
  }
  if (!selected) {
    const names = data.leads.slice(0, 6).map((lead) => `- ${lead.name}`).join("\n");
    return {
      answer: `Which potential customer do you mean? Name one of the stored businesses:\n${names}\n\nNothing was sent.`,
      mode: "answer",
    };
  }
  const result = await createLeadDraft({
    store,
    platformStore,
    businessId,
    leadId: selected.id,
    userId: user.id,
    user,
    membership,
    now,
  });
  return {
    answer: `Prepared an email draft for ${selected.name}. It is stored as a draft; nothing was sent and no customer was contacted.\n\nSubject: ${result.draft.subject}\n\n${result.draft.body}\n\n${result.warning}`,
    mode: "answer",
    lead: selected,
    draft: result.draft,
    warning: result.warning,
  };
}
