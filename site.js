// Bali Afisha — общий скрипт сайта (все дизайны). Без зависимостей. Эффект дизайна — отдельный модуль из data-fx.
const html = document.documentElement;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const lang = html.dataset.lang || "en";
const DEFAULT_LANG = "en";                 // английская версия лежит в корне, остальные — под /<lang> (как langPath в src/lib/lang.ts)
const langPath = (path) => (lang === DEFAULT_LANG ? path : `/${lang}${path}`);

/* ---------- аналитика: события → /api/track (воркер → D1). Контракт полей: docs/ANALYTICS_SPEC.md ---------- */
const SESSION_GAP_MS = 30 * 60e3;       // после 30 минут тишины начинается новый визит
const ENGAGED_MAX_MS = 30 * 60e3;       // потолок вовлечённого времени на странице
const SEARCH_DEBOUNCE_MS = 900;
const HEAT_FLUSH_AT = 20, HEAT_BATCH = 50, ERR_MAX = 5;
const RAGE_CLICKS = 3, RAGE_MS = 800, RAGE_PX = 30;
const ACT_EVENTS = ["pointerdown", "touchstart", "keydown", "wheel", "scroll", "mousemove"];
const INTERACTIVE = "a,button,input,label,select,summary,textarea,[role=button],[data-track]";

// хранилище: localStorage → sessionStorage → переменная в памяти (set вернёт false, если значение не переживёт страницу)
const memory = new Map();
const store = {
  get(k) {
    for (const area of ["localStorage", "sessionStorage"]) {
      try { const v = window[area].getItem(k); if (v !== null) return v; } catch (err) { /* хранилище закрыто */ }
    }
    return memory.get(k) ?? null;
  },
  set(k, v) {
    for (const area of ["localStorage", "sessionStorage"]) {
      try { window[area].setItem(k, v); return true; } catch (err) { /* пробуем следующее */ }
    }
    memory.set(k, v);
    return false;
  },
};

// предпросмотр в админке (iframe ?embed=1, переходы внутри него, любой iframe из /admin): аналитику не шлём
const EMBED = (() => {
  try {
    if (new URLSearchParams(location.search).has("embed")) { sessionStorage.setItem("ba_embed", "1"); return true; }
    if (sessionStorage.getItem("ba_embed") === "1") return true;
  } catch (err) { /* sessionStorage закрыт: остаются остальные признаки */ }
  try { return window.top !== window && /\/admin/.test(document.referrer); } catch (err) { return true; }   // чужой top → мы во фрейме
})();
function rid() {
  try { return crypto.randomUUID().replaceAll("-", "").slice(0, 16); }
  catch (err) { return Math.random().toString(16).slice(2, 18).padEnd(16, "0"); }
}

// откуда пришли: внешний сайт и utm-метки (свои переходы источником не считаем)
let refHost = "", refPath = "", ownRef = false;
try {
  const r = document.referrer && new URL(document.referrer);
  if (r && r.host === location.host) ownRef = true;
  else if (r) { refHost = r.host.replace(/^www\./, ""); if (r.pathname.length > 1 && !/mail/.test(refHost)) refPath = r.pathname.slice(0, 120); }   // страница, группа или тема, если сайт её сообщает
} catch (err) { console.warn("ref", err); }
// Как открыли страницу, когда источника не видно (worker/source_detail.js HOWS): Sec-Fetch-Site своего запроса воркер отдаёт в Server-Timing
function howOpened() {
  try {
    const n = performance.getEntriesByType("navigation")[0];
    if (n?.type === "reload" || n?.type === "back_forward") return "tab";
    const s = n?.serverTiming?.find((t) => t.name === "sfs")?.description;
    return ownRef || s === "same-origin" || s === "same-site" ? "own" : s === "cross-site" ? "cross" : s === "none" ? "none" : undefined;
  } catch (err) { return undefined; }
}
const qs = new URLSearchParams(location.search);
// Приложения прячут реферер, но дописывают в адрес свой параметр клика: берём только его ИМЯ (fbclid…), значение не храним
const clickSrc = refHost ? "" : ["fbclid", "igshid", "ttclid", "srsltid"].find((k) => qs.has(k)) || "";
const utm = { us: qs.get("utm_source") || qs.get("src") || clickSrc, um: qs.get("utm_medium") || "", uc: qs.get("utm_campaign") || "", ct: qs.get("utm_content") || undefined };
// Ссылка партнёра (?utm_source=<имя>&utm_medium=partner): имя помним год и кладём в заявку, чтобы посчитать его заказы. Последняя ссылка важнее.
// Главная метка это cookie от сервера (worker/partner_ref.js), здесь запас для зеркала на другом домене: Safari стирает его через 7 дней без визитов.
const PARTNER_DAYS = 365, PARTNER_REF_RE = /^[a-z0-9_-]{2,40}$/;
function partnerRef(us, um, now, saved) {
  const name = String(us).toLowerCase();
  if (um === "partner" && PARTNER_REF_RE.test(name)) return { name, keep: `${name}|${now}` };
  const [old, at] = String(saved || "").split("|");
  return PARTNER_REF_RE.test(old) && now - Number(at) < PARTNER_DAYS * 86400e3 ? { name: old, keep: "" } : { name: "", keep: "" };
}
const partner = partnerRef(utm.us, utm.um, Date.now(), store.get("ba_partner"));
if (partner.keep && !EMBED) store.set("ba_partner", partner.keep);
// идентификатор рекламного клика (gclid/yclid/msclkid…): платный визит не распределяем по запросам Search Console (tools/kw_attribution.py)
const CLICK_ID_RE = /^(gclid|wbraid|gbraid|yclid|msclkid)$/;
let clickId = "";
for (const [k, v] of qs) if (CLICK_ID_RE.test(k) && /^[\w.-]{4,80}$/.test(v)) { clickId = `${k}:${v}`; break; }
const srcKey = refHost || utm.us ? [refHost, utm.us, utm.um, utm.uc].join("|") : "";

// посетитель (uid) и визит (sid)
let uid = store.get("ba_uid"), isNewUser = 0;
if (!/^[0-9a-f]{16}$/.test(uid || "")) { uid = rid(); isNewUser = store.set("ba_uid", uid) ? 1 : 0; }
let sid = store.get("ba_sid");
const nowMs = Date.now();
const idle = nowMs - (Number(store.get("ba_sid_t")) || 0) > SESSION_GAP_MS;
const newVisit = !/^[0-9a-f]{16}$/.test(sid || "") || idle || (srcKey && srcKey !== store.get("ba_sid_src"));
if (newVisit) { sid = rid(); store.set("ba_sid", sid); store.set("ba_sid_src", srcKey); }

// Дубль события в Google Analytics 4 (если gtag подключён): без uid/sid и личных данных. Нажатие в бота = ещё и generate_lead.
const GA_EVENTS = /^(bot_\w+|out|share|calendar|subscribe|ig_follow|register|ticket)$/;
const GA_NAMES = { register: "register_click", ticket: "ticket_click" };   // кнопка «на мероприятие»: переход к организатору
function gaEvent(name, extra, evLang) {
  if (typeof window.gtag !== "function" || !GA_EVENTS.test(name)) return;
  const params = { page_path: location.pathname };
  if (extra.h) params.link_url = String(extra.h).slice(0, 300);
  if (extra.q) params.event_id = String(extra.q);
  if (evLang) params.lang = evLang;
  window.gtag("event", GA_NAMES[name] || name, params);
  if (name.startsWith("bot_") || GA_NAMES[name]) window.gtag("event", "generate_lead", params);
}

