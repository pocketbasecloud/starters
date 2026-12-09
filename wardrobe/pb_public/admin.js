// The owner's admin pages (/admin). Signs in with a PocketBase superuser account, keeps the
// token in this browser (its own key, apart from the staff page), and loads each view from
// /admin/view/... with that token. Links inside the admin swap the view without a reload.
import PocketBase, { LocalAuthStore } from "/pocketbase.es.mjs";
import { inlineError, OFFLINE, requestFailure, TOO_MANY } from "/messages.js";

const htmxReady = new Promise((resolve) => {
  if (document.readyState !== "loading") resolve();
  else document.addEventListener("DOMContentLoaded", resolve, { once: true });
});

const pb = new PocketBase(location.origin, new LocalAuthStore("wardrobe_admin"));
const signin = document.querySelector("#signin");
const signinForm = document.querySelector("#signin-form");
const otpForm = document.querySelector("#otp-form");
const admin = document.querySelector("#admin");
const view = document.querySelector("#admin-view");
const pageError = document.querySelector("#admin-error");
let mfa = null;

function setError(slot, message) {
  slot?.replaceChildren(...(message ? [inlineError(message)] : []));
}

function signedIn() {
  return pb.authStore.isValid && pb.authStore.isSuperuser;
}

function viewUrl() {
  return `/admin/view${location.pathname.replace(/^\/admin/, "").replace(/\/$/, "")}${location.search}`;
}

function markNav() {
  for (const link of document.querySelectorAll(".admin-nav a")) {
    const path = link.getAttribute("href");
    const here = link.dataset.match === "exact" ? location.pathname === path : location.pathname.startsWith(path);
    if (here) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

async function load(options) {
  markNav();
  setError(pageError, "");
  await htmxReady;
  await htmx.ajax("GET", viewUrl(), { target: view, swap: "innerHTML" });
  if (!options || !options.keepScroll) window.scrollTo({ top: 0 });
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

function go(href) {
  const url = new URL(href, location.origin);
  if (url.pathname + url.search !== location.pathname + location.search || url.hash) history.pushState({ admin: true }, "", url);
  load();
}

function render() {
  const inside = signedIn();
  signin.hidden = inside;
  admin.hidden = !inside;
  document.querySelector("#who").textContent = inside ? pb.authStore.record.email : "";
  if (inside) load();
  else signinForm.querySelector("input[name=email]").focus();
}

function signInFailure(error) {
  if (error.status === 0) return OFFLINE;
  if (error.status === 429) return TOO_MANY;
  if (error.status === 400) return "That email and password don't match a superuser account.";
  return error.response?.message || "Couldn't sign in. Try again.";
}

async function busy(form, work) {
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    await work();
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

signinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(signinForm);
  const email = String(form.get("email"));
  busy(signinForm, async () => {
    try {
      await pb.collection("_superusers").authWithPassword(email, String(form.get("password")));
      setError(signinForm.querySelector(".error-slot"), "");
      render();
    } catch (error) {
      // A superuser with multi-factor auth on also needs a one-time code from their email.
      const mfaId = error.response?.mfaId;
      if (mfaId) {
        try {
          const { otpId } = await pb.collection("_superusers").requestOTP(email);
          mfa = { mfaId, otpId };
          document.querySelector("#otp-email").textContent = email;
          signinForm.hidden = true;
          otpForm.hidden = false;
          otpForm.querySelector("input[name=code]").focus();
          return;
        } catch (otpError) {
          setError(signinForm.querySelector(".error-slot"), signInFailure(otpError));
          return;
        }
      }
      setError(signinForm.querySelector(".error-slot"), signInFailure(error));
    }
  });
});

otpForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const code = String(new FormData(otpForm).get("code")).trim();
  busy(otpForm, async () => {
    try {
      await pb.collection("_superusers").authWithOTP(mfa.otpId, code, { mfaId: mfa.mfaId });
      mfa = null;
      otpForm.hidden = true;
      signinForm.hidden = false;
      render();
    } catch (error) {
      setError(otpForm.querySelector(".error-slot"), error.status === 400 ? "That code is wrong or has expired." : signInFailure(error));
    }
  });
});

