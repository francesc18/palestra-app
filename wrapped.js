// SpinGym Wrapped: il riepilogo dell'anno a schermate, come le storie (tocca a destra per andare avanti,
// a sinistra per tornare indietro). Alla fine una card da salvare come immagine o condividere.
// Riceve da app.js gli strumenti che servono (ctx), così non duplica nulla.

const GIORNI = ["", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const BG = [
  ["#0B7A86", "#063B42"],
  ["#7A4FD6", "#2E1A66"],
  ["#D9482B", "#5C1A0E"],
  ["#2F6FDB", "#10285C"],
  ["#23864B", "#0B3A1F"],
  ["#C23378", "#4F0F2F"],
  ["#B87400", "#4A2E00"],
  ["#14919E", "#10282C"],
];
const nf = (n, d = 0) => Number(n).toLocaleString("it-IT", { maximumFractionDigits: d, minimumFractionDigits: 0 });

/* ------------------------------------------------------------------ calcolo */
async function loadYear(ctx, year) {
  const { sb, fetchAllRows } = ctx;
  const from = new Date(year, 0, 1).toISOString(), to = new Date(year + 1, 0, 1).toISOString();
  const workouts = [];
  for (let off = 0; ; off += 1000) {
    const { data, error } = await sb.from("workouts").select("*").gte("started_at", from).lt("started_at", to).order("started_at").range(off, off + 999);
    if (error) throw error;
    workouts.push(...data);
    if (data.length < 1000) break;
  }
  const ids = new Set(workouts.map((w) => w.id));
  const sets = (await fetchAllRows("workout_sets")).filter((s) => ids.has(s.workout_id));
  return { workouts, sets };
}

function computeStats(ctx, year, workouts, sets) {
  const { isTime, mondayOf, state } = ctx;
  const t = { year, n: workouts.length };
  if (!t.n) return t;
  const startOf = Object.fromEntries(workouts.map((w) => [w.id, new Date(w.started_at)]));
  // tempo: solo allenamenti chiusi con una durata credibile (5 min – 4 ore)
  const mins = workouts
    .filter((w) => w.finished_at)
    .map((w) => (new Date(w.finished_at) - new Date(w.started_at)) / 60000)
    .filter((m) => m >= 5 && m <= 240);
  t.hours = mins.reduce((a, b) => a + b, 0) / 60;
  t.avgMin = mins.length ? Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) : 0;
  t.first = new Date(workouts[0].started_at);
  // settimane attive e serie più lunga di settimane consecutive
  const wk = [...new Set(workouts.map((w) => mondayOf(w.started_at).getTime()))].sort((a, b) => a - b);
  t.weeks = wk.length;
  let best = 1, cur = 1;
  for (let i = 1; i < wk.length; i++) {
    cur = Math.round((wk[i] - wk[i - 1]) / (7 * 86400000)) === 1 ? cur + 1 : 1;
    best = Math.max(best, cur);
  }
  t.streak = wk.length ? best : 0;
  // giorno e mese preferiti
  const byDay = {}, byMonth = {};
  workouts.forEach((w) => {
    const d = new Date(w.started_at);
    const k = d.getDay() || 7;
    byDay[k] = (byDay[k] || 0) + 1;
    byMonth[d.getMonth()] = (byMonth[d.getMonth()] || 0) + 1;
  });
  const topDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
  t.day = { name: GIORNI[topDay[0]], n: topDay[1] };
  const topMonth = Object.entries(byMonth).sort((a, b) => b[1] - a[1])[0];
  t.month = { name: MESI[topMonth[0]], n: topMonth[1] };
  // serie, volume, plank
  t.sets = sets.length;
  t.volume = 0;
  t.plankSec = 0;
  const perEx = {};
  sets.forEach((s) => {
    if (isTime(s.exercise_id)) t.plankSec += Number(s.reps) || 0;
    else t.volume += Number(s.weight) * Number(s.reps);
    const e = (perEx[s.exercise_id || s.exercise_name] ||= { id: s.exercise_id, name: s.exercise_name, n: 0, max: 0, maxReps: 0 });
    e.n++;
    if (!isTime(s.exercise_id) && Number(s.weight) > e.max) { e.max = Number(s.weight); e.maxReps = s.reps; }
  });
  const exs = Object.values(perEx);
  t.top = exs.sort((a, b) => b.n - a.n).slice(0, 3);
  t.exCount = exs.length;
  const heavy = [...exs].sort((a, b) => b.max - a.max)[0];
  t.heavy = heavy && heavy.max > 0 ? heavy : null;
  // record battuti: ogni volta che un carico supera il massimo fatto prima su quell'esercizio
  const ordered = [...sets].filter((s) => !isTime(s.exercise_id) && Number(s.weight) > 0).sort((a, b) => startOf[a.workout_id] - startOf[b.workout_id]);
  const bestW = {}, seen = {};
  t.records = 0;
  ordered.forEach((s) => {
    const k = s.exercise_id || s.exercise_name, w = Number(s.weight);
    if (seen[k] && seen[k] !== s.workout_id && w > bestW[k]) t.records++;
    if (!seen[k]) seen[k] = s.workout_id;
    if (!(bestW[k] >= w)) bestW[k] = w;
  });
  // la progressione più grande dalla scheda: dalla prima all'ultima settimana registrata
  let prog = null;
  (state.routines || []).forEach((r) =>
    r.items.forEach((it) => {
      if (isTime(it.exercise_id)) return;
      const weeks = Object.keys(it.weeks || {}).map(Number).sort((a, b) => a - b);
      if (weeks.length < 2) return;
      const mx = (w) => Math.max(0, ...(it.weeks[w] || []).filter(Boolean).map((s) => Number(s.weight) || 0));
      const a = mx(weeks[0]), b = mx(weeks[weeks.length - 1]);
      if (a > 0 && b > a) {
        const pct = (b - a) / a;
        if (!prog || pct > prog.pct) prog = { id: it.exercise_id, name: ctx.exName(it.exercise_id), from: a, to: b, pct, w1: weeks[0], w2: weeks[weeks.length - 1] };
      }
    })
  );
  t.prog = prog;
  t.schedaWeeks = Math.max(0, ...(state.routines || []).map((r) => (r.current_week || 1) - 1));
  return t;
}

