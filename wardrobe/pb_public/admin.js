// The owner's admin pages (/admin). Signs in with a PocketBase superuser account, keeps the
// token in this browser (its own key, apart from the staff page), and loads each view from
// /admin/view/... with that token. Links inside the admin swap the view without a reload.
import PocketBase, { LocalAuthStore } from "/pocketbase.es.mjs";
import { fieldError, inlineError, OFFLINE, requestFailure, TOO_MANY } from "/messages.js";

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
const toasts = document.querySelector("#toasts");
const confirmDialog = document.querySelector("#confirm");
const progress = document.querySelector("#admin-progress");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let mfa = null;
let here = location.href;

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

async function load(options = {}) {
  here = location.href;
  markNav();
  setError(pageError, "");
  await htmxReady;
  await htmx.ajax("GET", viewUrl(), { target: view, swap: "innerHTML" });
  if (!options.keepScroll) window.scrollTo({ top: 0 });
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
  // Like a page load, a new view starts at its heading for keyboard and screen reader users.
  if (options.focus) {
    const heading = view.querySelector("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
}

// A form with data-guard that was changed and not saved yet.
function unsaved() {
  return view.querySelector("form[data-guard][data-dirty]:not([data-saving])");
}

async function mayLeave() {
  if (!unsaved()) return true;
  return ask({ title: "Leave without saving?", text: "Your changes on this page haven't been saved.", yes: "Leave page", no: "Keep editing" });
}

async function go(href, options = {}) {
  if (!options.force && !(await mayLeave())) return;
  const url = new URL(href, location.origin);
  if (url.pathname + url.search !== location.pathname + location.search || url.hash) history.pushState({ admin: true }, "", url);
  load({ focus: true });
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

document.querySelector("#signout").addEventListener("click", async () => {
  if (!(await mayLeave())) return;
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

// Asks in the page's own dialog. Resolves true for the "yes" button, false for "no", Escape
// or a click outside it.
function ask({ title, text, yes, no }) {
  document.querySelector("#confirm-title").textContent = title || "Are you sure?";
  document.querySelector("#confirm-text").textContent = text || "";
  document.querySelector("#confirm-yes").textContent = yes || "Continue";
  document.querySelector("#confirm-no").textContent = no || "Cancel";
  const opener = document.activeElement;
  confirmDialog.returnValue = "";
  confirmDialog.showModal();
  confirmDialog.querySelector("button[value=no]").focus();
  return new Promise((resolve) => {
    confirmDialog.addEventListener("close", () => {
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
      resolve(confirmDialog.returnValue === "yes");
    }, { once: true });
  });
}

confirmDialog.addEventListener("click", (event) => {
  if (event.target === confirmDialog) confirmDialog.close("no");
});

// Every hx-confirm in the admin asks through ask(). For the order status, only cancelling
// asks; a "no" puts the menu back.
document.body.addEventListener("htmx:confirm", (event) => {
  const elt = event.detail.elt;
  if (!event.detail.question) return;
  event.preventDefault();
  const status = elt.matches("select[name=status]");
  if (status && elt.value !== "cancelled") {
    event.detail.issueRequest(true);
    return;
  }
  ask({ title: elt.dataset.confirmTitle, text: event.detail.question, yes: elt.dataset.confirmYes, no: elt.dataset.confirmNo }).then((yes) => {
    if (yes) event.detail.issueRequest(true);
    else if (status) elt.value = [...elt.options].find((option) => option.defaultSelected)?.value ?? elt.value;
  });
});

// Short confirmations of a change that worked ("Product saved."), sent by the server.
function toast(message, tone = "") {
  const item = document.createElement("div");
  item.className = "zen-toast-stack__item";
  const clip = document.createElement("div");
  clip.className = "zen-toast-stack__clip";
  const box = document.createElement("div");
  box.className = "zen-toast";
  if (tone) box.dataset.type = tone;
  const body = document.createElement("div");
  body.className = "zen-toast__body";
  const icon = document.createElement("span");
  icon.className = "zen-toast__icon";
  icon.setAttribute("aria-hidden", "true");
  icon.append(document.querySelector(tone ? "#alert-icon" : "#toast-icon").content.cloneNode(true));
  const content = document.createElement("div");
  content.className = "zen-toast__content";
  const text = document.createElement("span");
  text.className = "zen-type-body-base-medium";
  text.textContent = message;
  content.append(text);
  body.append(icon, content);
  const close = document.createElement("button");
  close.type = "button";
  close.className = "zen-toast__close";
  close.setAttribute("aria-label", "Dismiss");
  close.append(document.querySelector("#close-icon").content.cloneNode(true));
  box.append(body, close);
  clip.append(box);
  item.append(clip);
  // One at a time is enough: a new message replaces the last.
  for (const old of toasts.children) old.remove();
  toasts.append(item);
  toasts.dataset.empty = "false";
  let timer;
  const dismiss = () => {
    clearTimeout(timer);
    item.dataset.state = "closing";
    setTimeout(() => {
      item.remove();
      if (!toasts.children.length) toasts.dataset.empty = "true";
    }, reducedMotion.matches ? 0 : 340);
  };
  const wait = () => { clearTimeout(timer); timer = setTimeout(dismiss, 5000); };
  close.addEventListener("click", dismiss);
  item.addEventListener("mouseenter", () => clearTimeout(timer));
  item.addEventListener("mouseleave", wait);
  item.addEventListener("focusin", () => clearTimeout(timer));
  item.addEventListener("focusout", wait);
  wait();
}

document.body.addEventListener("admin-toast", (event) => toast(event.detail.value));

// After "Set up the webhook for me", focus moves to the line saying Stripe is connected.
document.body.addEventListener("htmx:afterSettle", (event) => {
  if (event.detail.target?.id !== "stripe-setup-slot") return;
  event.detail.target.querySelector("[data-focus-after-swap]")?.focus();
});

// Copy buttons, such as the Stripe webhook address: data-copy names the field to copy.
// Without the clipboard API (a plain-http address), the text is selected for Ctrl+C instead.
document.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-copy]");
  if (!button) return;
  const field = document.querySelector(button.dataset.copy);
  if (!field) return;
  try {
    await navigator.clipboard.writeText(field.value);
    toast(button.dataset.copied || "Copied.");
  } catch {
    field.focus();
    field.select();
    toast("Selected. Press Ctrl+C (⌘C on a Mac) to copy.");
  }
});

// A refusal about one field (from lib/admin.js): show it under that field instead of below the form.
document.body.addEventListener("field-error", (event) => {
  const { field, message } = event.detail;
  const scope = event.target.closest?.("tr, form, section") || view;
  if (!fieldError(scope, field, message) && !fieldError(view, field, message)) return;
  // The same words are already under the field: take them out of the form's error slot.
  for (const slot of view.querySelectorAll(".error-slot")) if (slot.textContent.trim() === message) setError(slot, "");
});

// Unsaved changes: forms marked data-guard remember that they were edited until they save.
document.addEventListener("input", (event) => {
  const form = event.target.closest?.("form[data-guard]");
  if (form) form.dataset.dirty = "true";
});
document.addEventListener("change", (event) => {
  const form = event.target.closest?.("form[data-guard]");
  if (form) form.dataset.dirty = "true";
  // Zen switches draw from data-selected.
  const toggle = event.target.closest?.(".zen-toggle-button");
  if (toggle) toggle.dataset.selected = String(event.target.checked);
  // "4 countries" above the ship-to checklist.
  const picker = event.target.closest?.(".country-picker");
  if (picker) {
    const count = picker.querySelectorAll("input:checked").length;
    const label = picker.querySelector("[data-country-count]");
    label.textContent = count ? `${count} ${count === 1 ? "country" : "countries"}` : label.dataset.none || "none ticked";
  }
});
window.addEventListener("beforeunload", (event) => {
  if (unsaved()) event.preventDefault();
});

// Photo upload: drop files on a dropzone, or click it to choose. The caption shows progress.
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
function dropzoneFor(event) {
  return event.target.closest?.(".upload-zone");
}
document.addEventListener("dragover", (event) => {
  const zone = dropzoneFor(event);
  if (!zone || !event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  zone.dataset.state = "dragover";
});
document.addEventListener("dragleave", (event) => {
  const zone = dropzoneFor(event);
  if (zone && !zone.contains(event.relatedTarget)) delete zone.dataset.state;
});
document.addEventListener("drop", (event) => {
  const zone = dropzoneFor(event);
  if (!zone) return;
  event.preventDefault();
  delete zone.dataset.state;
  const input = zone.closest("form").querySelector("input[type=file]");
  const files = [...(event.dataTransfer?.files || [])];
  const photos = files.filter((file) => PHOTO_TYPES.includes(file.type));
  if (photos.length === 0) {
    zone.dataset.state = "alert";
    setError(slotFor(zone), "Drop photos: JPEG, PNG, WebP or AVIF.");
    return;
  }
  const list = new DataTransfer();
  for (const file of photos) list.items.add(file);
  input.files = list.files;
  input.form.requestSubmit();
});
// The window takes a file dropped beside a dropzone as "open this file": stop that.
window.addEventListener("dragover", (event) => { if (!dropzoneFor(event)) event.preventDefault(); });
window.addEventListener("drop", (event) => { if (!dropzoneFor(event)) event.preventDefault(); });
document.body.addEventListener("htmx:xhr:progress", (event) => {
  const zone = event.target.querySelector?.(".upload-zone");
  if (!zone || !event.detail.lengthComputable) return;
  const percent = Math.round((event.detail.loaded / event.detail.total) * 100);
  const caption = zone.querySelector("[data-upload-caption]");
  caption.dataset.idle ??= caption.textContent;
  zone.setAttribute("aria-busy", "true");
  caption.textContent = percent < 100 ? `Uploading… ${percent}%` : "Saving…";
});
// After a refused upload the dropzone is still on the page: put it back as it was.
document.body.addEventListener("htmx:afterRequest", (event) => {
  const zone = event.detail.elt.querySelector?.(".upload-zone");
  if (!zone || !document.contains(zone)) return;
  zone.removeAttribute("aria-busy");
  const caption = zone.querySelector("[data-upload-caption]");
  if (caption.dataset.idle) caption.textContent = caption.dataset.idle;
  if (!event.detail.successful || event.detail.xhr.status >= 300) zone.dataset.state = "alert";
  const input = event.detail.elt.querySelector("input[type=file]");
  if (input) input.value = "";
});

// A thin bar at the top while anything loads or saves, shown only if it takes a moment.
let pending = 0;
let showTimer;
document.body.addEventListener("htmx:beforeRequest", (event) => {
  event.detail.elt.closest?.("form[data-guard]")?.setAttribute("data-saving", "true");
  if (pending++ === 0) showTimer = setTimeout(() => { progress.hidden = false; }, 150);
  if (event.detail.elt === view) view.setAttribute("aria-busy", "true");
});
document.body.addEventListener("htmx:afterRequest", (event) => {
  const form = event.detail.elt.closest?.("form[data-guard]");
  if (form) {
    form.removeAttribute("data-saving");
    // 422 is a refusal the page shows, not a save.
    if (event.detail.xhr && event.detail.xhr.status < 300) form.removeAttribute("data-dirty");
  }
  if (--pending <= 0) {
    pending = 0;
    clearTimeout(showTimer);
    progress.hidden = true;
  }
  if (event.detail.elt === view) view.removeAttribute("aria-busy");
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
  if (event.target.matches("[data-submit-on-change]")) {
    if (event.target.type === "file" && event.target.files.length === 0) return;
    delete event.target.form?.querySelector(".upload-zone")?.dataset.state;
    event.target.form?.requestSubmit();
  }
});

window.addEventListener("popstate", async () => {
  if (!signedIn()) return;
  if (unsaved()) {
    // The browser has already moved: step back to this page while asking.
    const target = location.href;
    history.pushState({ admin: true }, "", here);
    if (!(await mayLeave())) return;
    unsaved()?.removeAttribute("data-dirty");
    go(target, { force: true });
    return;
  }
  load({ keepScroll: true });
});

// Sent by the server: open another view after a change (a new product, a delete).
document.body.addEventListener("admin-go", (event) => go(event.detail.value, { force: true }));
// Sent by the server: the colours changed, so re-read the photos panel.
document.body.addEventListener("admin-photos", (event) => {
  const panel = document.querySelector("#photos");
  if (panel) htmx.ajax("GET", `/admin/view/products/${event.detail.value}/photos`, { target: panel, swap: "innerHTML" });
});

render();
