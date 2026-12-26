/* 減脂便當盒 — plain JS, no build step.
   Data: data/recipes.json (one recipe per line), data/foods.json (plain foods), data/eatout.json, data/ingredients.json
   Kinds: k = "r" recipe, "f" plain food, "x" eaten out, "u" typed in by the user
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
let R = [], X = [], D = [], ALL = [], ING = {}, byId = new Map(), day = iso(new Date());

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
      if (k.startsWith(LS)) try { S.docs[k.slice(LS.length)] = JSON.parse(localStorage.getItem(k)); } catch { }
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
    keepApart(S.uid); S.db = db; db.collection(`data/users/${S.uid}`).onSnapshot(merge, () => { });
  } catch { }
}
function keepApart(uid) {
  try {
    const was = localStorage.getItem("bento-uid"); localStorage.setItem("bento-uid", uid); if (!was || was === uid) return;
    const keys = Object.keys(localStorage), mine = `bento@${uid}:`;
    for (const k of keys) if (k.startsWith(LS)) { localStorage.setItem(`bento@${was}:` + k.slice(LS.length), localStorage.getItem(k)); localStorage.removeItem(k); }
    for (const k of keys) if (k.startsWith(mine)) { localStorage.setItem(LS + k.slice(mine.length), localStorage.getItem(k)); localStorage.removeItem(k); }
    S.docs = {}; S.dirty.clear(); loadLocal(); boot2(); render();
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
    if (p.goal && p.goal / (p.h / 100) ** 2 < 18.5 && !t.note) t.note = "目標體重換算 BMI 低於 18.5，會過輕，建議調高。";
  }
  if (p.own) t.kcal = p.own;
  if (t.set && p.goal && p.goal < p.w && t.tdee > t.kcal && !(p.age < 18 || p.preg || t.bmi < 18.5)) {
    t.weeks = Math.ceil((p.w - p.goal) * 7700 / ((t.tdee - t.kcal) * 7));
  }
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
const face = o => o?.em && !o.ph ? `<i class="em" aria-hidden="true">${o.em}</i>` : `<span aria-hidden="true">${esc(o?.name || "")}</span>`;
const pic = (o, tag = "") => `<div class="pic${o?.em && !o.ph || o?.k === "f" ? " food" : ""}">${face(o)}${photo(o)}${tag}</div>`;
const kc = o => `<em>${r0(o.nu.kcal)} 大卡</em>`;
const small = o => o.k === "f" ? `${esc(o.portion.label)}・蛋白質 ${r1(o.nu.p)} g` : o.k === "r" ? `${esc(o.cuisine)}・${o.time} 分${o.nu.p != null ? `・蛋白質 ${r0(o.nu.p)} g` : ""}` : o.k === "x" ? `${esc(o.place)}・${esc(o.portion)}` : "自訂食物";
const card = o => { const s = fresh(o, months()); return `<button class="dish" data-act="open" data-id="${o.id}">${pic(o, kc(o) + (s.length ? `<u>${inTag()}</u>` : ""))}<b>${esc(o.name)}</b><small>${small(o)}${o.k === "r" && s.length ? `<br>用到${inTag()}的${esc(s.slice(0, 2).join("、"))}` : ""}</small></button>`; };
function toast(t) { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("on"), 2600); }
const chip = (act, val, on, txt, more = "") => `<button class="chip" data-act="${act}" data-v="${esc(val)}" aria-pressed="${!!on}" ${more}>${txt}</button>`;
function bar(name, v, t, unit, kind) {
  const q = t > 0 ? v / t : v > 0 ? 1 : 0, cls = kind === "min" ? (q >= .9 ? "good" : "") : (q > (kind === "soft" ? 1.25 : 1.05) ? "over" : "");
  return `<div class="bar ${cls}"><span>${name}<b>${r0(v)} / ${r0(t)} ${unit}</b></span><div><i style="width:${Math.min(100, q * 100)}%"></i></div></div>`;
}

/* ---------- season: only foods with a sourced Taiwan peak are ever called in season ---------- */
const SEASONS = { auto: "跟著月份", 春: [3, 4, 5], 夏: [6, 7, 8], 秋: [9, 10, 11], 冬: [12, 1, 2], off: "不管季節" };
const months = (d = day) => { const s = P().season || "auto"; return s === "off" ? [] : s === "auto" ? [parse(d).getMonth() + 1] : SEASONS[s]; };
const seasonName = (d = day) => { const s = P().season || "auto"; return s === "auto" ? `${parse(d).getMonth() + 1} 月` : s === "off" ? "" : s + "季"; };
const inTag = () => ["auto", "off"].includes(P().season || "auto") ? "當季" : `${P().season}季盛產`;
const peak = k => Array.isArray(ING[k]?.[5]) ? ING[k][5] : null;
const inS = (k, ms) => { const p = ms.length && peak(k); if (!p) return false; const n = ms.filter(m => p.includes(m)).length; return n >= Math.min(ms.length === 1 ? 1 : 2, p.length); };
const fresh = (o, ms) => o.k === "f" ? (inS(o.ik, ms) ? [o.name] : []) : o.k === "r" ? o.main.filter(k => inS(k, ms)).map(k => ING[k][0].replace(/（.*?）/g, "")) : [];
function span(p) { /* 11|12|1|2 -> 11–2 月 */
  const out = [], set = new Set(p), st = p.filter(m => !set.has(m === 1 ? 12 : m - 1)); if (!st.length) return "整年";
  for (const a of st) { let b = a; while (set.has(b % 12 + 1)) b = b % 12 + 1; out.push(a === b ? `${a}` : `${a}–${b}`); } return out.join("、") + " 月";
}
const seasonText = k => { const v = ING[k]?.[5]; return Array.isArray(v) ? `台灣盛產期約 ${span(v)}` : v === "y" ? "台灣全年都有，沒有明顯的盛產期" : v === "i" ? "市面上以進口為主，不標當季" : ""; };
const seasonChips = () => `<div class="chips" role="group" aria-label="季節">${Object.keys(SEASONS).map(k => chip("season", k, (P().season || "auto") === k, k === "auto" ? `跟著日期（${parse(day).getMonth() + 1} 月）` : k === "off" ? "不管季節" : k)).join("")}</div>`;
const byRec = a => { const m = months(); return [...a].sort((x, y) => rec(y, m) - rec(x, m)); };
function vSeason() {
  const ms = months(), f = byRec(D.filter(o => isMine(o) && inS(o.ik, ms))), g = (t, l) => l.length ? `<section><h2>${t}</h2><div class="grid" style="margin-top:12px">${l.map(card).join("")}</div></section>` : "";
  const r = R.filter(o => isMine(o) && o.e < 3 && fresh(o, ms).length).sort((a, b) => a.e - b.e || fresh(b, ms).length - fresh(a, ms).length).slice(0, 12);
  return `<header class="head"><div class="wrap"><h1>${ms.length ? (inTag() === "當季" ? `${seasonName()}當季` : inTag()) : "不管季節"}</h1><p class="sub">選好的季節會套用到排餐、抽餐和推薦。</p></div></header><div class="wrap"><section style="padding-top:16px">${seasonChips()}</section>
  ${ms.length ? g("水果", f.filter(o => o.group === "水果")) + g("蔬菜和根莖", f.filter(o => ["蔬菜", "根莖主食", "豆製品", "全穀"].includes(o.group))) + g("海鮮", f.filter(o => o.group === "海鮮")) + g(`用${inTag()}食材的簡單料理`, r) : `<section><p>現在推薦時不考慮季節。選一個季節，就會看到那時候盛產的水果、蔬菜和料理。</p></section>`}
  <section><p class="sub">產期是整理農業單位資料的台灣一般情形，各地和每年天氣會有差。進口、全年都有或查不到可靠資料的食物不會標當季。</p></section></div>`;
}

