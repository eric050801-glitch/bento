/* 減脂便當盒 — plain JS, no build step.
   Data: data/recipes.json (one recipe per line), data/eatout.json, data/ingredients.json
   State: S.docs = {profile, lists, "m-YYYY-MM"}; localStorage first, plus the artifact database when it is available. */
"use strict";
const $ = (s, e = document) => e.querySelector(s), app = $("#app"), sheet = $("#sheet"), timerBox = $("#timers");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SLOTS = ["早餐", "午餐", "晚餐", "點心"], SHARE = { 早餐: .25, 午餐: .34, 晚餐: .31, 點心: .1 };
const TOOLS = { stove: "電陶爐", oven: "烤箱", airfryer: "氣炸鍋", microwave: "微波爐", blender: "果汁機", processor: "食物調理機" };
const WAYS = { cook: "自己煮", bento: "帶便當", buy: "外面買", any: "都可以" };
const ALLERGENS = ["蛋", "奶", "花生", "堅果", "芝麻", "大豆", "麩質", "魚", "甲殼類", "軟體類", "芒果", "亞硫酸鹽"];
const r0 = n => Math.round(n || 0).toLocaleString("en-US"), r1 = n => (Math.round((n || 0) * 10) / 10).toLocaleString("en-US");
const pad = n => String(n).padStart(2, "0"), iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const dayName = s => `${parse(s).getMonth() + 1}/${parse(s).getDate()}（${"日一二三四五六"[parse(s).getDay()]}）`;
let R = [], X = [], ING = {}, byId = new Map(), day = iso(new Date());

/* ---------- storage ---------- */
const S = { docs: {}, db: null, uid: null, dirty: new Set(), ready: false };
const LS = "bento:";
const blank = {
  profile: () => ({ tools: Object.keys(TOOLS), avoid: [], no: [], ways: { 早餐: "cook", 午餐: "bento", 晚餐: "cook" }, left: true }),
  lists: () => ({ fav: [], ban: [], custom: [], weights: {}, got: {} })
};
function doc(name) {
  if (!S.docs[name]) S.docs[name] = { u: 0, v: (blank[name] || (() => ({ days: {} })))() };
  return S.docs[name].v;
}
function save(name) {
  const d = S.docs[name]; d.u = Date.now(); S.dirty.add(name);
  try { localStorage.setItem(LS + name, JSON.stringify(d)); } catch { }
  clearTimeout(save.t); save.t = setTimeout(flush, 700);
}
async function flush() {
  if (!S.db || !S.ready || flush.busy) return;
  flush.busy = true;
  try {
    for (const n of [...S.dirty]) {
      const d = S.docs[n], u = d.u;
      await S.db.doc(`data/users/${S.uid}/${n}`).set({ u, json: JSON.stringify(d.v) });
      if (d.u === u) S.dirty.delete(n);
    }
  } catch { setTimeout(flush, 8000); }
  flush.busy = false;
}
function loadLocal() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith(LS)) S.docs[k.slice(LS.length)] = JSON.parse(localStorage.getItem(k));
    }
  } catch { }
}
/* stay subscribed, so a phone and a computer that are both open keep up with each other; the newer copy of a document wins */
async function connect() {
  if (!window.claude?.use) return;
  try {
    const [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
    if (!db || !user) return;
    S.uid = await user.id(); if (!S.uid) return;
    S.db = db; db.collection(`data/users/${S.uid}`).onSnapshot(merge, () => { });
  } catch { }
}
function merge(snap) {
  if (snap.metadata?.fromCache) return;
  let changed = false;
  for (const s of snap.docs) {
    const v = s.data(), mine = S.docs[s.id];
    if (!mine || v.u > mine.u) {
      try { S.docs[s.id] = { u: v.u, v: JSON.parse(v.json) }; } catch { continue; }
      changed = true; try { localStorage.setItem(LS + s.id, JSON.stringify(S.docs[s.id])); } catch { }
    } else if (mine.u > v.u) S.dirty.add(s.id);
  }
  for (const n in S.docs) if (S.docs[n].u && !snap.docs.some(s => s.id === n)) S.dirty.add(n);
  S.ready = true; flush();
  if (changed) { boot2(); if (!sheet.open && !document.activeElement?.matches("input,select,textarea")) render(); }
}
const P = () => doc("profile"), L = () => doc("lists");
const mdoc = d => "m-" + d.slice(0, 7);
const meals = (d, slot) => (doc(mdoc(d)).days[d] ||= {})[slot] ||= [];
const peek = (d, slot) => S.docs[mdoc(d)]?.v.days[d]?.[slot] || [];

/* ---------- nutrition ---------- */
function target() {
  const p = P(), male = p.sex === "m", t = { set: !!(p.age && p.h && p.w && p.sex), note: "" };
  if (!t.set) { t.kcal = 1500; t.p = 90; }
  else {
    const bmr = 10 * p.w + 6.25 * p.h - 5 * p.age + (male ? 5 : -161), tdee = bmr * (p.act || 1.375), bmi = p.w / (p.h / 100) ** 2;
    Object.assign(t, { bmr, tdee, bmi });
    let cut = Math.min((p.pace ?? .5) * 1100, tdee * .25);
    if (p.age < 18 || p.preg) { cut = 0; t.note = "未滿 18 歲、懷孕或哺乳期間不建議自行減重，這裡只顯示維持體重的熱量，請先問醫師或營養師。"; }
    else if (bmi < 18.5) { cut = 0; t.note = "你的 BMI 低於 18.5，已經偏輕，這裡只顯示維持體重的熱量。"; }
    const floor = male ? 1500 : 1200;
    t.kcal = Math.round(Math.max(tdee - cut, Math.min(floor, tdee)) / 10) * 10;
    if (cut && tdee - cut < floor) t.note = `照這個速度會低於 ${r0(floor)} 大卡，已停在這個下限；想更快請增加活動量。`;
    else if (cut && cut < (p.pace ?? .5) * 1100 - 1) t.note = `這個速度要少吃的量超過每天消耗的四分之一，已改成較溫和的 ${r0(t.kcal)} 大卡，實際約每週少 ${r1((tdee - t.kcal) / 1100)} 公斤。`;
    t.p = Math.round(1.6 * Math.min(p.w, 24 * (p.h / 100) ** 2));
    if (cut && p.goal && p.goal < p.w) t.weeks = Math.ceil((p.w - p.goal) * 7700 / ((tdee - t.kcal) * 7));
    if (p.goal && p.goal / (p.h / 100) ** 2 < 18.5) t.note = "目標體重換算 BMI 低於 18.5，會過輕，建議調高。";
  }
  if (p.own) t.kcal = p.own;
  t.f = Math.round(t.kcal * .28 / 9); t.c = Math.max(0, Math.round((t.kcal - t.p * 4 - t.f * 9) / 4)); t.fib = 25; t.na = 2400;
  return t;
}
const nu = it => { const o = byId.get(it.id); return o ? o.nu : { kcal: 0 }; };
function sum(d, only) {
  const t = { kcal: 0, p: 0, f: 0, c: 0, fib: 0, na: 0, miss: 0 };
  for (const s of SLOTS) for (const it of peek(d, s)) {
    if (only && !it.e) continue; const n = nu(it);
    for (const k of ["kcal", "p", "f", "c", "fib", "na"]) t[k] += (n[k] || 0) * it.n;
    if (n.p == null) t.miss++;
  }
  return t;
}

/* ---------- pieces ---------- */
/* photos come in packs: tN.json holds 75 small ones for lists, bN.json 14 large ones for the recipe page */
const packs = {}, pack = n => packs[n] ??= fetch(`photos/${n}.json`).then(r => { if (!r.ok) throw 0; return r.json(); }).catch(() => { delete packs[n]; return []; });
const put = (img, pre, n) => { const i = +img.dataset.p; return pack(pre + Math.floor(i / n)).then(a => { if (a[i % n]) img.src = "data:image/webp;base64," + a[i % n]; }); };
const seen = new IntersectionObserver(es => es.forEach(e => { if (!e.isIntersecting) return; seen.unobserve(e.target); put(e.target, "t", 75).then(() => { if (e.target.dataset.big) put(e.target, "b", 14); }); }), { rootMargin: "300px" });
new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) (n.matches("img[data-p]") ? [n] : n.querySelectorAll("img[data-p]")).forEach(i => seen.observe(i)); }))).observe(document.documentElement, { childList: true, subtree: true });
const photo = (o, big = "") => o?.ph ? `<img data-p="${o.ph.i}"${big ? ` data-big="1"` : ""} decoding="async" alt="">` : "";
const pic = (o, tag = "") => `<div class="pic"><span aria-hidden="true">${esc(o?.name || "")}</span>${photo(o)}${tag}</div>`;
const kc = o => `<em>${r0(o.nu.kcal)} 大卡</em>`;
const small = o => o.k === "r" ? `${esc(o.cuisine)}・${o.time} 分${o.nu.p != null ? `・蛋白質 ${r0(o.nu.p)} g` : ""}` : o.k === "x" ? `${esc(o.place)}・${esc(o.portion)}` : "自訂食物";
const card = o => `<button class="dish" data-act="open" data-id="${o.id}">${pic(o, kc(o))}<b>${esc(o.name)}</b><small>${small(o)}</small></button>`;
function toast(t) { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("on"), 2600); }
const chip = (act, val, on, txt, more = "") => `<button class="chip" data-act="${act}" data-v="${esc(val)}" aria-pressed="${!!on}" ${more}>${txt}</button>`;
function bar(name, v, t, unit, kind) {
  const q = v / t, cls = kind === "min" ? (q >= .9 ? "good" : "") : (q > 1.05 ? "over" : "");
  return `<div class="bar ${cls}"><span>${name}<b>${r0(v)} / ${r0(t)} ${unit}</b></span><div><i style="width:${Math.min(100, q * 100)}%"></i></div></div>`;
}