/* ------------------------------------------------------------------ schermate */
function slides(ctx, t) {
  const { spinguino, esc, exImg } = ctx;
  const kg = (v) => nf(v, 1);
  const big = (v, d = 0, suffix = "") => `<b class="wr-big" data-count="${v}" data-dec="${d}">0</b>${suffix ? `<span class="wr-unit">${suffix}</span>` : ""}`;
  const S = [];
  S.push(`<small class="wr-k">SpinGym Wrapped</small>
    <h1 class="wr-title">Il tuo ${t.year}<br>in palestra</h1>
    <div class="wr-pg">${spinguino("wave")}</div>
    <p class="wr-p">Spinguino ha tenuto il conto di tutto. Tocca per scoprirlo.</p>`);
  if (!t.n) {
    S.push(`<h1 class="wr-title">Ancora nessun allenamento nel ${t.year}</h1><div class="wr-pg">${spinguino("sleep")}</div><p class="wr-p">Il prossimo Wrapped lo riempiamo insieme. Spingiamo!</p>`);
    return S;
  }
  S.push(`<small class="wr-k">Ti sei allenato</small>${big(t.n)}<p class="wr-h">${t.n === 1 ? "volta" : "volte"}</p>
    <p class="wr-p">in <b>${t.weeks}</b> ${t.weeks === 1 ? "settimana" : "settimane"} diverse, dal ${t.first.getDate()} ${MESI[t.first.getMonth()]}.
    ${t.hours >= 1 ? `<br>In tutto circa <b>${nf(t.hours)} ore</b> di allenamento${t.avgMin ? `, ${t.avgMin} minuti a seduta` : ""}.` : ""}</p>`);
  const ele = t.volume / 5000;
  S.push(`<small class="wr-k">Hai sollevato</small>${big(Math.round(t.volume), 0, "kg")}
    <p class="wr-p">${ele >= 1 ? `È come alzare <b>${nf(ele, ele < 10 ? 1 : 0)} ${ele < 1.5 ? "elefante" : "elefanti"}</b> 🐘` : `È come alzare <b>${nf(t.volume / 1300, 1)} automobili</b> 🚗`}<br>in <b>${nf(t.sets)}</b> serie e ${t.exCount} esercizi diversi.</p>`);
  if (t.top.length) {
    const f = t.top[0];
    S.push(`<small class="wr-k">Il tuo esercizio preferito</small>
      ${exImg(f.id) ? `<img class="wr-img" src="${esc(exImg(f.id))}" alt="">` : ""}
      <h2 class="wr-name">${esc(f.name)}</h2><p class="wr-p"><b>${f.n}</b> serie quest'anno</p>
      ${t.top.length > 1 ? `<ol class="wr-list">${t.top.slice(1).map((x, i) => `<li><span>${i + 2}</span>${esc(x.name)} <em>${x.n} serie</em></li>`).join("")}</ol>` : ""}`);
  }
  if (t.heavy)
    S.push(`<small class="wr-k">Il carico più pesante</small>${big(t.heavy.max, 1, "kg")}
      <h2 class="wr-name">${esc(t.heavy.name)}</h2><div class="wr-pg sm">${spinguino("lift")}</div>`);
  if (t.prog)
    S.push(`<small class="wr-k">La tua crescita più grande</small>
      <h2 class="wr-name">${esc(t.prog.name)}</h2>
      <div class="wr-prog"><span>${kg(t.prog.from)}<small>kg · sett. ${t.prog.w1}</small></span><i>→</i><span>${kg(t.prog.to)}<small>kg · sett. ${t.prog.w2}</small></span></div>
      <p class="wr-h">+${Math.round(t.prog.pct * 100)}%</p>
      ${t.records ? `<p class="wr-p">E hai battuto un tuo record <b>${t.records} ${t.records === 1 ? "volta" : "volte"}</b>.</p>` : ""}`);
  S.push(`<small class="wr-k">Sei un tipo da</small><h1 class="wr-title">${t.day.name}</h1>
    <p class="wr-p">Il giorno in cui ti sei allenato di più: <b>${t.day.n}</b> ${t.day.n === 1 ? "volta" : "volte"}.<br>
    Il mese più carico: <b>${t.month.name}</b>, con ${t.month.n} allenamenti.</p>
    <p class="wr-p">${t.streak > 1 ? `La tua serie migliore: <b>${t.streak} settimane di fila</b> senza saltarne una.` : "Il prossimo obiettivo: tante settimane di fila!"}</p>`);
  if (t.plankSec >= 60)
    S.push(`<small class="wr-k">In plank sei rimasto</small>${big(Math.round(t.plankSec / 60), 0, "minuti")}
      <p class="wr-p">Addome d'acciaio. Spinguino approva. 🐧</p>`);
  S.push(`<small class="wr-k">Il tuo ${t.year}</small>
    <div class="wr-card" id="wr-card">
      <div class="wr-pg sm">${spinguino("cheer")}</div>
      <div class="wr-grid">
        <div><b>${t.n}</b><small>allenamenti</small></div>
        <div><b>${nf(Math.round(t.volume / 1000))}<em>t</em></b><small>sollevate</small></div>
        <div><b>${nf(t.sets)}</b><small>serie</small></div>
        <div><b>${t.weeks}</b><small>settimane</small></div>
        ${t.top[0] ? `<div class="w2"><b class="s">${esc(t.top[0].name)}</b><small>esercizio preferito</small></div>` : ""}
        ${t.heavy ? `<div class="w2"><b class="s">${esc(t.heavy.name)} · ${kg(t.heavy.max)} kg</b><small>carico più pesante</small></div>` : ""}
      </div>
      <p class="wr-brand">Spin<span>Gym</span> · Spingiamo. Insieme.</p>
    </div>
    <div class="wr-actions">
      <button data-wr="save">Salva immagine</button>
      ${navigator.share ? `<button data-wr="share">Condividi</button>` : ""}
    </div>`);
  return S;
}