/* ---------- today ---------- */
function vToday() {
  const t = target(), s = sum(day), e = sum(day, true), left = t.kcal - s.kcal, today = iso(new Date()), w = v => Math.max(0, Math.min(100, v / Math.max(t.kcal, s.kcal) * 100)), ms = months();
  const shelf = byRec(D.filter(o => ["水果", "蔬菜", "根莖主食"].includes(o.group) && isMine(o) && inS(o.ik, ms))).slice(0, 10);
  return `<header class="head today"><div class="wrap">
  <div class="row datebar"><button data-act="day" data-v="-1" aria-label="前一天">‹</button><b>${day === today ? "今天 " : ""}${dayName(day)}</b><button data-act="day" data-v="1" aria-label="後一天">›</button>${day !== today ? `<button class="right" data-act="today" style="width:auto;font-size:16px">回今天</button>` : ""}</div>
  <h1 style="margin-top:8px">${Math.abs(left) <= 50 ? "剛好排滿" : left > 0 ? "還可以安排" : "排得太多了"}</h1><div class="big num">${r0(Math.abs(left) <= 50 ? s.kcal : Math.abs(left))} <span style="font-size:.35em">大卡</span></div>
  <div class="split" aria-hidden="true"><i style="width:${w(e.kcal)}%"></i><i style="width:${w(s.kcal - e.kcal)}%"></i></div>
  <p class="sub">已吃 <b>${r0(e.kcal)}</b>・排好還沒吃 <b>${r0(s.kcal - e.kcal)}</b>・目標 <b>${r0(t.kcal)}</b>${t.set ? "" : "（還沒填身高體重，先用 1,500 估算）"}</p></div></header>
  <div class="wrap"><div class="bento">${SLOTS.map(sl => cell(sl, t)).join("")}</div>
  <section class="row"><button class="btn grow" data-act="fillday">幫我排滿空格</button><button class="btn plain" data-act="clearday" ${s.kcal ? "" : "disabled"}>清空這天</button></section>
  ${t.set ? "" : `<section><div class="card">${profileForm("先算出你的熱量目標")}</div></section>`}
  <section><h2>今天的營養</h2><div class="bars" style="margin-top:14px">${bar("蛋白質", s.p, t.p, "g", "min")}${bar("碳水", s.c, t.c, "g", "soft")}${bar("脂肪", s.f, t.f, "g", "soft")}${bar("纖維", s.fib, t.fib, "g", "min")}${bar("鈉", s.na, t.na, "mg")}</div>
  ${s.miss ? `<p class="sub" style="margin-top:10px">有 ${s.miss} 項外食只查得到熱量，其他營養沒算進來。</p>` : ""}</section>
  ${shelf.length ? `<section><div class="row"><h2 class="grow">${inTag() === "當季" ? `${seasonName()}當季` : inTag()}</h2><a class="link" href="#season">看全部，換季節</a></div><div class="shelf">${shelf.map(card).join("")}</div></section>` : `<section><a class="link" href="#season">選季節，看當季食物</a></section>`}</div>`;
}
const nameList = m => m.map(i => byId.get(i.id)?.name || "已移除的項目").join("、");
function cell(sl, t) {
  const m = peek(day, sl), k = m.reduce((a, i) => a + nu(i).kcal * i.n, 0);
  if (!m.length) return `<button class="cell empty" data-act="slot" data-v="${sl}"><span class="lab">${sl}</span><i>＋</i>約 ${r0(t.kcal * SHARE[sl])} 大卡</button>`;
  return `<button class="cell" data-act="slot" data-v="${sl}"><span class="trio" aria-hidden="true">${m.slice(0, 3).map(i => byId.get(i.id)).filter(Boolean).map(o => `<span>${face(o)}${photo(o)}</span>`).join("")}</span><span class="lab">${sl}</span>${m.every(i => i.e) ? `<span class="done">吃了</span>` : ""}<span class="cap"><b>${esc(nameList(m))}</b>${r0(k)} 大卡</span></button>`;
}
/* what this person usually eats at this meal, from the last 30 days */
function usual(sl) {
  const c = {}; for (let i = 0; i <= 30; i++) for (const it of peek(addDays(iso(new Date()), -i), sl)) if (byId.has(it.id)) c[it.id] = (c[it.id] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]).map(a => byId.get(a[0])).filter(isMine).slice(0, 8);
}
const line = (o, sl, act = "qadd") => `<div class="line"><button class="dish" data-act="open" data-id="${o.id}">${pic(o)}</button><button class="grow t" data-act="open" data-id="${o.id}"><b>${esc(o.name)}</b><span class="sub">${o.k === "f" ? esc(o.portion.label) : o.k === "r" ? `${o.time} 分・1 份` : o.k === "x" ? esc(o.portion) : "1 份"}・${r0(o.nu.kcal)} 大卡</span></button><button class="plus" data-act="${act}" data-id="${o.id}" data-v="${sl}" aria-label="加入${esc(o.name)}">＋</button></div>`;
const quick = q => { const f = { ...blankQ(), q }; return byText(ALL.filter(o => isMine(o) && match(o, f)), q).slice(0, 8); };
function sSlot(sl, q = "") {
  const m = peek(day, sl), t = target(), g = t.kcal * SHARE[sl], k = m.reduce((a, i) => a + nu(i).kcal * i.n, 0), y = peek(addDays(day, -1), sl), us = usual(sl), co = (L().combos || []);
  half(`<h2>${sl}，${dayName(day)}</h2><p class="sub">${m.length ? `共 ${r0(k)} 大卡，` : ""}這餐建議約 ${r0(g)} 大卡</p>${m.map((i, n) => {
    const o = byId.get(i.id) || { name: "已移除的項目", nu: { kcal: 0 } };
    return `<div class="item"><button class="dish" data-act="open" data-id="${i.id}">${pic(o)}</button><div><b>${esc(o.name)}</b>${i.l ? `<p class="sub">前一晚多煮的份</p>` : ""}<p class="sub">${o.k === "f" ? `${esc(o.portion.label)}，` : ""}${r0(o.nu.kcal * i.n)} 大卡${o.nu.p != null ? `，蛋白質 ${r0(o.nu.p * i.n)} g` : ""}</p>
    <div class="row tight"><span class="stepper"><button data-act="amt" data-v="-.5" data-s="${sl}" data-n="${n}" aria-label="減少">−</button><b>${i.n} 份</b><button data-act="amt" data-v=".5" data-s="${sl}" data-n="${n}" aria-label="增加">＋</button></span>
    <label class="ck"><input type="checkbox" data-act="eat" data-s="${sl}" data-n="${n}" ${i.e ? "checked" : ""}>吃了</label>${["r", "f", "x"].includes(o.k) ? `<button data-act="swap" data-s="${sl}" data-n="${n}">換一個</button>` : ""}<button data-act="del" data-s="${sl}" data-n="${n}">移除</button></div></div></div>`;
  }).join("")}
  <label style="margin-top:16px">直接加食物<input id="sq" type="search" data-v="${sl}" value="${esc(q)}" placeholder="水煮蛋、香蕉、牛奶、雞胸…" autocomplete="off"></label><div id="sres">${q ? quick(q).map(o => line(o, sl)).join("") : ""}</div>
  ${us.length ? `<h3 style="margin-top:16px">常吃的</h3><div class="chips">${us.map(o => `<button class="chip" data-act="qadd" data-id="${o.id}" data-v="${sl}">＋ ${esc(o.name)}</button>`).join("")}</div>` : ""}
  ${y.length || co.length || m.length > 1 ? `<h3 style="margin-top:16px">整組加入</h3>${y.length ? `<div class="line"><span class="grow t"><b>跟前一天一樣</b><span class="sub">${esc(nameList(y))}</span></span><button class="plus" data-act="same" data-v="${sl}" aria-label="加入前一天的${sl}">＋</button></div>` : ""}${co.map((c, n) => `<div class="line"><span class="grow t"><b>${esc(nameList(c.items))}</b><span class="sub">${r0(c.items.reduce((a, i) => a + nu(i).kcal * i.n, 0))} 大卡</span></span><button data-act="delcombo" data-n="${n}" data-v="${sl}">刪除</button><button class="plus" data-act="addcombo" data-n="${n}" data-v="${sl}" aria-label="加入這組">＋</button></div>`).join("")}${m.length > 1 ? `<button data-act="savecombo" data-v="${sl}">把現在這餐存成常吃的組合</button>` : ""}` : ""}
  <div class="row" style="margin-top:16px">${m.length ? "" : `<button class="btn grow" data-act="fillslot" data-v="${sl}">幫我配一餐</button>`}<button class="btn ${m.length ? "" : "dark"} grow" data-act="gofind" data-v="${sl}">慢慢挑</button><button class="btn plain grow" data-act="custom" data-v="${sl}">輸入熱量</button></div>`);
}
function sCustom(sl) {
  half(`<h2>自己輸入</h2><p class="sub">包裝上有標示就照著填，會存起來下次直接選。</p><form id="cform" data-v="${sl}" class="form" style="margin-top:14px">
  <label style="grid-column:1/-1">名稱<input id="cname" required maxlength="40"></label><label>熱量（大卡）<input id="ckcal" type="number" inputmode="decimal" min="0" max="5000" required></label><label>蛋白質 g<input id="cp" type="number" inputmode="decimal" min="0" step=".1"></label><label>脂肪 g<input id="cf" type="number" inputmode="decimal" min="0" step=".1"></label><label>碳水 g<input id="cc" type="number" inputmode="decimal" min="0" step=".1"></label>
  <button class="btn" style="grid-column:1/-1">加到${sl}</button></form>
  ${L().custom.some(c => !c.gone) ? `<h3 style="margin-top:20px">之前輸入過</h3>${L().custom.filter(c => !c.gone).map(c => `<div class="row" style="border-bottom:1px solid var(--line)"><span class="grow">${esc(c.name)}<span class="sub">，${r0(c.nu.kcal)} 大卡</span></span><button data-act="addc" data-id="${c.id}" data-v="${sl}">加入</button><button data-act="delc" data-id="${c.id}">刪除</button></div>`).join("")}` : ""}`);
}
function add(id, sl, d = day, n = 1, l = 0) { meals(d, sl).push({ id, n, e: 0, ...(l ? { l: 1 } : {}) }); save(mdoc(d)); }

