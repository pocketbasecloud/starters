import PocketBase from "/pocketbase.es.mjs";

const htmxReady = new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }));

const pb = new PocketBase(location.origin);
const signin = document.querySelector("#signin");
const workspace = document.querySelector("#workspace");
const mailView = document.querySelector("#mail");
const folderInput = document.querySelector("#folder");
const selectedInput = document.querySelector("#selected");
const who = document.querySelector("#who");
const TOO_MANY = "Too many tries. Wait a minute and try again.";
const OFFLINE = "Can't reach the server. Check your connection and try again.";
const SHORT_DAY = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const LONG = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const NEWEST_GAP = 12;
let subscribed = false;

function inlineError(message) {
  const box = document.createElement("div");
  box.className = "zen-inline-message";
  box.dataset.tone = "negative";
  box.setAttribute("role", "alert");
  const container = document.createElement("div");
  container.className = "zen-inline-message__container";
  const icon = document.createElement("span");
  icon.className = "zen-inline-message__icon";
  icon.setAttribute("aria-hidden", "true");
  icon.append(document.querySelector("#alert-icon").content.cloneNode(true));
  const content = document.createElement("div");
  content.className = "zen-inline-message__content";
  const text = document.createElement("div");
  text.className = "zen-inline-message__text";
  const caption = document.createElement("span");
  caption.className = "zen-inline-message__caption zen-type-body-small-regular";
  caption.textContent = message;
  text.append(caption);
  content.append(text);
  container.append(icon, content);
  box.append(container);
  return box;
}

function showError(message, element) {
  const own = element?.closest("form")?.querySelector(".error-slot");
  for (const slot of own ? [own] : document.querySelectorAll(".sidebar > .error-slot, #signin .error-slot")) {
    slot.replaceChildren(...(message ? [inlineError(message)] : []));
  }
}

function signedIn() {
  return pb.authStore.isValid && pb.authStore.isSuperuser;
}

function currentThread() {
  return document.querySelector("#pane [data-thread]")?.dataset.thread || "";
}

function localTimes(root) {
  const today = new Date().toDateString();
  for (const node of root.querySelectorAll("time[datetime]")) {
    const at = new Date(node.dateTime);
    if (Number.isNaN(at.getTime())) continue;
    node.title = LONG.format(at);
    if (!("short" in node.dataset)) node.textContent = LONG.format(at);
    else node.textContent = at.toDateString() === today ? SHORT_DAY.format(at) : SHORT_DATE.format(at);
  }
}

function fitFrame(frame) {
  const size = () => {
    const doc = frame.contentDocument;
    if (doc?.documentElement) frame.style.height = `${doc.documentElement.scrollHeight + 4}px`;
  };
  frame.addEventListener("load", size);
  size();
}

