// «Мой Бали»: окно после «Сохранить и напомнить» на странице события и кабинет /my/. Список сохранённого держит /retention.js (window.BA),
// вход и настройки — worker/account.js. Где на экране почта, стоит js-private: запись визитов (/rec.js) этот текст скрывает.
// Пароля нет: почта → код из письма. Тексты: src/components/MyBali.astro (#my-t).
import { plan, exactTime, SHARDS } from "./remind-plan.js";

const BA = window.BA;
const box = document.getElementById("my-t");
if (BA && box) start(JSON.parse(box.textContent));

function start({ t: T, lang, my, privacy, tg, topics }) {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_m, k) => v[k] ?? "");
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const HOUR = 3600e3;
  const ICON = {
    ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.500"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7.500-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 7.500 2.800C19.500 15.400 12 20 12 20Z"/></svg>',
  };
  const store = {
    get(k, def) { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch (err) { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (err) { console.warn("my store", err); } },
  };
  function toast(text) {
    $(".mb-toast")?.remove();
    const n = Object.assign(document.createElement("div"), { className: "mb-toast", textContent: text });
    n.setAttribute("role", "status");
    document.body.append(n);
    setTimeout(() => n.remove(), 3200);
  }

  /* ---------- вход: почта → код ---------- */
  const KEY_WAIT_MS = 1700, KEY_LIFE_MS = 5 * HOUR;         // сервер не принимает форму раньше 1,5 секунды после открытия
  let key = null;
  const takeKey = () => { if (!key || Date.now() - key.at > KEY_LIFE_MS) key = { at: Date.now(), p: BA.api("/api/me/key").then((j) => { key.at = Date.now(); return j.k; }) }; return key.p; };
  async function ripeKey() {
    try {
      const k = await takeKey(), wait = key.at + KEY_WAIT_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      return k;
    } catch (err) { key = null; throw err; }
  }
  const errText = (err) => ({ 429: T.e_rate, 410: T.e_old }[err.status] || T.e_fail);
  const localItems = () => BA.items().map((i) => ({ id: i.id, d: i.d, tm: i.tm }));
  const prefs = () => store.get("ba-prefs", { areas: [], topics: [] });

  /** Две формы в одном месте. o: {go, confirm, weekly, remind, lead, fine, done(state)} */
  function login(root, o) {
    let email = store.get("ba-mail", ""), weekly = false, rid = "";
    const say = (text) => { const m = $("[data-mb-msg]", root); m.textContent = text; m.hidden = !text; };
    async function ask(btn) {
      btn.disabled = true; say("");
      try {
        const k = await ripeKey(), p = prefs();
        rid = (await BA.api("/api/me/code", { email, k, lang, weekly, remind: !!o.remind, website: $("[name=website]", root)?.value || "", items: localItems(), areas: p.areas, topics: p.topics })).rid;
        store.set("ba-mail", email);
        BA.track("email_sent");
        return true;
      } catch (err) { console.warn("my code", err); say(err.status === 400 ? T.e_mail : errText(err)); return false; }
      finally { btn.disabled = false; }
    }
    function mail() {
      root.innerHTML = `${o.lead || ""}<form class="mb-form" novalidate>
        <label class="mb-lab" for="mb-mail">${esc(T.email)}</label><input class="mb-in" id="mb-mail" name="email" type="email" autocomplete="email" inputmode="email" required placeholder="you@mail.com" value="${esc(email)}">
        <input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        ${o.weekly ? `<label class="mb-chk"><input type="checkbox" name="weekly"${weekly ? " checked" : ""}><span>${esc(T.weekly)}</span></label>` : ""}
        <p class="mb-msg" data-mb-msg role="alert" hidden></p>
        <button class="btn btn--primary btn--lg" type="submit">${esc(o.go)}</button></form>
        ${o.fine || ""}<p class="mb-fine">${esc(T.fine)} <a href="${esc(privacy)}">${esc(T.privacy)}</a></p>`;
      $("form", root).addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const f = ev.target;
        email = f.email.value.trim(); weekly = !!f.weekly?.checked;
        if (!EMAIL_RE.test(email)) { say(T.e_mail); f.email.focus(); return; }
        if (await ask($("[type=submit]", f))) code();
      });
    }
    function code() {
      root.innerHTML = `<div class="mb-head"><h2 class="mb-h">${esc(T.check)}</h2></div><p>${esc(fill(T.sent, { email }))}</p><form class="mb-form" novalidate>
        <label class="mb-lab" for="mb-code">${esc(T.code)}</label><input class="mb-in mb-code" id="mb-code" name="code" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="7">
        <p class="mb-msg" data-mb-msg role="alert" hidden></p>
        <button class="btn btn--primary btn--lg" type="submit">${esc(o.confirm)}</button></form>
        <div class="mb-links"><button class="mb-link" type="button" data-mb-back>${esc(T.change)}</button><button class="mb-link" type="button" data-mb-again>${esc(T.again)}</button></div>`;
      const f = $("form", root), input = f.code, btn = $("[type=submit]", f);
      let busy = false;
      const check = async () => {
        const c = input.value.replace(/\D/g, "");
        if (busy) return;
        if (c.length !== 6) { say(T.e_code); input.focus(); return; }
        busy = btn.disabled = true; say("");
        try { finish(await BA.api("/api/me/verify", { rid, code: c, items: localItems() })); }
        catch (err) { console.warn("my verify", err); say(err.status === 400 ? T.e_code : errText(err)); input.select(); }
        finally { busy = btn.disabled = false; }
      };
      f.addEventListener("submit", (ev) => { ev.preventDefault(); check(); });
      input.addEventListener("input", () => { if (input.value.replace(/\D/g, "").length === 6) check(); });
      $("[data-mb-back]", root).addEventListener("click", mail);
      $("[data-mb-again]", root).addEventListener("click", async (ev) => { if (await ask(ev.target)) { input.value = ""; input.focus(); toast(T.check); } });
      input.focus();
    }
    const finish = (state) => { BA.track("login_ok", { q: state.isNew ? "new" : "back" }); BA.fromServer(state.saved); o.done(state); };
    takeKey().catch((err) => console.warn("my key", err));
    mail();
  }

  /* ---------- страница события: «Сохранить и напомнить» ---------- */
  const btn = $("[data-save]");
  if (btn) {
    const d = btn.dataset, id = Number(d.save), ev = { date: d.pd, time: d.ptm, approx: d.approx === "1" };
    const promise = () => {
      const left = plan(ev).filter((p) => p.at > Date.now()).map((p) => p.kind);
      return left.includes("day") ? (left.includes("h3") ? T.r_both : T.r_day) : left.length ? T.r_h3 : T.r_none;
    };
    const DISMISS_KEY = "ba-sheet-no", DISMISS_MAX = 2;      // дважды закрыл окно — при новых сохранениях само не открывается, только по нажатию на «Сохранено»
    const sheet = Object.assign(document.createElement("dialog"), { className: "mb-sheet" });
    sheet.setAttribute("aria-label", T.save);
    document.body.append(sheet);
    let finished = false;
    const close = () => sheet.close();
    sheet.addEventListener("close", () => { if (!finished) store.set(DISMISS_KEY, store.get(DISMISS_KEY, 0) + 1); });
    sheet.addEventListener("click", (e) => { if (e.target === sheet || e.target.closest("[data-mb-close]")) close(); });
    const frame = () => { sheet.innerHTML = `<div class="mb-sheet__in"><button class="mb-x" type="button" data-mb-close aria-label="${esc(T.close)}">${ICON.x}</button><div class="js-private" data-mb-body></div></div>`; return $("[data-mb-body]", sheet); };
    function open() {
      finished = false;
      const body = frame(), text = promise(), can = text !== T.r_none;
      login(body, {
        go: can ? T.go : T.get, confirm: can ? T.confirm : T.enter, weekly: true, remind: true,
        lead: `<div class="mb-head"><span class="mb-ok">${ICON.ok}</span><h2 class="mb-h">${esc(T.saved)}</h2></div><p class="mb-lead">${esc(text)}</p>`,
        fine: `<a class="btn btn--secondary" href="${esc(tg)}" data-track="bot_event" target="_blank" rel="noopener">${esc(T.tg)}</a><button class="mb-link" type="button" data-mb-unsave>${esc(T.unsave)}</button>`,
        done(state) {
          finished = true;
          frame().innerHTML = `<div class="mb-head"><span class="mb-ok">${ICON.ok}</span><h2 class="mb-h">${esc(can ? T.on : T.saved)}</h2></div><p class="mb-lead">${esc(fill(T.on_p, { email: state.email }))}</p><a class="btn btn--primary btn--lg" href="${esc(my)}">${esc(T.open)}</a>`;
        },
      });
      if (!sheet.open) sheet.showModal();
      BA.track("save_sheet", { q: d.save });
    }
    sheet.addEventListener("click", (e) => { if (e.target.closest("[data-mb-unsave]")) { finished = true; BA.remove(id); close(); toast(T.removed); } });
    btn.addEventListener("click", () => {
      const was = BA.has(id);
      if (was && BA.signedIn()) { BA.remove(id); toast(T.removed); return; }
      if (!was) BA.add({ id, t: d.pt, d: d.pd, tm: d.ptm, v: d.pv, a: d.pa, p: d.pp }, "event");
      if (BA.signedIn()) toast(promise() === T.r_none ? T.toast : T.toast_on);
      else if (was || store.get(DISMISS_KEY, 0) < DISMISS_MAX) open();
      else toast(T.toast);
    });
  }

  /* ---------- кабинет ---------- */
  const cab = $("[data-mb]");
  if (!cab) return;
  const part = (n) => $(`[data-mb-${n}]`, cab);
  let me = { in: false }, rows = [], info = new Map(), choice = prefs();
  const day = (d, o = { weekday: "long", day: "numeric", month: "long" }) => new Intl.DateTimeFormat(lang, { ...o, timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const moment = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" });
  const today = () => new Date(Date.now() + 8 * HOUR).toISOString().slice(0, 10);
  const inDays = (d) => new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(Math.round((Date.parse(d) - Date.parse(today())) / 864e5), "day");
  const event = (i) => ({ date: i.d, time: i.tm, approx: !!info.get(i.id)?.[2] });
  const gone = (i) => info.get(i.id)?.[3] === "cancelled";
  const pic = (id, has) => (has ? `<img src="/p/${id}.webp" alt="" loading="lazy" decoding="async">` : "");
  const place = (i) => [exactTime(event(i)), i.v, i.a].filter(Boolean).join(" · ");
  function when(i) {
    if (!me.in || gone(i)) return "";
    if (!me.remind) return T.rem_off;
    const list = plan(event(i)).filter((p) => p.at > Date.now()).map((p) => moment.format(p.at));
    return list.length ? fill(T.rem_at, { when: list.join("; ") }) : "";
  }

  function drawSaved() {
    const list = BA.items(), first = list.find((i) => !gone(i));
    part("empty").hidden = list.length > 0; part("list").hidden = part("friends").hidden = list.length === 0;
    part("next").innerHTML = first ? `<article class="mb-next"><div class="mb-next__pic">${pic(first.id, info.get(first.id)?.[4])}</div><div class="mb-next__tx"><p>${esc(T.next)}, ${esc(inDays(first.d))}</p><h2><a href="${esc(first.p)}">${esc(first.t)}</a></h2>
      <p>${esc(day(first.d))}<br>${esc(place(first))}</p>${when(first) ? `<p class="mb-next__rem">${esc(when(first))}</p>` : ""}
      <div class="mb-two"><a class="btn mb-dark" href="${esc(first.p)}">${esc(T.event)}</a><a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([first.v, first.a, "Bali"].filter(Boolean).join(" "))}">${esc(T.route)}</a></div></div></article>` : "";
    let d = "";
    part("rows").innerHTML = list.map((i) => `${i.d !== d ? `<h3 class="mb-day">${esc(day(d = i.d))}</h3>` : ""}<div class="mb-ev"><div class="mb-ev__pic">${pic(i.id, info.get(i.id)?.[4])}</div><div><h4><a href="${esc(i.p)}">${esc(i.t)}</a></h4><p>${esc(place(i))}</p>${gone(i) ? `<p class="mb-gone">${esc(T.cancelled)}</p>` : when(i) ? `<p class="mb-rem">${esc(when(i))}</p>` : ""}</div>
      <button class="mb-x" type="button" data-mb-del="${i.id}" aria-label="${esc(fill(T.remove, { title: i.t }))}">${ICON.x}</button></div>`).join("");
  }

  const REC_MAX = 8, CHIPS_MAX = 8;
  function drawForYou() {
    const count = (n) => { const m = new Map(); for (const r of rows) m.set(r[n], (m.get(r[n]) || 0) + 1); return m; };
    const names = { areas: new Map(rows.filter((r) => r[4]).map((r) => [r[3], r[4]])), topics: new Map(Object.entries(topics)) };
    const chips = (kind, col) => {
      const top = [...count(col)].filter(([k]) => names[kind].has(k) && k !== "other").sort((a, b) => b[1] - a[1]).map(([k]) => k);
      const show = [...new Set([...top.slice(0, CHIPS_MAX), ...choice[kind].filter((k) => names[kind].has(k))])];
      return `<div class="mb-chips" role="group" aria-label="${esc(T[kind])}">${show.map((k) => `<button class="mb-chip" type="button" data-mb-chip="${kind}" data-v="${esc(k)}" aria-pressed="${choice[kind].includes(k)}">${esc(names[kind].get(k))}</button>`).join("")}</div>`;
    };
    part("chips").innerHTML = chips("areas", 3) + chips("topics", 5);
    const now = today(), hm = new Date(Date.now() + 8 * HOUR).toISOString().slice(11, 16), venues = new Set();
    const fit = rows.filter((r) => (!choice.areas.length || choice.areas.includes(r[3])) && (!choice.topics.length || choice.topics.includes(r[5]))
      && !BA.has(r[0]) && (r[6] > now || (r[6] === now && (!r[7] || r[7] > hm))));
    const best = [...fit].sort((a, b) => a[6].localeCompare(b[6]) || !a[7] - !b[7] || b[8] - a[8] || a[7].localeCompare(b[7])).filter((r) => { const v = r[2] || r[1]; return !venues.has(v) && venues.add(v); }).slice(0, REC_MAX);
    part("cards").innerHTML = best.map((r) => `<article class="mb-card"><a href="${esc(r[9])}"><div class="mb-card__pic">${pic(r[0], r[8])}</div><h3>${esc(r[1])}</h3></a><p>${esc([day(r[6], { day: "numeric", month: "short" }), exactTime({ time: r[7] })].filter(Boolean).join(", "))}${r[2] || r[4] ? ` · ${esc(r[2] || r[4])}` : ""}</p>
      <button class="mb-heart" type="button" data-mb-add="${r[0]}" aria-label="${esc(fill(T.heart, { title: r[1] }))}">${ICON.heart}</button></article>`).join("") || `<p>${esc(T.none)}</p>`;
  }

  function drawAccount() {
    part("settings").hidden = !me.in;
    part("login").hidden = me.in;
    if (!me.in) {
      login(part("login"), { go: T.get, confirm: T.enter, weekly: true, remind: true, lead: `<h2 class="mb-h">${esc(T.signin)}</h2><p class="mb-lead">${esc(T.intro)}</p>`, done: (s) => { signIn(s); scrollTo({ top: 0 }); } });
      return;
    }
    const row = (k, text) => `<label class="mb-chk mb-set"><span>${esc(text)}</span><input type="checkbox" data-mb-opt="${k}"${me[k] ? " checked" : ""}></label>`;
    part("settings").innerHTML = `<h2 class="mb-h">${esc(T.set_h)}</h2><p class="mb-fine js-private">${esc(me.email)}</p>${row("remind", T.set_rem)}${row("weekly", T.set_week)}
      <div class="mb-links"><button class="mb-link" type="button" data-mb-out>${esc(T.out)}</button><button class="mb-link" type="button" data-mb-erase>${esc(T.del)}</button></div>
      <div class="mb-ask" data-mb-ask hidden><p>${esc(T.del_ask)}</p><div class="mb-two"><button class="btn btn--primary" type="button" data-mb-erase-yes>${esc(T.del)}</button><button class="btn btn--secondary" type="button" data-mb-erase-no>${esc(T.close)}</button></div></div>`;
  }
  function signIn(state) {
    me = state;
    choice = state.areas.length || state.topics.length ? { areas: state.areas, topics: state.topics } : choice;
    store.set("ba-prefs", choice);
    drawAccount(); drawForYou(); refresh();
  }

  /** Свежие дата, адрес и статус сохранённых событий из выгрузки сайта. */
  async function refresh() {
    const ids = BA.items().map((i) => i.id).filter((id) => !info.has(id)), byShard = Map.groupBy(ids, (id) => id % SHARDS);
    await Promise.all([...byShard].map(async ([n, list]) => {
      try {
        const data = await BA.api(`/search/ev/${n}.json`);
        for (const id of list) if (data[id]) info.set(id, data[id]);
      } catch (err) { console.warn("my events", n, err); }
    }));
    const local = new Map(rows.map((r) => [r[0], r])), ru = lang === "ru" ? 1 : 0;
    for (const i of BA.items()) {
      const e = info.get(i.id), r = local.get(i.id);
      if (!e) continue;
      const own = i.l === lang;                               // сохранил на другом языке: название и адрес берём для языка страницы
      BA.update(i.id, { l: lang, d: e[0], tm: e[1], t: r?.[1] || (own && i.t) || e[7 + ru], v: r?.[2] || (own && i.v) || e[9 + ru], a: r ? r[4] : own ? i.a : "", p: r?.[9] || (own && i.p !== "/" ? i.p : e[5 + ru]) });
    }
    drawSaved();
  }

  let timer = 0;
  const savePrefs = (patch) => { if (me.in) BA.api("/api/me/prefs", patch).catch((err) => { console.warn("my prefs", err); toast(T.e_fail); }); };
  cab.addEventListener("click", async (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.mbDel) BA.remove(Number(d.mbDel));
    else if (d.mbAdd) {
      const r = rows.find((x) => x[0] === Number(d.mbAdd));
      if (BA.add({ id: r[0], t: r[1], v: r[2], a: r[4], d: r[6], tm: r[7], p: r[9] }, "foryou")) { toast(me.in && me.remind ? T.toast_on : T.toast); refresh(); }
    } else if (d.mbChip) {
      const set = new Set(choice[d.mbChip]);
      if (!set.delete(d.v)) set.add(d.v);
      choice = { ...choice, [d.mbChip]: [...set] };
      store.set("ba-prefs", choice); drawForYou();
      $(`[data-mb-chip="${d.mbChip}"][data-v="${CSS.escape(d.v)}"]`, cab)?.focus({ preventScroll: true });
      clearTimeout(timer); timer = setTimeout(() => savePrefs(choice), 700);
    } else if ("mbCal" in d) { BA.ics(BA.items().filter((i) => !gone(i))); BA.track("calendar", { h: "my_ics" }); }
    else if ("mbShare" in d) {
      try {
        const url = await BA.planLink();
        BA.track("share", { h: url, q: "plan" });
        if (navigator.share) { try { await navigator.share({ title: T.name, url }); return; } catch (err) { if (err.name === "AbortError") return; } }
        await navigator.clipboard.writeText(url); toast(T.copied);
      } catch (err) { console.warn("my share", err); toast(T.e_fail); }
    } else if ("mbOut" in d) { await BA.api("/api/me/logout", {}).catch((err) => console.warn("logout", err)); leave(); }
    else if ("mbErase" in d) part("ask").hidden = false;
    else if ("mbEraseNo" in d) part("ask").hidden = true;
    else if ("mbEraseYes" in d) {
      b.disabled = true;
      try { await BA.api("/api/me/delete", {}); localStorage.removeItem("ba-mail"); localStorage.removeItem("ba-prefs"); choice = { areas: [], topics: [] }; leave(); toast(T.del_done); }
      catch (err) { console.warn("my delete", err); b.disabled = false; toast(T.e_fail); }
    }
  });
  const leave = () => { me = { in: false }; BA.clear(); drawAccount(); drawForYou(); scrollTo({ top: 0 }); };
  cab.addEventListener("change", (ev) => { const k = ev.target.dataset?.mbOpt; if (k) { me[k] = ev.target.checked; savePrefs({ [k]: me[k] }); drawSaved(); } });

  async function open() {
    const token = /^#in=([a-f0-9]{64})$/.exec(location.hash)?.[1];
    if (token) history.replaceState(null, "", location.pathname + location.search);   // ключ входа не остаётся в адресе
    drawSaved(); drawAccount();
    BA.onChange(() => { drawSaved(); drawForYou(); });
    fetch(`/search/my/${lang}.json`).then((r) => r.json()).then((j) => { rows = j; drawForYou(); refresh(); }).catch((err) => { console.warn("my list", err); refresh(); });
    try {
      const s = await BA.api("/api/me");
      if (s.in) { BA.fromServer(s.saved); signIn(s); return; }
    } catch (err) { console.warn("my state", err); }
    if (!token) return;
    part("login").innerHTML = `<h2 class="mb-h">${esc(T.signin)}</h2><p class="mb-lead">${esc(T.link_p)}</p><p class="mb-msg" data-mb-msg role="alert" hidden></p><button class="btn btn--primary btn--lg" type="button" data-mb-token>${esc(T.enter)}</button>`;
    $("[data-mb-token]", cab).addEventListener("click", async (ev) => {
      ev.target.disabled = true;
      try { const s = await BA.api("/api/me/verify", { token, items: localItems() }); BA.track("login_ok", { q: "link" }); BA.fromServer(s.saved); signIn(s); }
      catch (err) { console.warn("my link", err); drawAccount(); toast(errText(err)); }
    });
    part("login").scrollIntoView({ block: "center" });
  }
  open();
}
