import { fieldError, inlineError, OFFLINE, requestFailure } from "/messages.js";

const ERROR_SLOTS = [
  ["#checkout", "#checkout-error"],
  ["#cart", "#cart-error"],
  ["#cart-drawer", "#cart-error"],
  ["#picker", "#buy-error"],
  ["#catalog", "#catalog-error"],
];

function slotFor(element) {
  const match = ERROR_SLOTS.find(([region]) => element.closest(region));
  return match ? document.querySelector(match[1]) : element.closest?.("form")?.querySelector(".error-slot") || null;
}

function show(element, message) {
  slotFor(element)?.replaceChildren(...(message ? [inlineError(message)] : []));
}

function fail(element, message) {
  if (element instanceof HTMLSelectElement) element.value = [...element.options].find((option) => option.defaultSelected)?.value ?? element.value;
  show(element, message);
}

document.body.addEventListener("htmx:beforeRequest", (event) => show(event.detail.elt, ""));

// Forms marked data-check (the checkouts) are checked here before they are sent, so every
// missing field gets its message under it at once, in the shop's words (data-error).
document.body.addEventListener("htmx:confirm", (event) => {
  const form = event.detail.elt;
  if (!form.matches?.("form[data-check]") || event.detail.triggeringEvent?.submitter?.formNoValidate) return;
  const invalid = [...form.elements].filter((field) => field.willValidate && !field.checkValidity());
  if (invalid.length === 0) return;
  event.preventDefault();
  // Last to first, so focus ends on the first one.
  for (const field of invalid.reverse()) fieldError(form, field.name, field.dataset.error || field.validationMessage);
  show(form, invalid.length > 1 ? `Check the ${invalid.length} fields marked above.` : "");
});

// The server found a problem with one field: show it under that field.
document.body.addEventListener("field-error", (event) => {
  const { field, message } = event.detail;
  const form = event.target.closest?.("form") || document;
  if (fieldError(form, field, message)) show(event.target, "");
});

// A submit button with data-busy says what is happening while its form is sent, and keeps
// saying it while the page moves on to the next one.
const busy = new WeakMap();
document.body.addEventListener("htmx:beforeRequest", (event) => {
  const submitter = event.detail.requestConfig?.triggeringEvent?.submitter;
  const button = submitter?.dataset.busy ? submitter : event.detail.elt.querySelector?.("button[type=submit][data-busy]");
  if (!button?.dataset.busy) return;
  const label = button.querySelector(".checkout-label") || button;
  busy.set(event.detail.elt, { button, label, idle: label.textContent });
  label.textContent = button.dataset.busy;
  button.setAttribute("aria-busy", "true");
});
document.body.addEventListener("htmx:afterRequest", (event) => {
  const state = busy.get(event.detail.elt);
  if (!state) return;
  busy.delete(event.detail.elt);
  if (event.detail.successful && event.detail.xhr.getResponseHeader("HX-Redirect")) return;
  state.label.textContent = state.idle;
  state.button.removeAttribute("aria-busy");
});
document.body.addEventListener("htmx:responseError", (event) => fail(event.detail.elt, requestFailure(event.detail.xhr)));
document.body.addEventListener("htmx:sendError", (event) => fail(event.detail.elt, OFFLINE));

// Cart drawer: slides in when an item is added ("cart-open" from the server) or the cart icon is clicked.
const drawer = document.querySelector("#cart-drawer");
const scrim = document.querySelector(".drawer-scrim");

function openCart() {
  if (!drawer) return false;
  scrim.hidden = false;
  requestAnimationFrame(() => {
    drawer.classList.add("is-open");
    scrim.classList.add("is-open");
    drawer.focus({ preventScroll: true });
  });
  drawer.setAttribute("aria-hidden", "false");
  document.body.classList.add("cart-locked");
  return true;
}

function closeCart() {
  if (!drawer) return;
  drawer.classList.remove("is-open");
  scrim.classList.remove("is-open");
  drawer.setAttribute("aria-hidden", "true");
  document.body.classList.remove("cart-locked");
  setTimeout(() => { if (!drawer.classList.contains("is-open")) scrim.hidden = true; }, 300);
}

