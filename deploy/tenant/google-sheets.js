/* Google Sheets read and append through the stored Google OAuth token.

   The connection is the `google_sheets` provider. Only a spreadsheet id and a
   range are accepted; the token stays server-side. A missing scope, a revoked
   token and a Google error are reported as such, never as an empty sheet. */

import { getAccessToken } from "./integrations.js";

const TIMEOUT_MS = 15000;
const SPREADSHEET_ID = /^[A-Za-z0-9_-]{20,120}$/;
const RANGE = /^[A-Za-z0-9 _'!.:$-]{1,120}$/;
const MAX_ROWS = 100;
const MAX_COLUMNS = 26;
const MAX_CELL = 1000;

export class SheetsError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "SheetsError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export function validateSpreadsheetId(value) {
  const id = String(value || "").trim();
  if (!SPREADSHEET_ID.test(id)) {
    throw new SheetsError(
      "SHEETS_ID_INVALID",
      "Paste the spreadsheet id from its URL: the long value between /d/ and /edit.",
      400,
    );
  }
  return id;
}

export function validateRange(value, fallback) {
  const range = String(value || fallback || "").trim();
  if (!RANGE.test(range)) {
    throw new SheetsError(
      "SHEETS_RANGE_INVALID",
      "Use a range such as A1:D20 or Sheet1!A1:D20.",
      400,
    );
  }
  return range;
}

export function validateValues(value) {
  if (!Array.isArray(value) || !value.length) {
    throw new SheetsError("SHEETS_VALUES_INVALID", "Send at least one row of values.", 400);
  }
  if (value.length > MAX_ROWS) {
    throw new SheetsError("SHEETS_VALUES_TOO_LARGE", `Send at most ${MAX_ROWS} rows.`, 400);
  }
  return value.map((row) => {
    if (!Array.isArray(row) || !row.length || row.length > MAX_COLUMNS) {
      throw new SheetsError(
        "SHEETS_VALUES_INVALID",
        `Each row must be an array of 1 to ${MAX_COLUMNS} cells.`,
        400,
      );
    }
    return row.map((cell) => {
      if (typeof cell !== "string" && typeof cell !== "number" && typeof cell !== "boolean") {
        throw new SheetsError("SHEETS_VALUES_INVALID", "A cell must be text, a number or true/false.", 400);
      }
      if (typeof cell === "string" && cell.length > MAX_CELL) {
        throw new SheetsError(
          "SHEETS_CELL_TOO_LONG",
          `A cell is longer than ${MAX_CELL} characters. Shorten it; nothing was written.`,
          400,
        );
      }
      return cell;
    });
  });
}

async function googleRequest(url, token, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers || {}),
      },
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
      throw new SheetsError(
        "GOOGLE_REAUTH_REQUIRED",
        "Google rejected the token. Reconnect Google Sheets.",
        409,
      );
    }
    if (response.status === 403) {
      throw new SheetsError(
        "GOOGLE_SCOPE_REQUIRED",
        "The Google connection does not grant Sheets access. Reconnect it and approve the Sheets scope.",
        409,
      );
    }
    if (response.status === 404) {
      throw new SheetsError(
        "SHEETS_NOT_FOUND",
        "Google did not find that spreadsheet. Check the id and that the connected Google account can open it.",
        404,
      );
    }
    if (!response.ok) {
      throw new SheetsError(
        "SHEETS_REQUEST_FAILED",
        `Google Sheets returned HTTP ${response.status}.`,
        response.status >= 500 ? 502 : 400,
        { status: response.status },
      );
    }
    return data || {};
  } catch (error) {
    if (error instanceof SheetsError) throw error;
    if (error?.name === "AbortError") {
      throw new SheetsError("SHEETS_TIMEOUT", "Google Sheets did not answer in time.", 504);
    }
    throw new SheetsError("SHEETS_UNREACHABLE", "Google Sheets could not be reached.", 502);
  } finally {
    clearTimeout(timer);
  }
}

export async function sheetsRead({
  platformStore,
  env,
  businessId,
  spreadsheetId,
  range,
}) {
  const id = validateSpreadsheetId(spreadsheetId);
  const target = validateRange(range, "A1:E20");
  const token = await getAccessToken({ platformStore, env, businessId, provider: "google_sheets" });
  const data = await googleRequest(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}/values/${encodeURIComponent(target)}?majorDimension=ROWS`,
    token,
  );
  const rows = Array.isArray(data.values) ? data.values : [];
  return {
    spreadsheetId: id,
    range: data.range || target,
    rowCount: rows.length,
    rows: rows.map((row) => (Array.isArray(row) ? row : []).slice(0, MAX_COLUMNS)),
  };
}

export async function sheetsAppend({
  platformStore,
  env,
  businessId,
  spreadsheetId,
  range,
  values,
}) {
  const id = validateSpreadsheetId(spreadsheetId);
  const target = validateRange(range, "A1");
  const rows = validateValues(values);
  const token = await getAccessToken({ platformStore, env, businessId, provider: "google_sheets" });
  const data = await googleRequest(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}/values/${encodeURIComponent(
      target,
    )}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    token,
    { method: "POST", body: JSON.stringify({ values: rows, majorDimension: "ROWS" }) },
  );
  return {
    spreadsheetId: id,
    updatedRange: data.updates?.updatedRange || target,
    updatedRows: Number(data.updates?.updatedRows || rows.length),
    updatedCells: Number(data.updates?.updatedCells || 0),
    appended: rows.length,
  };
}
