/* Shared hostname guard for tenant-supplied outbound URLs.

   This blocks literal loopback, private, link-local, carrier-grade NAT and
   metadata hosts. It does not resolve DNS, so a public hostname that resolves
   to a private address (DNS rebinding) remains a documented residual risk;
   outbound requests also disable redirects. */

function ipv4Parts(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  if (numbers.some((number) => Number.isNaN(number) || number > 255)) return null;
  return numbers;
}

export function isPrivateHostname(value) {
  let host = String(value || "").trim().toLowerCase();
  if (!host) return true;
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  host = host.replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) return true;
  if (host === "metadata.google.internal" || host === "metadata") return true;

  const ipv4 = ipv4Parts(host);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }

  if (host === "::" || host === "::1") return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
  if (host.startsWith("::ffff:")) {
    const mapped = host.slice("::ffff:".length);
    return ipv4Parts(mapped) ? isPrivateHostname(mapped) : true;
  }
  return false;
}

export function assertPublicHttpsUrl(value, { code, message }) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    const error = new Error(message || "A valid HTTPS URL is required.");
    error.code = code;
    throw error;
  }
  if (url.protocol !== "https:") {
    const error = new Error("Only HTTPS URLs are accepted.");
    error.code = code;
    throw error;
  }
  if (url.username || url.password) {
    const error = new Error("Do not embed credentials in the URL.");
    error.code = code;
    throw error;
  }
  if (isPrivateHostname(url.hostname)) {
    const error = new Error("Private, loopback and metadata hosts are not allowed.");
    error.code = code;
    throw error;
  }
  return url;
}