/* ---------- one filter for browsing, random picks and planning ---------- */
const GROUPS = ["蛋", "奶與乳製品", "豆製品", "水果", "蔬菜", "根莖主食", "全穀", "堅果種子", "肉", "海鮮", "飲品"];
const EFF = ["直接吃", "簡單", "一般", "費工"], KIND = { "": "全部", f: "單品", r: "料理", x: "外食" };
const blankQ = () => ({ q: "", kind: "", meal: [], group: [], eff: [], is: [], tool: [], cu: [], place: [], time: 0, max: 0, mink: 0, minp: 0, sort: "" });
const Q = Object.assign(blankQ(), { n: 40, to: null, all: false }), F = Object.assign(blankQ(), { slot: null, way: "any", cap: true, mode: "plate", res: null });
const uniq = a => [...new Set(a)], toolsOf = o => o.k === "r" ? o.tools : o.k === "f" ? uniq(o.ways.map(w => w.tool).filter(Boolean)) : [];
const IS = { season: ["當季", o => fresh(o, months()).length], fav: ["收藏", o => L().fav.includes(o.id)], bento: ["適合帶便當", o => o.k === "r" ? o.bento.ok : o.k === "f" && o.carry], veg: ["無肉無海鮮", o => o.k !== "x" && !o.x?.length], cheat: ["放縱餐", o => !!(o.cheat || o.warn || o.nu?.kcal >= 700)] };
const FACET = { /* inside a group any choice counts; between groups all must hold; "is" needs every choice */
  meal: { t: "哪一餐", o: () => SLOTS.map(s => [s, s]), has: (o, v) => o.meal.includes(v) },
  group: { t: "食物分類（單品）", k: "f", o: () => GROUPS.map(g => [g, g]), has: (o, v) => o.group === v },
  eff: { t: "多費工", o: () => EFF.map((e, i) => [String(i), e]), has: (o, v) => o.e === +v },
  is: { t: "條件", and: 1, o: () => Object.entries(IS).map(([k, v]) => [k, v[0]]), has: (o, v) => IS[v][1](o) },
  tool: { t: "用什麼做", o: () => Object.entries(TOOLS), has: (o, v) => toolsOf(o).includes(v) },
  cu: { t: "菜系（料理）", k: "r", more: 1, o: () => uniq(R.map(r => r.cuisine)).map(c => [c, c]), has: (o, v) => o.cuisine === v },
  place: { t: "在哪裡買（外食）", k: "x", more: 1, o: () => uniq(X.map(r => r.place)).map(c => [c, c]), has: (o, v) => o.place === v }
};
const ONE = { time: { t: "總時間", o: [[10, "10 分內"], [15, "15 分內"], [30, "30 分內"]], ok: (o, v) => o.k === "x" || o.time <= v }, max: { t: "熱量上限（一份）", o: [[100, "100 大卡內"], [200, "200 大卡內"], [400, "400 大卡內"], [600, "600 大卡內"]], ok: (o, v) => o.nu.kcal <= v }, mink: { t: "熱量下限（放縱餐）", o: [[600, "600 大卡以上"], [800, "800 大卡以上"], [1000, "1,000 大卡以上"]], ok: (o, v) => o.nu.kcal >= v }, minp: { t: "蛋白質（一份）", o: [[10, "10 g 以上"], [20, "20 g 以上"], [30, "30 g 以上"]], ok: (o, v) => o.nu.p >= v } };
const SORT = { "": "推薦（簡單、當季優先）", kcal: "熱量低到高", kcald: "熱量高到低", p: "蛋白質比例高到低", time: "時間短到長" };
function match(o, f, ignoreCheatGate = false) {
  if (!ignoreCheatGate && o.cheat && o.place === "放縱餐" && !f.is.includes("cheat") && !f.place.includes("放縱餐") && !f.mink && !(f.q && f.q.trim())) return false;
  if (f.kind && o.k !== f.kind) return false;
  if (o.k === "f" && (f.time || f.tool.length)) { if (!o.ways.some(w => (!w.tool || f.all || P().tools.includes(w.tool)) && (!f.time || w.time <= f.time) && (!f.tool.length || f.tool.includes(w.tool)))) return false; }
  for (const k in FACET) { const v = f[k], c = FACET[k]; if (!v.length) continue; if (c.and ? !v.every(x => c.has(o, x)) : !v.some(x => c.has(o, x))) return false; }
  for (const k in ONE) if (f[k] && !(k === "time" && o.k === "f") && !ONE[k].ok(o, f[k])) return false;
  return f.q ? f.q.trim().toLowerCase().split(/\s+/).every(x => o.find.includes(x)) : true;
}
const chosen = f => [...Object.keys(FACET).flatMap(k => f[k].map(v => [k, v, FACET[k].o().find(a => a[0] === v)?.[1] || v])), ...Object.keys(ONE).filter(k => f[k]).map(k => [k, f[k], (k === "max" ? "" : k === "minp" ? "蛋白質 " : "") + ONE[k].o.find(a => a[0] === f[k])?.[1]])];
const flip = (f, k, v) => { if (ONE[k]) f[k] = f[k] === +v ? 0 : +v; else f[k] = f[k].includes(v) ? f[k].filter(x => x !== v) : [...f[k], v]; if (f === Q) Q.n = 40; else { F.res = null; } };
const wipe = f => { const { q, kind } = f; Object.assign(f, blankQ(), { q, kind }); if (f === Q) Q.n = 40; else F.res = null; };
const reset = x => x === "F" ? F : Q;
const tags = (f, n, not = () => false) => { const c = chosen(f).filter(x => !not(x)); return c.length ? `<div class="chips wrapr on">${c.map(([k, v, t]) => `<button class="chip tag" data-act="flip" data-f="${n}" data-k="${k}" data-v="${esc(v)}" aria-label="移除條件：${esc(t)}">${esc(t)} ✕</button>`).join("")}<button data-act="wipe" data-f="${n}">全部清除</button></div>` : ""; };
/* which items this person can and wants to eat */
const isMine = o => {
  const p = P();
  if (L().ban.includes(o.id)) return false;
  if (o.k === "x" || !o.k || o.k === "u") return !o.gone;
  if (o.al.some(a => p.avoid.includes(a)) || o.x.some(a => p.no.includes(a))) return false;
  return o.k === "f" ? o.ways.some(w => !w.tool || p.tools.includes(w.tool)) : !o.tools.some(t => !p.tools.includes(t));
};
let FN = "Q", openMore = {};
const base = n => n === "F" ? slotPool(F.slot, F.way) : ALL.filter(o => Q.all || isMine(o));
function sFilter(n = FN) {
  FN = n; const f = reset(n), B = base(n), hit = B.filter(o => match(o, f)).length;
  const row = (k, c, opts) => { const showCheat = k === "place" || k === "mink" || k === "is", list = B.filter(o => match(o, { ...f, [k]: c.has && !c.and ? [] : c.has ? f[k] : 0 }, showCheat)), cs = opts.map(([v, t]) => { const on = c.has ? f[k].includes(v) : f[k] === v, g = { ...f, [k]: !c.has ? v : c.and ? uniq([...f[k], v]) : [v] }, m = list.reduce((a, o) => a + match(o, g), 0); return m || on ? `<button class="chip" data-act="flip" data-s="1" data-f="${n}" data-k="${k}" data-v="${esc(v)}" aria-pressed="${on}">${esc(t)}<small>${r0(m)}</small></button>` : ""; }).join(""); if (!cs) return ""; const h = `<div class="chips wrapr">${cs}</div>`; return c.more ? `<details data-k="${k}" ${openMore[k] || f[k].length ? "open" : ""}><summary>${c.t}</summary>${h}</details>` : `<h3>${c.t}</h3>${h}`; };
  half(`<h2>篩選</h2><p class="sub">按鈕上的數字是選了之後會有幾個。</p>
  ${Object.entries(FACET).filter(([k, c]) => (!c.k || !f.kind || f.kind === c.k) && !(n === "F" && k === "meal")).map(([k, c]) => row(k, c, c.o())).join("")}
  ${Object.entries(ONE).map(([k, c]) => row(k, c, c.o)).join("")}
  <h3>季節</h3>${seasonChips()}
  ${n === "Q" ? `<h3>排序</h3><div class="chips wrapr">${Object.entries(SORT).map(([k, v]) => chip("sort", k, f.sort === k, v)).join("")}</div>` : ""}
  <div class="foot"><button class="btn plain" data-act="wipe" data-s="1" data-f="${n}">清除</button><button class="btn grow" data-act="close">${hit ? `看 ${r0(hit)} 個` : "沒有符合的，請少選一個"}</button></div>`, "tall");
}

