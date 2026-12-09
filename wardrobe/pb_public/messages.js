export const TOO_MANY = "Too many tries. Wait a minute and try again.";

export const OFFLINE = "Can't reach the server. Check your connection and try again.";

export function inlineError(message) {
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

export function requestFailure(xhr) {
  if (xhr.status === 429) return TOO_MANY;
  try {
    return JSON.parse(xhr.responseText).message || "Something went wrong. Try again.";
  } catch {
    return "Something went wrong. Try again.";
  }
}

// A group of radio buttons is one field: an error is about all of them.
function group(input) {
  if (input.type !== "radio" || !input.name) return [input];
  return [...(input.form || document).querySelectorAll(`input[type=radio][name="${CSS.escape(input.name)}"]`)];
}

// Puts a message under the field it is about, marks the field invalid and moves focus to it,
// the way a form checked by the browser does. Returns false if `scope` has no such field.
// For radio buttons the message goes right under the group of buttons.
export function fieldError(scope, name, message) {
  const input = scope?.querySelector(`[name="${CSS.escape(name)}"]:not([type=hidden]):not(:disabled)`);
  if (!input || !message) return false;
  clearFieldError(input);
  const note = document.createElement("span");
  note.className = "field-error";
  note.id = `error-${name}-${Math.random().toString(36).slice(2, 8)}`;
  const icon = document.createElement("span");
  icon.setAttribute("aria-hidden", "true");
  icon.append(document.querySelector("#alert-icon").content.cloneNode(true));
  const text = document.createElement("span");
  text.textContent = message;
  note.append(icon, text);
  const fields = group(input);
  if (input.type === "radio") (input.closest("label")?.parentElement || input.parentElement).after(note);
  else (input.closest("label, td, [data-field]") || input.parentElement).append(note);
  // A field inside a closed <details> (such as "Change or remove the key") opens so the message shows.
  const fold = input.closest("details");
  if (fold) fold.open = true;
  for (const field of fields) {
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", [field.getAttribute("aria-describedby"), note.id].filter(Boolean).join(" "));
  }
  input.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  input.focus({ preventScroll: true });
  const clear = () => clearFieldError(input);
  for (const field of fields) {
    field.addEventListener("input", clear, { once: true });
    field.addEventListener("change", clear, { once: true });
  }
  return true;
}

export function clearFieldError(input) {
  for (const field of group(input)) {
    if (field.getAttribute("aria-invalid") !== "true") continue;
    field.removeAttribute("aria-invalid");
    const ids = (field.getAttribute("aria-describedby") || "").split(" ").filter(Boolean);
    for (const id of ids.filter((id) => id.startsWith("error-"))) document.getElementById(id)?.remove();
    const rest = ids.filter((id) => !id.startsWith("error-")).join(" ");
    if (rest) field.setAttribute("aria-describedby", rest);
    else field.removeAttribute("aria-describedby");
  }
}