// «Свои», тесты и автоматизация: сервер не считает их живыми людьми (worker/humans.js). ba_internal — метка по секретной ссылке/входу в админку,
// ba_test — наши проверки (?ba_test=1 или localStorage), webdriver/Headless/Playwright/Puppeteer/Lighthouse — автоматизация браузера.
const hasCookie = (c) => document.cookie.split("; ").includes(c);
if (hasCookie("ba_internal=1")) store.set("ba_internal", "1");
if (qs.get("ba_test") === "1") store.set("ba_test", "1");
const IT = store.get("ba_internal") === "1" ? 1 : undefined, TM = store.get("ba_test") === "1" ? 1 : undefined;
const WD = navigator.webdriver || /HeadlessChrome|Playwright|Puppeteer|PhantomJS|Lighthouse|Chrome-Lighthouse/i.test(navigator.userAgent)
  || window.__playwright__binding__ || window.__pwInitScripts || window._phantom || window.callPhantom || window.Cypress ? 1 : undefined;

function track(name, extra = {}) {
  if (EMBED) return;
  try {
    gaEvent(name, extra, lang);
    store.set("ba_sid_t", String(Date.now()));
    const body = JSON.stringify({ e: name, p: location.pathname, d: html.dataset.design, l: lang, u: uid, s: sid, n: isNewUser || undefined, wd: WD, it: IT, tm: TM, ...extra });
    navigator.sendBeacon?.("/api/track", new Blob([body], { type: "application/json" }));
  } catch (err) { console.warn("track", err); }
}
window.baTrack = track;                    // счётчик для /retention.js и /my.js («Мой Бали»)
document.addEventListener("click", (ev) => {
  const a = ev.target.closest("[data-track]");
  if (a) track(a.dataset.track, { h: (/_c-/.test(a.getAttribute("href") || "") && a.dataset.h0) || a.getAttribute("href") || "", q: a.dataset.ev || undefined });
}, { capture: true });
track("pv", { r: refHost, rp: refPath || undefined, hw: howOpened(), ...utm, ci: clickId || undefined, sw: screen.width, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, bl: navigator.language,
  en: newVisit ? 1 : undefined, nf: html.dataset.page === "404" ? 1 : undefined });

// первое настоящее действие человека за визит (касание, мышь, клавиша, прокрутка — только доверенные события браузера): без него визит не «живой»
if (store.get("ba_act_sid") !== sid) {
  const onAct = (ev) => {
    if (!ev.isTrusted) return;
    for (const t of ACT_EVENTS) removeEventListener(t, onAct, true);
    store.set("ba_act_sid", sid);
    track("act");
  };
  for (const t of ACT_EVENTS) addEventListener(t, onAct, { capture: true, passive: true });
}

// «С вашего прошлого визита»: серверные cookie от /api/track (worker/last_visit.js). ba_ls = "<начало>.<последняя активность>" текущей сессии,
// ba_lv = начало прошлой. Первая страница нового визита видит ещё старый ba_ls: тогда прошлый визит = его «последняя активность».
// Числа «сколько новых событий» нет: в данных событий нет даты добавления, поэтому зовём на /new/ («что нового на этой неделе»).
const BACK_MIN_MS = 12 * 36e5, DAY_MS = 864e5;
const cookieVal = (name) => (document.cookie.split("; ").find((c) => c.startsWith(`${name}=`)) || "").slice(name.length + 1);
function lastVisitMs() {
  const m = /^(\d{12,14})\.(\d{12,14})$/.exec(cookieVal("ba_ls"));
  const lv = /^\d{12,14}$/.test(cookieVal("ba_lv")) ? Number(cookieVal("ba_lv")) : 0;
  if (m && nowMs - Number(m[2]) > SESSION_GAP_MS) return Number(m[2]);   // сессия в cookie устарела: она и была прошлым визитом
  return lv;
}
const backBox = $("aside[data-back]");   // у кнопки «Назад» тоже data-back: с 28.11 сюда попадала она, и скрипт падал у вернувшихся посетителей
if (backBox && !EMBED && store.get("ba_back_sid") !== sid) {
  const prev = lastVisitMs(), gap = nowMs - prev;
  if (prev && gap >= BACK_MIN_MS) {
    const days = Math.max(1, Math.round(gap / DAY_MS));
    let ago = `${days}`;
    try { ago = new Intl.RelativeTimeFormat(backBox.dataset.lang || "en", { numeric: "always" }).format(-days, "day"); } catch (err) { console.warn("back ago", err); }
    $("[data-back-text]", backBox).textContent = backBox.dataset.text.replace("%ago%", ago);
    backBox.hidden = false;
    store.set("ba_back_sid", sid);
    track("back_show", { v: days });
    $("[data-back-link]", backBox).addEventListener("click", () => track("back_click", { v: days }));
    $("[data-back-close]", backBox).addEventListener("click", () => { backBox.hidden = true; track("back_close", { v: days }); });
  }
}

/* «Вы недавно смотрели»: гиды, события, места и районы помнит только этот браузер, на сервер список не уходит */
const RECENT_KEY = "ba_recent", RECENT_MAX = 6, RECENT_SHOW = 4, RECENT_DAYS = 14;
const RECENT_PAGE = /^\/(?:[a-z]{2}\/)?(?:guides|events|venue|area|series|bali)\/[^/]+\//;
function recentList() {
  try {
    const v = JSON.parse(store.get(RECENT_KEY) || "[]");
    return Array.isArray(v) ? v.filter((r) => r && RECENT_PAGE.test(r.p) && typeof r.t === "string" && nowMs - r.at < RECENT_DAYS * DAY_MS) : [];
  } catch (err) { console.warn("recent", err); return []; }
}
if (!EMBED) {
  const box = $("[data-recent]"), list = recentList();
  if (box && list.length) {
    $("[data-recent-list]", box).append(...list.slice(0, RECENT_SHOW).map((r) => {
      const a = document.createElement("a");
      a.className = "chip"; a.href = r.p; a.textContent = r.t; a.dataset.track = "recent";
      return a;
    }));
    box.hidden = false;
  }
  const name = $("h1")?.textContent.trim().replace(/\s+/g, " ").slice(0, 80);
  if (name && RECENT_PAGE.test(location.pathname)) store.set(RECENT_KEY, JSON.stringify([{ p: location.pathname, t: name, at: nowMs }, ...list.filter((r) => r.p !== location.pathname)].slice(0, RECENT_MAX)));
}

// Платная карточка партнёра: показ = не меньше половины карточки на экране целую секунду, один раз за открытие страницы. Переход считает data-track.
const PARTNER_VIEW_MS = 1000, PARTNER_VIEW_SHARE = 0.5;
const partnerCards = $$("[data-partner]");
if (partnerCards.length && !EMBED && "IntersectionObserver" in window) {
  const timers = new Map();
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      clearTimeout(timers.get(en.target));
      if (en.intersectionRatio < PARTNER_VIEW_SHARE) continue;
      timers.set(en.target, setTimeout(() => {
        if (document.hidden) return;
        io.unobserve(en.target);
        track("partner_show", { q: en.target.dataset.partner });
      }, PARTNER_VIEW_MS));
    }
  }, { threshold: [0, PARTNER_VIEW_SHARE] });
  partnerCards.forEach((el) => io.observe(el));
}