/* ---------- choosing for the user ---------- */
const jit = id => { let h = 7; for (const c of id + day) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 1000 / 1000; };
const rec = (o, ms) => (fresh(o, ms).length ? 1.6 : 0) + ({ 0: 2, 1: 2.2, 2: .9, 3: 0 }[o.e] ?? 1) + (L().fav.includes(o.id) ? 2 : 0) + jit(o.id) * 2;
const rnd = a => a[Math.floor(Math.random() * a.length)], effMax = () => ({ easy: 1, mix: 2, any: 3 }[P().effort || "easy"]);
/* everything that may stand on its own at this meal, eaten this way */
const slotPool = (sl, way) => ALL.filter(o => o.meal?.includes(sl) && !o.warn && !o.cheat && isMine(o) && (way === "any" || (way === "buy") === (o.k === "x")) && (way !== "bento" || (o.k === "r" ? o.bento.ok : o.carry)));
const LEAN = ["蛋", "豆製品", "肉", "海鮮"], CAP = { fruit: 2, nut: 1, dairy: 2 };
function shelves(sl, way, f) { /* the slot's items sorted by the part they play on a plate */
  const a = slotPool(sl, way), snack = sl === "點心", sides = way === "buy" && !snack ? slotPool(sl, "cook") : a, ok = o => !f || match(o, f), e = effMax(), P0 = { all: a };
  const mains = a.filter(o => ok(o) && (o.k === "x" || o.k === "r" && o.role !== "snack" && (o.role === "main" || sl === "早餐") || o.k === "f" && (sl === "早餐" ? o.nu.p >= 5 && (o.group === "蛋" || o.role === "dairy" || /豆漿|豆花|即食雞胸/.test(o.name)) : o.role === "protein" && LEAN.includes(o.group) && o.nu.p >= 11)));
  const easy = mains.filter(o => o.k === "x" || o.e <= e); P0.main = easy.length > 5 ? easy : mains;
  const S = (r, t) => sides.filter(o => o.k === "f" && o.role === r && (!t || t(o)) && (!snack || ok(o)));
  if (snack) P0.main = mains.filter(o => o.k === "x"); if (snack && f) P0.rest = a.filter(ok);
  Object.assign(P0, { buy: way === "buy", veg: [...S("veg", o => o.portion.g >= 80), ...sides.filter(o => o.k === "r" && o.role === "side" && o.cov.includes("v") && o.e <= e)], starch: S("starch", o => sl !== "早餐" || /吐司|麵包|饅頭|燕麥|地瓜|玉米|馬鈴薯|南瓜|小米粥/.test(o.name)), fruit: S("fruit"), dairy: S("dairy"), nut: S("nut"), snack: sides.filter(o => o.k === "r" && o.meal.includes("點心") && ok(o) && o.e <= Math.max(1, e)) });
  return P0;
}
const pick = (a, c, ms) => { let b = null, bs = -1; for (let i = 0; i < 6 && a.length; i++) { const o = rnd(a); if (c.used.has(o.id)) continue; const s = Math.random() + (fresh(o, ms).length ? .5 : 0) - (c.recent.has(o.id) ? .6 : 0) + (o.pop ? .9 : 0); if (s > bs) { bs = s; b = o; } } return b; };
function plate(sl, g, sh, c, ms, given) { /* one meal: a main, plus vegetables and a staple only when the main lacks them */
  const it = [], put = (o, n = 1, fixed) => { if (!o) return 0; it.push({ o, n, fixed }); c.used.add(o.id); if (CAP[o.role] && o.k === "f") c.n[o.role] = (c.n[o.role] || 0) + n; return o.nu.kcal * n; }, may = r => (c.n[r] || 0) < CAP[r];
  let left = g, cov = "";
  if (sl === "點心" && sh.buy) { put(pick(sh.main.filter(o => o.nu.kcal <= left * 1.3 + 20), c, ms) || pick(sh.main, c, ms)); return it; }
  if (sl === "點心") {
    const order = ["fruit", "dairy", "nut", "snack"].filter(r => sh[r].length && (r === "snack" || may(r))).sort(() => Math.random() - .5);
    for (const r of order.slice(0, g > 220 ? 4 : 2)) { if (it.length && left < 45) break; const o = pick(sh[r].filter(o => o.nu.kcal <= left * 1.25 + 15), c, ms); left -= put(o); }
    if (!it.length) put(pick(sh.rest || [...sh.fruit, ...sh.dairy, ...sh.nut, ...sh.snack], c, ms)); return it;
  }
  let m = given?.o, n = given?.n || 1;
  if (!m) for (let i = 0; i < 12; i++) { const o = pick(sh.main, c, ms); if (!o) continue; const egg = o.group === "蛋" || o.egg; if (egg && c.egg) continue; if (o.nu.kcal > g * 1.2 && i < 9) continue; m = o; break; }
  if (!m) return it;
  if (m.group === "蛋" || m.egg) c.egg = 1;
  if (!given) { const full = m.cov?.length === 3 || m.k === "x"; const top = m.k === "x" ? (m.nu.kcal < 160 ? 2 : 1) : m.k === "f" ? Math.min(m.max, ["肉", "海鮮"].includes(m.group) ? 1.5 : 2) : 3, by = m.k === "x" ? 1 : .5; while (n + by <= top && m.nu.kcal * (n + by) <= g * (full ? 1.08 : .62)) n += by; }
  left -= put(m, n, !!given); cov = m.cov ?? (m.k === "x" ? (m.nu.kcal >= 350 ? "ps" : "") : "p");
  if (m.k === "x") { /* bought: top up with a second small thing, then fruit; never two and a half sandwiches */
    if (left > 130) { const o = pick(sh.main.filter(o => o.k === "x" && o.nu.kcal <= left * 1.05 && o.nu.kcal >= 40), c, ms); left -= put(o); }
    if (left > 70 && may("fruit")) left -= put(pick(sh.fruit.filter(o => o.nu.kcal <= left + 30), c, ms)); if (left > 90 && may("dairy")) left -= put(pick(sh.dairy.filter(o => o.nu.kcal <= left + 20), c, ms)); return it; }
  if (sl !== "早餐" && !cov.includes("v")) left -= put(pick(sh.veg, c, ms));
  if (!cov.includes("s") && left > 60) { const o = pick(sh.starch.filter(o => o.nu.kcal * .5 <= left), c, ms); if (o) left -= put(o, Math.min(g > 850 ? 3 : 2, o.max, Math.max(.5, Math.round(left / o.nu.kcal * 2) / 2))); }
  if (sl === "早餐" && left > 55) { const r = rnd(["fruit", "dairy"].filter(may)); if (r) left -= put(pick(sh[r].filter(o => o.nu.kcal <= left + 30), c, ms)); }
  if (left > 90 && sl !== "早餐") { const o = !it.some(i => i.o.role === "veg") ? pick(sh.veg, c, ms) : may("fruit") ? pick(sh.fruit, c, ms) : null; left -= put(o); }
  if (left > 90 && may("dairy")) left -= put(pick(sh.dairy.filter(o => o.nu.kcal <= left + 20), c, ms)); if (left > 90 && may("nut")) put(pick(sh.nut, c, ms));
  return it;
}
function recent(d) { const s = new Set(); for (let i = -3; i <= 3; i++) if (i) for (const sl of SLOTS) for (const it of peek(addDays(d, i), sl)) s.add(it.id); return s; }
function context(d) { const c = { used: new Set(), recent: recent(d), n: {}, egg: 0 }; for (const s of SLOTS) for (const i of peek(d, s)) { const o = byId.get(i.id); if (!o) continue; c.used.add(o.id); if (o.k === "f" && CAP[o.role]) c.n[o.role] = (c.n[o.role] || 0) + i.n; if (o.group === "蛋" || o.egg) c.egg = 1; } return c; }
const add3 = (a, its) => { for (const { o, n } of its) { a.k += o.nu.kcal * n; a.p += (o.nu.p || 0) * n; a.na += (o.nu.na || 0) * n; a.fib += (o.nu.fib || 0) * n; if (o.nu.p == null || o.nu.na == null) a.miss++; } return a; };
/* 100 points: calories 35, protein 25, fibre and sodium 15, variety 15, season 10; unknown values are never made up, they cost points */
function score(its, a, t, want, ms, c) {
  const all = its.flat(), dup = all.length - new Set(all.map(i => i.o.cuisine || i.o.ik || i.o.id)).size, off = Math.abs(a.k - want) / want;
  return 35 * Math.max(0, 1 - off * 5) - (a.k > want ? off * 30 : 0) + 25 * Math.min(1, a.p / t.p) + 8 * Math.min(1, a.fib / t.fib) + 7 * Math.max(0, 1 - Math.max(0, a.na - t.na) / t.na * 2) + 15 - dup * 4 - all.filter(i => c.recent.has(i.o.id)).length * 3 + (ms.length ? 10 * Math.min(1, all.filter(i => fresh(i.o, ms).length).length / 3) : 0) - a.miss * 4 - Math.max(0, all.length - 9) * 3 + Math.random() * 3;
}
function plan(d, slots, ways, f, given) {
  given ||= {}; /* best of several hundred random days */
  const t = target(), ms = months(d), have = sum(d); for (const { o, n } of Object.values(given)) for (const k of ["kcal", "p", "na", "fib"]) have[k] -= (o.nu[k] || 0) * n; /* leftovers are counted with their own meal */
  const left = Math.max(250, t.kcal - have.kcal), share = slots.reduce((a, s) => a + SHARE[s], 0), rest = SLOTS.filter(s => !slots.includes(s) && !peek(d, s).length).reduce((a, s) => a + SHARE[s], 0);
  const goal = left * share / (share + rest), sh = slots.map(s => shelves(s, ways[s] || "cook", f)), t2 = { ...t, p: Math.max(10, (t.p - have.p) * share / (share + rest)), fib: t.fib * share, na: Math.max(300, (t.na - have.na) * share / (share + rest)) };
  if (sh.some((x, i) => slots[i] === "點心" && !x.buy ? !x.all.length : !x.main.length && !given[slots[i]])) return null;
  let best = null, bs = -1e9; const c0 = context(d);
  for (let k = 0; k < 420; k++) {
    const c = { used: new Set(c0.used), recent: c0.recent, n: { ...c0.n }, egg: c0.egg };
    const its = slots.map((s, i) => plate(s, goal * SHARE[s] / share, sh[i], c, ms, given[s])), a = add3({ k: 0, p: 0, na: 0, fib: 0, miss: 0 }, its.flat()), v = score(its, a, t2, goal, ms, c0);
    if (its.some(x => x.length) && v > bs) { bs = v; best = its; }
  }
  if (best) for (let k = best.flat().reduce((a, i) => a + i.o.nu.kcal * i.n, 0), i = 0; k < goal * .95 && i < 12; i++) { /* big targets: more of the staple, then of the main */
    const x = best.flat().filter(i => !i.fixed && i.o.nu.kcal * .5 <= goal * 1.04 - k && (i.o.role === "starch" ? i.n < Math.min(3, i.o.max) : i.o.k === "r" && i.o.role === "main" ? i.n < (goal > 2300 ? 3 : 2) : goal > 2300 && i.o.role === "protein" && i.n < Math.min(3, i.o.max))).sort((a, b) => (b.o.role === "starch") - (a.o.role === "starch") || a.n - b.n)[0]; if (!x) break; x.n += .5; k += x.o.nu.kcal * .5;
  }
  return best;
}
function fill(d, slots, ways, given) {
  const need = slots.filter(s => !peek(d, s).length || given?.[s]); if (!need.length) return false;
  const best = plan(d, need, ways, null, given); if (!best) return false;
  best.forEach((its, i) => its.forEach(({ o, n }) => { if (given?.[need[i]]?.o !== o) add(o.id, need[i], d, n); })); return true;
}
/* swap one thing on a plate for another that plays the same part, with a portion that gives about the same calories */
function other(o, n, sl, not, way, f) {
  const wd = parse(day).getDay(), want = o.nu.kcal * n; way ||= wd > 0 && wd < 6 && P().ways[sl] || "cook"; if (o.k === "x") way = "buy"; else if (way === "buy") way = "cook";
  const lead = o.k === "x" || o.role === "main" || o.role === "protein", cook = effMax();
  const a = slotPool(sl, way).filter(x => x.id !== o.id && !not.has(x.id) && (!f || !lead && sl !== "點心" || match(x, f)) && (o.k === "x" ? x.k === "x" : o.k === "f" ? x.k === "f" && x.role === o.role || o.role === "protein" && x.k === "r" && x.role === "main" && x.e <= cook : x.k === "r" && x.role === o.role && x.e <= Math.max(o.e, cook) && [...o.cov].every(c => x.cov.includes(c))));
  const c = a.map(x => { const top = x.k === "f" ? x.max : 2, by = x.k === "x" ? 1 : .5, m = Math.min(top, Math.max(by, Math.round(want / Math.max(1, x.nu.kcal) / by) * by)); return { o: x, n: m, off: Math.abs(x.nu.kcal * m - want) }; }).sort((p, q) => p.off - q.off);
  const near = c.filter(x => x.off <= Math.max(35, want * .15)); return rnd(near.length > 2 ? near : c.slice(0, 5));
}
function nowSlot() { const h = new Date().getHours(); return h < 10 ? "早餐" : h < 14 ? "午餐" : h < 16 ? "點心" : "晚餐"; }
const rules = () => JSON.stringify([day, P().tools, P().avoid, P().no, P().season, L().ban]);
const room = () => Math.max(0, target().kcal - sum(day).kcal);
const picks = () => { const left = room(), cap = F.mode === "one" && F.cap && left >= 150 ? left : 0; return slotPool(F.slot, F.way).filter(o => match(o, F) && (!cap || o.nu.kcal <= cap)); };
function vPick() {
  if (F.res && F.key !== rules()) F.res = null;
  F.slot ||= nowSlot(); const left = room(), n = picks().length, res = (F.res || []).map(i => ({ o: byId.get(i.id), n: i.n })).filter(i => i.o), k = res.reduce((a, i) => a + i.o.nu.kcal * i.n, 0), pr = res.reduce((a, i) => a + (i.o.nu.p || 0) * i.n, 0), hero = res.find(i => i.o.ph)?.o || res[0]?.o;
  return `<header class="head"><div class="wrap"><h1>抽一餐</h1><p class="sub">${dayName(day)}還可以安排 ${r0(left)} 大卡${F.mode === "plate" && peek(day, F.slot).length ? `，${F.slot}已經排了，選了會換掉` : ""}</p></div></header><div class="wrap">
  <div class="spin" id="spin">${hero ? `<button class="dish" data-act="open" data-id="${hero.id}">${pic(hero, `<em>${r0(k)} 大卡</em>`)}</button><div class="plate">${res.map((i, x) => `<div class="line"><button class="grow t" data-act="open" data-id="${i.o.id}"><b>${esc(i.o.name)}</b><span class="sub">${i.o.k === "f" ? esc(i.o.portion.label) : i.o.k === "x" ? esc(i.o.place) : `${i.o.time} 分`}${i.n !== 1 ? ` × ${i.n}` : ""}・${r0(i.o.nu.kcal * i.n)} 大卡</span></button>${F.mode === "plate" ? `<button data-act="pswap" data-n="${x}">換一個</button>` : ""}${res.length > 1 ? `<button data-act="pdel" data-n="${x}" aria-label="拿掉${esc(i.o.name)}">✕</button>` : ""}</div>`).join("")}</div><p class="sub">合計 ${r0(k)} 大卡，蛋白質 ${r0(pr)} g</p>` : `<div class="pic">${F.mode === "plate" ? "幫你配好一整餐" : `有 ${r0(n)} 個選擇`}</div>`}</div>
  <div class="row spin"><button class="btn grow" data-act="spin" ${n ? "" : "disabled"}>${res.length ? "再抽一次" : "抽！"}</button>${res.length ? `<button class="btn dark grow" data-act="take">就吃這${F.mode === "plate" ? "餐" : "個"}</button>` : ""}</div>
  ${hero ? `<p style="text-align:center"><button class="sub" data-act="ban" data-id="${res[0].o.id}">不要再抽到${esc(res[0].o.name)}</button></p>` : ""}
  <section><div class="seg" role="group" aria-label="抽什麼">${chip("f-mode", "plate", F.mode === "plate", "一整餐")}${chip("f-mode", "one", F.mode === "one", "只抽一樣")}</div>
  <h3>哪一餐</h3><div class="chips">${SLOTS.map(s => chip("f-slot", s, F.slot === s, s)).join("")}</div>
  <h3>怎麼吃</h3><div class="chips">${Object.entries(WAYS).map(([k, v]) => chip("f-way", k, F.way === k, v)).join("")}</div>
  <h3>條件</h3><div class="chips wrapr"><button class="chip dark" data-act="filter" data-f="F">篩選${chosen(F).length ? `（${chosen(F).length}）` : ""}</button>${F.mode === "one" && left >= 150 ? chip("f-max", 1, F.cap, "不超過剩餘熱量") : ""}</div>${tags(F, "F")}
  <p class="sub" style="margin-top:12px">符合條件：${r0(n)} 個${F.mode === "plate" && F.slot !== "點心" ? "，條件只套用在主菜" : ""}</p></section></div>`;
}
function spin() {
  const q = picks(); if (!q.length) return; let end;
  if (F.mode === "plate") { const keep = doc(mdoc(day)).days[day]?.[F.slot]; if (keep) doc(mdoc(day)).days[day][F.slot] = []; const p = plan(day, [F.slot], { [F.slot]: F.way }, chosen(F).length ? F : null); if (keep) doc(mdoc(day)).days[day][F.slot] = keep; if (!p) { toast("條件太嚴，配不出一餐"); return; } end = p[0].map(i => ({ id: i.o.id, n: i.n })); }
  else { const was = F.res?.[0]?.id, b = q.length > 1 ? q.filter(o => o.id !== was) : q, e = b.filter(o => o.k === "x" || o.e <= effMax()); end = [{ id: rnd(e.length > 5 && !F.eff.length && Math.random() < .8 ? e : b).id, n: 1 }]; }
  let k = 0; const last = byId.get(end[0].id);
  const step = () => {
    const o = k < 8 ? rnd(q) : last, b = $("#spin"); if (!b) return;
    b.innerHTML = `${pic(o, kc(o))}<b style="display:block;margin-top:8px;font-size:20px">${esc(o.name)}</b>`;
    if (k++ < 8) setTimeout(step, 50 + k * 16); else { F.res = end; F.key = rules(); render(true); }
  };
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) { F.res = end; F.key = rules(); render(true); } else step();
}

