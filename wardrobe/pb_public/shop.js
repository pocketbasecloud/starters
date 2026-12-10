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
  // A group of radio buttons is one field: keep the first of each name.
  const invalid = [...form.elements]
    .filter((field) => field.willValidate && !field.checkValidity())
    .filter((field, index, all) => all.findIndex((other) => other.name === field.name) === index);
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

// Says something to screen readers without moving focus: filter results, cart changes.
const status = document.querySelector("#shop-status");
function announce(text) {
  if (!status || !text) return;
  status.textContent = "";
  setTimeout(() => { status.textContent = text; }, 80);
}

// Cart drawer: slides in when an item is added ("cart-open" from the server) or the cart icon is
// clicked. While it is open it is a modal dialog: the page behind is inert, and closing it puts
// focus back on what opened it.
const drawer = document.querySelector("#cart-drawer");
const scrim = document.querySelector(".drawer-scrim");
let lastFocus = null;
let opener = null;
document.addEventListener("focusin", (event) => {
  if (!drawer?.contains(event.target)) lastFocus = event.target;
});

function setBackgroundInert(inert) {
  for (const part of document.querySelectorAll(".site > :not(#cart-drawer):not(.drawer-scrim)")) part.inert = inert;
}

function openCart() {
  if (!drawer) return false;
  if (!drawer.classList.contains("is-open")) opener = lastFocus;
  scrim.hidden = false;
  requestAnimationFrame(() => {
    drawer.classList.add("is-open");
    scrim.classList.add("is-open");
    drawer.focus({ preventScroll: true });
  });
  drawer.setAttribute("aria-hidden", "false");
  setBackgroundInert(true);
  document.body.classList.add("cart-locked");
  return true;
}

function closeCart() {
  if (!drawer || drawer.getAttribute("aria-hidden") === "true") return;
  drawer.classList.remove("is-open");
  scrim.classList.remove("is-open");
  drawer.setAttribute("aria-hidden", "true");
  setBackgroundInert(false);
  document.body.classList.remove("cart-locked");
  setTimeout(() => { if (!drawer.classList.contains("is-open")) scrim.hidden = true; }, 300);
  const back = opener?.isConnected && !opener.disabled ? opener : document.querySelector("#cart-link");
  back?.focus({ preventScroll: true });
  opener = null;
}

function closeMenu() {
  const menu = document.querySelector("#menu");
  if (!menu?.classList.contains("is-open")) return false;
  menu.classList.remove("is-open");
  document.querySelector("[data-toggle='menu']")?.setAttribute("aria-expanded", "false");
  return true;
}

document.body.addEventListener("cart-open", openCart);
document.addEventListener("keydown", (event) => {
  // Tab and Shift+Tab go round inside the open drawer instead of out to the browser.
  if (event.key === "Tab" && drawer?.classList.contains("is-open")) {
    const stops = [...drawer.querySelectorAll("a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex='0']")].filter((el) => el.tabIndex >= 0 && el.offsetParent !== null);
    if (stops.length === 0) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === drawer)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.key !== "Escape") return;
  if (drawer?.classList.contains("is-open")) closeCart();
  else if (closeMenu()) document.querySelector("[data-toggle='menu']")?.focus();
});
document.addEventListener("click", (event) => {
  const cartButton = event.target.closest("[data-open-cart]");
  if (cartButton && drawer) {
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
  if (event.target.closest("#menu a")) closeMenu();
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
    for (const item of gallery.querySelectorAll("[data-shot]")) {
      const on = item.dataset.shot === thumb.dataset.shot;
      item.classList.toggle("is-active", on);
      if (item.matches(".gallery-thumb")) item.setAttribute("aria-pressed", String(on));
      else if (on) item.removeAttribute("aria-hidden");
      else item.setAttribute("aria-hidden", "true");
    }
    return;
  }
  const step = event.target.closest(".qty-btn[data-step]");
  if (step) {
    const input = step.parentElement.querySelector("input");
    const max = Number(input.max) || 10;
    input.value = Math.min(max, Math.max(1, (Number(input.value) || 1) + Number(step.dataset.step)));
  }
});

// Cart lines: say what changed and the new total. The buttons have ids, so htmx puts focus back on
// the same one after the swap; when that one is gone (removed line) or disabled (quantity 1),
// focus goes to the line's other button or the top of the cart instead of the page.
// htmx tells about a request whose element was swapped out from an ancestor that is still on the
// page, and then detail.elt is that ancestor: the element that made the request is in requestConfig.
const source = (event) => event.detail.requestConfig?.elt || event.detail.elt;

document.body.addEventListener("htmx:afterRequest", (event) => {
  const button = source(event);
  if (!button.dataset?.announce || !event.detail.successful || event.detail.xhr.status >= 300) return;
  const inDrawer = button.id.startsWith("drawer-");
  const sum = document.querySelector(inDrawer ? "#cart-drawer [data-sum]" : "#cart [data-sum]");
  announce(`${button.dataset.announce} ${sum ? `${sum.dataset.sum} ${sum.textContent.trim()}.` : "Your cart is empty."}`);
  const focused = document.activeElement;
  if (focused && focused !== document.body && !focused.disabled) return;
  const other = document.getElementById(button.id.replace("-minus-", "-plus-"));
  if (other && !other.disabled && other !== focused) return other.focus();
  const top = inDrawer ? drawer : document.querySelector(".cart-page h1");
  if (!top) return;
  if (!inDrawer) top.tabIndex = -1;
  top.focus();
});

// Catalog filters: dim the products while new ones load, and say how many there are after.
document.body.addEventListener("htmx:beforeRequest", (event) => {
  if (source(event).matches?.(".filters")) document.querySelector("#catalog")?.setAttribute("aria-busy", "true");
});
document.body.addEventListener("htmx:afterRequest", (event) => {
  if (!source(event).matches?.(".filters")) return;
  document.querySelector("#catalog")?.removeAttribute("aria-busy");
  if (event.detail.successful) announce(document.querySelector("[data-result-count]")?.textContent.replace(/\s+/g, " ").trim());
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
// Cash on delivery can add a fee: its summary line and the totals follow the choice.
const checkoutForm = document.querySelector("#checkout-form");
if (checkoutForm) {
  const details = checkoutForm.querySelector(".cod-details");
  const button = checkoutForm.querySelector("button[type=submit]");
  const sync = () => {
    // No payment field: cash on delivery is the only way and this cart can't use it.
    if (!checkoutForm.elements.payment) return;
    const cod = checkoutForm.elements.payment.value === "cod";
    details.disabled = !cod;
    button.querySelector(".checkout-label").textContent = cod ? button.dataset.codLabel : button.dataset.cardLabel;
    button.dataset.busy = cod ? "Placing order…" : "Opening secure payment…";
    for (const line of document.querySelectorAll("[data-cod-only]")) line.hidden = !cod;
    for (const total of document.querySelectorAll("[data-cod-total]")) total.textContent = cod ? total.dataset.codTotal : total.dataset.cardTotal;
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

// A page the browser fetched ahead of the click (the speculation rules in layout.html) or kept
// from an earlier visit (back and forward) may show an old cart count: ask for the current one.
window.addEventListener("pageshow", (event) => {
  const visit = performance.getEntriesByType("navigation")[0];
  if (event.persisted || visit?.deliveryType === "navigational-prefetch") htmx.trigger(document.body, "cart-changed");
});