/* ------------------------------------------------------------------ immagine da condividere */
const PG_STYLE = "<style>.b{fill:#10282C}.w{fill:#fff}.k{fill:#FFB238}.sf{fill:none;stroke:#10282C;stroke-width:15;stroke-linecap:round}.se{fill:none;stroke:#10282C;stroke-width:3.4;stroke-linecap:round}.bar{fill:#8FA6AA}.pl{fill:#FFC247}.dr{fill:#7FD3DC}.c1{fill:#FFC247}.c2{fill:#3FC1CE}.c3{fill:#E0472B}.zz{fill:#fff}</style>";
function svgImage(svg) {
  return new Promise((res, rej) => {
    const s = svg.replace("<svg ", `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" `).replace(/(<svg[^>]*>)/, `$1${PG_STYLE}`);
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s);
  });
}
async function cardBlob(ctx, t) {
  await document.fonts?.load?.('700 60px "Heros Cn"').catch(() => {});
  const W = 1080, H = 1350, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const grd = g.createLinearGradient(0, 0, W, H);
  grd.addColorStop(0, "#14919E"); grd.addColorStop(1, "#063B42");
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  const D = '"Heros Cn", "Arial Narrow", Arial, sans-serif', T = "system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
  g.fillStyle = "#fff";
  g.font = `700 34px ${T}`; g.globalAlpha = .8; g.fillText("SPINGYM WRAPPED", 80, 120); g.globalAlpha = 1;
  g.font = `700 120px ${D}`; g.fillText(`Il mio ${t.year}`, 80, 250);
  try { g.drawImage(await svgImage(ctx.spinguino("cheer")), 690, 40, 340, 340); } catch {}
  const box = (x, y, w, h, val, lab, small) => {
    g.fillStyle = "rgba(255,255,255,.14)";
    g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, 36) : g.rect(x, y, w, h); g.fill();
    g.fillStyle = "#fff"; g.font = `700 ${small ? 58 : 110}px ${D}`;
    let v = String(val);
    while (g.measureText(v).width > w - 70 && v.length > 4) v = v.slice(0, -2) + "…";
    g.fillText(v, x + 36, y + (small ? 92 : 132));
    g.globalAlpha = .8; g.font = `600 32px ${T}`; g.fillText(lab, x + 36, y + h - 36); g.globalAlpha = 1;
  };
  box(80, 340, 440, 220, t.n, "allenamenti");
  box(560, 340, 440, 220, `${nf(Math.round(t.volume / 1000))} t`, "sollevate");
  box(80, 590, 440, 220, nf(t.sets), "serie");
  box(560, 590, 440, 220, t.weeks, "settimane attive");
  if (t.top[0]) box(80, 840, 920, 170, t.top[0].name, "esercizio preferito", true);
  if (t.heavy) box(80, 1040, 920, 170, `${t.heavy.name} · ${nf(t.heavy.max, 1)} kg`, "carico più pesante", true);
  g.fillStyle = "#fff"; g.font = `700 44px ${D}`; g.fillText("SpinGym", 80, 1290);
  g.globalAlpha = .8; g.font = `600 30px ${T}`; g.fillText("Spingiamo. Insieme.", 280, 1288); g.globalAlpha = 1;
  return new Promise((res) => c.toBlob(res, "image/png"));
}