/* ---------- finding food ---------- */
const byText = (a, q) => { const w = q.trim().toLowerCase(); if (!w) return a; const v = o => { const n = o.name.toLowerCase(), al = (o.alias || []).map(x => x.toLowerCase()); return (n === w ? 0 : al.includes(w) ? 1 : n.startsWith(w) ? 2 : n.includes(w) ? 3 : al.some(x => x.includes(w)) ? 4 : 6) + (o.k === "f" ? 0 : o.k === "r" ? .3 + o.e * .1 : .5); }; return a.map(o => [v(o), o]).sort((x, y) => x[0] - y[0]).map(x => x[1]); };
function found() {
  let a = base("Q").filter(o => match(o, Q));
  if (Q.sort === "kcal") a.sort((x, y) => x.nu.kcal - y.nu.kcal); else if (Q.sort === "kcald") a.sort((x, y) => y.nu.kcal - x.nu.kcal); else if (Q.sort === "p") a.sort((x, y) => (y.nu.p || 0) / (y.nu.kcal || 1e9) - (x.nu.p || 0) / (x.nu.kcal || 1e9)); else if (Q.sort === "time") a.sort((x, y) => (x.time ?? 9999) - (y.time ?? 9999)); else a = Q.q ? byText(a, Q.q) : byRec(a);
  return a;
}
const listHtml = a => a.slice(0, Q.n).map(card).join("") || `<p>沒有符合的。${chosen(Q).length ? "拿掉一個條件試試。" : "換個關鍵字試試，例如食材名。"}</p>`;
const more = a => a.length > Q.n ? `<p style="text-align:center;padding:20px"><button class="btn plain" data-act="more">再看 40 個</button></p>` : "";
const SHORT = [["eff", "0", "直接吃"], ["time", 15, "15 分內"], ["minp", 20, "高蛋白"], ["is", "season", "當季"], ["is", "cheat", "放縱餐"], ["is", "fav", "收藏"]];
const cntHtml = a => {
  const hid = Q.all ? 0 : ALL.filter(o => !isMine(o) && match(o, Q)).length;
  return `找到 ${a.length.toLocaleString()} 個${hid ? `，另有 ${r0(hid)} 個你不吃或沒有器具做 <button class="link" data-act="showall">也顯示</button>` : Q.all ? ` <button class="link" data-act="showall">藏起我不吃的</button>` : ""}`;
};
function vRecipes() {
  const a = found(), c = chosen(Q).length;
  return `<header class="head"><div class="wrap"><h1>${Q.to ? `挑${Q.to}` : "找食物"}</h1><p class="sub">${D.length} 種單品，${R.length.toLocaleString()} 道料理，${X.length} 種外食</p>
  <div class="find"><input id="q" type="search" value="${esc(Q.q)}" aria-label="找食物" placeholder="水煮蛋、紅蘿蔔、雞胸 泰式"><button class="btn dark" data-act="filter" data-f="Q">篩選${c ? `（${c}）` : ""}</button></div></div></header><div class="wrap">
  <section style="padding-top:14px"><div class="seg" role="group" aria-label="類型">${Object.entries(KIND).map(([k, v]) => chip("q-kind", k, Q.kind === k, v)).join("")}</div>
  ${Q.kind === "f" ? `<div class="chips">${GROUPS.map(g => chip("flip", g, Q.group.includes(g), g, `data-f="Q" data-k="group"`)).join("")}</div>` : ""}
  <div class="chips">${SHORT.filter(([k, v]) => Q.kind !== "x" || (k === "minp" || (k === "is" && v !== "season"))).map(([k, v, t]) => chip("flip", v, ONE[k] ? Q[k] === v : Q[k].includes(v), t, `data-f="Q" data-k="${k}"`)).join("")}<a class="chip" href="#fridge">冰箱有什麼</a></div>${tags(Q, "Q", ([k, v]) => k === "group" && Q.kind === "f" || (Q.kind !== "x" || (k === "minp" || (k === "is" && v !== "season"))) && SHORT.some(s => s[0] === k && s[1] === v))}</section>
  <p class="sub" id="cnt">${cntHtml(a)}</p><div class="grid" id="list" style="margin-top:10px">${listHtml(a)}</div><div id="more">${more(a)}</div></div>`;
}
/* what can I make with what I have; seasonings and aromatics are assumed to be at home */
const HOME = new Set(["garlic", "ginger", "scallion", "chili", "cilantro", "parsley", "lemon_juice", "fresh_herb", "water"]);
let fq = "";
const real = r => r.need ??= uniq(r.ingredients.filter(i => ING[i.k][1] !== "調味料" && !HOME.has(i.k)).map(i => i.k));
function vFridge() {
  const have = L().have || [], set = new Set(have), used = {}; for (const r of R) for (const k of real(r)) used[k] = (used[k] || 0) + 1;
  const keys = Object.keys(used).sort((a, b) => used[b] - used[a]), hit = fq ? keys.filter(k => ING[k][0].toLowerCase().includes(fq.toLowerCase())) : keys.filter(k => !set.has(k)).slice(0, have.length ? 10 : 24);
  const res = have.length ? R.filter(isMine).map(r => { const n = real(r), miss = n.filter(k => !set.has(k)); return { r, miss, got: n.length - miss.length }; }).filter(x => x.got && x.miss.length <= 2).sort((a, b) => a.miss.length - b.miss.length || b.got - a.got || a.r.e - b.r.e || a.r.time - b.r.time).slice(0, 30) : [];
  return `<header class="head"><div class="wrap"><h1>冰箱有什麼</h1><p class="sub">選你有的食材，先看不用再買就能做的。</p></div></header><div class="wrap">
  <section style="padding-top:16px">${have.length ? `<h3>我有</h3><div class="chips wrapr on">${have.map(k => `<button class="chip tag" data-act="have" data-v="${k}">${esc(ING[k]?.[0] || k)} ✕</button>`).join("")}<button data-act="nohave">全部清除</button></div>` : ""}
  <label style="margin-top:12px">加食材<input id="fq" type="search" value="${esc(fq)}" placeholder="雞蛋、豆腐、高麗菜…" autocomplete="off"></label><div class="chips wrapr" id="fkeys" style="margin-top:8px">${hit.slice(0, 24).map(k => chip("have", k, set.has(k), esc(ING[k][0]))).join("") || `<p class="sub">沒有這個食材。</p>`}</div></section>
  ${have.length ? `<section><h2>${res.length ? "可以做" : "還湊不出一道菜，再加幾樣食材"}</h2><p class="sub">調味料、蔥薑蒜當作家裡都有。</p><div class="grid" style="margin-top:12px">${res.map(({ r, miss }) => `<div>${card(r)}<p class="sub ${miss.length ? "" : "good"}">${miss.length ? `還缺：${esc(miss.map(k => ING[k][0].replace(/（.*?）/g, "")).join("、"))}` : "食材都有"}</p></div>`).join("")}</div></section>` : ""}</div>`;
}
let view = { id: null, sv: 1 };
const addRow = (o, slot) => `<p class="sub">加到</p><div class="four">${SLOTS.map(s => `<button class="btn ${s === slot ? "" : "plain"}" data-act="addto" data-v="${s}" aria-label="加到${s}">${s}</button>`).join("")}</div>
  <div class="row" style="margin-top:6px"><button data-act="fav">${L().fav.includes(o.id) ? "★ 已收藏" : "☆ 收藏"}</button><button data-act="ban" data-id="${o.id}">${L().ban.includes(o.id) ? "恢復推薦" : "不要推薦"}</button></div>`;