// внешние ссылки (кнопки бота уже считаются как bot_*)
document.addEventListener("click", (ev) => {
  const a = ev.target.closest("a[href]");
  if (!a || a.closest("[data-track]")) return;
  try {
    const u = new URL(a.href, location.href);
    if (/^https?:$/.test(u.protocol) && u.host !== location.host && !(u.host === "t.me" && /^\/BaliAfishaBot/i.test(u.pathname))) track("out", { h: u.href });
  } catch (err) { console.warn("out", err); }
}, { capture: true });

// Первое касание (канал, откуда человек впервые пришёл): помним 90 дней, без персональных данных. Прямой заход потом идёт этому каналу.
// Канал уходит в бота: t.me/BaliAfishaBot?start=src_site_..._c-<канал> попадает в users.src (цепочка канал → сайт → бот).
const FT_KEY = "ba_ft", FT_TTL_MS = 90 * 864e5, FT_MAX_LEN = 16, FT_DIRECT = "direct", BOT_START_MAX = 64;
const ftSlug = (v) => String(v || "").toLowerCase().replace(/^(www\.|l\.|m\.)/, "").replace(/\.(com|ru|net|org|me|io)$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, FT_MAX_LEN);
function firstTouch() {
  let saved = null;
  try { saved = JSON.parse(store.get(FT_KEY) || "null"); } catch (err) { console.warn("ft", err); }
  if (saved && saved.c && nowMs - saved.t < FT_TTL_MS) return saved.c;
  const c = ftSlug(utm.us || refHost);
  if (c) store.set(FT_KEY, JSON.stringify({ c, t: nowMs }));
  return c || FT_DIRECT;
}
const channelNow = firstTouch();
const BOT_START_RE = /^(https:\/\/t\.me\/BaliAfishaBot\?start=)(src_site_[A-Za-z0-9_-]+?)((?:__e_\d+)?)$/;
// У /start предел 64 знака. Не влезает канал: сокращаем название страницы (начало + «-z» + 3 знака суммы), а канал, место кнопки
// и номер события сохраняем. Раньше канал молча отбрасывался, и в админке было «метка не влезла в 64 знака» (27.12.2026).
const BOT_SUM_LEN = 3, BOT_PAGE_MIN = BOT_SUM_LEN + 1;
function botStart(base, channel, ev) {
  const tail = `_c-${channel}${ev}`;
  if ((base + tail).length <= BOT_START_MAX) return base + tail;
  const m = /^(src_site_[a-z]{2}_d\d+_)([A-Za-z0-9-]+)_([A-Za-z0-9-]+)$/.exec(base);
  const room = m ? BOT_START_MAX - m[1].length - 1 - m[3].length - tail.length : 0;
  if (room < BOT_PAGE_MIN) return base + ev;
  let sum = 0;
  for (const ch of m[2]) sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  const mark = `z${sum.toString(36).slice(-BOT_SUM_LEN).padStart(BOT_SUM_LEN, "0")}`;
  const head = m[2].slice(0, Math.max(0, room - mark.length - 1)).replace(/-+$/, "");
  return `${m[1]}${head ? `${head}-` : ""}${mark}_${m[3]}${tail}`;
}
function tagBotLink(a) {
  const m = a && BOT_START_RE.exec(a.getAttribute("href") || "");
  if (!m || /_c-[a-z0-9-]+(?:__|$)/.test(m[2])) return;
  a.dataset.h0 = a.getAttribute("href");   // статистика кликов считает по исходному адресу
  a.setAttribute("href", `${m[1]}${botStart(m[2], channelNow, m[3])}`);
}
// Сразу при загрузке: долгое нажатие, «открыть в новой вкладке» и «скопировать ссылку» события click не дают.
const tagBotLinks = () => document.querySelectorAll('a[href^="https://t.me/BaliAfishaBot?start=src_site_"]').forEach(tagBotLink);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tagBotLinks); else tagBotLinks();
document.addEventListener("click", (ev) => tagBotLink(ev.target.closest("a[href]")), { capture: true });   // ссылки, появившиеся позже

// вовлечённое время (вкладка видима) и глубина прокрутки
let engaged = 0, engagedSent = 0, leaveSentOnce = false, shownAt = document.visibilityState === "visible" ? performance.now() : 0, maxScroll = 0, vitalsSent = false;
const scrollPct = () => Math.min(100, Math.round(100 * (scrollY + innerHeight) / Math.max(1, document.documentElement.scrollHeight)));
addEventListener("scroll", () => { maxScroll = Math.max(maxScroll, scrollPct()); }, { passive: true });
addEventListener("load", () => { maxScroll = Math.max(maxScroll, scrollPct()); });

// Web Vitals без библиотек: нет поддержки — поле не шлём
const vitals = {};
let clsSession = 0, clsFirst = 0, clsLast = 0, clsMax = 0, inpMax = 0;
function observe(type, cb, opts = {}) {
  try { new PerformanceObserver((list) => cb(list.getEntries())).observe({ type, buffered: true, ...opts }); }
  catch (err) { /* тип не поддерживается браузером */ }
}
// LCP считается до первого ввода или скрытия вкладки (как в web-vitals)
let lcpFrozen = false;
const freezeLcp = () => { lcpFrozen = true; };
["keydown", "pointerdown", "scroll"].forEach((t) => addEventListener(t, freezeLcp, { once: true, capture: true, passive: true }));
observe("largest-contentful-paint", (es) => { if (!lcpFrozen) vitals.lcp = es[es.length - 1].startTime; });
observe("layout-shift", (es) => es.forEach((e) => {
  if (e.hadRecentInput) return;
  if (e.startTime - clsLast > 1000 || e.startTime - clsFirst > 5000) { clsSession = 0; clsFirst = e.startTime; }
  clsLast = e.startTime; clsSession += e.value; clsMax = Math.max(clsMax, clsSession); vitals.cls = clsMax * 1000;
}));
observe("event", (es) => es.forEach((e) => { if (e.interactionId) { inpMax = Math.max(inpMax, e.duration); vitals.inp = inpMax; } }), { durationThreshold: 40 });
function readNavVitals() {
  try {
    const nav = performance.getEntriesByType("navigation")[0];
    if (nav && nav.responseStart > 0) vitals.ttfb = nav.responseStart;
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    if (fcp) vitals.fcp = fcp.startTime;
  } catch (err) { console.warn("vitals", err); }
}