/* ------------------------------------------------------------------ visualizzazione */
export async function openWrapped(ctx) {
  const now = new Date();
  // l'anno lo sceglie il Profilo; di base l'ultimo disponibile (da dicembre l'anno in corso, prima l'anno scorso)
  const year = ctx.year || (now.getMonth() === 11 ? now.getFullYear() : now.getFullYear() - 1);
  const el = document.createElement("div");
  el.id = "wrapped";
  el.innerHTML = `<div class="wr-load">${ctx.spinguino("lift")}<p>Spinguino sta contando i tuoi chili…</p></div>`;
  document.body.appendChild(el);
  document.body.style.overflow = "hidden";
  let t;
  try {
    const { workouts, sets } = await loadYear(ctx, year);
    t = computeStats(ctx, year, workouts, sets);
  } catch (e) {
    console.error(e);
    el.remove();
    document.body.style.overflow = "";
    return ctx.toast("Non riesco a preparare il Wrapped. Controlla la connessione.");
  }
  const S = slides(ctx, t);
  let i = 0;
  const close = () => { el.remove(); document.body.style.overflow = ""; document.removeEventListener("keydown", onKey); };
  const count = () =>
    el.querySelectorAll(".wr-big").forEach((b) => {
      const to = Number(b.dataset.count), dec = Number(b.dataset.dec), t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / 1100), e = 1 - Math.pow(1 - p, 3);
        b.textContent = nf(to * e, p < 1 ? 0 : dec);
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  const show = () => {
    const [c1, c2] = BG[i % BG.length];
    el.style.setProperty("--w1", c1);
    el.style.setProperty("--w2", c2);
    el.innerHTML = `<div class="wr-bars">${S.map((_, k) => `<i class="${k < i ? "done" : k === i ? "on" : ""}"></i>`).join("")}</div>
      <button class="wr-x" data-wr="close" aria-label="Chiudi">✕</button>
      <section class="wr-slide" aria-live="polite">${S[i]}</section>
      ${i < S.length - 1 ? `<p class="wr-tap">Tocca per continuare</p>` : `<button class="wr-again" data-wr="restart">Rivedi dall'inizio</button>`}`;
    count();
  };
  const go = (d) => { i = Math.max(0, Math.min(S.length - 1, i + d)); show(); };
  const onKey = (e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  el.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-wr]");
    if (b) {
      const a = b.dataset.wr;
      if (a === "close") return close();
      if (a === "restart") { i = 0; return show(); }
      if (a === "save" || a === "share") {
        const blob = await cardBlob(ctx, t);
        const file = new File([blob], `spingym-wrapped-${t.year}.png`, { type: "image/png" });
        if (a === "share" && navigator.canShare?.({ files: [file] })) {
          return navigator.share({ files: [file], title: `Il mio ${t.year} su SpinGym`, text: `Il mio ${t.year} su SpinGym: ${t.n} allenamenti e ${nf(Math.round(t.volume))} kg sollevati. Spingiamo!` }).catch(() => {});
        }
        if (a === "share") return navigator.share?.({ title: "SpinGym Wrapped", text: `Il mio ${t.year} su SpinGym: ${t.n} allenamenti e ${nf(Math.round(t.volume))} kg sollevati. Spingiamo!` }).catch(() => {});
        const url = URL.createObjectURL(blob), l = document.createElement("a");
        l.href = url; l.download = file.name; document.body.appendChild(l); l.click(); l.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return ctx.toast("Immagine salvata nei Download");
      }
      return;
    }
    if (e.target.closest(".wr-card")) return;
    go(e.clientX < window.innerWidth / 3 ? -1 : 1);
  });
  show();
}