document.querySelector("#otp-back").addEventListener("click", () => {
  mfa = null;
  otpForm.hidden = true;
  signinForm.hidden = false;
});

document.querySelector("#signout").addEventListener("click", () => {
  pb.authStore.clear();
  view.replaceChildren();
  render();
});

document.body.addEventListener("htmx:configRequest", (event) => {
  if (pb.authStore.isValid) event.detail.headers["Authorization"] = pb.authStore.token;
});

// Errors from a form go to its own error slot; the rest to the top of the page.
function slotFor(element) {
  const form = element?.closest?.("form, section, .panel");
  return form?.querySelector(".error-slot") || pageError;
}

document.body.addEventListener("htmx:beforeRequest", (event) => {
  if (event.detail.elt !== view) setError(slotFor(event.detail.elt), "");
});

document.body.addEventListener("htmx:responseError", (event) => {
  const { xhr, elt } = event.detail;
  if (xhr.status === 401 || xhr.status === 403) {
    pb.authStore.clear();
    render();
    setError(signinForm.querySelector(".error-slot"), "Your session ended. Sign in again.");
    return;
  }
  if (elt === view && xhr.status === 404) {
    view.innerHTML = '<div class="admin-missing"><h1 class="zen-text zen-heading zen-type-heading-2" data-tone="strongest">Not found</h1><p class="zen-text zen-type-body-base-regular" data-tone="base">It may have been deleted. <a href="/admin">Back to the overview</a></p></div>';
    return;
  }
  setError(elt === view ? pageError : slotFor(elt), requestFailure(xhr));
  if (elt instanceof HTMLSelectElement) elt.value = [...elt.options].find((option) => option.defaultSelected)?.value ?? elt.value;
});

document.body.addEventListener("htmx:sendError", (event) => setError(event.detail.elt === view ? pageError : slotFor(event.detail.elt), OFFLINE));

// Only cancelling needs a warning, not the other statuses. A "no" puts the menu back.
document.body.addEventListener("htmx:confirm", (event) => {
  const select = event.detail.elt;
  if (!event.detail.question || !select.matches("select[name=status]")) return;
  event.preventDefault();
  if (select.value !== "cancelled" || confirm(event.detail.question)) {
    event.detail.issueRequest(true);
    return;
  }
  select.value = [...select.options].find((option) => option.defaultSelected)?.value ?? select.value;
});

// Links inside the admin swap the view; anything else (the shop, PocketBase, new tabs) is left alone.
document.addEventListener("click", (event) => {
  const link = event.target.closest("a[href]");
  if (!link || !admin.contains(link) || link.target || event.defaultPrevented) return;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin || !/^\/admin(\/|$)/.test(url.pathname) || url.pathname.startsWith("/admin/view")) return;
  event.preventDefault();
  go(url.href);
});

// A whole row of a table opens its first link.
document.addEventListener("click", (event) => {
  const row = event.target.closest("tr[data-clickable]");
  if (!row || event.target.closest("a, button, input, select, textarea, label")) return;
  row.querySelector("a.row-link")?.click();
});

// Filter forms become a view change, so the URL can be shared and the back button works.
document.addEventListener("submit", (event) => {
  const form = event.target;
  if (event.defaultPrevented || !form.matches("form.admin-filter")) return;
  event.preventDefault();
  const params = new URLSearchParams(new FormData(form));
  for (const [key, value] of [...params]) if (!value) params.delete(key);
  const search = params.toString();
  go(`${new URL(form.action).pathname}${search ? `?${search}` : ""}`);
});

document.addEventListener("change", (event) => {
  if (event.target.matches("[data-submit-on-change]")) event.target.form?.requestSubmit();
});

window.addEventListener("popstate", () => {
  if (signedIn()) load({ keepScroll: true });
});

// Sent by the server: open another view after a change (a new product, a delete).
document.body.addEventListener("admin-go", (event) => go(event.detail.value));
// Sent by the server: the colours changed, so re-read the photos panel.
document.body.addEventListener("admin-photos", (event) => {
  const panel = document.querySelector("#photos");
  if (panel) htmx.ajax("GET", `/admin/view/products/${event.detail.value}/photos`, { target: panel, swap: "innerHTML" });
});

render();