// клики для тепловой карты, rage/dead
const heatBuf = [], recentClicks = [];
function heatFlush() {
  while (heatBuf.length) track("heat", { b: heatBuf.splice(0, HEAT_BATCH) });
}
// элемент с курсором-рукой (у него или у ближайших предков) или карточка — для пользователя это кнопка, не мёртвая зона
const CURSOR_LEVELS = 4;
function looksClickable(el) {
  if (el.closest(".card,[data-href]")) return true;
  try {
    for (let n = el, i = 0; n && i < CURSOR_LEVELS; n = n.parentElement, i++) if (getComputedStyle(n).cursor === "pointer") return true;
  } catch (err) { console.warn("cursor", err); }
  return false;
}
function selOf(el) {
  const t = el.closest(INTERACTIVE) || el;
  const cls = (t.getAttribute("class") || "").split(/\s+/).filter(Boolean).slice(0, 2).map((c) => `.${c}`).join("");
  const dt = t.dataset?.track ? `[data-track=${t.dataset.track}]` : "";
  return `${t.tagName.toLowerCase()}${t.id ? `#${t.id}` : ""}${cls}${dt}`.slice(0, 80);
}
document.addEventListener("click", (ev) => {
  if (EMBED || !(ev.target instanceof Element)) return;
  const t = performance.now(), x = ev.pageX, y = ev.pageY;
  while (recentClicks.length && t - recentClicks[0].t > RAGE_MS) recentClicks.shift();
  recentClicks.push({ t, x, y });
  const rage = recentClicks.filter((c) => Math.hypot(c.x - x, c.y - y) <= RAGE_PX).length >= RAGE_CLICKS ? 1 : 0;
  const dead = !ev.target.closest(INTERACTIVE) && !ev.target.onclick && !looksClickable(ev.target) ? 1 : 0;
  const w = Math.max(1, document.documentElement.scrollWidth);
  heatBuf.push({ cx: Math.min(1000, Math.round(1000 * x / w)), cy: Math.round(y), vw: innerWidth, sel: selOf(ev.target), rage, dead });
  if (heatBuf.length >= HEAT_FLUSH_AT) heatFlush();
}, { capture: true, passive: true });

// формы: начали / отправили / бросили / ошибка валидации
const forms = new Map();                       // id → { started, submitted, field }
function formEvent(id, name, field = "") {
  const st = forms.get(id) || { started: false, submitted: false, field: "" };
  forms.set(id, st);
  if (name === "form_start") { if (st.started) return; st.started = true; }
  if (name === "form_submit") st.submitted = true;
  track(name, { q: id, h: field || undefined });
}
function formIdOf(el) {
  const f = el.closest("form");
  if (!f) return "";
  return f.matches("[data-email-form]") ? "subscribe" : f.matches("[data-partner-form]") ? "partner" : f.matches("[data-lead-form]") ? "event_lead" : f.matches("[data-search]") ? "search" : "";
}
document.addEventListener("input", (ev) => {
  const id = ev.target instanceof Element ? formIdOf(ev.target) : "";
  if (!id) return;
  formEvent(id, "form_start");
  forms.get(id).field = ev.target.name || ev.target.id || "";
}, { capture: true });

// ошибки JS: не больше ERR_MAX на страницу
let errCount = 0;
// Чужие ошибки не считаем: «Script error.» без файла (кросс-доменный скрипт/расширение), встроенные браузеры (iabjs://, __firefox__, Java object is gone), кошельки (window.ethereum)
const ERR_NOISE = /^Script error\.?$|__firefox__|ethereum|Java object is gone|iabjs:\/\//;
function jsError(msg, src, line) {
  if (ERR_NOISE.test(`${msg} ${src || ""}`.trim()) && !/baliafisha\.com|^\//.test(src || "")) return;
  if (errCount++ >= ERR_MAX) return;
  track("jserr", { q: String(msg).slice(0, 160), h: `${src || ""}:${line || 0}`.slice(0, 300) });
}
// битая картинка события: прячем <img>, остаётся градиентный плейсхолдер (.ph-bg) под ней
function hideBrokenImg(img) { if (img.closest(".card__media, .ev__media, .ph-wrap") || img.previousElementSibling?.classList.contains("ph-bg")) img.hidden = true; }
addEventListener("error", (ev) => { if (ev.target instanceof HTMLImageElement) hideBrokenImg(ev.target); }, true);
document.querySelectorAll("img").forEach((img) => { if (img.complete && img.naturalWidth === 0 && img.currentSrc) hideBrokenImg(img); });
addEventListener("error", (ev) => jsError(ev.message, ev.filename, ev.lineno));
addEventListener("unhandledrejection", (ev) => jsError(ev.reason?.message || ev.reason || "unhandledrejection", "promise", 0));

// Уход и скрытие вкладки: промежуточный leave с приростом вовлечённого времени (сервер суммирует v по визиту, x берёт максимум);
// vitals — один раз при первом скрытии (pagehide на мобильных не гарантирован); брошенные формы — только на pagehide.
function engagedTotal() {
  return Math.min(ENGAGED_MAX_MS, engaged + (shownAt ? performance.now() - shownAt : 0));
}
function sendLeave() {
  heatFlush();
  maxScroll = Math.max(maxScroll, scrollPct());
  const total = engagedTotal();
  const delta = Math.round(total - engagedSent);
  if (delta > 0 || !leaveSentOnce) { leaveSentOnce = true; engagedSent = total; track("leave", { v: Math.max(0, delta), x: maxScroll }); }
}
function sendVitals() {
  if (vitalsSent) return;
  vitalsSent = true;
  readNavVitals();
  const v = Object.fromEntries(Object.entries(vitals).map(([k, n]) => [k, Math.round(n)]));
  if (Object.keys(v).length) track("vitals", v);
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    freezeLcp();
    if (shownAt) { engaged += performance.now() - shownAt; shownAt = 0; }
    sendLeave();
    sendVitals();
  } else shownAt = performance.now();
});
addEventListener("pagehide", () => {
  if (shownAt) { engaged += performance.now() - shownAt; shownAt = 0; }
  forms.forEach((st, id) => { if (st.started && !st.submitted) track("form_abandon", { q: id, h: st.field || undefined }); });
  sendLeave();
  sendVitals();
});
addEventListener("pageshow", (ev) => { if (ev.persisted) { shownAt = performance.now(); vitalsSent = false; } });

// запрос в поиске: после паузы, один раз на значение; v — число найденных
let searchSent = "", searchTimer = 0;
function trackSearch(q, found) {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (q === searchSent) return;
    searchSent = q;
    formEvent("search", "form_start");
    track("search", { q, v: found });
    formEvent("search", "form_submit");
  }, SEARCH_DEBOUNCE_MS);
}

/* ---------- тема: Системная → Светлая → Тёмная; анимация смены — View Transitions (стиль задаёт дизайн) ---------- */
const ORDER = ["system", "light", "dark"];
function applyTheme(pref) {
  const sys = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  html.dataset.themePref = pref;
  html.dataset.theme = pref === "system" ? sys : pref;
  try { localStorage.setItem("ba-theme", pref); } catch (err) { /* приватный режим: тема живёт до перезагрузки */ }
  document.dispatchEvent(new CustomEvent("ba:theme", { detail: html.dataset.theme }));
}
const themeBtns = $$("[data-theme-toggle]");   // в шапке, на узком экране — в меню
function themeLabel() {
  const p = html.dataset.themePref || "system";
  for (const b of themeBtns) {
    const text = b.dataset[`l${p[0].toUpperCase()}${p.slice(1)}`] || p, name = b.querySelector("[data-theme-name]");
    b.setAttribute("aria-label", text);
    b.title = text;
    if (name) name.textContent = text;
  }
}
themeLabel();
for (const b of themeBtns) b.addEventListener("click", (ev) => {
  const next = ORDER[(ORDER.indexOf(html.dataset.themePref || "system") + 1) % ORDER.length];
  const r = b.getBoundingClientRect();
  html.style.setProperty("--vt-x", `${ev.clientX || r.left + r.width / 2}px`);
  html.style.setProperty("--vt-y", `${ev.clientY || r.top + r.height / 2}px`);
  const run = () => { applyTheme(next); themeLabel(); };
  if (document.startViewTransition && !reduced) document.startViewTransition(run); else run();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (html.dataset.themePref === "system") applyTheme("system"); });