/* ---------- today ---------- */
function vToday() {
  const t = target(), s = sum(day), e = sum(day, true), left = t.kcal - s.kcal, today = iso(new Date());
  return `<header class="head today"><div class="wrap">
  <div class="row datebar"><button data-act="day" data-v="-1" aria-label="前一天">‹</button><b>${day === today ? "今天 " : ""}${dayName(day)}</b><button data-act="day" data-v="1" aria-label="後一天">›</button>${day !== today ? `<button class="right" data-act="today" style="width:auto;font-size:16px">回今天</button>` : ""}</div>
  <h1 style="margin-top:8px">${Math.abs(left) <= 50 ? "剛好排滿" : left > 0 ? "還可以吃" : "已經超過"}</h1><div class="big num">${r0(Math.abs(left) <= 50 ? s.kcal : Math.abs(left))} <span style="font-size:.35em">大卡</span></div>
  <p class="sub">目標 ${r0(t.kcal)}，已安排 ${r0(s.kcal)}，已吃 ${r0(e.kcal)}${t.set ? "" : "（還沒填身高體重，先用 1,500 估算）"}</p></div></header>
  <div class="wrap"><div class="bento">${SLOTS.map(sl => cell(sl, t)).join("")}</div>
  <section class="row"><button class="btn grow" data-act="fillday">幫我排滿空格</button><button class="btn plain" data-act="clearday" ${s.kcal ? "" : "disabled"}>清空這天</button></section>
  ${t.set ? "" : `<section><div class="card">${profileForm("先算出你的熱量目標")}</div></section>`}
  <section><h2>今天的營養</h2><div class="bars" style="margin-top:14px">${bar("蛋白質", s.p, t.p, "g", "min")}${bar("碳水", s.c, t.c, "g")}${bar("脂肪", s.f, t.f, "g")}${bar("纖維", s.fib, t.fib, "g", "min")}${bar("鈉", s.na, t.na, "mg")}</div>
  ${s.miss ? `<p class="sub" style="margin-top:10px">有 ${s.miss} 項外食只查得到熱量，其他營養沒算進來。</p>` : ""}</section></div>`;
}
function cell(sl, t) {
  const m = peek(day, sl), k = m.reduce((a, i) => a + nu(i).kcal * i.n, 0), o = m.length && byId.get(m[0].id);
  if (!m.length) return `<button class="cell empty" data-act="slot" data-v="${sl}"><span class="lab">${sl}</span><i>＋</i>約 ${r0(t.kcal * SHARE[sl])} 大卡</button>`;
  return `<button class="cell" data-act="slot" data-v="${sl}">${photo(o)}<span class="lab">${sl}</span>${m.every(i => i.e) ? `<span class="done">吃了</span>` : ""}<span class="cap"><b>${esc(o?.name || "已移除的項目")}${m.length > 1 ? ` ＋${m.length - 1} 項` : ""}</b>${r0(k)} 大卡</span></button>`;
}
function sSlot(sl) {
  const m = peek(day, sl);
  half(`<h2>${sl}，${dayName(day)}</h2>${m.map((i, n) => {
    const o = byId.get(i.id) || { name: "已移除的項目", nu: { kcal: 0 } };
    return `<div class="item"><button class="dish" data-act="open" data-id="${i.id}">${pic(o)}</button><div><b>${esc(o.name)}</b>${i.l ? `<p class="sub">前一晚多煮的份</p>` : ""}<p class="sub">${r0(o.nu.kcal * i.n)} 大卡${o.nu.p != null ? `，蛋白質 ${r0(o.nu.p * i.n)} g` : ""}</p>
    <div class="row"><span class="stepper"><button data-act="amt" data-v="-.5" data-s="${sl}" data-n="${n}" aria-label="減少">−</button><b>${i.n} 份</b><button data-act="amt" data-v=".5" data-s="${sl}" data-n="${n}" aria-label="增加">＋</button></span>
    <label class="ck"><input type="checkbox" data-act="eat" data-s="${sl}" data-n="${n}" ${i.e ? "checked" : ""}>吃了</label><button data-act="del" data-s="${sl}" data-n="${n}">移除</button></div></div></div>`;
  }).join("") || `<p class="sub" style="margin:8px 0">還沒安排。</p>`}
  <div class="row" style="margin-top:16px"><button class="btn grow" data-act="gopick" data-v="${sl}">隨機抽</button><button class="btn dark grow" data-act="gofind" data-v="${sl}">自己挑</button><button class="btn plain grow" data-act="custom" data-v="${sl}">輸入熱量</button></div>`);
}
function sCustom(sl) {
  half(`<h2>自己輸入</h2><p class="sub">包裝上有標示就照著填，會存起來下次直接選。</p><form id="cform" data-v="${sl}" class="form" style="margin-top:14px">
  <label style="grid-column:1/-1">名稱<input id="cname" required maxlength="40"></label><label>熱量（大卡）<input id="ckcal" type="number" inputmode="decimal" min="0" max="5000" required></label><label>蛋白質 g<input id="cp" type="number" inputmode="decimal" min="0" step=".1"></label><label>脂肪 g<input id="cf" type="number" inputmode="decimal" min="0" step=".1"></label><label>碳水 g<input id="cc" type="number" inputmode="decimal" min="0" step=".1"></label>
  <button class="btn" style="grid-column:1/-1">加到${sl}</button></form>
  ${L().custom.length ? `<h3 style="margin-top:20px">之前輸入過</h3>${L().custom.map(c => `<div class="row" style="border-bottom:1px solid var(--line)"><span class="grow">${esc(c.name)}<span class="sub">，${r0(c.nu.kcal)} 大卡</span></span><button data-act="addc" data-id="${c.id}" data-v="${sl}">加入</button><button data-act="delc" data-id="${c.id}">刪除</button></div>`).join("")}` : ""}`);
}
function add(id, sl, d = day, n = 1, l = 0) { meals(d, sl).push({ id, n, e: 0, ...(l ? { l: 1 } : {}) }); save(mdoc(d)); }

