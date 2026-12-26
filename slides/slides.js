const slides = [...document.querySelectorAll("main > section")];
const prev = document.querySelector("#prev");
const next = document.querySelector("#next");
const demo = document.querySelector("#demo");
const progress = document.querySelector("#progress");
const slideStatus = document.querySelector("#slide-status");
const headings = slides.map(slide => slide.querySelector("h1, h2"));
const dots = slides.map((slide, i) => {
  const button = document.createElement("button");
  const title = headings[i].textContent;
  button.setAttribute("aria-label", `Slide ${i + 1}: ${title}`);
  button.addEventListener("click", () => show(i));
  document.querySelector("#dots").append(button);
  return button;
});

let current = -1;
function show(index) {
  if (index < 0 || index >= slides.length) return;
  const hash = "#" + slides[index].id;
  if (location.hash !== hash) history.replaceState(null, "", hash);
  if (index === current) return;
  const first = index === 0;
  const last = index === slides.length - 1;
  const focused = document.activeElement;
  const moveFocus = slides[current]?.contains(focused)
    || (first && focused === prev)
    || (last && focused === next)
    || ((first || last) && focused === demo);
  document.documentElement.style.setProperty("--direction", index > current ? 1 : -1);
  slides.forEach((slide, i) => {
    slide.classList.toggle("leaving", i === current);
    slide.classList.toggle("active", i === index);
    slide.inert = i !== index;
    dots[i].removeAttribute("aria-current");
  });
  current = index;
  slides[index].scrollTop = 0;
  if (moveFocus) headings[index].focus({ preventScroll: true });
  slideStatus.textContent = headings[index].textContent;
  dots[index].setAttribute("aria-current", "step");
  prev.disabled = first;
  next.disabled = last;
  demo.hidden = first || last;
  progress.style.width = `${100 * (index + 1) / slides.length}%`;
}

function syncHash() {
  show(Math.max(0, slides.findIndex(slide => "#" + slide.id === location.hash)));
}
window.addEventListener("hashchange", syncHash);
syncHash();
prev.addEventListener("click", () => show(current - 1));
next.addEventListener("click", () => show(current + 1));

function ignoreNavigationKey(event) {
  return event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey
    || (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight"));
}

document.addEventListener("keydown", event => {
  if (ignoreNavigationKey(event)) return;
  if (event.key === " " && event.target.closest("button, a")) return;
  const targets = {
    ArrowRight: current + 1, PageDown: current + 1, " ": current + 1,
    ArrowLeft: current - 1, PageUp: current - 1, Home: 0, End: slides.length - 1,
  };
  const target = /^[1-7]$/.test(event.key) ? Number(event.key) - 1 : targets[event.key];
  if (Number.isInteger(target)) {
    event.preventDefault();
    show(target);
  }
});

let start;
document.addEventListener("touchstart", event => {
  start = event.touches.length === 1 ? event.touches[0] : null;
}, { passive: true });
document.addEventListener("touchend", event => {
  if (!start) return;
  const end = event.changedTouches[0];
  const dx = end.clientX - start.clientX;
  if (Math.abs(dx) > Math.max(50, 1.6 * Math.abs(end.clientY - start.clientY))) {
    show(current - Math.sign(dx));
  }
  start = null;
});

const loop = document.querySelector(".loop");
const compact = matchMedia("screen and (max-width: 900px), screen and (max-height: 540px), screen and (max-aspect-ratio: 6/5)");
function fitLoop() {
  loop.setAttribute("viewBox", compact.matches ? "0 0 430 1120" : "0 0 1320 390");
}
compact.addEventListener("change", fitLoop);
window.addEventListener("beforeprint", () => loop.setAttribute("viewBox", "0 0 1320 390"));
window.addEventListener("afterprint", fitLoop);
fitLoop();

const steps = [...document.querySelectorAll(".steps button")];
const detail = document.querySelector(".detail");
const overview = detail.textContent;
let selected;
function highlight(step) {
  const flow = step ? step.dataset.flow.split(" ") : [];
  if (step) loop.dataset.step = steps.indexOf(step) + 1;
  else delete loop.dataset.step;
  loop.querySelectorAll(".node, #agent, #geometry, [data-signal]").forEach(part => {
    part.classList.toggle("lit", flow.includes(part.dataset.signal || part.id));
  });
  detail.textContent = step ? step.dataset.detail : overview;
}
steps.forEach(step => {
  step.setAttribute("aria-pressed", "false");
  step.addEventListener("pointerenter", () => highlight(step));
  step.addEventListener("pointerleave", () => highlight(selected));
  step.addEventListener("click", () => {
    selected = step;
    steps.forEach(item => item.setAttribute("aria-pressed", item === step));
    highlight(selected);
  });
});

const tabs = [...document.querySelectorAll('[role="tab"]')];
function compare(active) {
  tabs.forEach(tab => {
    const panel = document.getElementById(tab.getAttribute("aria-controls"));
    panel.setAttribute("aria-hidden", tab !== active);
    tab.setAttribute("aria-selected", tab === active);
    tab.tabIndex = tab === active ? 0 : -1;
  });
}
tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => compare(tab));
  tab.addEventListener("keydown", event => {
    if (ignoreNavigationKey(event)) return;
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const offset = event.key === "ArrowLeft" ? -1 : 1;
    const target = tabs[(i + offset + tabs.length) % tabs.length];
    compare(target);
    target.focus();
  });
});