/* ---------- язык: запоминаем выбор (корень / отправит сюда же) ---------- */
$$("[data-lang-switch]").forEach((a) => a.addEventListener("click", () => {
  document.cookie = `ba_lang=${a.dataset.langSwitch};path=/;max-age=31536000;samesite=lax`;
}));
/* ссылки без href на noindex-страницы (поиск, языки без полного перевода): переход по data-go, с клавиатуры тоже */
$$("[data-go]").forEach((a) => {
  const go = () => { location.href = a.dataset.go; };
  a.addEventListener("click", (ev) => { ev.preventDefault(); go(); });
  a.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); go(); } });
});
document.addEventListener("click", (ev) => {      // закрыть выпадашку языков по клику мимо
  $$("details.langs[open]").forEach((d) => { if (!d.contains(ev.target)) d.open = false; });
});

/* ---------- меню (бургер) ---------- */
const burger = $(".burger"), drawer = $("#drawer"), scrim = $("[data-drawer-scrim]");
const DESKTOP_MQ = matchMedia("(min-width: 1024px)");
const menuOpen = () => burger?.getAttribute("aria-expanded") === "true";
function setMenu(open) {
  if (!burger || !drawer) return;
  burger.setAttribute("aria-expanded", String(open));
  drawer.hidden = !open;
  if (scrim) scrim.hidden = !open;
  document.documentElement.classList.toggle("menu-open", open);   // фон не прокручивается (base.css)
}
burger?.addEventListener("click", () => setMenu(!menuOpen()));
drawer?.addEventListener("click", (ev) => { if (ev.target.closest("a")) setMenu(false); });   // выбрали пункт (в т.ч. якорь на этой же странице)
scrim?.addEventListener("click", () => setMenu(false));   // iOS Safari не всплывает click с пустого div до document
document.addEventListener("click", (ev) => {      // тап вне меню
  if (menuOpen() && !ev.target.closest("#drawer, .burger")) setMenu(false);
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && menuOpen()) { setMenu(false); burger.focus(); }
});
addEventListener("pageshow", () => setMenu(false));   // возврат по истории (bfcache) не оставляет меню открытым
DESKTOP_MQ.addEventListener("change", (ev) => { if (ev.matches) setMenu(false); });

/* ---------- «Назад»: history.back(), если пришли с этого сайта, иначе ссылка на родителя (href) ---------- */
$("a[data-back]")?.addEventListener("click", (ev) => {
  let internal = false;
  try { internal = !!document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1; } catch { internal = false; }
  if (internal) { ev.preventDefault(); history.back(); }
});

/* ---------- шапка прячется при скролле вниз; нижняя панель — прячется у футера ---------- */
const hdr = $(".hdr"), sticky = $("[data-sticky]"), ftr = $(".ftr");
// lastY читаем лениво: scrollY на верхнем уровне модуля форсировал полный layout страницы внутри задачи site.js (E4, 04.12, TBT)
let lastY = -1, ticking = false;
addEventListener("scroll", () => {
  if (ticking) return; ticking = true;
  requestAnimationFrame(() => {
    const y = scrollY;
    if (lastY < 0) lastY = y;
    if (hdr && burger?.getAttribute("aria-expanded") !== "true") hdr.classList.toggle("is-hidden", y > lastY && y > 160);
    lastY = y; ticking = false;
  });
}, { passive: true });
if (sticky && ftr && "IntersectionObserver" in window) {
  new IntersectionObserver(([en]) => sticky.classList.toggle("is-off", en.isIntersecting)).observe(ftr);
}

/* ---------- поделиться событием: своё меню «Позвать друга» (/invite.js); не загрузилось или нет <dialog> — системное меню / копирование ---------- */
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-share]");
  if (!b) return;
  ev.preventDefault();
  const inv = $("[data-invite]");
  if (inv && window.HTMLDialogElement) {
    try { (await import(inv.dataset.js)).open(b, inv.dataset); return; }
    catch (err) { console.warn("invite", err); }
  }
  const via = navigator.share ? "native" : "copy";   // канал: системное меню «Поделиться» или копирование ссылки (отчёт «Удержание»)
  const link = new URL(b.dataset.share, location.origin);
  link.searchParams.set("utm_source", "share");
  link.searchParams.set("utm_medium", via);
  const url = link.href;
  track("share", { h: url, q: via });
  try {
    if (navigator.share) await navigator.share({ title: b.dataset.shareTitle || document.title, url });
    else { await navigator.clipboard.writeText(url); toast(b.dataset.copied || (lang === "ru" ? "Ссылка скопирована" : "Link copied")); }
  } catch (err) { if (err?.name !== "AbortError") console.warn("share", err); }
});
/* ---------- поделиться подборкой (хабы и страницы намерений): navigator.share, иначе панель «копировать / WhatsApp / Telegram» ---------- */
document.addEventListener("click", async (ev) => {
  const box = ev.target.closest("[data-shr]");
  if (!box) return;
  const panel = box.querySelector("[data-shr-panel]"), btn = box.querySelector("[data-shr-btn]");
  const open = () => { panel.hidden = false; btn.setAttribute("aria-expanded", "true"); };
  if (ev.target.closest("[data-shr-copy]")) {
    track("share", { h: box.dataset.copyUrl, q: "copy" });
    try { await navigator.clipboard.writeText(box.dataset.copyUrl); toast(box.dataset.copied); }
    catch (err) { console.warn("share copy", err); }
    return;
  }
  if (!ev.target.closest("[data-shr-btn]")) return;
  if (!navigator.share) { open(); return; }
  track("share", { h: box.dataset.url, q: "native" });
  try { await navigator.share({ title: box.dataset.title, url: box.dataset.url }); }
  catch (err) { if (err?.name !== "AbortError") { console.warn("share", err); open(); } }
});