const credit = o => o.ph ? `<p class="credit">${o.ph.o ? `示意照，照片是「${esc(o.ph.o)}」` : o.ph.s === 2 ? "主要食材的照片" : o.ph.s ? "同類食物示意照" : o.k === "f" ? "照片" : "同名料理照片"}：<a href="${esc(o.ph.u)}" target="_blank" rel="noopener">${esc(o.ph.a || "作者見原始頁")}</a>，${esc(o.ph.l)}，已縮圖</p>` : "";
function sFood(o, n) {
  view = { id: o.id, sv: n || 1 }; const x = view.sv, u = o.nu, slot = Q.to || (o.meal.includes(nowSlot()) ? nowSlot() : o.meal[0]), st = seasonText(o.ik), on = fresh(o, months()).length;
  const use = R.filter(r => isMine(r) && r.ingredients.some(i => i.k === o.ik)).sort((a, b) => a.e - b.e || a.time - b.time).slice(0, 6), f = (v, un, d) => `${d ? r1(v * x) : r0(v * x)} ${un}`;
  full(`<div class="pic hero food">${face(o)}${photo(o, 1)}</div>${credit(o)}
  <div class="in"><h2 style="font-size:30px">${esc(o.name)}</h2><p class="sub">${esc(o.group)}${on ? `・${inTag()}` : ""}</p>
  <div class="row" style="margin-top:10px"><span class="stepper"><button data-act="sv" data-v="-.5" aria-label="減少">−</button><b>${x}</b><button data-act="sv" data-v=".5" aria-label="增加">＋</button></span><b>× ${esc(o.portion.label)}</b><span class="sub">共 ${r0(o.portion.g * x)} g${/ml/.test(o.portion.label) ? "" : "（可食部分）"}</span></div>
  <div class="facts"><div class="k"><b>${f(u.kcal, "")}</b>大卡</div><div><b>${f(u.p, "g", 1)}</b>蛋白質</div><div><b>${f(u.f, "g", 1)}</b>脂肪</div><div><b>${f(u.c, "g", 1)}</b>碳水</div><div><b>${f(u.fib, "g", 1)}</b>纖維</div><div><b>${f(u.na, "mg")}</b>鈉</div></div>
  ${addRow(o, slot)}${o.al.length ? `<p class="sub" style="margin-top:8px">含過敏原：${o.al.join("、")}</p>` : ""}
  <section><h2>怎麼吃</h2><ul class="ways">${o.ways.map((w, i) => `<li><b>${w.w}</b><div>${esc(w.t)}${w.min ? `<br><button class="tbtn" data-act="timer" data-v="${w.min}" data-n="${esc(o.name)}">計時 ${w.min} 分鐘</button>` : ""}</div></li>`).join("")}</ul></section>
  <section>${o.tip ? `<p>${esc(o.tip)}</p>` : ""}<p style="margin-top:8px">保存：${esc(o.store)}</p>${st ? `<p style="margin-top:8px">${st}</p>` : ""}<p class="sub" style="margin-top:8px">一天建議最多 ${o.max} 份。沒有額外加油和糖；營養是估計值。</p></section>
  ${use.length ? `<section><h2>用它做的料理</h2><div class="grid" style="margin-top:12px">${use.map(card).join("")}</div></section>` : ""}</div>`);
}
function sDish(id, sv) {
  const o = byId.get(id); if (!o) return; if (o.k === "f") return sFood(o, sv); view = { id, sv: sv || (o.k === "r" ? o.servings : 1) };
  const x = o.k === "r" ? view.sv / o.servings : 1, u = o.nu, slot = Q.to || (o.meal.includes(nowSlot()) ? nowSlot() : o.meal[0]);
  const f = (v, un) => v == null ? "未標示" : `${r0(v)} ${un}`;
  full(`<div class="pic hero ${o.em && !o.ph ? "food" : ""}">${face(o)}${photo(o, 1)}</div>
  ${credit(o)}
  <div class="in"><h2 style="font-size:30px">${esc(o.name)}</h2>${o.desc ? `<p style="margin-top:6px">${esc(o.desc)}</p>` : ""}<p class="sub">${small(o)}${o.k === "r" ? `・動手 ${o.active} 分・${EFF[o.e]}` : ""}</p>${o.k === "r" && fresh(o, months()).length ? `<p class="sub">用到${inTag()}的${esc(fresh(o, months()).join("、"))}</p>` : ""}
  <div class="facts"><div class="k"><b>${r0(u.kcal)}</b>大卡／份</div><div><b>${f(u.p, "g")}</b>蛋白質</div><div><b>${f(u.f, "g")}</b>脂肪</div><div><b>${f(u.c, "g")}</b>碳水</div><div><b>${f(u.fib, "g")}</b>纖維</div><div><b>${f(u.na, "mg")}</b>鈉</div></div>
  ${addRow(o, slot)}
  ${o.k === "r" ? `<section class="row"><h2 class="grow">食材</h2><span class="stepper"><button data-act="sv" data-v="-1" aria-label="減一份">−</button><b>${view.sv} 份</b><button data-act="sv" data-v="1" aria-label="加一份">＋</button></span></section>
  ${o.al.length ? `<p class="sub">含過敏原：${o.al.join("、")}</p>` : ""}<ul class="ing">${o.ingredients.map(i => `<li><b>${esc(ING[i.k][0])}</b><span>${x === 1 ? `${esc(i.disp || "")}${i.disp && !/\d\s*(g|公克|克|ml)/.test(i.disp) ? `（${r1(i.g)} g）` : ""}` : `${r1(i.g * x)} g`}</span>${i.note ? `<small>${esc(i.note)}</small>` : ""}</li>`).join("")}</ul>
  <section><h2>作法</h2><p class="sub">會用到：${o.tools.map(t => TOOLS[t]).join("、") || "不用電器"}。步驟以 ${o.servings} 份寫的，改份數時請自行調整鍋子大小與時間。</p><ol class="steps">${o.steps.map((s, n) => `<li><div>${esc(s.t)}${s.min ? `<br><button class="tbtn" data-act="timer" data-v="${s.min}" data-n="${n + 1}">計時 ${s.min} 分鐘</button>` : ""}</div></li>`).join("")}</ol></section>
  <section><h2>帶便當</h2><p>${o.bento.ok ? `可以，冷藏最多 ${o.bento.days} 天。${esc(o.bento.reheat)}` : "不適合，現做現吃比較好。"}</p></section>
  ${o.tips ? `<section><h2>訣竅</h2><p>${esc(o.tips)}</p></section>` : ""}${o.swaps?.length ? `<section><h2>替換</h2><ul>${o.swaps.map(s => `<li>${esc(s)}</li>`).join("")}</ul></section>` : ""}<p class="sub" style="margin-top:18px">營養由食材克數計算，是估計值，實際會因品牌與份量不同。</p>`
      : o.k === "x" ? `${o.ingredients?.length ? `<section><h2>食材</h2><ul class="ing">${o.ingredients.map(i => `<li><b>${esc(i.n)}</b><span>${esc(i.g)}</span>${i.note ? `<small>${esc(i.note)}</small>` : ""}</li>`).join("")}</ul></section>` : ""}${o.steps?.length ? `<section><h2>作法</h2><ol class="steps">${o.steps.map((s, n) => `<li><div>${esc(typeof s === "string" ? s : s.t)}${s.min ? `<br><button class="tbtn" data-act="timer" data-v="${s.min}" data-n="${n + 1}">計時 ${s.min} 分鐘</button>` : ""}</div></li>`).join("")}</ol></section>` : ""}${o.tips ? `<section><h2>關鍵竅門</h2><p>${esc(o.tips)}</p></section>` : ""}<section>${o.warn ? `<p class="warn">${o.cheat ? "放縱餐／高熱量料理。" : "熱量偏高，建議換個點法。"}${esc(o.tip)}</p>` : o.tip ? `<p>${esc(o.tip)}</p>` : ""}<p class="sub" style="margin-top:12px">${{ official: "熱量來自官方標示", ref: "熱量來自公開整理的資料", est: "查不到標示，這是依典型份量估算" }[o.conf]}${o.src ? `：<a href="${esc(o.src)}" target="_blank" rel="noopener">來源</a>` : ""}</p></section>` : ""}</div>`);
}