/* ---------- choosing ---------- */
const F = { slot: null, way: "any", cap: true, max: 0, time: 0, cu: [], tool: "", veg: false, res: null };
const isMine = o => {
  const p = P();
  if (L().ban.includes(o.id)) return false;
  if (o.k === "r" && (o.al.some(a => p.avoid.includes(a)) || o.x.some(a => p.no.includes(a)) || o.tools.some(t => !p.tools.includes(t)))) return false;
  return true;
};
function pool(sl, way, f = {}) {
  const src = way === "buy" ? X : way === "any" ? [...R, ...X] : R;
  return src.filter(o => o.meal.includes(sl) && !o.warn && isMine(o) && (way !== "bento" || o.bento.ok) && (!f.max || o.nu.kcal <= f.max) && (!f.time || o.k === "x" || o.time <= f.time)
    && (!f.cu?.length || f.cu.includes(o.cuisine)) && (!f.tool || o.tools?.includes(f.tool)) && (!f.veg || o.k === "r" && !o.x.length));
}
const rnd = a => a[Math.floor(Math.random() * a.length)];
function pickOne(list) { /* way "any": give eating out and cooking an equal chance, not proportional to list size */
  const a = list.filter(o => o.k === "r"), b = list.filter(o => o.k === "x");
  return a.length && b.length ? rnd(Math.random() < .3 ? b : a) : rnd(list);
}
function recent(d) { const s = new Set(); for (let i = -6; i <= 6; i++) for (const sl of SLOTS) for (const it of peek(addDays(d, i), sl)) s.add(it.id); return s; }
function fill(d, slots, ways) {
  const t = target(), used = recent(d), have = sum(d), need = slots.filter(s => !peek(d, s).length); if (!need.length) return false;
  const left = Math.max(300, t.kcal - have.kcal), share = need.reduce((a, s) => a + SHARE[s], 0);
  const size = need.map(s => { const g = left * SHARE[s] / share; return g > 1150 ? 2.5 : g > 850 ? 2 : g > 560 ? 1.5 : 1; }); /* recipes stop at 600 kcal, so bigger targets get bigger portions */
  const pools = need.map((s, i) => { const g = left * SHARE[s] / share / size[i], w = ways[s] || "cook"; let q = pool(s, w).filter(o => o.nu.kcal >= g * .55 && o.nu.kcal <= g * 1.35); const fresh = q.filter(o => !used.has(o.id)); if (fresh.length > 4) q = fresh; return q.length ? q : pool(s, w).length ? pool(s, w) : pool(s, "cook"); });
  if (pools.some(q => !q.length)) return false;
  let best = null, bs = 1e9;
  for (let k = 0; k < 700; k++) {
    const c = pools.map(pickOne), n = c.reduce((a, o, i) => ({ k: a.k + o.nu.kcal * size[i], p: a.p + (o.nu.p ?? 15) * size[i], na: a.na + (o.nu.na ?? 500) * size[i], fib: a.fib + (o.nu.fib || 0) * size[i] }), { k: 0, p: have.p, na: have.na, fib: have.fib });
    const cu = c.map(o => o.cuisine || o.place), dup = cu.length - new Set(cu).size + (new Set(c).size < c.length ? 5 : 0);
    const sc = Math.abs(n.k - left) / left * 5 + Math.max(0, n.k - left) / left * 4 + Math.max(0, t.p - n.p) / t.p * 3 + Math.max(0, n.na - t.na) / t.na * 2 + Math.max(0, t.fib - n.fib) / t.fib + dup * .25 + Math.random() * .15;
    if (sc < bs) { bs = sc; best = c; }
  }
  best.forEach((o, i) => add(o.id, need[i], d, size[i])); return true;
}
function nowSlot() { const h = new Date().getHours(); return h < 10 ? "早餐" : h < 14 ? "午餐" : h < 16 ? "點心" : "晚餐"; }
function vPick() {
  F.slot ||= nowSlot(); const t = target(), left = Math.max(0, t.kcal - sum(day).kcal), n = (F.max = F.cap && left >= 150 ? Math.round(left) : 0, pool(F.slot, F.way, F).length), cus = [...new Set(R.map(r => r.cuisine))], o = F.res && byId.get(F.res);
  return `<header class="head"><div class="wrap"><h1>抽一餐</h1><p class="sub">${dayName(day)}還可以吃 ${r0(left)} 大卡</p></div></header><div class="wrap">
  <div class="spin" id="spin">${o ? `<button class="dish" data-act="open" data-id="${o.id}">${pic(o, kc(o))}<b style="font-size:20px">${esc(o.name)}</b><small>${small(o)}</small></button>${o.desc || o.tip ? `<p style="margin-top:6px">${esc(o.desc || o.tip)}</p>` : ""}` : `<div class="pic">有 ${n} 個選擇</div>`}</div>
  <div class="row spin"><button class="btn grow" data-act="spin" ${n ? "" : "disabled"}>${o ? "再抽一次" : "抽！"}</button>${o ? `<button class="btn dark grow" data-act="take">就吃這個</button>` : ""}</div>
  ${o ? `<p style="text-align:center"><button class="sub" data-act="ban" data-id="${o.id}">不要再抽到這道</button></p>` : ""}
  <section><h3>哪一餐</h3><div class="chips">${SLOTS.map(s => chip("f-slot", s, F.slot === s, s)).join("")}</div>
  <h3 style="margin-top:14px">怎麼吃</h3><div class="chips">${Object.entries(WAYS).map(([k, v]) => chip("f-way", k, F.way === k, v)).join("")}</div>
  <h3 style="margin-top:14px">限制</h3><div class="chips">${left >= 150 ? chip("f-max", 1, F.cap, "不超過剩餘熱量") : ""}${chip("f-time", 20, F.time === 20, "20 分鐘內")}${chip("f-time", 40, F.time === 40, "40 分鐘內")}${chip("f-veg", 1, F.veg, "無肉無海鮮")}</div>
  <h3 style="margin-top:14px">想用的器具</h3><div class="chips">${Object.entries(TOOLS).map(([k, v]) => chip("f-tool", k, F.tool === k, v)).join("")}</div>
  <h3 style="margin-top:14px">菜系（可複選）</h3><div class="chips wrapr">${cus.map(c => chip("f-cu", c, F.cu.includes(c), esc(c))).join("")}</div>
  <p class="sub" style="margin-top:12px">符合條件：${n} 個</p></section></div>`;
}
function spin() {
  const q = pool(F.slot, F.way, F); if (!q.length) return;
  const end = pickOne(q.length > 1 ? q.filter(o => o.id !== F.res) : q); let k = 0;
  const step = () => {
    const o = k < 9 ? pickOne(q) : end, b = $("#spin"); if (!b) return;
    b.innerHTML = `${pic(o, kc(o))}<b style="display:block;margin-top:8px;font-size:20px">${esc(o.name)}</b>`;
    if (k++ < 9) setTimeout(step, 50 + k * 16); else { F.res = end.id; render(true); }
  };
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) { F.res = end.id; render(true); } else step();
}