/* ---------- «на главный экран» (блок «Не пропусти») ---------- */
{
  const a2s = $$("[data-a2hs]");
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if (a2s.length && !standalone) {
    let deferred = null;
    addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; });
    for (const a2 of a2s) {
      a2.hidden = false;
      a2.addEventListener("click", async () => {
        track("a2hs", { q: `${deferred ? "prompt" : "hint"}${a2.closest("[data-plan-panel]") ? "_plan" : ""}` });
        const hint = a2.parentElement?.querySelector("[data-a2hs-hint]") || document.querySelector("[data-a2hs-hint]");
        if (!deferred) { if (hint) hint.hidden = false; return; }
        try { await deferred.prompt(); } catch (err) { console.warn("a2hs", err); }
        deferred = null;
      });
    }
  }
}
/* ---------- PWA и web push «что идёт сегодня» (public/sw.js, worker/push.js) ---------- */
{
  const lang = document.documentElement.dataset.lang || "en";
  const supported = "serviceWorker" in navigator;
  const regP = supported && !/[?&]embed(=|&|$)/.test(location.search) ? new Promise((ok) => addEventListener("load", () => ok(navigator.serviceWorker.register("/sw.js").catch((err) => { console.warn("sw", err); return null; })), { once: true })) : Promise.resolve(null);
  if (supported && window.caches) caches.open("ba-meta").then((c) => c.put("/__lang", new Response(lang))).catch((err) => console.warn("sw lang", err));
  const btns = [...document.querySelectorAll("[data-push]")];
  const wantBtns = [...document.querySelectorAll("[data-push-want]")];
  const pushOk = supported && "PushManager" in window && "Notification" in window;
  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const post = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  // что человек уже включил (без регистрации, только в этом браузере): "digest" и "kind:ref"
  const KEY = "ba_push_wants";
  const SOFT_KEY = "ba_soft", SOFT_COOLDOWN_MS = 7 * 864e5, SOFT_MIN_PAGES = 3, SOFT_PAGES_CAP = 99, SOFT_DELAY_MS = 60e3, SOFT_AFTER_SAVE_MS = 900;
  const mine = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch (err) { return new Set(); } };
  const keep = (set) => { try { localStorage.setItem(KEY, JSON.stringify([...set])); } catch (err) { console.warn("push store", err); } };
  const label = (b, on) => { b.textContent = on ? b.dataset.on : b.dataset.off; b.dataset.state = on ? "on" : "off"; };
  const wantKey = (b) => `${b.dataset.pushWant}:${b.dataset.ref}`;
  if (pushOk && (btns.length || wantBtns.length)) {
    const current = async () => { const reg = await regP; return reg ? reg.pushManager.getSubscription() : null; };
    const paint = async () => {
      const had = await current(), set = mine();
      btns.forEach((b) => label(b, !!had && (set.has("digest") || !set.size)));       // подписка из старых версий без записи считается утренним дайджестом
      wantBtns.forEach((b) => label(b, !!had && set.has(wantKey(b))));
    };
    [...btns, ...wantBtns].forEach((b) => { b.hidden = false; b.closest("[data-push-areas]")?.removeAttribute("hidden"); label(b, false); });
    paint().catch((err) => console.warn("push state", err));
    /** Разрешение браузера, подписка и запись в D1 через воркер; want = что именно просим (без него утренний дайджест). */
    const subscribe = async (btn, want) => {
      if (Notification.permission === "denied") { toast(btn.dataset.denied); return false; }
      if ((await Notification.requestPermission()) !== "granted") { track("push", { q: "refused" }); return false; }
      const reg = await regP;
      if (!reg) return false;
      const { key } = await (await fetch("/api/push/key")).json();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
      const r = await post("/api/push/subscribe", { subscription: sub.toJSON(), lang, src: qs.get("src") || qs.get("utm_source") || "", ...(want ? { want } : {}) });
      if (!r.ok) { if (!mine().size) await sub.unsubscribe(); throw new Error(`HTTP ${r.status}`); }
      return true;
    };
    btns.forEach((b) => b.addEventListener("click", async () => {
      try {
        const had = await current(), set = mine();
        if (had && (set.has("digest") || !set.size)) {
          if (set.size > 1) { await post("/api/push/want-off", { endpoint: had.endpoint, kind: "digest" }); set.delete("digest"); keep(set); }
          else { await post("/api/push/unsubscribe", { endpoint: had.endpoint }); await had.unsubscribe(); keep(new Set()); }
          await paint(); track("push", { q: "off" }); return;
        }
        if (!(await subscribe(b, null))) return;
        set.add("digest"); keep(set); await paint(); toast(b.dataset.done); track("push", { q: "on" });
      } catch (err) { console.warn("push", err); toast(b.dataset.fail); }
    }));
    wantBtns.forEach((b) => b.addEventListener("click", async () => {
      try {
        const had = await current(), set = mine(), k = wantKey(b);
        if (had && set.has(k)) {
          await post("/api/push/want-off", { endpoint: had.endpoint, kind: b.dataset.pushWant, ref: b.dataset.ref });
          set.delete(k); keep(set); await paint(); track("push", { q: "want_off", k: b.dataset.pushWant }); return;
        }
        if (had && !set.size) set.add("digest");           // старая подписка была утренним дайджестом
        const want = { kind: b.dataset.pushWant, ref: b.dataset.ref, date: b.dataset.date || undefined, title: b.dataset.title, path: b.dataset.path };
        if (!(await subscribe(b, want))) return;
        set.add(k); keep(set); await paint(); toast(b.dataset.done); track("push", { q: "want_on", k: b.dataset.pushWant });
      } catch (err) { console.warn("push want", err); toast(b.dataset.fail); }
    }));

    /* Мягкий запрос web push: не при загрузке, а с 3-й страницы через минуту или после «Сохранить / В план»; после отказа — не чаще раза в 7 дней */
    const soft = document.querySelector("[data-soft-push]");
    if (soft && !EMBED) {
      const readSoft = () => { try { const v = JSON.parse(store.get(SOFT_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch (err) { console.warn("soft read", err); return {}; } };
      const writeSoft = (patch) => store.set(SOFT_KEY, JSON.stringify({ ...readSoft(), ...patch }));
      const seen = readSoft();
      if (seen.p !== location.pathname) writeSoft({ p: location.pathname, n: Math.min(SOFT_PAGES_CAP, (seen.n || 0) + 1) });   // перезагрузка той же страницы — не новая страница
      let shown = false;
      const maybeAsk = async () => {
        if (shown || document.visibilityState !== "visible" || Notification.permission !== "default") return;
        if (Date.now() - (readSoft().x || 0) < SOFT_COOLDOWN_MS) return;
        try { if (await current()) return; } catch (err) { console.warn("soft sub", err); return; }
        shown = true; soft.hidden = false; track("push", { q: "soft_show" });
      };
      soft.querySelector("[data-soft-no]")?.addEventListener("click", () => { soft.hidden = true; writeSoft({ x: Date.now() }); track("push", { q: "soft_no" }); });
      soft.querySelector("[data-push]")?.addEventListener("click", () => { soft.hidden = true; writeSoft({ x: Date.now() }); }, { capture: true });
      document.addEventListener("ba:save", () => setTimeout(maybeAsk, SOFT_AFTER_SAVE_MS));
      if ((readSoft().n || 0) >= SOFT_MIN_PAGES) setTimeout(maybeAsk, SOFT_DELAY_MS);
    }
  }
}
function toast(text) {
  const t = document.createElement("div");
  t.className = "toast"; t.role = "status"; t.textContent = text;
  Object.assign(t.style, { position: "fixed", left: "50%", bottom: "calc(var(--sticky-h) + 24px)", translate: "-50% 0", zIndex: 80,
    background: "var(--fg)", color: "var(--bg)", padding: "10px 16px", borderRadius: "12px", fontWeight: 650 });
  document.body.append(t); setTimeout(() => t.remove(), 2200);
}

/* ---------- календарь (.ics собираем на месте) ---------- */
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-ics]");
  if (!b) return;
  const d = b.dataset, esc = (s) => String(s || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  const allDay = !d.icsStart.includes("T");
  const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const start = allDay ? `DTSTART;VALUE=DATE:${d.icsStart.replace(/-/g, "")}` : `DTSTART:${stamp(d.icsStart)}`;
  const endIso = d.icsEnd || (allDay ? "" : new Date(new Date(d.icsStart).getTime() + 2 * 3600e3).toISOString());
  const end = allDay ? "" : `DTEND:${stamp(endIso)}`;
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Bali Afisha//baliafisha.com//", "BEGIN:VEVENT",
    `UID:${Date.now()}@baliafisha.com`, `DTSTAMP:${stamp(new Date().toISOString())}`, start, end,
    `SUMMARY:${esc(d.icsTitle)}`, `LOCATION:${esc(d.icsLoc)}`, `URL:${d.icsUrl}`, `DESCRIPTION:${esc(d.icsUrl)}`,
    "BEGIN:VALARM", "TRIGGER:-PT3H", "ACTION:DISPLAY", `DESCRIPTION:${esc(d.icsTitle)}`, "END:VALARM", "END:VEVENT", "END:VCALENDAR"].filter(Boolean).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = "bali-afisha-event.ics"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  track("calendar");
});

