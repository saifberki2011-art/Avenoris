/* Public site behaviour. No secrets, no session, no provider calls. */

const $ = (selector) => document.querySelector(selector);

const menuButton = $("#menu-button");
const navLinks = $("#nav-links");

function setMenu(open) {
  if (!menuButton || !navLinks) return;
  navLinks.classList.toggle("open", open);
  menuButton.setAttribute("aria-expanded", String(open));
  menuButton.setAttribute("aria-label", open ? "Menu sluiten" : "Menu openen");
  document.body.classList.toggle("nav-open", open);
}

menuButton?.addEventListener("click", () => {
  setMenu(menuButton.getAttribute("aria-expanded") !== "true");
});
document.addEventListener("click", (event) => {
  if (!navLinks?.classList.contains("open")) return;
  if (event.target.closest("#nav-links, #menu-button")) return;
  setMenu(false);
});
navLinks?.addEventListener("click", (event) => {
  if (event.target.closest("a")) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !navLinks?.classList.contains("open")) return;
  setMenu(false);
  menuButton?.focus();
});
window.addEventListener("resize", () => {
  if (window.innerWidth > 760) setMenu(false);
});

const year = $("#year");
if (year) year.textContent = String(new Date().getFullYear());

const form = $("#request-form");
const submit = $("#request-submit");
const progress = $("#request-progress");
const error = $("#request-error");
const success = $("#request-success");
const reference = $("#request-reference");

function showError(message, field) {
  error.textContent = message;
  error.hidden = false;
  if (field) field.focus({ preventScroll: false });
}

function setLoading(loading) {
  submit.disabled = loading;
  submit.classList.toggle("is-loading", loading);
  submit.setAttribute("aria-busy", String(loading));
  progress.hidden = !loading;
  error.hidden = true;
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  error.hidden = true;

  const fields = {
    company: $("#company"),
    name: $("#name"),
    email: $("#email"),
    phone: $("#phone"),
    industry: $("#industry"),
    teamSize: $("#teamSize"),
    services: $("#services"),
    message: $("#message"),
    website: $("#website"),
  };

  const payload = {
    company: fields.company.value.trim(),
    name: fields.name.value.trim(),
    email: fields.email.value.trim(),
    phone: fields.phone.value.trim(),
    industry: fields.industry.value,
    teamSize: fields.teamSize.value,
    services: fields.services.value,
    message: fields.message.value.trim(),
    website: fields.website.value,
  };

  if (payload.company.length < 2) return showError("Vul je bedrijfsnaam in.", fields.company);
  if (payload.name.length < 2) return showError("Vul je naam in.", fields.name);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email)) {
    return showError("Vul een geldig e-mailadres in.", fields.email);
  }
  if (payload.message.length < 10) {
    return showError(
      "Beschrijf kort wat je uit handen wilt geven (minimaal 10 tekens).",
      fields.message,
    );
  }

  setLoading(true);
  try {
    const response = await fetch("/api/public/agency-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(body?.error?.message || "De aanvraag kon niet worden verstuurd.");
    }
    form.hidden = true;
    success.hidden = false;
    reference.textContent = `Referentie ${String(body?.request?.id || "").slice(0, 8)}`;
    success.focus({ preventScroll: true });
    success.scrollIntoView({ block: "nearest" });
  } catch (problem) {
    setLoading(false);
    showError(problem.message || "De aanvraag kon niet worden verstuurd. Probeer het opnieuw.");
  }
});

$("#request-reset")?.addEventListener("click", () => {
  form.reset();
  form.hidden = false;
  success.hidden = true;
  setLoading(false);
  $("#company").focus();
});