/* ---------- week ---------- */
let week = iso(new Date());
const weekDays = () => Array.from({ length: 7 }, (_, i) => addDays(week, i));
function vWeek() {
  const ds = weekDays(), t = target(), p = P(), shop = shopping(ds);
  return `<header class="head"><div class="wrap"><h1>一週菜單</h1><div class="row datebar"><button data-act="week" data-v="-7" aria-label="前一週">‹</button><b>${dayName(ds[0])}到${dayName(ds[6])}</b><button data-act="week" data-v="7" aria-label="後一週">›</button></div><div class="row" style="margin-top:12px"><button class="btn" data-act="fillweek">幫我排滿一週</button><button class="btn dark" data-act="clearweek">清空</button></div></div></header><div class="wrap">
  <section><details data-k="week" ${openMore.week ? "open" : ""}><summary>排餐設定<span class="sub">${{ easy: "簡單為主", mix: "偶爾花點時間", any: "難易都可以" }[p.effort || "easy"]}${seasonName() ? `，${inTag() === "當季" ? `${seasonName()}當季` : inTag()}優先` : ""}</span></summary><h3>想煮得多簡單</h3><div class="chips">${[["easy", "簡單為主"], ["mix", "偶爾花點時間"], ["any", "都可以"]].map(([k, v]) => chip("effort", k, (p.effort || "easy") === k, v)).join("")}</div><h3 style="margin-top:14px">依照哪個季節</h3>${seasonChips()}<h3 style="margin-top:14px">平日怎麼吃</h3><div class="form" style="margin-top:8px">${SLOTS.slice(0, 3).map(s => `<label>${s}<select data-act="way" data-v="${s}" id="way-${SLOTS.indexOf(s)}">${Object.entries(WAYS).map(([k, v]) => `<option value="${k}" ${p.ways[s] === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>`).join("")}</div>
  <label class="ck"><input type="checkbox" id="left" ${p.left ? "checked" : ""}>晚餐多煮一份，隔天平日中午帶便當</label></details></section>
  ${ds.map(d => { const s = sum(d); return `<div class="day"><div class="row"><h3>${dayName(d)}</h3><span class="right sub">${s.kcal ? `${r0(s.kcal)} / ${r0(t.kcal)} 大卡，蛋白質 ${r0(s.p)} g` : "還沒排"}</span></div><div class="slots">${SLOTS.map(sl => { const m = peek(d, sl), o = byId.get((m.find(i => byId.get(i.id)?.ph) || m[0])?.id); return `<button class="slot" data-act="wslot" data-d="${d}" data-v="${sl}">${o ? pic(o) : `<div class="pic" style="background:none;color:var(--tomato)">＋</div>`}<span>${o ? esc(nameList(m)) : sl}</span></button>`; }).join("")}</div></div>`; }).join("")}
  <section id="shop"><div class="row"><h2 class="grow">購物清單</h2>${shop.length ? `<button class="btn plain" data-act="copyshop">複製</button>` : ""}</div>
  ${shop.length ? shop.map(([c, a]) => `<h3 style="margin-top:16px">${c}${c === "調味料" ? `<span class="sub">（家裡有就不用買）</span>` : ""}</h3>${a.map(i => `<label class="ck"><input type="checkbox" data-act="got" data-v="${ds[0]}|${i.k}" ${L().got[ds[0] + "|" + i.k] ? "checked" : ""}><span class="grow">${esc(i.zh)}</span><span class="sub">${i.q}</span></label>`).join("")}`).join("") : `<p class="sub">排了單品或自己煮的菜，這裡就會自動加總要買的東西。</p>`}</section></div>`;
}
function shopping(ds) {
  const g = {};
  for (const d of ds) for (const sl of SLOTS) for (const it of peek(d, sl)) {
    const o = byId.get(it.id); if (o?.k === "f") { g[o.ik] = (g[o.ik] || 0) + o.portion.g * it.n; continue; } if (o?.k !== "r") continue;
    for (const i of o.ingredients) if (i.k !== "water") g[i.k] = (g[i.k] || 0) + i.g * it.n / o.servings;
  }
  const by = {};
  for (const k in g) { const [zh, c, , ug, un] = ING[k], w = g[k], m = ug && un && !/匙|杯/.test(un) ? w / ug : 0; (by[c] ||= []).push({ k, zh, q: `${w < 10 ? r1(w) : r0(Math.ceil(w / 5) * 5)} g${m >= .4 ? `，約 ${Math.ceil(m * 2) / 2} ${un}` : ""}` }); }
  return ["肉類", "海鮮", "蛋豆奶", "蔬菜", "水果", "主食", "罐頭乾貨", "堅果種子", "調味料"].filter(c => by[c]).map(c => [c, by[c].sort((a, b) => a.zh.localeCompare(b.zh, "zh-Hant"))]);
}
function fillWeek() {
  const p = P(), ds = weekDays(); let n = 0;
  ds.forEach((d, i) => {
    const wd = parse(d).getDay(), work = wd > 0 && wd < 6, prev = i ? peek(ds[i - 1], "晚餐").map(x => byId.get(x.id)).find(o => o?.k === "r" && o.role === "main" && o.bento.ok && o.meal.includes("午餐") && isMine(o)) : null; let given;
    if (work && p.left && p.ways.午餐 === "bento" && prev && !peek(d, "午餐").length) { add(prev.id, "午餐", d, 1, 1); given = { 午餐: { o: prev, n: 1 } }; n++; }
    n += fill(d, SLOTS, work ? p.ways : { 早餐: "cook", 午餐: "cook", 晚餐: "cook" }, given);
  });
  toast(n ? "排好了，不喜歡的點進去換掉" : "已經排滿了，或條件太嚴找不到菜"); render();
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
  const W = 640, H = 220, xs = w.map(a => +parse(a[0])), ys = w.map(a => a[1]), lo = Math.min(...ys, g || 1e9) - .5, hi = Math.max(...ys, g || -1e9) + .5, X0 = 44, x = v => X0 + (v - xs[0]) / (xs.at(-1) - xs[0]) * (W - X0 - 60), y = v => 14 + (hi - v) / (hi - lo) * (H - 44);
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
const VIEWS = { today: vToday, pick: vPick, recipes: vRecipes, week: vWeek, me: vMe, season: vSeason, fridge: vFridge }, UNDER = { season: "recipes", fridge: "recipes" }; let cur = "today";
/* after a redraw, put the keyboard back on the same control */
const at = () => { const a = document.activeElement; if (!a || a === document.body) return ""; if (a.id && a !== sheet) return "#" + a.id; return a.dataset?.act ? [...a.attributes].filter(x => x.name.startsWith("data-")).map(x => `[${x.name}="${CSS.escape(x.value)}"]`).join("") : ""; };
const back = (sel, box) => { if (sel && !box.contains(document.activeElement)) box.querySelector(sel)?.focus({ preventScroll: true }); };
function render(keep) {
  const y = scrollY, f = at(); app.innerHTML = VIEWS[cur](); if (!sheet.open) back(f, app);
  document.querySelectorAll("#nav a").forEach(a => a.hash === "#" + (UNDER[cur] || cur) ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  scrollTo(0, keep === false ? 0 : y);
}
function route() { const h = location.hash.slice(1) || "today"; if (VIEWS[h]) { const ch = h !== cur; cur = h; if (ch && h === "week" && (day < week || day > addDays(week, 6))) week = day; if (h !== "recipes") { if (Q.to) wipe(Q); Q.to = null; } if (sheet.open) sheet.close(); render(ch ? false : true); } }
const go = h => { if (location.hash === "#" + h) route(); else location.hash = h; };
function show(html, cls) { const y = sheet.open && sheet.className === cls ? sheet.scrollTop : 0, f = sheet.open ? at() : ""; document.body.append(timerBox); sheet.className = cls; sheet.innerHTML = `<button class="close" data-act="close" aria-label="關閉">✕</button>${cls ? `<div class="in">${html}</div>` : html}`; if (!sheet.open) sheet.showModal(); back(f, sheet); sheet.scrollTop = y; }
const half = (h, more = "") => show(h, ("half " + more).trim()), full = h => show(h, "");
sheet.addEventListener("click", e => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener("close", () => render());

const timers = []; let ac;
function beep() { try { [0, .35, .7].forEach(t => { const o = ac.createOscillator(), g = ac.createGain(); o.connect(g).connect(ac.destination); o.frequency.value = 880; g.gain.value = .2; o.start(ac.currentTime + t); o.stop(ac.currentTime + t + .2); }); navigator.vibrate?.([300, 150, 300]); } catch { } }
function drawTimers() {
  const txt = timers.map(t => { const s = Math.ceil((t.end - Date.now()) / 1000); if (s <= 0 && !t.rang) { t.rang = 1; beep(); } return `${t.name} ${s > 0 ? `${Math.floor(s / 60)}:${pad(s % 60)}` : "時間到"} ✕`; });
  while (timerBox.children.length > timers.length) timerBox.lastChild.remove();
  txt.forEach((x, i) => { let b = timerBox.children[i]; if (!b) { b = document.createElement("button"); b.dataset.act = "stop"; b.dataset.n = i; timerBox.append(b); } b.className = "tm" + (timers[i].rang ? " ring" : ""); if (b.textContent !== x) b.textContent = x; });
  const host = sheet.open ? sheet : document.body; if (timerBox.parentNode !== host) host.append(timerBox);
}
setInterval(drawTimers, 500);

const addAll = (its, sl) => { const ok = its.filter(i => byId.has(i.id) && isMine(byId.get(i.id))); for (const i of ok) add(i.id, sl, day, i.n); const no = its.filter(i => !ok.includes(i)); if (no.length) toast(`沒加入你不吃或不能做的：${nameList(no)}`); sSlot(sl); };
const toggle = (a, v) => a.includes(v) ? a.filter(x => x !== v) : [...a, v];
const ACT = {
  reload: () => location.reload(), close: () => sheet.close(), open: e => sDish(e.dataset.id), slot: e => sSlot(e.dataset.v), custom: e => sCustom(e.dataset.v),
  wslot: e => { day = e.dataset.d; render(); sSlot(e.dataset.v); },
  week: e => { week = addDays(week, +e.dataset.v); render(); }, day: e => { day = addDays(day, +e.dataset.v); render(); }, today: () => { day = iso(new Date()); render(); },
  fillday: () => { const wd = parse(day).getDay(); toast(fill(day, SLOTS, wd > 0 && wd < 6 ? P().ways : {}) ? "排好了，點進去可以換" : "已經排滿了，或條件太嚴找不到菜"); render(); },
  clearday: () => { const o = snap([day], SLOTS); doc(mdoc(day)).days[day] = {}; save(mdoc(day)); render(); undo(o); },
  fillweek: fillWeek, clearweek: () => { const o = snap(weekDays(), SLOTS); for (const d of weekDays()) { doc(mdoc(d)).days[d] = {}; save(mdoc(d)); } render(); undo(o); },
  undo: () => { let kept = 0; for (const [d, sl, was, then] of undo.o || []) { if (JSON.stringify(peek(d, sl)) !== then) { kept++; continue; } (doc(mdoc(d)).days[d] ||= {})[sl] = JSON.parse(was); save(mdoc(d)); } undo.o = null; $("#undo")?.remove(); if (kept) toast("後來改過的那幾餐沒有動"); render(); },
  amt: e => { const m = meals(day, e.dataset.s), i = m[e.dataset.n]; i.n = Math.max(.5, i.n + +e.dataset.v); save(mdoc(day)); sSlot(e.dataset.s); },
  eat: e => { meals(day, e.dataset.s)[e.dataset.n].e = e.checked ? 1 : 0; save(mdoc(day)); },
  del: e => { meals(day, e.dataset.s).splice(e.dataset.n, 1); save(mdoc(day)); sSlot(e.dataset.s); },
  gofind: e => { const v = e.dataset.v; go("recipes"); setTimeout(() => { Object.assign(Q, blankQ(), { to: v, meal: [v], n: 40 }); render(false); }, 30); },
  qadd: e => { add(e.dataset.id, e.dataset.v); toast(`加了${byId.get(e.dataset.id).name}`); sSlot(e.dataset.v); }, fillslot: e => { const s = e.dataset.v, wd = parse(day).getDay(); if (!fill(day, [s], wd > 0 && wd < 6 ? P().ways : {})) toast("條件太嚴，配不出來"); sSlot(s); },
  swap: e => { const { s, n } = e.dataset, m = meals(day, s), o = byId.get(m[n].id), x = other(o, m[n].n, s, new Set(SLOTS.flatMap(q => peek(day, q)).map(i => i.id))); if (!x) return toast("找不到差不多的可以換"); m[n] = { id: x.o.id, n: x.n, e: 0 }; save(mdoc(day)); sSlot(s); },
  same: e => addAll(peek(addDays(day, -1), e.dataset.v), e.dataset.v), savecombo: e => { (L().combos ||= []).unshift({ items: peek(day, e.dataset.v).map(i => ({ id: i.id, n: i.n })) }); L().combos.length = Math.min(12, L().combos.length); save("lists"); toast("存好了，之後一鍵加入"); sSlot(e.dataset.v); },
  addcombo: e => addAll(L().combos[e.dataset.n].items, e.dataset.v), delcombo: e => { L().combos.splice(e.dataset.n, 1); save("lists"); sSlot(e.dataset.v); },
  filter: e => sFilter(e.dataset.f), flip: e => { flip(reset(e.dataset.f), e.dataset.k, e.dataset.v); e.dataset.s ? sFilter() : render(); }, wipe: e => { wipe(reset(e.dataset.f)); e.dataset.s ? sFilter() : render(); }, sort: e => { Q.sort = e.dataset.v; sFilter(); },
  season: e => { P().season = e.dataset.v; save("profile"); F.res = null; sheet.open ? sFilter() : render(); }, effort: e => { P().effort = e.dataset.v; save("profile"); render(); }, showall: () => { Q.all = !Q.all; render(); },
  have: e => { L().have = toggle(L().have || [], e.dataset.v); fq = ""; save("lists"); render(); }, nohave: () => { L().have = []; save("lists"); render(); },
  addc: e => { add(e.dataset.id, e.dataset.v); sheet.close(); }, delc: e => { const c = L().custom.find(c => c.id === e.dataset.id); if (c) c.gone = 1; save("lists"); e.closest(".row").remove(); },
  spin, take: () => { if (F.key !== rules()) return render(); const swap = F.mode === "plate" && peek(day, F.slot).length, old = snap([day], [F.slot]); if (swap) meals(day, F.slot).length = 0; for (const i of F.res) add(i.id, F.slot, day, i.n); toast(`${swap ? "換成" : "加到"}${dayName(day)}${F.slot}`); F.res = null; go("today"); if (swap) undo(old, "已換掉原本的，按這裡復原"); },
  ban: e => { const id = e.dataset.id; L().ban = toggle(L().ban, id); save("lists"); toast(L().ban.includes(id) ? "之後不會推薦這道" : "已恢復"); if (F.res?.some(i => i.id === id)) F.res = null; sheet.open ? sDish(id, view.sv) : render(); },
  "f-slot": e => { F.slot = e.dataset.v; F.res = null; render(); }, "f-way": e => { F.way = e.dataset.v; F.res = null; render(); }, "f-max": () => { F.cap = !F.cap; render(); }, "f-mode": e => { F.mode = e.dataset.v; F.res = null; render(); },
  pswap: e => { const i = F.res[e.dataset.n], o = byId.get(i.id), x = other(o, i.n, F.slot, new Set(F.res.map(r => r.id)), F.way === "any" ? "cook" : F.way, F); if (!x) return toast("找不到差不多的可以換"); F.res[e.dataset.n] = { id: x.o.id, n: x.n }; render(); }, pdel: e => { F.res.splice(e.dataset.n, 1); render(); },
  "q-kind": e => { Q.kind = e.dataset.v; for (const k in FACET) if (FACET[k].k && Q.kind && FACET[k].k !== Q.kind) Q[k] = []; Q.n = 40; render(); }, more: () => { Q.n += 40; render(); },
  addto: e => { add(view.id, e.dataset.v, day, byId.get(view.id).k === "f" ? view.sv : 1); toast(`加到${dayName(day)}${e.dataset.v}`); const to = Q.to; sheet.close(); if (to) go("today"); }, fav: () => { L().fav = toggle(L().fav, view.id); save("lists"); sDish(view.id, view.sv); }, sv: e => sDish(view.id, Math.min(12, Math.max(Math.abs(e.dataset.v), view.sv + +e.dataset.v))),
  timer: e => { ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); timers.push({ name: /^\d+$/.test(e.dataset.n) ? `步驟 ${e.dataset.n}` : e.dataset.n, end: Date.now() + e.dataset.v * 60000 }); drawTimers(); }, stop: e => { timers.splice(e.dataset.n, 1); drawTimers(); },
  got: e => { const g = L().got; e.checked ? g[e.dataset.v] = 1 : delete g[e.dataset.v]; save("lists"); },
  copyshop: () => copy(shopping(weekDays()).map(([c, a]) => `【${c}】\n` + a.map(i => `□ ${i.zh} ${i.q}`).join("\n")).join("\n\n"), "購物清單已複製"),
  "m-tool": e => { P().tools = toggle(P().tools, e.dataset.v); save("profile"); render(); }, "m-no": e => { P().no = toggle(P().no, e.dataset.v); save("profile"); render(); }, "m-av": e => { P().avoid = toggle(P().avoid, e.dataset.v); save("profile"); render(); },
  export: () => copy(JSON.stringify(S.docs), "備份已複製，貼到記事本存起來"), import: () => half(`<h2>貼上備份</h2><p class="sub">會覆蓋目前的資料。</p><form id="iform"><label>備份內容<input id="itext" required></label><button class="btn" style="margin-top:12px">還原</button></form>`)
};
const snap = (ds, sls) => ds.flatMap(d => sls.map(sl => [d, sl, JSON.stringify(peek(d, sl))]));
function undo(o, t = "已清空，按這裡復原") { undo.o = o.map(([d, sl, was]) => [d, sl, was, JSON.stringify(peek(d, sl))]); $("#undo")?.remove(); const b = document.createElement("button"); b.id = "undo"; b.className = "tm"; b.dataset.act = "undo"; b.textContent = t; document.body.append(b); setTimeout(() => b.remove(), 7000); }
async function copy(t, msg) { try { await navigator.clipboard.writeText(t); toast(msg); } catch { half(`<h2>請手動複製</h2><textarea style="width:100%;height:50vh" readonly>${esc(t)}</textarea>`); } }
document.addEventListener("click", e => { const b = e.target.closest("[data-act]"); if (b && !/^(INPUT|SELECT)$/.test(b.tagName)) ACT[b.dataset.act]?.(b); });
document.addEventListener("change", e => {
  const t = e.target, a = t.dataset.act;
  if (a === "prof") { const v = t.value; if (v === "") delete P()[t.dataset.v]; else if (!t.checkValidity()) return toast("這個數字不太對，請再看一次"); else P()[t.dataset.v] = t.dataset.v === "sex" ? v : +v; if (t.dataset.v === "w" && +v) L().weights[iso(new Date())] ??= +v, save("lists"); save("profile"); const id = t.id; setTimeout(() => { const f = document.activeElement?.id; render(); $("#" + (f || id))?.focus({ preventScroll: true }); }, 0); }
  else if (t.id === "p-preg") { P().preg = t.checked; save("profile"); render(); } else if (t.id === "left") { P().left = t.checked; save("profile"); }
  else if (a === "way") { P().ways[t.dataset.v] = t.value; save("profile"); }
  else if (a) ACT[a]?.(t);
});
const wait = f => { clearTimeout(render.t); render.t = setTimeout(f, 140); };
document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "q") { Q.q = t.value; Q.n = 40; wait(() => { if (!$("#cnt")) return; const a = found(); $("#cnt").innerHTML = cntHtml(a); $("#list").innerHTML = listHtml(a); $("#more").innerHTML = more(a); }); }
  if (t.id === "sq") wait(() => { const r = $("#sres"); if (r) r.innerHTML = t.value.trim() ? quick(t.value).map(o => line(o, t.dataset.v)).join("") || `<p class="sub" style="padding:10px 0">找不到「${esc(t.value)}」，可以按下面的「輸入熱量」自己填。</p>` : ""; });
  if (t.id === "fq") {
    fq = t.value;
    wait(() => {
      const box = $("#fkeys"); if (!box) return;
      const have = L().have || [], set = new Set(have), used = {};
      for (const r of R) for (const k of real(r)) used[k] = (used[k] || 0) + 1;
      const keys = Object.keys(used).sort((a, b) => used[b] - used[a]);
      const hit = fq ? keys.filter(k => ING[k][0].toLowerCase().includes(fq.toLowerCase())) : keys.filter(k => !set.has(k)).slice(0, have.length ? 10 : 24);
      box.innerHTML = hit.slice(0, 24).map(k => chip("have", k, set.has(k), esc(ING[k][0]))).join("") || `<p class="sub">沒有這個食材。</p>`;
    });
  }
});
document.addEventListener("toggle", e => { if (e.target.matches?.("details[data-k]")) openMore[e.target.dataset.k] = e.target.open; }, true);
document.addEventListener("submit", e => {
  e.preventDefault(); const v = id => $("#" + id).value === "" ? null : +$("#" + id).value;
  if (e.target.id === "cform") { const c = { id: "u" + Date.now().toString(36), k: "u", name: $("#cname").value.trim(), meal: SLOTS, nu: { kcal: v("ckcal"), p: v("cp"), f: v("cf"), c: v("cc") } }; L().custom.unshift(c); byId.set(c.id, c); save("lists"); add(c.id, e.target.dataset.v); sheet.close(); }
  if (e.target.id === "wform") { L().weights[iso(new Date())] = v("wt"); P().w = v("wt"); save("lists"); save("profile"); toast("記下來了"); render(); }
  if (e.target.id === "iform") try {
    const d = JSON.parse($("#itext").value);
    if (!d || typeof d !== "object" || !d.profile?.v || !d.lists?.v) throw 0;
    const entries = Object.entries(d).filter(([k]) => k === "profile" || k === "lists" || /^m-\d{4}-\d{2}$/.test(k));
    if (entries.some(([, v]) => !v || typeof v !== "object" || !v.v || typeof v.v !== "object")) throw 0;
    for (const k of Object.keys(S.docs)) { delete S.docs[k]; try { localStorage.removeItem(LS + k); } catch { } }
    for (const [n, val] of entries) {
      S.docs[n] = { u: val.u || 0, v: blank[n] ? { ...blank[n](), ...val.v } : { days: {}, ...val.v } };
      save(n);
    }
    boot2(); sheet.close(); toast("已還原");
  } catch { toast("這不是有效的備份內容"); }
});
addEventListener("hashchange", route);
let opened = iso(new Date()); /* an app left open overnight moves on to the new day */
document.addEventListener("visibilitychange", () => { const t = iso(new Date()); if (document.visibilityState !== "visible" || t === opened || sheet.open) return; if (day === opened) day = t; if (week === opened) week = t; opened = t; render(); });
document.addEventListener("claude:export", e => { if (cur === "recipes") e.detail.setRows("#list", found().map(o => ({ 菜名: o.name, 類別: o.group || o.cuisine || o.place, 大卡: o.nu.kcal, "蛋白質 g": o.nu.p ?? "未標示" }))); });
function boot2() { for (const [k, v] of byId) if (v.k === "u") byId.delete(k); for (const c of L().custom || []) byId.set(c.id, c); }
(async () => {
  loadLocal();
  try {
    const get = u => fetch(u).then(r => { if (!r.ok) throw r.status; return r.json(); });
    [R, X, D, ING] = await Promise.all([get("data/recipes.json"), get("data/eatout.json"), get("data/foods.json"), get("data/ingredients.json")]);
  } catch { $("#loading").textContent = "食譜載入失敗，請檢查網路後重新整理。"; return; }
  R.forEach(o => { o.k = "r"; o.find = [o.name, o.en, o.cuisine, ...o.tags || [], ...o.ingredients.map(i => ING[i.k][0])].join(" ").toLowerCase(); });
  R.forEach(o => { const at = i => i.g / o.servings; o.main = o.ingredients.filter(i => at(i) >= 40 && /蔬菜|水果|主食|海鮮|蛋豆奶/.test(ING[i.k][1])).map(i => i.k); o.egg = o.ingredients.some(i => i.k === "egg" && at(i) >= 80); });
  D.forEach(o => { o.k = "f"; o.find = [o.name, o.en, o.group, ...o.alias, ...o.ways.map(w => w.w + o.name), ING[o.ik][0]].join(" ").toLowerCase(); });
  X.forEach(o => { o.k = "x"; o.e = 0; o.find = [o.name, o.place].join(" ").toLowerCase(); });
  ALL = [...D, ...R, ...X]; ALL.forEach(o => byId.set(o.id, o)); boot2();
  const h = location.hash.slice(1); if (VIEWS[h]) cur = h; render(false); connect();
  if ("serviceWorker" in navigator && !window.claude && isSecureContext && !/^(localhost|127\.)/.test(location.hostname)) { const sw = navigator.serviceWorker, had = sw.controller; let rel = false; const goRel = () => { if (rel || sheet.open || timers.length) return; rel = true; location.reload(); }; sw.register("sw.js", { updateViaCache: "none" }).then(r => { r.update().catch(() => { }); document.addEventListener("visibilitychange", () => { if (!document.hidden) r.update().catch(() => { }); }); }).catch(() => { }); if (had) sw.addEventListener("controllerchange", goRel); }
})();