/* ---------- формы: email и заявка партнёра ---------- */
async function postForm(form, url, msgEl, okText) {
  const data = Object.fromEntries(new FormData(form));
  data.interest = new FormData(form).getAll("interest");
  data.needs = new FormData(form).getAll("needs");   // мультивыбор формы заявки на организацию (data-lead-form)
  if (partner.name && form.matches("[data-partner-form],[data-lead-form]")) data.partner_ref = partner.name;
  if (form.matches("[data-partner-form],[data-lead-form]")) Object.assign(data, { u: uid, s: sid });   // откуда пришла заявка (worker/request_source.js)
  const btn = form.querySelector("[type=submit]");
  btn.disabled = true;
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    msgEl.textContent = okText; msgEl.className = msgEl.className.replace(/ is-\w+/g, "") + " is-ok";
    if (form.dataset.how) r.json().then((d) => d.q && askHowFound(form, msgEl, d.q)).catch((err) => console.warn("how", err));
    form.reset(); return true;
  } catch (err) {
    console.warn("form", err);
    formEvent(formIdOf(form), "form_error");
    msgEl.textContent = form.dataset.err; msgEl.className = msgEl.className.replace(/ is-\w+/g, "") + " is-err";
    return false;
  } finally { btn.disabled = false; }
}
// «Как вы нас нашли?» после заявки: необязательный вопрос в одно касание. data-how = [вопрос, спасибо, [ключ, подпись]…]
function askHowFound(form, msgEl, k) {
  const [question, thanks, ...options] = JSON.parse(form.dataset.how);
  form.querySelector(".howq")?.remove();
  const box = document.createElement("div");
  box.className = "howq";
  box.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center";
  const label = document.createElement("p");
  label.textContent = question; label.style.cssText = "flex-basis:100%;margin:0";
  box.append(label);
  for (const [v, text] of options) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn"; b.textContent = text;
    b.addEventListener("click", () => {
      box.replaceChildren(Object.assign(document.createElement("p"), { textContent: thanks }));
      fetch("/api/request-source", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ k, v }) }).catch((err) => console.warn("how", err));
    });
    box.append(b);
  }
  msgEl.after(box);
}

// Ключ формы: подпись сервера со временем открытия. Берём, когда человек встал в поле; запрос без ключа сервер считает роботом.
$$("[data-email-form]").forEach((form) => form.addEventListener("focusin", async () => {
  if (form.elements.k) return;
  const k = Object.assign(document.createElement("input"), { type: "hidden", name: "k" });
  form.append(k);
  try { k.value = (await (await fetch("/api/me/key")).json()).k || ""; } catch (err) { console.warn("form key", err); k.remove(); }
}));
$$("[data-email-form]").forEach((form) => form.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const msg = form.querySelector(".email__msg");
  const email = form.email.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { formEvent("subscribe", "form_error", "email"); msg.textContent = form.dataset.bad; msg.className = "email__msg is-err"; form.email.focus(); return; }
  postForm(form, "/api/subscribe", msg, form.dataset.ok).then((ok) => { if (ok) { track("subscribe"); formEvent("subscribe", "form_submit"); } });
}));
$$("[data-partner-form]").forEach((form) => form.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const msg = form.querySelector(".pform__msg");
  if (!form.checkValidity()) { formEvent("partner", "form_error", form.querySelector(":invalid")?.name); msg.textContent = form.dataset.req; msg.className = "pform__msg is-err"; form.reportValidity(); return; }
  // Форма рекламы: в одном поле «Email или WhatsApp»; годится почта или номер хотя бы из 6 цифр.
  if (form.contact) {
    const v = form.contact.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.replace(/\D/g, "").length < 6) { formEvent("partner", "form_error", "contact"); msg.textContent = form.dataset.badContact || form.dataset.req; msg.className = "pform__msg is-err"; form.contact.focus(); return; }
  }
  postForm(form, "/api/partner", msg, form.dataset.ok).then((ok) => { if (ok) { track("partner"); formEvent("partner", "form_submit"); } });
}));

// Заявка на организацию мероприятия (/organize-event/): нужен хотя бы один пункт «Что нужно?».
$$("[data-lead-form]").forEach((form) => form.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const msg = form.querySelector(".pform__msg");
  const noNeed = !form.querySelector("[name=needs]:checked");
  if (!form.checkValidity() || noNeed) { formEvent("event_lead", "form_error", noNeed ? "needs" : form.querySelector(":invalid")?.name); msg.textContent = form.dataset.req; msg.className = "pform__msg is-err"; if (!noNeed) form.reportValidity(); return; }
  postForm(form, "/api/event-lead", msg, form.dataset.ok).then((ok) => { if (ok) { track("event_lead"); formEvent("event_lead", "form_submit"); } });
}));

/* ---------- «Показать ещё»: подгружаем следующую страницу списка ---------- */
document.addEventListener("click", async (ev) => {
  const more = ev.target.closest("[data-more]");
  if (!more) return;
  ev.preventDefault();
  more.setAttribute("aria-busy", "true");
  try {
    const doc = new DOMParser().parseFromString(await (await fetch(more.href)).text(), "text/html");
    const list = $("[data-list]");
    $$("[data-list] .list__day", doc).forEach((day) => {
      const same = list.querySelector(`.list__day[data-day="${day.dataset.day}"] .grid`);
      if (same) same.append(...day.querySelector(".grid").children); else list.append(day);
    });
    const next = $("[data-more]", doc);
    if (next) { more.href = next.href; more.removeAttribute("aria-busy"); } else more.remove();
    history.replaceState(null, "", location.pathname);
    document.dispatchEvent(new CustomEvent("ba:cards"));
  } catch (err) { console.warn("more", err); location.href = more.href; }
});