document.body.addEventListener("cart-open", openCart);
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeCart(); });
document.addEventListener("click", (event) => {
  const opener = event.target.closest("[data-open-cart]");
  if (opener && drawer) {
    event.preventDefault();
    htmx.trigger(document.body, "cart-refresh");
    openCart();
    return;
  }
  if (event.target.closest("[data-close-cart]")) {
    const link = event.target.closest("a[href]");
    if (!link || link.getAttribute("href").startsWith("/#")) closeCart();
    return;
  }
  // A menu link can just scroll this page (/#shop): fold the phone menu so it doesn't cover what was opened.
  if (event.target.closest("#menu a")) {
    document.querySelector("#menu").classList.remove("is-open");
    document.querySelector("[data-toggle='menu']")?.setAttribute("aria-expanded", "false");
  }
  const toggle = event.target.closest("[data-toggle='menu']");
  if (toggle) {
    const menu = document.querySelector("#menu");
    const open = menu.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(open));
    return;
  }
  const dialogButton = event.target.closest("[data-open-dialog]");
  if (dialogButton) {
    document.getElementById(dialogButton.dataset.openDialog)?.showModal();
    return;
  }
  const thumb = event.target.closest(".gallery-thumb");
  if (thumb) {
    const gallery = thumb.closest(".gallery");
    for (const item of gallery.querySelectorAll("[data-shot]")) item.classList.toggle("is-active", item.dataset.shot === thumb.dataset.shot);
    return;
  }
  const step = event.target.closest(".qty-btn[data-step]");
  if (step) {
    const input = step.parentElement.querySelector("input");
    const max = Number(input.max) || 10;
    input.value = Math.min(max, Math.max(1, (Number(input.value) || 1) + Number(step.dataset.step)));
  }
});

// "Only N left" for the size that is picked.
function syncStock(root = document) {
  const picker = root.querySelector ? root.querySelector("#picker") : null;
  if (!picker) return;
  const chosen = picker.querySelector("input[name=variant]:checked");
  for (const note of picker.querySelectorAll(".stock-low")) note.classList.toggle("is-shown", !!chosen && note.dataset.variant === chosen.value);
}
document.addEventListener("change", (event) => { if (event.target.matches("#picker input[name=variant]")) syncStock(); });
document.body.addEventListener("htmx:afterSwap", () => syncStock());
syncStock();

// Filters start folded on small screens and keep their open state across htmx swaps.
let filtersOpen = !matchMedia("(max-width: 899px)").matches;
function applyFilterState() {
  const details = document.querySelector(".filter-drawer");
  if (details) details.open = filtersOpen || !matchMedia("(max-width: 899px)").matches;
}
document.addEventListener("toggle", (event) => { if (event.target.matches?.(".filter-drawer")) filtersOpen = event.target.open; }, true);
document.body.addEventListener("htmx:afterSwap", applyFilterState);
applyFilterState();

// On small screens the search box is folded into its icon: the first tap opens it.
document.addEventListener("submit", (event) => {
  const form = event.target.closest("form.search");
  if (!form) return;
  const input = form.querySelector("input[name=q]");
  if (input && !input.value.trim()) {
    event.preventDefault();
    input.focus();
  }
});

// Checkout page: the contact and address fields are only for cash on delivery. While Card is
// chosen they are disabled, so the browser doesn't ask for them, and hidden by the stylesheet.
const checkoutForm = document.querySelector("#checkout-form");
if (checkoutForm) {
  const details = checkoutForm.querySelector(".cod-details");
  const button = checkoutForm.querySelector("button[type=submit]");
  const sync = () => {
    const cod = checkoutForm.elements.payment.value === "cod";
    details.disabled = !cod;
    button.querySelector(".checkout-label").textContent = cod ? button.dataset.codLabel : button.dataset.cardLabel;
    button.dataset.busy = cod ? "Placing order…" : "Opening secure payment…";
  };
  checkoutForm.addEventListener("change", (event) => {
    if (event.target.name === "payment") sync();
  });
  sync();
}

// Checkout order summary: always open beside the form; on a phone it starts folded above the
// form, showing only the total, so the form is on screen first.
const fold = document.querySelector(".summary-fold");
if (fold) {
  const wide = matchMedia("(min-width: 900px)");
  const place = () => {
    fold.open = wide.matches;
    fold.querySelector("summary").tabIndex = wide.matches ? -1 : 0;
  };
  fold.querySelector("summary").addEventListener("click", (event) => {
    if (wide.matches) event.preventDefault();
  });
  wide.addEventListener("change", place);
  place();
}