/* ---------- recipes ---------- */
const Q = { q: "", kind: "r", cu: "", meal: "", sort: "", quick: "", n: 40, to: null };
const QUICK = { bento: "適合帶便當", t15: "20 分鐘內", hp: "高蛋白", veg: "無肉無海鮮", low: "400 大卡以下", fav: "收藏" };
function found() {
  const w = Q.q.trim().toLowerCase().split(/\s+/).filter(Boolean), fav = L().fav;
  let a = (Q.kind === "r" ? R : X).filter(o => (!Q.meal || o.meal.includes(Q.meal)) && (!Q.cu || o.cuisine === Q.cu || o.place === Q.cu || o.tools?.includes(Q.cu)) && w.every(x => o.find.includes(x)));
  const k = Q.quick;
  if (k) a = a.filter(o => k === "bento" ? o.bento?.ok : k === "t15" ? o.time <= 20 : k === "hp" ? o.nu.p >= 30 : k === "veg" ? o.k === "r" && !o.x.length : k === "low" ? o.nu.kcal <= 400 : fav.includes(o.id));
  if (Q.sort === "kcal") a.sort((x, y) => x.nu.kcal - y.nu.kcal); if (Q.sort === "p") a.sort((x, y) => (y.nu.p || 0) / y.nu.kcal - (x.nu.p || 0) / x.nu.kcal); if (Q.sort === "time") a.sort((x, y) => (x.time || 0) - (y.time || 0));
  return a;
}
function vRecipes() {
  const a = found(), groups = Q.kind === "r" ? [...new Set(R.map(r => r.cuisine))] : [...new Set(X.map(r => r.place))];
  return `<header class="head"><div class="wrap"><h1>${Q.to ? `挑${Q.to}` : "食譜"}</h1><p class="sub">${R.length.toLocaleString()} 道食譜，${X.length} 種外食</p>
  <label style="margin-top:12px"><span class="sub">找菜名、食材或國家</span><input id="q" type="search" value="${esc(Q.q)}" placeholder="例如：雞胸 泰式" style="background:#fff;color:#16302a;border-color:#16302a"></label></div></header><div class="wrap">
  <section style="padding-top:16px"><div class="chips">${chip("q-kind", "r", Q.kind === "r", "自己煮")}${chip("q-kind", "x", Q.kind === "x", "外面買")}${SLOTS.map(s => chip("q-meal", s, Q.meal === s, s)).join("")}</div>
  <div class="chips">${Object.entries(QUICK).filter(([k]) => Q.kind === "r" || ["low", "fav"].includes(k)).map(([k, v]) => chip("q-quick", k, Q.quick === k, v)).join("")}</div>
  <div class="form" style="margin-top:8px"><label>${Q.kind === "r" ? "菜系或器具" : "在哪裡買"}<select id="qcu"><option value="">全部</option>${groups.map(g => `<option ${Q.cu === g ? "selected" : ""}>${esc(g)}</option>`).join("")}${Q.kind === "r" ? Object.entries(TOOLS).map(([k, v]) => `<option value="${k}" ${Q.cu === k ? "selected" : ""}>用${v}</option>`).join("") : ""}</select></label>
  <label>排序<select id="qsort">${[["", "不排序"], ["kcal", "熱量低到高"], ["p", "蛋白質比例高到低"], ["time", "時間短到長"]].map(([k, v]) => `<option value="${k}" ${Q.sort === k ? "selected" : ""}>${v}</option>`).join("")}</select></label></div></section>
  <p class="sub" id="cnt">找到 ${a.length.toLocaleString()} 個</p><div class="grid" id="list" style="margin-top:10px">${a.slice(0, Q.n).map(card).join("") || `<p>沒有符合的，換個關鍵字或少選一個條件。</p>`}</div>
  ${a.length > Q.n ? `<p style="text-align:center;padding:20px"><button class="btn plain" data-act="more">再看 40 個</button></p>` : ""}</div>`;
}
let view = { id: null, sv: 1 };
function sDish(id, sv) {
  const o = byId.get(id); if (!o) return; view = { id, sv: sv || (o.k === "r" ? o.servings : 1) };
  const fav = L().fav.includes(id), x = o.k === "r" ? view.sv / o.servings : 1, u = o.nu, slot = Q.to || (o.meal.includes(nowSlot()) ? nowSlot() : o.meal[0]);
  const f = (v, un) => v == null ? "未標示" : `${r0(v)} ${un}`;
  full(`<div class="pic hero">${esc(o.name)}${photo(o, 1)}</div>
  ${o.ph ? `<p class="credit">${o.ph.o ? `示意照，照片是「${esc(o.ph.o)}」` : o.ph.s ? "同類料理示意照" : "同名料理照片"}：<a href="${esc(o.ph.u)}" target="_blank" rel="noopener">${esc(o.ph.a || "作者見原始頁")}</a>，${esc(o.ph.l)}，已縮圖</p>` : ""}
  <div class="in"><h2 style="font-size:30px">${esc(o.name)}</h2><p style="margin-top:6px">${esc(o.desc || o.tip || "")}</p><p class="sub">${small(o)}${o.k === "r" ? `・動手 ${o.active} 分・${["", "簡單", "中等", "較難"][o.level]}` : ""}</p>
  <div class="facts"><div class="k"><b>${r0(u.kcal)}</b>大卡／份</div><div><b>${f(u.p, "g")}</b>蛋白質</div><div><b>${f(u.f, "g")}</b>脂肪</div><div><b>${f(u.c, "g")}</b>碳水</div><div><b>${f(u.fib, "g")}</b>纖維</div><div><b>${f(u.na, "mg")}</b>鈉</div></div>
  <div class="row">${SLOTS.map(s => `<button class="btn ${s === slot ? "" : "plain"}" data-act="addto" data-v="${s}">加到${s}</button>`).join("")}</div>
  <div class="row" style="margin-top:6px"><button data-act="fav">${fav ? "★ 已收藏" : "☆ 收藏"}</button><button data-act="ban" data-id="${id}">${L().ban.includes(id) ? "恢復推薦" : "不要推薦這道"}</button></div>
  ${o.k === "r" ? `<section class="row"><h2 class="grow">食材</h2><span class="stepper"><button data-act="sv" data-v="-1" aria-label="減一份">−</button><b>${view.sv} 份</b><button data-act="sv" data-v="1" aria-label="加一份">＋</button></span></section>
  ${o.al.length ? `<p class="sub">含過敏原：${o.al.join("、")}</p>` : ""}<ul class="ing">${o.ingredients.map(i => `<li><b>${esc(ING[i.k][0])}</b><span>${x === 1 ? `${esc(i.disp || "")}${i.disp && !/\d\s*(g|公克|克|ml)/.test(i.disp) ? `（${r1(i.g)} g）` : ""}` : `${r1(i.g * x)} g`}</span>${i.note ? `<small>${esc(i.note)}</small>` : ""}</li>`).join("")}</ul>
  <section><h2>作法</h2><p class="sub">會用到：${o.tools.map(t => TOOLS[t]).join("、") || "不用電器"}。步驟以 ${o.servings} 份寫的，改份數時請自行調整鍋子大小與時間。</p><ol class="steps">${o.steps.map((s, n) => `<li><div>${esc(s.t)}${s.min ? `<br><button class="tbtn" data-act="timer" data-v="${s.min}" data-n="${n + 1}">計時 ${s.min} 分鐘</button>` : ""}</div></li>`).join("")}</ol></section>
  <section><h2>帶便當</h2><p>${o.bento.ok ? `可以，冷藏最多 ${o.bento.days} 天。${esc(o.bento.reheat)}` : "不適合，現做現吃比較好。"}</p></section>
  ${o.tips ? `<section><h2>訣竅</h2><p>${esc(o.tips)}</p></section>` : ""}${o.swaps?.length ? `<section><h2>替換</h2><ul>${o.swaps.map(s => `<li>${esc(s)}</li>`).join("")}</ul></section>` : ""}<p class="sub" style="margin-top:18px">營養由食材克數計算，是估計值，實際會因品牌與份量不同。</p>`
      : o.k === "x" ? `<section>${o.warn ? `<p class="warn">熱量偏高，建議換個點法。${esc(o.tip)}</p>` : ""}<p class="sub" style="margin-top:12px">${{ official: "熱量來自官方標示", ref: "熱量來自公開整理的資料", est: "查不到標示，這是依典型份量估算" }[o.conf]}${o.src ? `：<a href="${esc(o.src)}" target="_blank" rel="noopener">來源</a>` : ""}</p></section>` : ""}</div>`);
}