/* ---------- поиск ---------- */
const sform = $("[data-search]");
if (sform) {
  const input = sform.q, res = $("[data-search-res]");
  let rows = null;
  const norm = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ё/g, "е");
  const render = () => {
    const q = norm(input.value.trim());
    if (q.length < 2 || !rows) { res.replaceChildren(); return; }
    const words = q.split(/\s+/);
    const hits = rows.filter((r) => words.every((w) => r._s.includes(w)));
    const found = hits.slice(0, 60);
    trackSearch(q, hits.length);
    if (!found.length) { const li = document.createElement("li"); li.textContent = sform.dataset.empty; res.replaceChildren(li); return; }
    res.replaceChildren(...found.map(([title, venue, area, when, url]) => {
      const li = document.createElement("li"), a = document.createElement("a"), b = document.createElement("b"), s = document.createElement("span");
      a.href = url; b.textContent = title; s.textContent = [when, area, venue].filter(Boolean).join(" · ");
      a.append(b, s); li.append(a); return li;
    }));
  };
  const load = async () => {
    if (rows) return;
    try { rows = await (await fetch(sform.dataset.search)).json(); rows.forEach((r) => { r._s = norm(r.slice(0, 3).join(" ")); }); render(); }
    catch (err) { console.warn("search", err); }
  };
  input.addEventListener("focus", load, { once: true });
  input.addEventListener("input", () => { load(); render(); });
  sform.addEventListener("submit", (ev) => ev.preventDefault());
  const q0 = new URLSearchParams(location.search).get("q");
  if (q0) { input.value = q0; load(); }
}

/* ---------- календарь: выбор нескольких дней, быстрые диапазоны, панель «Показать события» ---------- */
const cal = $("[data-cal]");
if (cal) {
  const WEEK = 7, DAY_MS = 864e5;
  const cells = $$(".cal__day", cal), byDate = new Map(cells.map((c) => [c.dataset.date, c]));
  const bar = $("[data-calbar]"), txt = $("[data-calbar-txt]"), show = $("[data-cal-show]");
  const picked = new Set();
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const ms = (d) => Date.parse(d + "T00:00:00Z");
  const refresh = () => {
    const dates = [...picked].sort();
    cells.forEach((c) => { const on = picked.has(c.dataset.date); c.classList.toggle("is-sel", on); c.setAttribute("aria-pressed", String(on)); });
    const events = dates.reduce((s, d) => s + Number(byDate.get(d).dataset.n), 0);
    bar.hidden = !dates.length;
    txt.textContent = cal.dataset.fmt.replace("{d}", dates.length).replace("{e}", events);
    show.href = dates.length === 1 ? byDate.get(dates[0]).getAttribute("href") : `${cal.dataset.daysUrl}?d=${dates.join(",")}`;
    return { dates, events };
  };
  const range = (from, count) => { for (let i = 0; i < count; i++) { const d = iso(ms(from) + i * DAY_MS); if (byDate.has(d)) picked.add(d); } };
  cells.forEach((c) => c.setAttribute("aria-pressed", "false"));
  $("[data-calq]").hidden = false;
  cal.addEventListener("click", (ev) => {
    const c = ev.target.closest(".cal__day");
    if (!c || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    ev.preventDefault();
    const d = c.dataset.date;
    if (!picked.delete(d)) picked.add(d);
    track("cal_select", { q: d, v: refresh().dates.length });
  });
  $$("[data-cal-quick]").forEach((b) => b.addEventListener("click", () => {
    const kind = b.dataset.calQuick, today = cells[0].dataset.date;
    picked.clear();
    if (kind === "weekend") {
      const dow = (new Date(ms(today)).getUTCDay() + WEEK - 1) % WEEK, sat = Number(cal.dataset.weekendFrom);
      range(iso(ms(today) + Math.max(0, sat - dow) * DAY_MS), 2 - Math.max(0, dow - sat));
    } else range(today, kind === "today" ? 1 : Number(kind));
    track("cal_select", { q: "quick_" + kind, v: refresh().dates.length });
  }));
  $("[data-cal-reset]").addEventListener("click", () => { picked.clear(); refresh(); });
  show.addEventListener("click", () => { const r = refresh(); track("cal_show", { v: r.dates.length, x: r.events }); });
}

/* ---------- страница выбранных дней (?d=…): события по дням из индекса поиска ---------- */
const daysBox = $("[data-days]");
if (daysBox) {
  const MAX_DAYS = 62, ISO = /^\d{4}-\d{2}-\d{2}$/;
  const wanted = [...new Set((new URLSearchParams(location.search).get("d") || "").split(",").filter((d) => ISO.test(d)))].sort().slice(0, MAX_DAYS);
  const totalEl = $("[data-days-total]");
  const note = (msg) => { const p = document.createElement("p"); p.className = "search__hint"; p.textContent = msg; daysBox.replaceChildren(p); };
  const dayFmt = new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : "en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
  if (!wanted.length) note(daysBox.dataset.none);
  else fetch(daysBox.dataset.days).then((r) => r.json()).then((rows) => {
    const groups = wanted.map((d) => [d, rows.filter((r) => r[5] === d && !r[7])]);
    const total = groups.reduce((s, g) => s + g[1].length, 0);
    totalEl.textContent = daysBox.dataset.total.replace("{n}", total);
    if (!total) { note(daysBox.dataset.empty); return; }
    daysBox.replaceChildren(...groups.filter((g) => g[1].length).map(([d, list]) => {
      const sec = document.createElement("section"), h = document.createElement("h2"), ul = document.createElement("ul");
      h.className = "list__date"; h.textContent = dayFmt.format(new Date(d + "T12:00:00Z"));
      ul.className = "search__res";
      ul.replaceChildren(...list.map(([title, venue, area, , url, , time]) => {
        const li = document.createElement("li"), a = document.createElement("a"), b = document.createElement("b"), s = document.createElement("span");
        a.href = url; b.textContent = title; s.textContent = [time, area, venue].filter(Boolean).join(" · ");
        a.append(b, s); li.append(a); return li;
      }));
      sec.append(h, ul); return sec;
    }));
  }).catch((err) => { console.warn("days", err); note(daysBox.dataset.empty); });
}

/* ---------- страница события: после даты (по Бали) показываем «Событие прошло» без пересборки сайта ---------- */
const BALI_OFFSET_MS = 8 * 3600e3;
const NO_END = "99";                       // конец не указан и уходит за полночь: сегодня не считаем прошедшим
const evPage = $("article.ev[data-date]");
if (evPage && !evPage.dataset.ended) {
  const nowIso = new Date(Date.now() + BALI_OFFSET_MS).toISOString();
  const { date, time, end } = evPage.dataset;
  if (date < nowIso.slice(0, 10) || (date === nowIso.slice(0, 10) && time && (end || NO_END) < nowIso.slice(11, 16))) {
    evPage.dataset.ended = "1";
    const ribbon = $("[data-past-ribbon]", evPage);
    const label = ribbon && $("b", ribbon);
    if (label && !label.textContent) label.textContent = label.dataset.t;   // текст не в HTML: читалки без JS видели «прошло» у будущих событий
    if (ribbon) ribbon.hidden = false;
  }
}

/* ---------- предпросмотр дизайна (?design=NN) — плашка с названием ---------- */
const badge = $("[data-design-badge]");
// ссылка «выйти» без href в HTML: поисковик не находит адреса ?design=off (они конкурировали с каноническими страницами); адрес ставим только в режиме предпросмотра
if (badge && html.dataset.preview) { badge.hidden = false; $("[data-design-name]", badge).textContent = html.dataset.preview; $("[data-design-off]", badge)?.setAttribute("href", "?design=off"); }

/* ---------- эффект дизайна: грузим после отрисовки текста (LCP — заголовок) ---------- */
const fx = html.dataset.fx;
if (fx) {
  const start = () => import(fx).then((m) => m.default?.({ html, lang, langPath, page: html.dataset.page, reduced, track }))
    .catch((err) => console.warn("design fx", err));
  if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 1200 }); else setTimeout(start, 200);
}
