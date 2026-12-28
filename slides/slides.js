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
  const hasCTA = Boolean(slides[index].querySelector(".cta"));
  const focused = document.activeElement;
  const moveFocus = slides[current]?.contains(focused)
    || (first && focused === prev)
    || (last && focused === next)
    || (hasCTA && focused === demo);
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
  demo.hidden = hasCTA;
  progress.style.width = `${100 * (index + 1) / slides.length}%`;
}

function syncHash() {
  show(Math.max(0, slides.findIndex(slide => "#" + slide.id === location.hash)));
}
window.addEventListener("hashchange", syncHash);
// The demo links back to the unfragmented deck. Keep the round trip tab-local
// and mount-specific, and let explicit links and browser history take precedence.
const returnKey = "return:" + location.pathname;
try {
  const hash = sessionStorage.getItem(returnKey);
  sessionStorage.removeItem(returnKey);
  if (!location.hash && hash && document.referrer === demo.href
      && slides.some(slide => "#" + slide.id === hash)) {
    history.replaceState(null, "", hash);
  }
} catch { /* Hash navigation still works when storage is disabled. */ }
document.querySelectorAll('a[href="../"]').forEach(link => {
  link.addEventListener("click", () => {
    try { sessionStorage.setItem(returnKey, location.hash); } catch {}
  });
});
syncHash();
prev.addEventListener("click", () => show(current - 1));
next.addEventListener("click", () => show(current + 1));

function ignoreNavigationKey(event) {
  return event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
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
document.addEventListener("touchcancel", () => { start = null; });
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
const wideViewBox = loop.getAttribute("viewBox");
const compact = matchMedia("screen and (max-width: 900px), screen and (max-height: 540px), screen and (max-aspect-ratio: 6/5)");
function fitLoop() {
  loop.setAttribute("viewBox", compact.matches ? "0 0 480 1150" : wideViewBox);
}
compact.addEventListener("change", fitLoop);
window.addEventListener("beforeprint", () => loop.setAttribute("viewBox", wideViewBox));
window.addEventListener("afterprint", fitLoop);
fitLoop();

function bindChoices(selector, choose) {
  const buttons = [...document.querySelectorAll(selector)];
  buttons.forEach((button, i) => {
    button.addEventListener("click", () => choose(button, buttons));
    button.addEventListener("keydown", event => {
      if (ignoreNavigationKey(event)) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const offset = event.key === "ArrowLeft" ? -1 : 1;
      const target = buttons[(i + offset + buttons.length) % buttons.length];
      choose(target, buttons);
      target.focus();
    });
  });
}

bindChoices(".steps button", (active, steps) => {
  loop.dataset.mode = active.dataset.mode;
  steps.forEach(step => step.setAttribute("aria-pressed", step === active));
});

bindChoices('[role="tab"]', (active, tabs) => {
  tabs.forEach(tab => {
    const panel = document.getElementById(tab.getAttribute("aria-controls"));
    panel.setAttribute("aria-hidden", tab !== active);
    tab.setAttribute("aria-selected", tab === active);
    tab.tabIndex = tab === active ? 0 : -1;
  });
});