/* ---------- week ---------- */
const weekDays = () => Array.from({ length: 7 }, (_, i) => addDays(day, i));
function vWeek() {
  const ds = weekDays(), t = target(), p = P(), shop = shopping(ds);
  return `<header class="head"><div class="wrap"><h1>一週菜單</h1><p class="sub">${dayName(ds[0])}到${dayName(ds[6])}</p><div class="row" style="margin-top:12px"><button class="btn" data-act="fillweek">幫我排滿一週</button><button class="btn dark" data-act="clearweek">清空</button></div></div></header><div class="wrap">
  <section><h3>平日怎麼吃</h3><div class="form" style="margin-top:8px">${SLOTS.slice(0, 3).map(s => `<label>${s}<select data-act="way" data-v="${s}" id="way-${SLOTS.indexOf(s)}">${Object.entries(WAYS).map(([k, v]) => `<option value="${k}" ${p.ways[s] === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>`).join("")}</div>
  <label class="ck"><input type="checkbox" id="left" ${p.left ? "checked" : ""}>晚餐多煮一份，隔天平日中午帶便當</label></section>
  ${ds.map(d => { const s = sum(d); return `<div class="day"><div class="row"><h3>${dayName(d)}</h3><span class="right sub">${s.kcal ? `${r0(s.kcal)} / ${r0(t.kcal)} 大卡，蛋白質 ${r0(s.p)} g` : "還沒排"}</span></div><div class="slots">${SLOTS.map(sl => { const m = peek(d, sl), o = m.length && byId.get(m[0].id); return `<button class="slot" data-act="wslot" data-d="${d}" data-v="${sl}">${o ? pic(o) : `<div class="pic" style="background:none;color:var(--tomato)">＋</div>`}<span>${o ? `${esc(o.name)}${m[0].n !== 1 ? ` ×${m[0].n}` : ""}${m.length > 1 ? ` ＋${m.length - 1}` : ""}` : sl}</span></button>`; }).join("")}</div></div>`; }).join("")}
  <section id="shop"><div class="row"><h2 class="grow">購物清單</h2>${shop.length ? `<button class="btn plain" data-act="copyshop">複製</button>` : ""}</div>
  ${shop.length ? shop.map(([c, a]) => `<h3 style="margin-top:16px">${c}${c === "調味料" ? `<span class="sub">（家裡有就不用買）</span>` : ""}</h3>${a.map(i => `<label class="ck"><input type="checkbox" data-act="got" data-v="${ds[0]}|${i.k}" ${L().got[ds[0] + "|" + i.k] ? "checked" : ""}><span class="grow">${esc(i.zh)}</span><span class="sub">${i.q}</span></label>`).join("")}`).join("") : `<p class="sub">排了自己煮的菜，這裡就會自動加總要買的食材。</p>`}</section></div>`;
}
function shopping(ds) {
  const g = {};
  for (const d of ds) for (const sl of SLOTS) for (const it of peek(d, sl)) {
    const o = byId.get(it.id); if (o?.k !== "r") continue;
    for (const i of o.ingredients) if (i.k !== "water") g[i.k] = (g[i.k] || 0) + i.g * it.n / o.servings;
  }
  const by = {};
  for (const k in g) { const [zh, c, , ug, un] = ING[k], w = g[k], m = ug && un && !/匙|杯/.test(un) ? w / ug : 0; (by[c] ||= []).push({ k, zh, q: `${w < 10 ? r1(w) : r0(Math.ceil(w / 5) * 5)} g${m >= .4 ? `，約 ${Math.ceil(m * 2) / 2} ${un}` : ""}` }); }
  return ["肉類", "海鮮", "蛋豆奶", "蔬菜", "水果", "主食", "罐頭乾貨", "堅果種子", "調味料"].filter(c => by[c]).map(c => [c, by[c].sort((a, b) => a.zh.localeCompare(b.zh, "zh-Hant"))]);
}
function fillWeek() {
  const p = P(), ds = weekDays(); let n = 0;
  ds.forEach((d, i) => {
    const wd = parse(d).getDay(), work = wd > 0 && wd < 6, prev = i ? peek(ds[i - 1], "晚餐").map(x => byId.get(x.id)).find(o => o?.k === "r" && o.bento.ok && o.servings > 1 && o.meal.includes("午餐")) : null;
    if (work && p.left && p.ways.午餐 === "bento" && prev && !peek(d, "午餐").length) { add(prev.id, "午餐", d, 1, 1); n++; }
    n += fill(d, SLOTS, work ? p.ways : { 早餐: "cook", 午餐: "cook", 晚餐: "cook" });
  });
  toast(n ? "排好了，不喜歡的點進去換掉" : "這週已經排滿了"); render();
}

/* ---------- me ---------- */
function profileForm(title) {
  const p = P(), num = (id, k, l, min, max, st = 1) => `<label>${l}<input id="${id}" data-act="prof" data-v="${k}" type="number" inputmode="decimal" min="${min}" max="${max}" step="${st}" value="${p[k] ?? ""}"></label>`;
  const sel = (id, k, l, o) => `<label>${l}<select id="${id}" data-act="prof" data-v="${k}">${o.map(([v, x]) => `<option value="${v}" ${String(p[k] ?? "") === String(v) ? "selected" : ""}>${x}</option>`).join("")}</select></label>`;
  return `<h2>${title}</h2><div class="form" style="margin-top:14px">${sel("p-sex", "sex", "生理性別", [["", "請選擇"], ["f", "女"], ["m", "男"]])}${num("p-age", "age", "年齡", 10, 100)}${num("p-h", "h", "身高（公分）", 120, 220, .1)}${num("p-w", "w", "體重（公斤）", 30, 250, .1)}${num("p-goal", "goal", "目標體重（公斤）", 30, 250, .1)}
  ${sel("p-act", "act", "活動量", [["1.375", "輕度：每週運動 1–3 天"], ["1.2", "久坐：幾乎不運動"], ["1.55", "中度：每週運動 3–5 天"], ["1.725", "高度：每週運動 6–7 天"]])}${sel("p-pace", "pace", "減重速度", [["0.5", "每週約 0.5 公斤"], ["0.25", "每週約 0.25 公斤"], ["0.75", "每週約 0.75 公斤"], ["0", "維持體重"]])}</div>
  <label class="ck"><input type="checkbox" id="p-preg" ${p.preg ? "checked" : ""}>懷孕或哺乳中</label>`;
}
function chart() {
  const w = Object.entries(L().weights).sort(), g = P().goal; if (w.length < 2) return `<p class="sub" style="margin-top:10px">記錄兩次以上就會畫出趨勢。</p>`;
  const W = 640, H = 220, xs = w.map(a => +parse(a[0])), ys = w.map(a => a[1]), lo = Math.min(...ys, g || 1e9) - .5, hi = Math.max(...ys) + .5, X0 = 44, x = v => X0 + (v - xs[0]) / (xs.at(-1) - xs[0]) * (W - X0 - 60), y = v => 14 + (hi - v) / (hi - lo) * (H - 44);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="體重趨勢，從 ${ys[0]} 到 ${ys.at(-1)} 公斤"><text x="0" y="${y(hi - .5) + 4}">${r1(hi - .5)}</text><text x="0" y="${y(lo + .5) + 4}">${r1(lo + .5)}</text>${g ? `<line x1="${X0}" x2="${W - 60}" y1="${y(g)}" y2="${y(g)}" stroke="var(--leaf)" stroke-width="2" stroke-dasharray="5 5"/><text x="${W - 54}" y="${y(g) + 4}">目標</text>` : ""}<polyline fill="none" stroke="var(--tomato)" stroke-width="3.5" stroke-linejoin="round" points="${w.map((a, i) => x(xs[i]) + "," + y(a[1])).join(" ")}"/><circle cx="${x(xs.at(-1))}" cy="${y(ys.at(-1))}" r="6" fill="var(--tomato)"/><text x="${x(xs.at(-1)) + 10}" y="${y(ys.at(-1)) - 8}" style="font-weight:700;fill:var(--ink)">${ys.at(-1)}</text><text x="${X0}" y="${H - 4}">${dayName(w[0][0])}</text><text x="${W - 60}" y="${H - 4}" text-anchor="end">${dayName(w.at(-1)[0])}</text></svg>`;
}
function vMe() {
  const p = P(), t = target(), today = iso(new Date()), ban = L().ban.map(i => byId.get(i)).filter(Boolean);
  return `<header class="head"><div class="wrap"><h1>一天 ${r0(t.kcal)} 大卡</h1><p class="sub">${t.set ? `基礎代謝約 ${r0(t.bmr)}，每天消耗約 ${r0(t.tdee)}，BMI ${r1(t.bmi)}${t.weeks ? `。照這個進度約 ${t.weeks} 週到 ${p.goal} 公斤` : ""}` : "填好下面的資料，就會換成你自己的數字"}</p></div></header><div class="wrap">
  ${t.note ? `<section><p class="warn">${t.note}</p></section>` : ""}
  <section><h2>體重</h2><form id="wform" class="row" style="margin-top:10px"><label class="grow">今天的體重（公斤）<input id="wt" type="number" inputmode="decimal" step=".1" min="30" max="250" value="${L().weights[today] ?? ""}" required></label><button class="btn" style="align-self:end;min-height:48px">記錄</button></form>${chart()}</section>
  <section>${profileForm("身體資料")}<div class="form" style="margin-top:14px"><label>自訂每日熱量（留空就用算的）<input id="p-own" data-act="prof" data-v="own" type="number" inputmode="numeric" min="1000" max="5000" step="10" value="${p.own ?? ""}"></label></div></section>
  <section><h2>我有的器具</h2><p class="sub">只推薦做得出來的。</p><div class="chips wrapr">${Object.entries(TOOLS).map(([k, v]) => chip("m-tool", k, p.tools.includes(k), v)).join("")}</div></section>
  <section><h2>不吃的</h2><p class="sub">過敏原依食材資料判斷，嚴重過敏請自己再看一次標示。</p><div class="chips wrapr">${["豬", "牛", "羊", "海鮮", "肉"].map(k => chip("m-no", k, p.no.includes(k), k === "肉" ? "所有肉" : k)).join("")}${ALLERGENS.map(k => chip("m-av", k, p.avoid.includes(k), k)).join("")}</div><p class="sub">外食沒有完整成分資料，不會套用這些條件。</p></section>
  ${ban.length ? `<section><h2>不要推薦</h2>${ban.map(o => `<div class="row"><span class="grow">${esc(o.name)}</span><button data-act="ban" data-id="${o.id}">恢復</button></div>`).join("")}</section>` : ""}
  <section><h2>備份</h2><p class="sub">${S.ready ? "資料存在你的帳號，換手機登入也看得到。" : "資料只存在這台裝置的瀏覽器，換手機前先複製備份。"}</p><div class="row" style="margin-top:10px"><button class="btn plain" data-act="export">複製備份</button><button class="btn plain" data-act="import">貼上還原</button></div></section>
  <section><p class="sub">熱量目標用 Mifflin-St Jeor 公式估算，只適合一般健康成人。有慢性病、進食障礙病史或正在用藥，請先和醫師或營養師討論。照片來自 Wikimedia Commons，作者與授權標在每道菜裡。</p></section></div>`;
}

