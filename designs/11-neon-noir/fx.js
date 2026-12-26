// 11 «Неон-нуар»: кинетическая типографика на основе 02. Слоган режется на строки и буквы; буквы меняют
// толщину (ось wght Unbounded) от близости курсора/пальца. От скролла толщину ведёт CSS (scroll-driven
// animations). Внизу hero две бегущие строки (слоган и «табло» дня) и угловые подписи как в постах Instagram.
export default function init({ html, reduced, track }) {
  const slogan = document.querySelector(".hero__slogan");
  const h1 = document.querySelector(".hero__h1");
  if (!slogan || !h1) return; // не главная: хватает CSS
  try {
    const hero = slogan.closest(".hero");
    corners(hero);
    marquee(hero, reduced, track, slogan.textContent.trim());
    if (!reduced) kinetic(h1);
  } catch (err) { console.warn("fx11", err); }
}

// угловая подпись «АФИША БАЛИ», как на постах (номер недели справа убран: без подписи он читался как загадочное число)
function corners(hero) {
  const ru = document.documentElement.lang === "ru";
  const el = document.createElement("span");
  el.className = "k-corner k-corner--l"; el.setAttribute("aria-hidden", "true"); el.textContent = ru ? "Афиша Бали" : "Bali Afisha";
  hero.append(el);
}

// Заголовок h1 -> слова (не рвутся) -> буквы; текст h1 остаётся прежним, меняется только разметка внутри
const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff]/;
function lines(el) {
  const text = el.textContent.trim();
  const letters = [];
  el.textContent = "";
  if (CJK_RE.test(text)) {   // ja/zh: пробелов нет, «слово-обёртка» не переносится — буквы кладём прямо в h1, строка рвётся между иероглифами
    for (const ch of text) {
      const s = document.createElement("span");
      s.className = "k-l"; s.textContent = ch; el.append(s); letters.push(s);
    }
    return letters;
  }
  const SHORT = 2; // предлоги и союзы («в», «of») клеим к следующему слову, чтобы не висели в конце строки
  const groups = [];
  let glue = false;
  text.split(/\s+/).forEach((word) => {
    if (glue) groups[groups.length - 1].push(word); else groups.push([word]);
    glue = word.length <= SHORT;
  });
  groups.forEach((group, i) => {
    if (i) el.append(" ");
    const w = document.createElement("span");
    w.className = "k-w";
    group.forEach((word, wi) => {
      if (wi) w.append(" ");
      for (const ch of word) {
        const s = document.createElement("span");
        s.className = "k-l"; s.textContent = ch; w.append(s); letters.push(s);
      }
    });
    el.append(w);
  });
  return letters;
}

function kinetic(el) {
  const letters = lines(el);
  const n = letters.length, cur = new Float32Array(n), tgt = new Float32Array(n);
  let px = -1e4, py = -1e4, active = false, raf = 0, t0 = performance.now();
  const hero = el.closest(".hero");
  // радиус влияния считаем один раз (getComputedStyle в каждом кадре форсировал пересчёт стилей при смене --p)
  const radius = () => Math.max(110, parseFloat(getComputedStyle(el).fontSize) * 1.7);
  let R = radius();
  addEventListener("resize", () => { R = radius(); }, { passive: true });
  const frame = (now) => {
    const wave = (now - t0) / 1000; // вступительная волна по буквам, ~2 секунды
    let busy = false;
    for (let i = 0; i < n; i++) {
      let p = 0;
      if (active) {
        const r = letters[i].getBoundingClientRect();
        const d = Math.hypot(px - (r.left + r.width / 2), py - (r.top + r.height / 2));
        p = Math.max(0, 1 - d / R); p *= p * (3 - 2 * p);
      }
      if (wave < 2.2) { const w = Math.exp(-(((wave * 14 - i) / 3) ** 2)); p = Math.max(p, w * 0.9); }
      tgt[i] = p;
      cur[i] += (p - cur[i]) * 0.2;
      if (Math.abs(cur[i] - p) > 0.004 || cur[i] > 0.004) busy = true;
      letters[i].style.setProperty("--p", cur[i] < 0.004 ? "0" : cur[i].toFixed(3));
    }
    raf = busy || wave < 2.2 ? requestAnimationFrame(frame) : 0;
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const move = (e) => {
    const r = hero.getBoundingClientRect();
    active = e.clientY > r.top - 60 && e.clientY < r.bottom + 60;
    px = e.clientX; py = e.clientY;
    if (active) kick();
  };
  addEventListener("pointermove", move, { passive: true });
  addEventListener("pointerdown", move, { passive: true });
  hero.addEventListener("pointerleave", () => { active = false; kick(); });
  kick();
}

// две бегущие строки внизу hero (внутри hero: без сдвига вёрстки)
function marquee(hero, reduced, track, sloganText) {
  const words = sloganText.split(/[.!?]\s*/).map((s) => s.trim()).filter(Boolean);
  const wrap = document.createElement("div");
  wrap.className = "k-marq";

  const big = document.createElement("div");
  big.className = "k-marq__big"; big.setAttribute("aria-hidden", "true");
  const track1 = document.createElement("div");
  track1.className = "k-marq__t";
  for (let half = 0; half < 2; half++) {
    for (let rep = 0; rep < 3; rep++) words.forEach((w) => { const s = document.createElement("span"); s.textContent = `${w} •`; track1.append(s); });
  }
  big.append(track1);
  wrap.append(big);

  let data = null;
  try { data = JSON.parse(document.getElementById("hero-data")?.textContent || "null"); } catch { data = null; }
  const evs = (data?.events || []).filter((e) => !data.today || e.date === data.today).slice(0, 14);
  if (evs.length) {
    const board = document.createElement("div");
    board.className = "k-marq__board";
    board.setAttribute("role", "region"); board.setAttribute("aria-label", data?.t?.now || "Today");
    const t2 = document.createElement("div");
    t2.className = "k-marq__t";
    t2.style.animationDuration = `${Math.max(30, evs.length * 6)}s`;
    for (let copy = 0; copy < 2; copy++) {
      evs.forEach((e) => {
        const a = document.createElement("a");
        a.href = e.url;
        const b = document.createElement("b"); b.textContent = e.time || "";
        a.append(b, document.createTextNode(e.title.length > 44 ? e.title.slice(0, 43) + "…" : e.title));
        if (copy) { a.tabIndex = -1; a.setAttribute("aria-hidden", "true"); a.classList.add("k-dup"); }
        a.addEventListener("click", () => track("fx_click", { h: e.url }));
        t2.append(a);
      });
    }
    board.append(t2);
    wrap.append(board);
  }
  hero.append(wrap);
}
