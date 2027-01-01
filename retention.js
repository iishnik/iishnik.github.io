// Bali Afisha: сохранённые события (один список на сайт), план для друга (/plan/?share=…) и квиз «какой район» (B1).
// Список живёт в localStorage и работает без входа. Вошедшему в «Мой Бали» (/my/, cookie ba_in) он дублируется на сервер: worker/account.js.
// Окно после сохранения и кабинет — в /my.js, он берёт список через window.BA.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const root = $("[data-plan-root]");
  if (!root) return;
  const D = root.dataset;
  const lang = D.lang || "en";

  const KEY = "ba-plan";
  const PLAN_MAX = 100;                     // как PLAN_MAX_EVENTS в воркере
  const BALI_OFFSET_MS = 8 * 3600e3;
  const NEAR_MIN = 120;                     // события ближе двух часов друг к другу помечаем «Рядом по времени»
  const EVENT_LEN_H = 2;                    // конец события в календаре, если он не известен
  const SYNC_MS = 900;
  const QUIZ_STEP_MS = 220;
  const TOKEN_RE = /^[A-Za-z0-9-]{16,64}$/;

  /* ---------- хранилище ---------- */
  const baliToday = () => new Date(Date.now() + BALI_OFFSET_MS).toISOString().slice(0, 10);
  const safePath = (p) => (typeof p === "string" && /^\/(?!\/)/.test(p) ? p : "/");
  const cleanItem = (i) => (i && Number.isInteger(Number(i.id)) && Number(i.id) > 0 && /^\d{4}-\d\d-\d\d$/.test(i.d || "")
    ? { id: Number(i.id), t: String(i.t || "").slice(0, 200), d: i.d, tm: /^\d\d:\d\d$/.test(i.tm || "") ? i.tm : "", v: String(i.v || "").slice(0, 200), a: String(i.a || "").slice(0, 80), p: safePath(i.p), l: String(i.l || "").slice(0, 2), ...(i.s ? { s: 1 } : {}) } : null);   // l: язык названия; s: событие уже есть на сервере
  function load() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (err) { console.warn("plan load", err); }
    const today = baliToday();
    const items = (Array.isArray(raw?.items) ? raw.items : []).map(cleanItem).filter((i) => i && i.d >= today).slice(0, PLAN_MAX);
    return { items, pid: TOKEN_RE.test(raw?.pid || "") ? raw.pid : "", share: TOKEN_RE.test(raw?.share || "") ? raw.share : "",
      del: (Array.isArray(raw?.del) ? raw.del : []).filter(Number.isInteger).slice(0, PLAN_MAX) };   // del: убрано здесь, но сервер ещё не подтвердил
  }
  let st = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (err) { console.warn("plan save", err); } };
  // Раньше сердечки лежали отдельно (ba_fav) и в план не попадали: переносим один раз, старую запись не трогаем.
  const OLD_KEY = "ba_fav", MOVED_KEY = "ba_fav_moved";
  try {
    if (!localStorage.getItem(MOVED_KEY)) {
      const old = JSON.parse(localStorage.getItem(OLD_KEY) || "{}") || {}, today = baliToday();
      for (const [id, e] of Object.entries(old)) {
        const it = cleanItem({ ...e, id, p: e?.u });
        if (it && it.d >= today && st.items.length < PLAN_MAX && !st.items.some((i) => i.id === it.id)) st.items.push(it);
      }
      localStorage.setItem(MOVED_KEY, "1"); save();
    }
  } catch (err) { console.warn("fav move", err); }
  const signedIn = () => document.cookie.split("; ").includes("ba_in=1");
  const track = (...a) => window.baTrack?.(...a);
  const has = (id) => st.items.some((i) => i.id === id);
  const key = (i) => `${i.d}T${i.tm || "00:00"}`;
  const sorted = (items) => [...items].sort((a, b) => key(a).localeCompare(key(b)) || a.id - b.id);

  /* ---------- даты ---------- */
  const dtf = (o) => new Intl.DateTimeFormat(lang, { ...o, timeZone: "UTC" });
  const at = (d) => new Date(`${d}T12:00:00Z`);
  const dayLabel = (d) => dtf({ weekday: "short", day: "numeric", month: "long" }).format(at(d));
  const minutes = (tm) => (tm ? Number(tm.slice(0, 2)) * 60 + Number(tm.slice(3)) : null);

  /* ---------- API ---------- */
  async function api(path, body) {
    const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
    let data = null;
    try { data = await r.json(); } catch (err) { /* ответ без тела */ }
    if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
    return data;
  }
  /** Создаёт план на сервере или обновляет состав: нужно только для почты и «поделиться». */
  async function ensurePlan() {
    const ids = st.items.map((i) => i.id);
    if (st.pid) {
      try { const j = await api("/api/plan", { id: st.pid, event_ids: ids, lang }); st.share = j.share_id; save(); return; }
      catch (err) { if (err.status !== 404) throw err; st.pid = ""; }
    }
    const j = await api("/api/plan", { event_ids: ids, lang });
    st.pid = j.id; st.share = j.share_id; save();
  }
  /** Вошедшему: сразу на сервер. Не вышло — кабинет дошлёт при следующем открытии (нет метки s). */
  async function push(body) {
    if (!signedIn()) return;
    try {
      await api("/api/me/saved", body);
      for (const a of body.add || []) { const i = st.items.find((x) => x.id === a.id); if (i) i.s = 1; }
      if (body.del) st.del = st.del.filter((id) => !body.del.includes(id));
      save();
    } catch (err) { console.warn("my sync", err); }
  }
  let syncTimer = 0;
  const scheduleSync = () => {
    if (!st.pid) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => ensurePlan().catch((err) => console.warn("plan sync", err)), SYNC_MS);
  };
  const fromApi = (e) => cleanItem({ id: e.id, t: e.title, d: e.date, tm: e.time, v: e.venue, a: e.area, p: e.path });

  /* ---------- календарь ---------- */
  const icsEsc = (s) => String(s).replace(/[\\;,]/g, (c) => "\\" + c).replace(/\r?\n/g, "\\n");
  const icsStamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const abs = (p) => location.origin + p;
  const where = (i) => [i.v, i.a, "Bali"].filter(Boolean).join(", ");
  function icsFile(items) {
    const ev = items.flatMap((i) => {
      const startIso = i.tm ? `${i.d}T${i.tm}:00+08:00` : "";
      const lines = ["BEGIN:VEVENT", `UID:plan-${i.id}-${i.d}@baliafisha.com`, `DTSTAMP:${icsStamp(new Date().toISOString())}`];
      if (startIso) lines.push(`DTSTART:${icsStamp(startIso)}`, `DTEND:${icsStamp(new Date(new Date(startIso).getTime() + EVENT_LEN_H * 3600e3).toISOString())}`);
      else lines.push(`DTSTART;VALUE=DATE:${i.d.replace(/-/g, "")}`);
      lines.push(`SUMMARY:${icsEsc(i.t)}`, `LOCATION:${icsEsc(where(i))}`, `URL:${abs(i.p)}`, `DESCRIPTION:${icsEsc(abs(i.p))}`, "END:VEVENT");
      return lines;
    });
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Bali Afisha//baliafisha.com//", ...ev, "END:VCALENDAR"].join("\r\n");
  }
  function gcalUrl(i) {
    const wall = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "");
    let dates;
    if (i.tm) { const s = Date.parse(`${i.d}T${i.tm}:00Z`); dates = `${wall(s)}/${wall(s + EVENT_LEN_H * 3600e3)}`; }
    else { const s = Date.parse(`${i.d}T00:00:00Z`); dates = `${wall(s).slice(0, 8)}/${wall(s + 86400e3).slice(0, 8)}`; }
    const q = new URLSearchParams({ action: "TEMPLATE", text: i.t, dates, details: abs(i.p), location: where(i), ctz: "Asia/Makassar" });
    return `https://calendar.google.com/calendar/render?${q}`;
  }

  /* ---------- вид: панель, полоса, кнопки ---------- */
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const viewItems = (panel) => panel.closest("[data-plan-page]")?._view || st.items;
  const isReadonly = (panel) => panel.closest("[data-plan-page]")?.dataset.mode === "share";

  function renderPanel(panel) {
    const items = sorted(viewItems(panel)), ro = isReadonly(panel);
    const list = $("[data-plan-list]", panel), empty = $("[data-plan-empty]", panel), foot = $("[data-plan-foot]", panel);
    list.replaceChildren();
    empty.hidden = items.length > 0;
    foot.hidden = items.length === 0;
    $("[data-plan-copy]", panel).hidden = !ro;
    let day = "", prevMin = null;
    for (const i of items) {
      if (i.d !== day) { day = i.d; prevMin = null; list.append(el("div", "pp__day", dayLabel(i.d))); }
      const m = minutes(i.tm), near = m != null && prevMin != null && m - prevMin < NEAR_MIN;
      if (m != null) prevMin = m;
      const row = el("div", "pp__row");
      const body = el("div");
      const h = el("h3"), a = el("a", "", i.t); a.href = i.p; h.append(a);
      body.append(h, el("p", "", [i.a, i.v].filter(Boolean).join(" · ")));
      if (near) body.append(el("span", "pp__warn", D.near));
      row.append(el("span", "pp__time", i.tm || "·"), body);
      list.append(row);
    }
    const g = $("[data-plan-gcal]", panel);
    g.replaceChildren(...items.map((i) => { const li = el("li"), a = el("a", "", `${D.gcal}: ${i.t}`); a.href = gcalUrl(i); a.target = "_blank"; a.rel = "noopener"; li.append(a); return li; }));
  }
  const listeners = [];
  function renderAll() {
    const n = st.items.length;
    for (const c of $$("[data-my-count]")) { c.textContent = n > 99 ? "99" : String(n); c.hidden = n === 0; }
    for (const b of $$("[data-fav],[data-save]")) {
      const on = has(Number(b.dataset.fav || b.dataset.save));
      b.classList.toggle("is-on", on); b.setAttribute("aria-pressed", String(on));
      const l = $("[data-save-label]", b); if (l) l.textContent = on ? l.dataset.on : l.dataset.off;
    }
    for (const p of $$("[data-plan-panel]")) renderPanel(p);
    for (const fn of listeners) fn();
  }
  const setMsg = (panel, text, kind) => { const m = $("[data-plan-msg]", panel); m.textContent = text; m.className = `pp__msg${kind ? " is-" + kind : ""}`; };

  /* ---------- действия ---------- */
  function add(raw, src) {
    const it = cleanItem({ ...raw, l: lang });
    if (!it || has(it.id) || st.items.length >= PLAN_MAX) return false;
    st.items.push(it);
    st.del = st.del.filter((x) => x !== it.id);
    save(); renderAll(); scheduleSync(); push({ add: [{ id: it.id, d: it.d, tm: it.tm }] });
    track("save", { q: String(it.id), h: src });
    return true;
  }
  function remove(id) {
    if (!has(id)) return;
    st.items = st.items.filter((i) => i.id !== id);
    if (signedIn()) st.del.push(id);
    save(); renderAll(); scheduleSync(); push({ del: [id] });
    track("unsave", { q: String(id) });
  }
  function fromCard(card) {
    const q = (sel) => $(sel, card)?.textContent?.trim() || "";
    return { id: card.dataset.id, t: q(".card__title"), d: card.dataset.date, tm: card.dataset.time || "", v: q(".card__venue").replace(/^·\s*/, ""), a: q(".card__area"), p: $(".card__link", card)?.getAttribute("href") };
  }
  async function shareUrl(panel) {
    const page = panel.closest("[data-plan-page]");
    if (page?.dataset.mode === "share") return location.href;
    return planLink();
  }
  async function planLink() { await ensurePlan(); return `${location.origin}${D.planUrl}?share=${st.share}`; }
  async function doShare(panel) {
    try {
      const url = await shareUrl(panel);
      if (navigator.share) { try { await navigator.share({ title: D.shared, url }); return; } catch (err) { if (err.name === "AbortError") return; } }
      try { await navigator.clipboard.writeText(url); setMsg(panel, D.copied, "ok"); }
      catch (err) { setMsg(panel, url, "ok"); }
    } catch (err) { console.warn("plan share", err); setMsg(panel, D.err, "err"); }
  }
  function download(name, text, type) {
    const a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const toggle = (btn, target) => { const open = target.hidden; target.hidden = !open; btn.setAttribute("aria-expanded", String(open)); return open; };

  document.addEventListener("click", (ev) => {
    const fav = ev.target.closest("[data-fav]");
    if (fav) {
      ev.preventDefault();
      const id = Number(fav.dataset.fav), card = fav.closest(".card");
      if (has(id)) remove(id);
      else if (add(fromCard(card), "card")) document.dispatchEvent(new Event("ba:save"));   // /site.js: мягкий запрос push
      return;
    }
    const c = ev.target.closest("[data-plan-share],[data-plan-cal-toggle],[data-plan-ics],[data-plan-copy]");
    if (!c) return;
    const panel = c.closest("[data-plan-panel]");
    if (c.matches("[data-plan-share]")) doShare(panel);
    else if (c.matches("[data-plan-cal-toggle]")) toggle(c, $("[data-plan-cal]", panel));
    else if (c.matches("[data-plan-ics]")) download("bali-afisha-plan.ics", icsFile(sorted(viewItems(panel))), "text/calendar");
    else if (c.matches("[data-plan-copy]")) { mergeIntoMine(viewItems(panel)); setMsg(panel, D.restored, "ok"); }
  });
  function mergeIntoMine(items) {
    const seen = new Set(st.items.map((i) => i.id));
    const today = baliToday();
    const fresh = items.filter((i) => !seen.has(i.id) && i.d >= today).slice(0, PLAN_MAX - st.items.length);
    if (!fresh.length) { renderAll(); return; }
    st.items.push(...fresh);
    save(); renderAll(); scheduleSync(); push({ add: fresh.map((i) => ({ id: i.id, d: i.d, tm: i.tm })) });
    track("plan_copy", { q: String(fresh.length) });
  }

  /* ---------- страница /plan/: magic-ссылка ?id= и просмотр ?share= ---------- */
  async function initPlanPage(page) {
    const q = new URLSearchParams(location.search), id = q.get("id") || "", share = q.get("share") || "";
    const panel = $("[data-plan-panel]", page), empty = $("[data-plan-empty]", panel);
    const missing = () => { empty.textContent = D.missing; empty.hidden = false; $("[data-plan-foot]", panel).hidden = true; };
    if (share && TOKEN_RE.test(share)) {
      page.dataset.mode = "share"; page._view = [];
      $("[data-plan-page-title]", page).textContent = $("[data-plan-page-title]", page).dataset.tShared;
      try {
        const j = await api(`/api/plan?share=${encodeURIComponent(share)}`);
        page._view = (j.events || []).map(fromApi).filter(Boolean);
        renderAll();
        if (!page._view.length) missing();
      } catch (err) { console.warn("plan share load", err); page._view = []; renderAll(); missing(); }
    } else if (id && TOKEN_RE.test(id)) {
      try {
        const j = await api(`/api/plan?id=${encodeURIComponent(id)}`);
        st.pid = id; st.share = j.share_id || "";
        mergeIntoMine((j.events || []).map(fromApi).filter(Boolean));     // и дошлёт на сервер то, что в браузере было сверх плана
        history.replaceState(null, "", location.pathname);       // секретный id не оставляем в адресной строке
        setMsg(panel, D.restored, "ok");
      } catch (err) { console.warn("plan restore", err); renderAll(); missing(); }
    } else location.replace(D.myUrl);                          // своё сохранённое живёт в «Мой Бали»
  }

  /* ---------- квиз (B1) ---------- */
  function initQuiz(box) {
    const data = JSON.parse($("#qz-data", box).textContent), U = data.ui;
    const stage = $("[data-qz-stage]", box), intro = $("[data-qz-intro]", box);
    const AREAS = Object.keys(data.areas), N = data.questions.length;
    const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
    const SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3.5M7.5 8 12 3.5 16.5 8"/><path d="M5 12.5V20h14v-7.5"/></svg>';
    const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_m, k) => (k in v ? v[k] : `{${k}}`));
    let answers = [];

    function question(i) {
      intro.hidden = true;
      const wrap = el("div");
      const prog = el("div", "qz__prog"); prog.setAttribute("aria-hidden", "true");
      for (let k = 0; k < N; k++) prog.append(el("i", k <= i ? "on" : ""));
      const h = el("h1", "qz__h", data.questions[i].q); h.tabIndex = -1;
      const ans = el("div", "qz__ans");
      data.questions[i].a.forEach((text, j) => {
        const b = el("button", "qz__a" + (answers[i] === j ? " sel" : "")); b.type = "button"; b.setAttribute("aria-pressed", String(answers[i] === j));
        b.append(el("b", "", data.letters[j] || ""), document.createTextNode(text));
        b.insertAdjacentHTML("beforeend", ARROW);
        b.addEventListener("click", () => {
          answers[i] = j;
          $$(".qz__a", ans).forEach((x, k) => { x.classList.toggle("sel", k === j); x.setAttribute("aria-pressed", String(k === j)); });
          setTimeout(() => (i + 1 < N ? question(i + 1) : result()), reduced ? 0 : QUIZ_STEP_MS);
        });
        ans.append(b);
      });
      wrap.append(prog, el("p", "qz__kick", fill(U.q, { n: i + 1, total: N })), h, ans, el("p", "qz__fine", U.hint));
      if (i > 0) { const back = el("button", "qz__back", U.back); back.type = "button"; back.addEventListener("click", () => question(i - 1)); wrap.append(back); }
      stage.replaceChildren(wrap);
      h.focus({ preventScroll: true });
    }
    async function copyText(text) {
      try { await navigator.clipboard.writeText(text); return true; } catch (err) { console.warn("clipboard", err); }
      const ta = el("textarea"); ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;left:-9999px;top:0";
      document.body.append(ta); ta.select();
      try { return document.execCommand("copy"); } catch (err) { console.warn("execCommand copy", err); return false; } finally { ta.remove(); }
    }
    function score() {
      const total = AREAS.map(() => 0);
      answers.forEach((j, i) => data.weights[i][j].forEach((w, k) => { total[k] += w; }));
      const max = data.weights.reduce((s, q) => s + Math.max(...q.map((a) => Math.max(...a))), 0);
      const best = total.indexOf(Math.max(...total));
      return { area: AREAS[best], pct: Math.min(99, Math.round(55 + (43 * total[best]) / max)) };
    }
    function result(forced) {
      const r = forced || score(), a = data.areas[r.area];
      if (!forced) history.replaceState(null, "", `${location.pathname}?r=${r.area}&m=${r.pct}`);
      intro.hidden = true;
      const card = el("div", "qres");
      const h = el("h1", "qres__big", a.name); h.tabIndex = -1;
      const tags = el("ul", "qres__tags"); a.tags.forEach((t) => tags.append(el("li", "", t)));
      const msg = el("p", "qres__msg"); msg.setAttribute("role", "status");
      const share = el("button", "btn btn--primary", U.share); share.type = "button"; share.insertAdjacentHTML("afterbegin", SHARE);
      share.addEventListener("click", async () => {
        const url = `${location.origin}${location.pathname}?r=${r.area}&m=${r.pct}`, text = fill(U.share_text, { area: a.name });
        if (navigator.share) { try { await navigator.share({ title: text, text, url }); return; } catch (err) { if (err.name === "AbortError") return; } }
        msg.textContent = (await copyText(url)) ? U.plan_copied : U.plan_err;   // сырую ссылку в тексте не показываем
      });
      const again = el("button", "btn btn--sec", U.again); again.type = "button";
      again.addEventListener("click", () => { answers = []; history.replaceState(null, "", location.pathname); question(0); });
      card.append(el("p", "qres__kick", U.your), h, el("span", "qres__match", fill(U.match, { p: r.pct })), tags, el("p", "qres__desc", a.desc), msg);
      const row = el("div", "qres__row"); row.append(share, again); card.append(row);
      if (a.events.length) {
        card.append(el("h3", "", fill(U.events, { area: a.name })));
        const ul = el("ul", "qres__evs");
        for (const e of a.events) {
          const li = el("li"), link = el("a", "qres__ev"); link.href = e.path;
          const ph = el("div", "qres__ph"); ph.style.setProperty("--h", String((e.id * 37) % 360));
          if (e.photo) { const img = el("img"); img.src = e.photo; img.alt = ""; img.loading = "lazy"; img.width = 44; img.height = 55; ph.append(img); }
          const mid = el("div"); mid.append(el("h4", "", e.title), el("p", "", e.when));
          link.append(ph, mid, el("b", "", e.price)); li.append(link); ul.append(li);
        }
        card.append(ul);
      }
      if (a.all) { const all = el("a", "btn qres__all", U.all); all.href = a.all; card.append(all); }
      stage.replaceChildren(card);
      h.focus({ preventScroll: true });
    }
    $("[data-qz-start]", box).addEventListener("click", () => question(0));
    const q = new URLSearchParams(location.search), r = q.get("r"), m = Number(q.get("m"));
    if (r && data.areas[r]) result({ area: r, pct: m >= 50 && m <= 99 ? Math.round(m) : 90 });
  }

  /* ---------- для /my.js ---------- */
  window.BA = {
    items: () => sorted(st.items), has, add, remove, signedIn, track, planLink, api,
    ics: (items) => download("bali-afisha.ics", icsFile(items), "text/calendar"),
    onChange: (fn) => listeners.push(fn),
    /** Состояние с сервера: его список главный, но то, что здесь ещё не отправлено (нет метки s), остаётся и дошлётся. */
    fromServer(all) {
      const saved = all.filter((x) => !st.del.includes(x.id));
      const mine = new Map(st.items.map((i) => [i.id, i])), there = new Set(saved.map((x) => x.id));
      const fresh = st.items.filter((i) => !i.s && !there.has(i.id));
      st.items = [...saved.map((x) => cleanItem({ ...(mine.get(x.id) || {}), id: x.id, d: x.d, tm: x.tm, s: 1 })), ...fresh].filter(Boolean).slice(0, PLAN_MAX);
      save(); renderAll();
      if (fresh.length || st.del.length) push({ del: [...st.del], add: fresh.map((i) => ({ id: i.id, d: i.d, tm: i.tm })) });
    },
    /** Уточнить запись по свежей выгрузке (название, дата, адрес), без перерисовки. */
    update(id, patch) {
      const n = st.items.findIndex((i) => i.id === id), it = n < 0 ? null : cleanItem({ ...st.items[n], ...patch });
      if (it) { st.items[n] = it; save(); }
    },
    /** Выход и удаление: на чужом телефоне сохранённое не остаётся. */
    clear() { st = { items: [], pid: "", share: "", del: [] }; save(); renderAll(); },
  };

  /* ---------- старт ---------- */
  renderAll();
  const page = $("[data-plan-page]");
  if (page) initPlanPage(page);
  const quiz = $("[data-quiz]");
  if (quiz) initQuiz(quiz);
  addEventListener("storage", (ev) => { if (ev.key === KEY) { st = load(); renderAll(); } });
})();