function highlight() {
  const current = currentThread();
  selectedInput.value = current;
  for (const link of document.querySelectorAll(".thread-link")) {
    if (link.dataset.id === current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  mailView.classList.toggle("is-open", Boolean(document.querySelector("#pane .thread")));
}

async function subscribe() {
  if (subscribed) return;
  subscribed = true;
  await pb.collection("threads").subscribe("*", () => htmx.trigger(document.body, "mail-changed"));
  await pb.collection("messages").subscribe("*", (event) => {
    if (event.action !== "create" || event.record.thread !== currentThread()) return;
    if (document.querySelector(`#message-${event.record.id}`)) return;
    htmx.ajax("GET", `/app/messages/${event.record.id}`, { target: "#messages", swap: "beforeend" });
  });
}

async function unsubscribe() {
  if (!subscribed) return;
  subscribed = false;
  await pb.realtime.unsubscribe();
}

function render() {
  const inside = signedIn();
  signin.hidden = inside;
  workspace.hidden = !inside;
  who.textContent = inside ? pb.authStore.record.email : "";
  if (!inside) {
    unsubscribe();
    return;
  }
  htmxReady.then(() => {
    htmx.trigger(document.body, "signed-in");
    const open = workspace.dataset.open;
    if (open && !currentThread()) htmx.ajax("GET", `/app/threads/${open}`, { target: "#pane" });
  });
  subscribe();
}

const FILE_TOKEN_MS = 100000;
let fileToken = { value: "", at: 0, pending: null };

function currentFileToken() {
  if (Date.now() - fileToken.at < FILE_TOKEN_MS) return Promise.resolve(fileToken.value);
  fileToken.pending ||= pb.files.getToken({ requestKey: null }).then((value) => {
    fileToken = { value, at: Date.now(), pending: null };
    return value;
  }).catch((error) => {
    fileToken.pending = null;
    throw error;
  });
  return fileToken.pending;
}

function openFile(link) {
  currentFileToken().then((token) => {
    const url = new URL(link.getAttribute("href"), location.origin);
    url.searchParams.set("token", token);
    url.searchParams.set("download", "1");
    const anchor = document.createElement("a");
    anchor.href = url.href;
    anchor.download = "";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }).catch(() => showError("Couldn't open the file. Try again."));
}

document.body.addEventListener("htmx:configRequest", (event) => {
  if (pb.authStore.isValid) event.detail.headers["Authorization"] = pb.authStore.token;
});

document.body.addEventListener("htmx:afterRequest", (event) => {
  if (event.detail.successful) showError("", event.detail.elt);
});

document.body.addEventListener("htmx:afterSwap", (event) => {
  localTimes(event.detail.target.closest("#pane, #threads") || event.detail.target.parentElement || document);
  for (const frame of document.querySelectorAll("iframe.message-html:not([data-fitted])")) {
    frame.dataset.fitted = "true";
    fitFrame(frame);
  }
  highlight();
  loadThumbs(document.querySelector("#pane")).catch(() => {});
  const target = event.detail.target;
  if (target.id === "setup" && target.querySelector("[data-incomplete]") && !document.querySelector("#pane .thread")) {
    htmx.ajax("GET", "/app/setup/page", { target: "#pane" });
  }
  if (target.id === "messages") target.lastElementChild?.scrollIntoView({ block: "nearest" });
  const newest = target.id === "pane" ? target.querySelector(".message:last-of-type") : null;
  if (newest && newest.offsetTop > newest.parentElement.clientHeight / 2) newest.parentElement.scrollTop = newest.offsetTop - NEWEST_GAP;
});

document.body.addEventListener("toggle", (event) => {
  if (!event.target.matches?.("details.message") || !event.target.open) return;
  for (const frame of event.target.querySelectorAll("iframe.message-html")) {
    const doc = frame.contentDocument;
    if (doc?.documentElement) frame.style.height = `${doc.documentElement.scrollHeight + 4}px`;
  }
}, true);

document.body.addEventListener("htmx:responseError", (event) => {
  if (event.detail.xhr.status === 401) {
    pb.authStore.clear();
    render();
    showError("Your session ended. Sign in again.");
    return;
  }
  if (event.detail.xhr.status === 429) {
    showError(TOO_MANY, event.detail.elt);
    return;
  }
  let message = "Something went wrong. Try again.";
  try {
    message = JSON.parse(event.detail.xhr.responseText).message || message;
  } catch {}
  showError(message, event.detail.elt);
});

document.body.addEventListener("htmx:sendError", (event) => showError(OFFLINE, event.detail.elt));

document.body.addEventListener("click", (event) => {
  const folder = event.target.closest(".folder");
  if (folder) {
    goTo(folder.dataset.folder);
    return;
  }
  const link = event.target.closest(".thread-link");
  if (link && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    event.preventDefault();
    openThread(link.dataset.id);
    return;
  }
  if (event.target.closest("[data-shortcuts]")) {
    shortcuts.showModal();
    return;
  }
  const copy = event.target.closest("[data-copy]");
  if (copy) {
    navigator.clipboard?.writeText(copy.dataset.copy).then(() => showToast("Copied"));
    return;
  }
  const file = event.target.closest("a[data-file]");
  if (file) {
    event.preventDefault();
    openFile(file);
    return;
  }
  if (event.target.closest("[data-back]")) {
    history.pushState(null, "", "/");
    htmx.ajax("GET", "/app/empty", { target: "#pane" });
  }
});

const toast = document.querySelector("#toast");
const shortcuts = document.querySelector("#shortcuts");
const FOLDER_KEYS = { i: "inbox", s: "sent", a: "archive", t: "trash" };
const MOVED_LABELS = { archive: "Archived", trash: "Moved to trash", inbox: "Moved to inbox" };
const TOAST_MS = 6000;
let toastTimer = 0;
let pendingGo = false;

function threadLinks() {
  return [...document.querySelectorAll(".thread-link")];
}

function cursorLink() {
  return document.querySelector(".thread-link.is-cursor") || document.querySelector(".thread-link[aria-current]");
}

function setCursor(link) {
  for (const other of threadLinks()) other.classList.toggle("is-cursor", other === link);
  link?.scrollIntoView({ block: "nearest" });
}

function openThread(id) {
  if (!id) return;
  history.pushState(null, "", `/t/${id}`);
  htmx.ajax("GET", `/app/threads/${id}`, { target: "#pane" });
}

function step(offset) {
  const links = threadLinks();
  if (!links.length) return;
  const at = links.indexOf(cursorLink());
  const next = links[Math.min(links.length - 1, Math.max(0, at < 0 ? 0 : at + offset))];
  setCursor(next);
  if (currentThread()) openThread(next.dataset.id);
}

function neighbourOf(id) {
  const links = threadLinks();
  const at = links.findIndex((link) => link.dataset.id === id);
  if (at < 0) return "";
  return (links[at + 1] || links[at - 1])?.dataset.id || "";
}

function showToast(text, undo) {
  clearTimeout(toastTimer);
  document.querySelector("#toast-text").textContent = text;
  const button = document.querySelector("#toast-undo");
  button.hidden = !undo;
  button.onclick = () => {
    hideToast();
    undo();
  };
  toast.hidden = false;
  toastTimer = setTimeout(hideToast, TOAST_MS);
}

function hideToast() {
  toast.hidden = true;
}

function clickIn(selector) {
  document.querySelector(selector)?.click();
}

function goTo(folder) {
  folderInput.value = folder;
  document.querySelector("#search").value = "";
  htmx.trigger(document.body, "folder-changed");
}

document.body.addEventListener("opened", (event) => history.pushState(null, "", `/t/${event.detail.id}`));

document.body.addEventListener("closed", () => history.pushState(null, "", "/"));

document.body.addEventListener("moved", (event) => {
  const { id, from, to } = event.detail;
  const next = to === "inbox" ? "" : neighbourOf(id);
  if (next) openThread(next);
  else history.pushState(null, "", "/");
  showToast(MOVED_LABELS[to] || "Moved", () => {
    htmx.ajax("POST", `/app/threads/${id}/move`, { values: { folder: from }, swap: "none" }).then(() => openThread(id));
  });
});

document.addEventListener("keydown", (event) => {
  if (!signedIn() || event.defaultPrevented) return;
  const typing = event.target.closest("input, textarea, select, [contenteditable]");
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && typing?.form) {
    event.preventDefault();
    typing.form.requestSubmit();
    return;
  }
  if (event.key === "Escape") {
    if (shortcuts.open) return;
    if (typing) typing.blur();
    else if (currentThread() || document.querySelector("#pane .compose")) clickIn("#pane [data-back]");
    return;
  }
  if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
  if (pendingGo) {
    pendingGo = false;
    if (FOLDER_KEYS[event.key]) goTo(FOLDER_KEYS[event.key]);
    return;
  }
  const actions = {
    j: () => step(1),
    k: () => step(-1),
    o: () => openThread(cursorLink()?.dataset.id),
    Enter: () => openThread(cursorLink()?.dataset.id),
    e: () => clickIn('#pane [hx-vals*="archive"]'),
    "#": () => clickIn('#pane [hx-vals*="trash"]'),
    u: () => clickIn('#pane [hx-post$="/unread"]'),
    r: () => document.querySelector("#reply-body")?.focus(),
    c: () => clickIn(".compose-button"),
    "/": () => document.querySelector("#search").focus(),
    g: () => { pendingGo = true; setTimeout(() => { pendingGo = false; }, 1200); },
    "?": () => shortcuts.showModal(),
  };
  const action = actions[event.key];
  if (!action) return;
  event.preventDefault();
  action();
});

const MAX_FILES = 10;
const MAX_TOTAL_BYTES = 7 * 1024 * 1024;
const picks = new WeakMap();

function sizeLabel(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function renderPicked(form) {
  const list = form.querySelector(".picked");
  const files = picks.get(form) || [];
  list.replaceChildren(...files.map((file, index) => {
    const item = document.createElement("li");
    const type = document.createElement("span");
    type.className = "file-type";
    type.textContent = (file.name.split(".").pop() || "file").slice(0, 4);
    const name = document.createElement("span");
    name.className = "file-name zen-type-body-small-medium";
    name.textContent = file.name;
    const size = document.createElement("small");
    size.textContent = sizeLabel(file.size);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.dataset.unpick = String(index);
    remove.setAttribute("aria-label", `Remove ${file.name}`);
    remove.textContent = "×";
    item.append(type, name, size, remove);
    return item;
  }));
}

function setPicked(form, files) {
  const input = form.querySelector("input[type=file]");
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  input.files = transfer.files;
  picks.set(form, files);
  renderPicked(form);
}

function addFiles(form, incoming) {
  const current = picks.get(form) || [];
  const fresh = [...incoming].filter((file) => !current.some((kept) => kept.name === file.name && kept.size === file.size));
  const files = [...current, ...fresh];
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (files.length > MAX_FILES) {
    showError(`Attach at most ${MAX_FILES} files.`, form);
    setPicked(form, current);
    return;
  }
  if (total > MAX_TOTAL_BYTES) {
    showError(`Attachments can be up to 7 MB in total; these are ${sizeLabel(total)}.`, form);
    setPicked(form, current);
    return;
  }
  showError("", form);
  setPicked(form, files);
}

async function loadThumbs(root) {
  const images = [...root.querySelectorAll("img[data-thumb]:not([src])")];
  if (!images.length) return;
  const token = await currentFileToken();
  for (const image of images) image.src = `${image.dataset.thumb}&token=${encodeURIComponent(token)}`;
}

document.body.addEventListener("change", (event) => {
  const input = event.target.closest("[data-drop] input[type=file]");
  if (!input) return;
  addFiles(input.form, input.files);
});

document.body.addEventListener("click", (event) => {
  const remove = event.target.closest("[data-unpick]");
  if (!remove) return;
  const form = remove.closest("form");
  const files = [...(picks.get(form) || [])];
  files.splice(Number(remove.dataset.unpick), 1);
  setPicked(form, files);
});

for (const type of ["dragenter", "dragover"]) {
  document.body.addEventListener(type, (event) => {
    const zone = event.target.closest?.("[data-drop]");
    if (!zone || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    zone.classList.add("is-dragging");
  });
}

document.body.addEventListener("dragleave", (event) => {
  const zone = event.target.closest?.("[data-drop]");
  if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove("is-dragging");
});

document.body.addEventListener("drop", (event) => {
  const zone = event.target.closest?.("[data-drop]");
  if (!zone || !event.dataTransfer?.files.length) return;
  event.preventDefault();
  zone.classList.remove("is-dragging");
  addFiles(zone, event.dataTransfer.files);
});

document.body.addEventListener("paste", (event) => {
  const zone = event.target.closest?.("[data-drop]");
  if (!zone || !event.clipboardData?.files.length) return;
  event.preventDefault();
  addFiles(zone, event.clipboardData.files);
});

document.body.addEventListener("htmx:afterRequest", (event) => {
  const form = event.detail.elt;
  if (!event.detail.successful || !form.matches?.("[data-drop]")) return;
  picks.delete(form);
  renderPicked(form);
});

shortcuts.addEventListener("click", (event) => {
  if (event.target === shortcuts) shortcuts.close();
});

window.addEventListener("popstate", () => {
  const id = location.pathname.match(/^\/t\/([a-z0-9]{15})$/)?.[1];
  if (id) htmx.ajax("GET", `/app/threads/${id}`, { target: "#pane" });
  else htmx.ajax("GET", "/app/empty", { target: "#pane" });
});

document.querySelector("#signin-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const button = event.target.querySelector("button[type=submit]");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    await pb.collection("_superusers").authWithPassword(form.get("email"), form.get("password"));
    showError("");
    render();
  } catch (caught) {
    if (caught?.status === 0) showError(OFFLINE);
    else if (caught?.status === 429) showError(TOO_MANY);
    else if (caught?.status === 400) showError("That email and password don't match an account.");
    else showError(caught?.response?.message || "Could not sign in. Try again.");
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
});

document.querySelector("#signout").addEventListener("click", () => {
  pb.authStore.clear();
  history.replaceState(null, "", "/");
  render();
});

render();