/* ---------- shell ---------- */
const VIEWS = { today: vToday, pick: vPick, recipes: vRecipes, week: vWeek, me: vMe }; let cur = "today";
function render(keep) {
  const y = scrollY; app.innerHTML = VIEWS[cur]();
  document.querySelectorAll("#nav a").forEach(a => a.hash === "#" + cur ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  scrollTo(0, keep === false ? 0 : y);
}
function route() { const h = location.hash.slice(1) || "today"; if (VIEWS[h]) { const ch = h !== cur; cur = h; if (h !== "recipes") Q.to = null; if (sheet.open) sheet.close(); render(ch ? false : true); } }
const go = h => { if (location.hash === "#" + h) route(); else location.hash = h; };
function show(html, cls) { const y = sheet.open && sheet.className === cls ? sheet.scrollTop : 0; document.body.append(timerBox); sheet.className = cls; sheet.innerHTML = `<button class="close" data-act="close" aria-label="關閉">✕</button>${cls ? `<div class="in">${html}</div>` : html}`; if (!sheet.open) sheet.showModal(); sheet.scrollTop = y; }
const half = h => show(h, "half"), full = h => show(h, "");
sheet.addEventListener("click", e => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener("close", () => render());

const timers = []; let ac;
function beep() { try { [0, .35, .7].forEach(t => { const o = ac.createOscillator(), g = ac.createGain(); o.connect(g).connect(ac.destination); o.frequency.value = 880; g.gain.value = .2; o.start(ac.currentTime + t); o.stop(ac.currentTime + t + .2); }); navigator.vibrate?.([300, 150, 300]); } catch { } }
setInterval(() => {
  timerBox.innerHTML = timers.map((t, i) => { const s = Math.ceil((t.end - Date.now()) / 1000); if (s <= 0 && !t.rang) { t.rang = 1; beep(); } return `<button class="tm ${s <= 0 ? "ring" : ""}" data-act="stop" data-n="${i}">${esc(t.name)} ${s > 0 ? `${Math.floor(s / 60)}:${pad(s % 60)}` : "時間到"} ✕</button>`; }).join("");
  const host = sheet.open ? sheet : document.body; if (timerBox.parentNode !== host) host.append(timerBox);
}, 500);

const toggle = (a, v) => a.includes(v) ? a.filter(x => x !== v) : [...a, v];
const ACT = {
  close: () => sheet.close(), open: e => sDish(e.dataset.id), slot: e => sSlot(e.dataset.v), custom: e => sCustom(e.dataset.v),
  wslot: e => { day = e.dataset.d; render(); sSlot(e.dataset.v); },
  day: e => { day = addDays(day, +e.dataset.v); render(); }, today: () => { day = iso(new Date()); render(); },
  fillday: () => { const wd = parse(day).getDay(); toast(fill(day, SLOTS, wd > 0 && wd < 6 ? P().ways : {}) ? "排好了，點進去可以換" : "已經排滿了，或條件太嚴找不到菜"); render(); },
  clearday: () => { const old = JSON.stringify(doc(mdoc(day)).days[day] || {}); doc(mdoc(day)).days[day] = {}; save(mdoc(day)); render(); undo([[day, old]]); },
  fillweek: fillWeek, clearweek: () => { const o = weekDays().map(d => { const s = JSON.stringify(doc(mdoc(d)).days[d] || {}); doc(mdoc(d)).days[d] = {}; save(mdoc(d)); return [d, s]; }); render(); undo(o); },
  undo: () => { for (const [d, s] of undo.o || []) { doc(mdoc(d)).days[d] = JSON.parse(s); save(mdoc(d)); } $("#undo")?.remove(); render(); },
  amt: e => { const m = meals(day, e.dataset.s), i = m[e.dataset.n]; i.n = Math.max(.5, i.n + +e.dataset.v); save(mdoc(day)); sSlot(e.dataset.s); },
  eat: e => { meals(day, e.dataset.s)[e.dataset.n].e = e.checked ? 1 : 0; save(mdoc(day)); },
  del: e => { meals(day, e.dataset.s).splice(e.dataset.n, 1); save(mdoc(day)); sSlot(e.dataset.s); },
  gopick: e => { F.slot = e.dataset.v; F.res = null; go("pick"); }, gofind: e => { const v = e.dataset.v; go("recipes"); setTimeout(() => { Q.to = v; Q.meal = v; Q.n = 40; render(false); }, 30); },
  addc: e => { add(e.dataset.id, e.dataset.v); sheet.close(); }, delc: e => { L().custom = L().custom.filter(c => c.id !== e.dataset.id); save("lists"); e.closest(".row").remove(); },
  spin, take: () => { add(F.res, F.slot); toast(`加到${dayName(day)}${F.slot}`); F.res = null; go("today"); },
  ban: e => { const id = e.dataset.id; L().ban = toggle(L().ban, id); save("lists"); toast(L().ban.includes(id) ? "之後不會推薦這道" : "已恢復"); if (F.res === id) F.res = null; sheet.open ? sDish(id, view.sv) : render(); },
  "f-slot": e => { F.slot = e.dataset.v; F.res = null; render(); }, "f-way": e => { F.way = e.dataset.v; F.res = null; render(); }, "f-max": () => { F.cap = !F.cap; render(); }, "f-time": e => { F.time = F.time === +e.dataset.v ? 0 : +e.dataset.v; render(); },
  "f-veg": () => { F.veg = !F.veg; render(); }, "f-tool": e => { F.tool = F.tool === e.dataset.v ? "" : e.dataset.v; render(); }, "f-cu": e => { F.cu = toggle(F.cu, e.dataset.v); render(); },
  "q-kind": e => { Q.kind = e.dataset.v; Q.cu = ""; Q.quick = ""; Q.n = 40; render(); }, "q-meal": e => { Q.meal = Q.meal === e.dataset.v ? "" : e.dataset.v; Q.n = 40; render(); }, "q-quick": e => { Q.quick = Q.quick === e.dataset.v ? "" : e.dataset.v; Q.n = 40; render(); }, more: () => { Q.n += 40; render(); },
  addto: e => { add(view.id, e.dataset.v); toast(`加到${dayName(day)}${e.dataset.v}`); const to = Q.to; sheet.close(); if (to) go("today"); }, fav: () => { L().fav = toggle(L().fav, view.id); save("lists"); sDish(view.id, view.sv); }, sv: e => sDish(view.id, Math.min(12, Math.max(1, view.sv + +e.dataset.v))),
  timer: e => { ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); timers.push({ name: `步驟 ${e.dataset.n}`, end: Date.now() + e.dataset.v * 60000 }); }, stop: e => timers.splice(e.dataset.n, 1),
  got: e => { const g = L().got; e.checked ? g[e.dataset.v] = 1 : delete g[e.dataset.v]; save("lists"); },
  copyshop: () => copy(shopping(weekDays()).map(([c, a]) => `【${c}】\n` + a.map(i => `□ ${i.zh} ${i.q}`).join("\n")).join("\n\n"), "購物清單已複製"),
  "m-tool": e => { P().tools = toggle(P().tools, e.dataset.v); save("profile"); render(); }, "m-no": e => { P().no = toggle(P().no, e.dataset.v); save("profile"); render(); }, "m-av": e => { P().avoid = toggle(P().avoid, e.dataset.v); save("profile"); render(); },
  export: () => copy(JSON.stringify(S.docs), "備份已複製，貼到記事本存起來"), import: () => half(`<h2>貼上備份</h2><p class="sub">會覆蓋目前的資料。</p><form id="iform"><label>備份內容<input id="itext" required></label><button class="btn" style="margin-top:12px">還原</button></form>`)
};
function undo(o) { undo.o = o; $("#undo")?.remove(); const b = document.createElement("button"); b.id = "undo"; b.className = "tm"; b.dataset.act = "undo"; b.textContent = "已清空，按這裡復原"; b.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(96px + env(safe-area-inset-bottom));z-index:9"; document.body.append(b); setTimeout(() => b.remove(), 7000); }
async function copy(t, msg) { try { await navigator.clipboard.writeText(t); toast(msg); } catch { half(`<h2>請手動複製</h2><textarea style="width:100%;height:50vh" readonly>${esc(t)}</textarea>`); } }
document.addEventListener("click", e => { const b = e.target.closest("[data-act]"); if (b && !/^(INPUT|SELECT)$/.test(b.tagName)) ACT[b.dataset.act]?.(b); });
document.addEventListener("change", e => {
  const t = e.target, a = t.dataset.act;
  if (a === "prof") { const v = t.value; if (v === "") delete P()[t.dataset.v]; else if (!t.checkValidity()) return toast("這個數字不太對，請再看一次"); else P()[t.dataset.v] = t.dataset.v === "sex" ? v : +v; if (t.dataset.v === "w" && +v) L().weights[iso(new Date())] ??= +v, save("lists"); save("profile"); const id = t.id; setTimeout(() => { const f = document.activeElement?.id; render(); $("#" + (f || id))?.focus({ preventScroll: true }); }, 0); }
  else if (t.id === "p-preg") { P().preg = t.checked; save("profile"); render(); } else if (t.id === "left") { P().left = t.checked; save("profile"); }
  else if (a === "way") { P().ways[t.dataset.v] = t.value; save("profile"); } else if (t.id === "qcu") { Q.cu = t.value; Q.n = 40; render(); } else if (t.id === "qsort") { Q.sort = t.value; render(); }
  else if (a) ACT[a]?.(t);
});
document.addEventListener("input", e => { if (e.target.id !== "q") return; Q.q = e.target.value; Q.n = 40; clearTimeout(render.t); render.t = setTimeout(() => { const a = found(); $("#cnt").textContent = `找到 ${a.length.toLocaleString()} 個`; $("#list").innerHTML = a.slice(0, 40).map(card).join("") || "<p>沒有符合的，換個關鍵字試試。</p>"; }, 160); });
document.addEventListener("submit", e => {
  e.preventDefault(); const v = id => $("#" + id).value === "" ? null : +$("#" + id).value;
  if (e.target.id === "cform") { const c = { id: "u" + Date.now().toString(36), k: "u", name: $("#cname").value.trim(), meal: SLOTS, nu: { kcal: v("ckcal"), p: v("cp"), f: v("cf"), c: v("cc") } }; L().custom.unshift(c); byId.set(c.id, c); save("lists"); add(c.id, e.target.dataset.v); sheet.close(); }
  if (e.target.id === "wform") { L().weights[iso(new Date())] = v("wt"); P().w = v("wt"); save("lists"); save("profile"); toast("記下來了"); render(); }
  if (e.target.id === "iform") try { const d = JSON.parse($("#itext").value); if (!d.profile?.v || !d.lists?.v) throw 0; for (const n in d) { S.docs[n] = d[n]; save(n); } boot2(); sheet.close(); toast("已還原"); } catch { toast("這不是有效的備份內容"); }
});
addEventListener("hashchange", route);
document.addEventListener("claude:export", e => { if (cur === "recipes") e.detail.setRows("#list", found().map(o => ({ 菜名: o.name, 類別: o.cuisine || o.place, 大卡: o.nu.kcal, "蛋白質 g": o.nu.p ?? "未標示" }))); });
function boot2() { for (const c of L().custom) byId.set(c.id, c); }
(async () => {
  loadLocal();
  try {
    const get = u => fetch(u).then(r => { if (!r.ok) throw r.status; return r.json(); });
    [R, X, ING] = await Promise.all([get("data/recipes.json"), get("data/eatout.json"), get("data/ingredients.json")]);
  } catch { $("#loading").textContent = "食譜載入失敗，請檢查網路後重新整理。"; return; }
  R.forEach(o => { o.k = "r"; o.find = [o.name, o.en, o.cuisine, ...o.tags || [], ...o.ingredients.map(i => ING[i.k][0])].join(" ").toLowerCase(); });
  X.forEach(o => { o.k = "x"; o.find = [o.name, o.place].join(" ").toLowerCase(); });
  [...R, ...X].forEach(o => byId.set(o.id, o)); boot2();
  const h = location.hash.slice(1); if (VIEWS[h]) cur = h; render(false); connect();
  if ("serviceWorker" in navigator && !window.claude && isSecureContext && !/^(localhost|127\.)/.test(location.hostname)) navigator.serviceWorker.register("sw.js").catch(() => { });
})();
