// Shows which fields stopped a form: a red edge that stays until the field is fixed, and a
// short shake to draw the eye. The browser fires "invalid" on every field that fails its
// check when a form is submitted, so one listener covers every form in the app.

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isField = (t: EventTarget | null): t is Field => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

/** What moves: a set of choices together, a checkbox with its words, or the field itself. */
const shaker = (f: Field): Element =>
  f.closest("[data-shake-group]") ?? (f instanceof HTMLInputElement && (f.type === "checkbox" || f.type === "radio") ? f.closest("label") : null) ?? f;

const SHAKE: Keyframe[] = [0, -6, 5, -4, 2, 0].map((x) => ({ translate: `${x}px`, easing: "ease-in-out" }));

function shake(el: Element) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return; // the red edge still shows
  for (const a of el.getAnimations()) if (a.id === "field-shake") a.cancel();
  el.animate(SHAKE, { id: "field-shake", duration: 320 });
}

/** Fields further down the page shake when they scroll into view, not while no one can see them. */
let seen: IntersectionObserver | undefined;
function shakeWhenSeen(el: Element) {
  seen ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen!.unobserve(e.target);
      if (e.target.matches("[data-error]") || e.target.querySelector("[data-error]")) shake(e.target);
    }
  });
  seen.unobserve(el);
  seen.observe(el);
}

/** Marks a field as wrong and shakes it. */
export function flagField(f: Field | null) {
  if (!f) return;
  // A field whose page sets aria-invalid itself keeps control of it.
  if (!f.hasAttribute("data-error")) f.setAttribute("data-error", f.hasAttribute("aria-invalid") ? "" : "aria");
  if (f.getAttribute("data-error") === "aria") f.setAttribute("aria-invalid", "true");
  shakeWhenSeen(shaker(f));
}

function clearFixed() {
  for (const f of document.querySelectorAll("[data-error]")) {
    if (!isField(f) || !f.validity.valid) continue;
    if (f.getAttribute("data-error") === "aria") f.removeAttribute("aria-invalid");
    f.removeAttribute("data-error");
  }
}

/** For a rule the browser can't check: `ref={rule(ok ? "" : "What to fix")}`. */
export const rule = (problem: string) => (f: Field | null) => f?.setCustomValidity(problem);

export function watchFieldErrors() {
  document.addEventListener("invalid", (e) => isField(e.target) && flagField(e.target), true);
  // After React has updated: fixing one field can fix another (an end date and its start date).
  const later = () => setTimeout(clearFixed);
  document.addEventListener("input", later);
  document.addEventListener("change", later);
}
