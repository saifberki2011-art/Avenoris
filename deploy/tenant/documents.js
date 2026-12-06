/* Business brain documents: upload, text extraction, chunking and retrieval.

   Document content is tenant data. It is never treated as instructions by the
   AI engine; retrieved chunks are labelled as untrusted reference material.

   PDF extraction is deliberately honest: it handles text-bearing PDFs whose
   streams use FlateDecode or no compression. Scanned/image-only PDFs are marked
   needs_ocr instead of being reported as extracted. There is no OCR runtime. */

import { TenantError } from "./auth.js";

export const DOCUMENT_LIMITS = Object.freeze({
  maxBytes: 5 * 1024 * 1024,
  maxInlineBytes: 1_200_000,
  maxTextChars: 200_000,
  chunkChars: 1000,
  chunkOverlap: 120,
  maxChunks: 400,
});

const TEXT_MIME = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/html",
  "application/json",
  "application/xml",
  "text/xml",
]);

const SUPPORTED_MIME = new Set([...TEXT_MIME, "application/pdf"]);

export function base64Encode(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function base64Decode(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

export function stripHtml(value) {
  return decodeEntities(
    value
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function decodePdfLiteral(value) {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character !== "\\") {
      result += character;
      continue;
    }
    const next = value[index + 1];
    index += 1;
    if (next === "n") result += "\n";
    else if (next === "r") result += "\r";
    else if (next === "t") result += "\t";
    else if (next === "b") result += "\b";
    else if (next === "f") result += "\f";
    else if (next === "(") result += "(";
    else if (next === ")") result += ")";
    else if (next === "\\") result += "\\";
    else if (next && /[0-7]/.test(next)) {
      let octal = next;
      while (octal.length < 3 && /[0-7]/.test(value[index + 1] || "")) {
        octal += value[index + 1];
        index += 1;
      }
      result += String.fromCharCode(Number.parseInt(octal, 8));
    } else if (next === "\n") {
      // line continuation
    } else if (next) {
      result += next;
    }
  }
  return result;
}

function decodePdfHex(value) {
  const clean = value.replace(/[^0-9a-fA-F]/g, "");
  if (!clean) return "";
  const padded = clean.length % 2 ? `${clean}0` : clean;
  let result = "";
  for (let index = 0; index < padded.length; index += 2) {
    result += String.fromCharCode(Number.parseInt(padded.slice(index, index + 2), 16));
  }
  return result;
}

export function pdfOperatorsToText(content) {
  const parts = [];
  const literal = /\((?:\\.|[^\\()])*\)\s*(?:Tj|'|")/g;
  for (const match of content.matchAll(literal)) {
    const raw = match[0].slice(1, match[0].lastIndexOf(")"));
    const text = decodePdfLiteral(raw);
    if (text.trim()) parts.push(text);
  }
  const array = /\[((?:\\.|[^\]\\])*)\]\s*TJ/g;
  for (const match of content.matchAll(array)) {
    const inner = match[1];
    let piece = "";
    for (const token of inner.matchAll(/\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]*>/g)) {
      const value = token[0];
      if (value.startsWith("(")) piece += decodePdfLiteral(value.slice(1, -1));
      else if (value.startsWith("<")) piece += decodePdfHex(value);
    }
    if (piece.trim()) parts.push(piece);
  }
  const hex = /<([0-9a-fA-F\s]+)>\s*Tj/g;
  for (const match of content.matchAll(hex)) {
    const text = decodePdfHex(match[1]);
    if (text.trim()) parts.push(text);
  }
  return parts.join(" ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

async function inflate(bytes) {
  if (typeof DecompressionStream !== "function") return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function latin1(bytes) {
  let value = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    value += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return value;
}

export async function extractPdfText(bytes) {
  const source = latin1(bytes);
  const parts = [];
  let cursor = 0;
  while (cursor < source.length) {
    const streamAt = source.indexOf("stream", cursor);
    if (streamAt === -1) break;
    let start = streamAt + "stream".length;
    if (source[start] === "\r") start += 1;
    if (source[start] === "\n") start += 1;
    const end = source.indexOf("endstream", start);
    if (end === -1) break;
    let data = source.slice(start, end);
    if (data.endsWith("\r\n")) data = data.slice(0, -2);
    else if (data.endsWith("\n")) data = data.slice(0, -1);
    const dictionary = source.slice(Math.max(0, streamAt - 400), streamAt);
    const compressed = /\/FlateDecode/.test(dictionary);
    let contentBytes = null;
    if (compressed) {
      const raw = Uint8Array.from(data, (character) => character.charCodeAt(0) & 0xff);
      contentBytes = await inflate(raw);
    } else if (!/\/Image|\/DCTDecode|\/JPXDecode/.test(dictionary)) {
      contentBytes = Uint8Array.from(data, (character) => character.charCodeAt(0) & 0xff);
    }
    if (contentBytes) {
      const text = pdfOperatorsToText(latin1(contentBytes));
      if (text) parts.push(text);
    }
    cursor = end + "endstream".length;
  }
  const merged = parts.join("\n").replace(/[ \t]{2,}/g, " ").trim();
  return merged.slice(0, DOCUMENT_LIMITS.maxTextChars);
}

export async function extractDocumentText({ name, mimeType, bytes }) {
  const normalized = String(mimeType || "").toLowerCase().split(";")[0].trim();
  if (normalized === "application/pdf" || /\.pdf$/i.test(name)) {
    const text = await extractPdfText(bytes);
    return text.length >= 40
      ? { text, extraction: "pdf-text", needsOcr: false }
      : { text: "", extraction: "pdf-no-text-layer", needsOcr: true };
  }
  if (TEXT_MIME.has(normalized) || /\.(txt|md|markdown|csv|json|html?|xml)$/i.test(name)) {
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const text = normalized === "text/html" || /\.html?$/i.test(name)
      ? stripHtml(decoded)
      : decoded;
    return {
      text: text.slice(0, DOCUMENT_LIMITS.maxTextChars),
      extraction: "text",
      needsOcr: false,
    };
  }
  throw new TenantError(
    "UNSUPPORTED_DOCUMENT",
    "Use a text, Markdown, CSV, JSON, HTML or text-based PDF file.",
    415,
  );
}

export function chunkText(text, maxChars = DOCUMENT_LIMITS.chunkChars) {
  const clean = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/);
  const chunks = [];
  let current = "";
  const push = () => {
    if (current.trim()) chunks.push(current.trim().slice(0, maxChars * 2));
    current = "";
  };
  for (const paragraph of paragraphs) {
    if (paragraph.length > maxChars) {
      push();
      const sentences = paragraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [paragraph];
      for (const sentence of sentences) {
        if ((current + sentence).length > maxChars) push();
        current += `${current ? " " : ""}${sentence.trim()}`;
      }
      push();
      continue;
    }
    if ((current + "\n\n" + paragraph).length > maxChars) push();
    current += `${current ? "\n\n" : ""}${paragraph}`;
  }
  push();
  const overlap = DOCUMENT_LIMITS.chunkOverlap;
  const withOverlap = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const previous = index > 0 ? chunks[index - 1].slice(-overlap) : "";
    withOverlap.push(`${previous ? `${previous} ` : ""}${chunks[index]}`.trim());
  }
  return withOverlap.slice(0, DOCUMENT_LIMITS.maxChunks);
}

function safeFileName(value) {
  const name = String(value || "").trim().replace(/[\\/:*?"<>|]/g, "-");
  return name.slice(0, 160) || "document";
}

export function validateUpload(body) {
  const name = safeFileName(body?.name);
  const mimeType = String(body?.mimeType || "").toLowerCase().split(";")[0].trim();
  const content = typeof body?.contentBase64 === "string" ? body.contentBase64 : "";
  if (!content) {
    throw new TenantError("DOCUMENT_REQUIRED", "A base64-encoded file is required.", 400);
  }
  if (content.length > Math.ceil((DOCUMENT_LIMITS.maxBytes * 4) / 3) + 1000) {
    throw new TenantError("DOCUMENT_TOO_LARGE", "Documents are limited to 5 MB.", 413);
  }
  if (!SUPPORTED_MIME.has(mimeType) && !/\.(txt|md|markdown|csv|json|html?|xml|pdf)$/i.test(name)) {
    throw new TenantError(
      "UNSUPPORTED_DOCUMENT",
      "Use a text, Markdown, CSV, JSON, HTML or text-based PDF file.",
      415,
    );
  }
  let bytes;
  try {
    bytes = base64Decode(content);
  } catch {
    throw new TenantError("INVALID_BASE64", "The file content is not valid base64.", 400);
  }
  if (!bytes.length) {
    throw new TenantError("DOCUMENT_EMPTY", "The file is empty.", 400);
  }
  if (bytes.length > DOCUMENT_LIMITS.maxBytes) {
    throw new TenantError("DOCUMENT_TOO_LARGE", "Documents are limited to 5 MB.", 413);
  }
  return { name, mimeType: mimeType || "application/octet-stream", bytes };
}

export async function storeUpload({ platformStore, env, businessId, userId, body, now }) {
  const { name, mimeType, bytes } = validateUpload(body);
  const id = crypto.randomUUID();
  const r2 = env?.FILES && typeof env.FILES.put === "function" ? env.FILES : null;
  let storage = "d1";
  let storageKey = null;
  let contentB64 = null;
  if (r2) {
    storageKey = `tenants/${businessId}/documents/${id}`;
    await r2.put(storageKey, bytes, {
      httpMetadata: { contentType: mimeType },
      customMetadata: { businessId, documentId: id },
    });
    storage = "r2";
  } else {
    if (bytes.length > DOCUMENT_LIMITS.maxInlineBytes) {
      throw new TenantError(
        "STORAGE_NOT_CONFIGURED",
        "Files above 1.2 MB need the FILES (R2) binding. No object storage is configured.",
        503,
      );
    }
    contentB64 = base64Encode(bytes);
  }
  return platformStore.createDocument({
    id,
    businessId,
    userId,
    name,
    mimeType,
    sizeBytes: bytes.length,
    storage,
    storageKey,
    contentB64,
    now,
  });
}

export async function loadDocumentBytes({ platformStore, env, document }) {
  if (document.storage === "r2") {
    const r2 = env?.FILES;
    if (!r2 || typeof r2.get !== "function") {
      throw new TenantError(
        "STORAGE_NOT_CONFIGURED",
        "This document is stored in object storage, which is not configured.",
        503,
      );
    }
    const object = await r2.get(document.storage_key);
    if (!object) {
      throw new TenantError("DOCUMENT_MISSING", "The stored file is no longer available.", 404);
    }
    return new Uint8Array(await object.arrayBuffer());
  }
  if (!document.content_b64) {
    throw new TenantError("DOCUMENT_MISSING", "The stored file is no longer available.", 404);
  }
  return base64Decode(document.content_b64);
}

export async function processDocument({ platformStore, env, businessId, documentId, now }) {
  const document = await platformStore.getDocument(businessId, documentId);
  if (!document) {
    throw new TenantError("DOCUMENT_NOT_FOUND", "Document not found.", 404);
  }
  try {
    const bytes = await loadDocumentBytes({ platformStore, env, document });
    const extracted = await extractDocumentText({
      name: document.name,
      mimeType: document.mime_type,
      bytes,
    });
    if (extracted.needsOcr) {
      await platformStore.updateDocument({
        businessId,
        documentId,
        status: "needs_ocr",
        textChars: 0,
        extraction: extracted.extraction,
        error: "No text layer found. OCR is not available in this runtime.",
        now,
      });
      return platformStore.getDocument(businessId, documentId);
    }
    const chunks = chunkText(extracted.text);
    if (!chunks.length) {
      await platformStore.updateDocument({
        businessId,
        documentId,
        status: "failed",
        textChars: 0,
        extraction: extracted.extraction,
        error: "No readable text was found.",
        now,
      });
      return platformStore.getDocument(businessId, documentId);
    }
    await platformStore.addDocumentChunks(businessId, documentId, chunks, now);
    await platformStore.updateDocument({
      businessId,
      documentId,
      status: "extracted",
      textChars: extracted.text.length,
      extraction: extracted.extraction,
      error: null,
      now,
    });
    return platformStore.getDocument(businessId, documentId);
  } catch (error) {
    await platformStore.updateDocument({
      businessId,
      documentId,
      status: "failed",
      textChars: 0,
      extraction: "error",
      error: String(error?.message || "Extraction failed.").slice(0, 300),
      now,
    });
    if (error instanceof TenantError) throw error;
    throw new TenantError("EXTRACTION_FAILED", "The document could not be read.", 422);
  }
}

export async function searchBusinessBrain({ platformStore, businessId, query, limit = 6 }) {
  const normalized = String(query || "").trim().slice(0, 200);
  if (!normalized) return { memory: [], documents: [] };
  const memory = await platformStore.all(
    `SELECT title, content, kind, pinned FROM business_memory
      WHERE business_id = ? AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')
      ORDER BY pinned DESC, updated_at DESC LIMIT ?`,
    businessId,
    `%${normalized.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
    `%${normalized.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
    Math.min(Math.max(Number(limit) || 6, 1), 12),
  ).catch(() => []);
  const documents = await platformStore.searchDocumentChunks(businessId, normalized, limit);
  return { memory, documents };
}
